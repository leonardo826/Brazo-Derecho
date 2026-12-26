import { describe, expect, test, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { computerTokenAad } from "@/lib/computer/lease";
import {
  runOrgComputerEnroll,
  type MachineHolder,
  type OrgComputerRow,
  type OrgComputerView,
  type OrgEnrollLog,
  type OrgEnrollStore,
} from "@/lib/computer/org-enroll";
import { decryptSecret } from "@/lib/credentials/crypto";

const KEY = Buffer.alloc(32, 11).toString("base64");
const TOKEN = "token-org-enroll-no-imprimir";
const HOST = "vm-real.ejemplo.cl";
const MACHINE = "maq-vps-1";

function env(extra: Record<string, string> = {}) {
  return {
    CREDENTIALS_MASTER_KEY: KEY,
    COMPUTER_LEASE_TOKEN: TOKEN,
    ...extra,
  };
}

function memory() {
  const orgs = new Map<string, OrgComputerView>();
  const emails = new Map<string, string[]>();
  const computers = new Map<string, OrgComputerRow>();
  const powers = new Map<string, { state: string; machineId: string; epoch: number }>();
  const revoked: string[] = [];
  const store: OrgEnrollStore = {
    async findOrg(orgId) {
      const row = orgs.get(orgId);
      return row ? { ...row } : null;
    },
    async findOrgsByEmail(email) {
      return (emails.get(email) ?? []).map((id) => ({ ...(orgs.get(id) as OrgComputerView) }));
    },
    async findComputer(orgId) {
      const row = computers.get(orgId);
      return row ? { ...row } : null;
    },
    async machineHolder(machineId) {
      for (const row of computers.values()) {
        if (row.machineId !== machineId) continue;
        const org = orgs.get(row.clientId);
        if (!org) return null;
        const holder: MachineHolder = {
          organizationId: row.clientId,
          isQa: org.isQa,
          status: row.status,
          leaseEpoch: row.leaseEpoch,
          machineId: row.machineId,
        };
        return holder;
      }
      return null;
    },
    async revokeQa(orgId, machineId, expectedEpoch) {
      const org = orgs.get(orgId);
      const row = computers.get(orgId);
      if (!org || org.isQa !== true) return "no_qa";
      if (!row || row.machineId !== machineId || row.leaseEpoch !== expectedEpoch) return "conflicto";
      computers.set(orgId, {
        ...row,
        machineId: "",
        status: "STOPPED",
        leaseEpoch: row.leaseEpoch + 1,
        agentEndpoint: "",
        agentPinnedAddress: "",
        agentTokenCiphertext: "",
        agentTokenIv: "",
        agentTokenAuthTag: "",
      });
      orgs.set(orgId, { ...org, computerStatus: "STOPPED", machineId: "", leaseEpoch: row.leaseEpoch + 1, powerState: "OFF" });
      powers.set(orgId, { state: "OFF", machineId: "", epoch: row.leaseEpoch + 1 });
      revoked.push(orgId);
      return "ok";
    },
    async assign(row) {
      for (const current of computers.values()) {
        if (current.machineId && current.machineId === row.machineId && current.clientId !== row.clientId) return "duplicado";
      }
      const epoch = (computers.get(row.clientId)?.leaseEpoch ?? 0) + 1;
      computers.set(row.clientId, { ...row, leaseEpoch: epoch });
      row.leaseEpoch = epoch;
      const org = orgs.get(row.clientId);
      if (org) orgs.set(row.clientId, { ...org, computerStatus: "RUNNING", machineId: row.machineId, leaseEpoch: epoch });
      return "ok";
    },
    async markPowerReady(orgId, machineId, epoch) {
      powers.set(orgId, { state: "READY", machineId, epoch });
      const org = orgs.get(orgId);
      if (org) orgs.set(orgId, { ...org, powerState: "READY" });
    },
  };
  return { store, orgs, emails, computers, powers, revoked };
}

const lookup = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);

function seedReal(db: ReturnType<typeof memory>) {
  db.orgs.set("org-real-1", {
    organizationId: "org-real-1",
    name: "Taller Real",
    isQa: false,
    suspended: false,
    computerStatus: "",
    machineId: "",
    leaseEpoch: 0,
    powerState: "",
  });
  db.emails.set("dueno@taller.cl", ["org-real-1"]);
}

describe("asignación de computador a una empresa real", () => {
  test("el dry-run consulta por correo y no imprime secretos", async () => {
    const db = memory();
    seedReal(db);
    const lines: OrgEnrollLog[] = [];
    const code = await runOrgComputerEnroll(
      { email: "dueno@taller.cl", dryRun: true },
      env(),
      { store: db.store, log: (fields) => lines.push(fields) },
    );
    expect(code).toBe(0);
    expect(lines).toEqual([
      expect.objectContaining({
        action: "consultar",
        outcome: "ok",
        organizationId: "org-real-1",
        name: "Taller Real",
        isQa: false,
      }),
    ]);
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
    expect(JSON.stringify(lines)).not.toContain(KEY);
    expect(db.computers.size).toBe(0);
  });

  test("asigna el VPS, cifra el token para la org real y deja ComputerPower listo", async () => {
    const db = memory();
    seedReal(db);
    const lines: OrgEnrollLog[] = [];
    const code = await runOrgComputerEnroll(
      { orgId: "org-real-1", machineId: MACHINE, baseUrl: `https://${HOST}` },
      env(),
      { store: db.store, lookupImpl: lookup, log: (fields) => lines.push(fields) },
    );
    expect(code).toBe(0);
    expect(db.orgs.get("org-real-1")?.isQa).toBe(false);
    const saved = db.computers.get("org-real-1");
    expect(saved?.machineId).toBe(MACHINE);
    expect(saved?.status).toBe("RUNNING");
    expect(
      decryptSecret(
        { ciphertext: saved?.agentTokenCiphertext ?? "", iv: saved?.agentTokenIv ?? "", authTag: saved?.agentTokenAuthTag ?? "" },
        Buffer.from(KEY, "base64"),
        computerTokenAad("org-real-1", MACHINE),
      ),
    ).toBe(TOKEN);
    expect(db.powers.get("org-real-1")).toEqual({ state: "READY", machineId: MACHINE, epoch: saved?.leaseEpoch });
    const again = await runOrgComputerEnroll(
      { orgId: "org-real-1", machineId: MACHINE, baseUrl: `https://${HOST}` },
      env(),
      { store: db.store, lookupImpl: lookup, log: (fields) => lines.push(fields) },
    );
    expect(again).toBe(0);
    expect(db.computers.size).toBe(1);
    const packed = JSON.stringify(lines);
    expect(packed).not.toContain(TOKEN);
    expect(packed).not.toContain(KEY);
    expect(packed).not.toContain(HOST);
  });

  test("reasigna desde una org isQa y nunca revoca otra empresa real", async () => {
    const db = memory();
    seedReal(db);
    db.orgs.set("org-qa-1", {
      organizationId: "org-qa-1",
      name: "QA",
      isQa: true,
      suspended: false,
      computerStatus: "RUNNING",
      machineId: MACHINE,
      leaseEpoch: 1,
      powerState: "READY",
    });
    db.computers.set("org-qa-1", {
      clientId: "org-qa-1",
      machineId: MACHINE,
      status: "RUNNING",
      agentEndpoint: `https://${HOST}`,
      agentPinnedAddress: "93.184.216.34",
      agentTokenCiphertext: "x",
      agentTokenIv: "y",
      agentTokenAuthTag: "z",
      leaseEpoch: 1,
    });
    const denied: OrgEnrollLog[] = [];
    const blocked = await runOrgComputerEnroll(
      { orgId: "org-real-1", machineId: MACHINE, baseUrl: `https://${HOST}` },
      env(),
      { store: db.store, lookupImpl: lookup, log: (fields) => denied.push(fields) },
    );
    expect(blocked).toBe(1);
    expect(db.revoked).toEqual([]);
    const lines: OrgEnrollLog[] = [];
    const moved = await runOrgComputerEnroll(
      { orgId: "org-real-1", machineId: MACHINE, baseUrl: `https://${HOST}`, reassignFromQa: true },
      env(),
      { store: db.store, lookupImpl: lookup, log: (fields) => lines.push(fields) },
    );
    expect(moved).toBe(0);
    expect(db.revoked).toEqual(["org-qa-1"]);
    expect(db.computers.get("org-qa-1")?.machineId).toBe("");
    expect(db.computers.get("org-real-1")?.machineId).toBe(MACHINE);
    expect(db.orgs.get("org-real-1")?.isQa).toBe(false);

    db.orgs.set("org-otra-real", {
      organizationId: "org-otra-real",
      name: "Otra",
      isQa: false,
      suspended: false,
      computerStatus: "RUNNING",
      machineId: "maq-otra",
      leaseEpoch: 1,
      powerState: "READY",
    });
    db.computers.set("org-real-1", {
      ...(db.computers.get("org-real-1") as OrgComputerRow),
      machineId: "maq-otra",
    });
    db.orgs.set("org-real-1", { ...(db.orgs.get("org-real-1") as OrgComputerView), machineId: "maq-otra" });
    const stolen = await runOrgComputerEnroll(
      { orgId: "org-otra-real", machineId: "maq-otra", baseUrl: `https://${HOST}`, reassignFromQa: true },
      env(),
      { store: db.store, lookupImpl: lookup, log: () => undefined },
    );
    expect(stolen).toBe(1);
    expect(db.computers.get("org-real-1")?.machineId).toBe("maq-otra");
  });

  test("el comando rechaza el token en argumentos y no lo imprime", () => {
    const result = spawnSync("./node_modules/.bin/tsx", ["scripts/enroll-org-computer.ts", "--org-id", "org-real-1", TOKEN], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "test", COMPUTER_LEASE_TOKEN: TOKEN },
    });
    expect(result.status).toBe(2);
    expect(result.stdout).not.toContain(TOKEN);
    expect(result.stderr).toContain("el token no va en argumentos");
    expect(result.stderr).not.toContain(TOKEN);
  });
});
