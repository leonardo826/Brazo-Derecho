import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { computerEnrollConfigured, computerEnrollLogLine } from "@/lib/computer/computer-enroll-gate";
import { runComputerEnroll } from "@/lib/computer/computer-enroll";
import { computerTokenAad } from "@/lib/computer/lease";
import type { MachineHolder, OrgComputerRow, OrgComputerView, OrgEnrollStore } from "@/lib/computer/org-enroll";
import { decryptSecret } from "@/lib/credentials/crypto";

const KEY = Buffer.alloc(32, 11).toString("base64");
const TOKEN = "token-computer-enroll-no-imprimir";
const TOKEN_NUEVO = "token-computer-enroll-rotado-0002";
const HOST = "vm-real.ejemplo.cl";
const MACHINE = "maq-vps-1";
const ORG = "org-real-1";
const DATABASE = "postgresql://usuario:s3cret-db-no-imprimir@127.0.0.1:5432/brazo_derecho";

function env(extra: Record<string, string> = {}) {
  return {
    CREDENTIALS_MASTER_KEY: KEY,
    DATABASE_URL: DATABASE,
    COMPUTER_ENROLL_ORG_ID: ORG,
    COMPUTER_ENROLL_MACHINE_ID: MACHINE,
    COMPUTER_ENROLL_BASE_URL: `https://${HOST}`,
    COMPUTER_LEASE_TOKEN: TOKEN,
    ...extra,
  };
}

function memory() {
  const orgs = new Map<string, OrgComputerView>();
  const computers = new Map<string, OrgComputerRow>();
  const powers = new Map<string, { state: string; machineId: string; epoch: number }>();
  const revoked: string[] = [];
  let assigns = 0;
  const store: OrgEnrollStore = {
    async findOrg(orgId) {
      const row = orgs.get(orgId);
      return row ? { ...row } : null;
    },
    async findOrgsByEmail() {
      return [];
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
      orgs.set(orgId, {
        ...org,
        computerStatus: "STOPPED",
        machineId: "",
        leaseEpoch: row.leaseEpoch + 1,
        powerState: "OFF",
      });
      powers.set(orgId, { state: "OFF", machineId: "", epoch: row.leaseEpoch + 1 });
      revoked.push(orgId);
      return "ok";
    },
    async assign(row) {
      assigns += 1;
      for (const current of computers.values()) {
        if (current.machineId && current.machineId === row.machineId && current.clientId !== row.clientId) {
          return "duplicado";
        }
      }
      const epoch = (computers.get(row.clientId)?.leaseEpoch ?? 0) + 1;
      computers.set(row.clientId, { ...row, leaseEpoch: epoch });
      row.leaseEpoch = epoch;
      const org = orgs.get(row.clientId);
      if (org) {
        orgs.set(row.clientId, { ...org, computerStatus: "RUNNING", machineId: row.machineId, leaseEpoch: epoch });
      }
      return "ok";
    },
    async markPowerReady(orgId, machineId, epoch) {
      powers.set(orgId, { state: "READY", machineId, epoch });
      const org = orgs.get(orgId);
      if (org) orgs.set(orgId, { ...org, powerState: "READY" });
    },
  };
  return { store, orgs, computers, powers, revoked, assigns: () => assigns };
}

const lookup = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);

function seedReal(db: ReturnType<typeof memory>) {
  db.orgs.set(ORG, {
    organizationId: ORG,
    name: "Taller Real",
    isQa: false,
    suspended: false,
    computerStatus: "",
    machineId: "",
    leaseEpoch: 0,
    powerState: "",
  });
}

function secrets() {
  return [TOKEN, TOKEN_NUEVO, KEY, DATABASE, HOST, "s3cret-db-no-imprimir"];
}

function runCli(extra: Record<string, string> = {}) {
  return spawnSync("./node_modules/.bin/tsx", ["scripts/computer-enroll.ts"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "test", ...extra },
  });
}

describe("alta de un VPS real en el build", () => {
  test("el comando sin variables no escribe y no falla el build", () => {
    const result = runCli();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
  });

  test("si falta cualquiera de las cuatro, el comando no hace nada", () => {
    expect(computerEnrollConfigured({ COMPUTER_ENROLL_ORG_ID: ORG })).toBe(false);
    expect(computerEnrollConfigured({ COMPUTER_ENROLL_MACHINE_ID: MACHINE })).toBe(false);
    expect(computerEnrollConfigured({ COMPUTER_ENROLL_BASE_URL: `https://${HOST}` })).toBe(false);
    expect(computerEnrollConfigured({ COMPUTER_LEASE_TOKEN: TOKEN })).toBe(false);
    expect(
      computerEnrollConfigured({
        COMPUTER_ENROLL_ORG_ID: ORG,
        COMPUTER_ENROLL_MACHINE_ID: MACHINE,
        COMPUTER_LEASE_TOKEN: TOKEN,
      }),
    ).toBe(false);
    const result = runCli({
      COMPUTER_ENROLL_ORG_ID: ORG,
      COMPUTER_ENROLL_MACHINE_ID: MACHINE,
      COMPUTER_LEASE_TOKEN: TOKEN,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(result.stdout).not.toContain(TOKEN);
    expect(result.stderr).not.toContain(TOKEN);
  });

  test("sin las cuatro no toca la base", async () => {
    expect(computerEnrollConfigured({})).toBe(false);
    expect(computerEnrollConfigured({ COMPUTER_ENROLL_ORG_ID: ORG, COMPUTER_LEASE_TOKEN: TOKEN })).toBe(false);
    const db = memory();
    seedReal(db);
    const lines: string[] = [];
    const code = await runComputerEnroll(
      { COMPUTER_ENROLL_ORG_ID: ORG, COMPUTER_LEASE_TOKEN: TOKEN },
      { store: db.store, log: (line) => lines.push(line) },
    );
    expect(code).toBe(0);
    expect(lines).toEqual([]);
    expect(db.assigns()).toBe(0);
    expect(db.computers.size).toBe(0);
  });

  test("con las cuatro asigna el VPS, no marca isQa y no imprime secretos", async () => {
    expect(computerEnrollConfigured(env())).toBe(true);
    const db = memory();
    seedReal(db);
    const lines: string[] = [];
    const code = await runComputerEnroll(env(), {
      store: db.store,
      lookupImpl: lookup,
      log: (line) => lines.push(line),
    });
    expect(code).toBe(0);
    expect(db.orgs.get(ORG)?.isQa).toBe(false);
    const saved = db.computers.get(ORG);
    expect(saved?.machineId).toBe(MACHINE);
    expect(saved?.status).toBe("RUNNING");
    expect(db.powers.get(ORG)).toEqual({ state: "READY", machineId: MACHINE, epoch: saved?.leaseEpoch });
    expect(
      decryptSecret(
        {
          ciphertext: saved?.agentTokenCiphertext ?? "",
          iv: saved?.agentTokenIv ?? "",
          authTag: saved?.agentTokenAuthTag ?? "",
        },
        Buffer.from(KEY, "base64"),
        computerTokenAad(ORG, MACHINE),
      ),
    ).toBe(TOKEN);
    expect(lines).toEqual([computerEnrollLogLine(ORG, MACHINE, true)]);
    const joined = lines.join("\n");
    for (const secret of secrets()) expect(joined).not.toContain(secret);
  });

  test("es idempotente, reasigna desde QA y no filtra secretos", async () => {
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
    const lines: string[] = [];
    const first = await runComputerEnroll(env(), {
      store: db.store,
      lookupImpl: lookup,
      log: (line) => lines.push(line),
    });
    expect(first).toBe(0);
    expect(db.revoked).toEqual(["org-qa-1"]);
    expect(db.computers.get("org-qa-1")?.machineId).toBe("");
    expect(db.computers.get(ORG)?.machineId).toBe(MACHINE);
    expect(db.orgs.get(ORG)?.isQa).toBe(false);
    const epoch = db.computers.get(ORG)?.leaseEpoch;
    const again = await runComputerEnroll(env({ COMPUTER_LEASE_TOKEN: TOKEN_NUEVO }), {
      store: db.store,
      lookupImpl: lookup,
      log: (line) => lines.push(line),
    });
    expect(again).toBe(0);
    expect(db.assigns()).toBe(1);
    expect(db.computers.get(ORG)?.leaseEpoch).toBe(epoch);
    expect(db.computers.get(ORG)?.status).toBe("RUNNING");
    expect(db.powers.get(ORG)?.state).toBe("READY");
    expect(db.orgs.get(ORG)?.isQa).toBe(false);
    expect(lines).toEqual([computerEnrollLogLine(ORG, MACHINE, true), computerEnrollLogLine(ORG, MACHINE, true)]);
    const joined = lines.join("\n");
    for (const secret of secrets()) expect(joined).not.toContain(secret);
    for (const line of lines) {
      expect(line).toMatch(/^computer-enroll orgId=[A-Za-z0-9_-]{4,80} machineId=[A-Za-z0-9_-]{4,80} OK$/);
    }
    const build = readFileSync("vercel.json", "utf8");
    expect(build).toContain("scripts/computer-enroll.ts");
    expect(readFileSync("package.json", "utf8")).toContain("scripts/computer-enroll.ts");
  });

  test("con las cuatro y sin base el comando falla sin imprimir secretos", () => {
    const result = runCli({
      COMPUTER_ENROLL_ORG_ID: ORG,
      COMPUTER_ENROLL_MACHINE_ID: MACHINE,
      COMPUTER_ENROLL_BASE_URL: `https://${HOST}`,
      COMPUTER_LEASE_TOKEN: TOKEN,
      CREDENTIALS_MASTER_KEY: KEY,
      DATABASE_URL: "",
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(`${computerEnrollLogLine(ORG, MACHINE, false)}\n`);
    const packed = `${result.stdout}\n${result.stderr}`;
    for (const secret of secrets()) expect(packed).not.toContain(secret);
    expect(packed).not.toContain("Falta DATABASE_URL");
  });

  test("un id raro o un fallo no copian el secreto al log", async () => {
    const db = memory();
    const lines: string[] = [];
    const leaked = "token-cli-no-imprimir-0001";
    const code = await runComputerEnroll(
      env({
        COMPUTER_ENROLL_ORG_ID: leaked,
        COMPUTER_LEASE_TOKEN: leaked,
        COMPUTER_ENROLL_BASE_URL: `https://${HOST}`,
      }),
      { store: db.store, lookupImpl: lookup, log: (line) => lines.push(line) },
    );
    expect(code).toBe(1);
    expect(db.assigns()).toBe(0);
    expect(lines).toEqual([computerEnrollLogLine(leaked, MACHINE, false, [leaked])]);
    expect(lines.join("\n")).not.toContain(leaked);
    expect(lines.join("\n")).not.toContain(KEY);
    expect(lines.join("\n")).not.toContain(DATABASE);
  });
});
