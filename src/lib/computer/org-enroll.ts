import { classifyEndpoint, computerTokenAad } from "@/lib/computer/lease";
import { encryptSecret, readMasterKey, type VaultEnv } from "@/lib/credentials/crypto";
import { Prisma, prisma } from "@/lib/prisma";

const ID = /^[A-Za-z0-9_-]{4,80}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OPERATOR = "org-enroll";

type LookupImpl = (hostname: string) => Promise<{ address: string; family: number }[]>;

export type OrgComputerView = {
  organizationId: string;
  name: string;
  isQa: boolean;
  suspended: boolean;
  computerStatus: string;
  machineId: string;
  leaseEpoch: number;
  powerState: string;
};

export type OrgComputerRow = {
  clientId: string;
  machineId: string;
  status: string;
  agentEndpoint: string;
  agentPinnedAddress: string;
  agentTokenCiphertext: string;
  agentTokenIv: string;
  agentTokenAuthTag: string;
  leaseEpoch: number;
};

export type MachineHolder = {
  organizationId: string;
  isQa: boolean;
  status: string;
  leaseEpoch: number;
  machineId: string;
};

export type OrgEnrollStore = {
  findOrg(orgId: string): Promise<OrgComputerView | null>;
  findOrgsByEmail(email: string): Promise<OrgComputerView[]>;
  findComputer(orgId: string): Promise<OrgComputerRow | null>;
  machineHolder(machineId: string): Promise<MachineHolder | null>;
  revokeQa(orgId: string, machineId: string, expectedEpoch: number): Promise<"ok" | "conflicto" | "no_qa">;
  assign(row: OrgComputerRow): Promise<"ok" | "duplicado">;
  markPowerReady(orgId: string, machineId: string, epoch: number): Promise<void>;
};

export type OrgEnrollEnv = VaultEnv & {
  COMPUTER_LEASE_TOKEN?: string;
};

export type OrgEnrollInput = {
  email?: string;
  orgId?: string;
  machineId?: string;
  baseUrl?: string;
  dryRun?: boolean;
  reassignFromQa?: boolean;
};

export type OrgEnrollLog = {
  action: string;
  outcome: string;
  organizationId?: string;
  name?: string;
  isQa?: boolean;
  suspended?: boolean;
  computerStatus?: string;
  machineId?: string;
  leaseEpoch?: number;
  powerState?: string;
};

function safeId(value: string) {
  return ID.test(value) ? value : "";
}

function declaredOrigin(endpoint: string) {
  try {
    const url = new URL(endpoint);
    if (url.username || url.password || url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function sameLease(row: OrgComputerRow, machineId: string, origin: string) {
  if (row.machineId !== machineId || row.status !== "RUNNING") return false;
  if (!row.agentTokenCiphertext || !row.agentTokenIv || !row.agentTokenAuthTag) return false;
  try {
    return new URL(row.agentEndpoint).origin === origin;
  } catch {
    return false;
  }
}

function viewOf(row: {
  id: string;
  name: string;
  isQa: boolean;
  suspendedAt: Date | null;
  computer: { status: string; machineId: string; leaseEpoch: number } | null;
  computerPower: { state: string } | null;
}): OrgComputerView {
  return {
    organizationId: row.id,
    name: row.name,
    isQa: row.isQa === true,
    suspended: Boolean(row.suspendedAt),
    computerStatus: row.computer?.status ?? "",
    machineId: row.computer?.machineId ?? "",
    leaseEpoch: row.computer?.leaseEpoch ?? 0,
    powerState: row.computerPower?.state ?? "",
  };
}

const orgSelect = {
  id: true,
  name: true,
  isQa: true,
  suspendedAt: true,
  computer: { select: { status: true, machineId: true, leaseEpoch: true } },
  computerPower: { select: { state: true } },
} as const;

function prismaStore(): OrgEnrollStore {
  return {
    async findOrg(orgId) {
      const row = await prisma.organization.findUnique({ where: { id: orgId }, select: orgSelect });
      return row ? viewOf(row) : null;
    },
    async findOrgsByEmail(email) {
      const user = await prisma.user.findUnique({
        where: { email },
        select: { memberships: { select: { organization: { select: orgSelect } } } },
      });
      return (user?.memberships ?? []).map((item) => viewOf(item.organization));
    },
    async findComputer(orgId) {
      return prisma.computer.findUnique({
        where: { clientId: orgId },
        select: {
          clientId: true,
          machineId: true,
          status: true,
          agentEndpoint: true,
          agentPinnedAddress: true,
          agentTokenCiphertext: true,
          agentTokenIv: true,
          agentTokenAuthTag: true,
          leaseEpoch: true,
        },
      });
    },
    async machineHolder(machineId) {
      const row = await prisma.computer.findFirst({
        where: { machineId },
        select: {
          clientId: true,
          status: true,
          leaseEpoch: true,
          machineId: true,
          organization: { select: { isQa: true } },
        },
      });
      if (!row) return null;
      return {
        organizationId: row.clientId,
        isQa: row.organization.isQa === true,
        status: row.status,
        leaseEpoch: row.leaseEpoch,
        machineId: row.machineId,
      };
    },
    async revokeQa(orgId, machineId, expectedEpoch) {
      return prisma.$transaction(async (tx) => {
        const organization = await tx.organization.findUnique({
          where: { id: orgId },
          select: { isQa: true },
        });
        if (!organization || organization.isQa !== true) return "no_qa";
        const row = await tx.computer.findUnique({ where: { clientId: orgId } });
        if (!row || row.machineId !== machineId || row.leaseEpoch !== expectedEpoch) return "conflicto";
        const nextEpoch = row.leaseEpoch + 1;
        const updated = await tx.computer.updateMany({
          where: { clientId: orgId, leaseEpoch: row.leaseEpoch, machineId },
          data: {
            machineId: "",
            status: "STOPPED",
            leaseEpoch: nextEpoch,
            agentEndpoint: "",
            agentPinnedAddress: "",
            agentTokenCiphertext: "",
            agentTokenIv: "",
            agentTokenAuthTag: "",
          },
        });
        if (updated.count !== 1) return "conflicto";
        await tx.computerLeaseAudit.create({
          data: {
            organizationId: orgId,
            machineId,
            operatorId: OPERATOR,
            action: "revoke",
            outcome: "ok",
            leaseEpoch: nextEpoch,
          },
        });
        await tx.computerPower.updateMany({
          where: { organizationId: orgId },
          data: {
            state: "OFF",
            machineId: "",
            leaseEpoch: nextEpoch,
            activeTaskCount: 0,
            claimExpiresAt: null,
            errorCode: "",
          },
        });
        return "ok";
      });
    },
    async assign(row) {
      try {
        await prisma.$transaction(async (tx) => {
          const current = await tx.computer.findUnique({ where: { clientId: row.clientId } });
          const epoch = (current?.leaseEpoch ?? 0) + 1;
          const data = {
            machineId: row.machineId,
            status: "RUNNING" as const,
            agentEndpoint: row.agentEndpoint,
            agentPinnedAddress: row.agentPinnedAddress,
            agentTokenCiphertext: row.agentTokenCiphertext,
            agentTokenIv: row.agentTokenIv,
            agentTokenAuthTag: row.agentTokenAuthTag,
            leaseEpoch: epoch,
          };
          if (!current) {
            await tx.computer.create({ data: { clientId: row.clientId, ...data } });
          } else {
            await tx.computer.update({ where: { clientId: row.clientId }, data });
          }
          await tx.computerLeaseAudit.create({
            data: {
              organizationId: row.clientId,
              machineId: row.machineId,
              operatorId: OPERATOR,
              action: "enroll",
              outcome: "ok",
              leaseEpoch: epoch,
            },
          });
          row.leaseEpoch = epoch;
        });
        return "ok";
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "duplicado";
        throw error;
      }
    },
    async markPowerReady(orgId, machineId, epoch) {
      await prisma.computerPower.upsert({
        where: { organizationId: orgId },
        create: {
          organizationId: orgId,
          state: "READY",
          generation: 1,
          provider: "static",
          machineId,
          leaseEpoch: epoch,
          lastActivityAt: new Date(),
          activeTaskCount: 0,
          errorCode: "",
        },
        update: {
          state: "READY",
          machineId,
          leaseEpoch: epoch,
          lastActivityAt: new Date(),
          activeTaskCount: 0,
          claimExpiresAt: null,
          errorCode: "",
        },
      });
    },
  };
}

function emitView(action: string, outcome: string, view: OrgComputerView): OrgEnrollLog {
  return {
    action,
    outcome,
    organizationId: safeId(view.organizationId) || "-",
    name: view.name,
    isQa: view.isQa,
    suspended: view.suspended,
    computerStatus: view.computerStatus,
    machineId: safeId(view.machineId),
    leaseEpoch: view.leaseEpoch,
    powerState: view.powerState,
  };
}

async function resolveOrgs(store: OrgEnrollStore, input: OrgEnrollInput) {
  const orgId = input.orgId?.trim() ?? "";
  const email = input.email?.trim().toLowerCase() ?? "";
  if (orgId && !ID.test(orgId)) return { ok: false as const, outcome: "datos" };
  if (email && !EMAIL.test(email)) return { ok: false as const, outcome: "datos" };
  if (!orgId && !email) return { ok: false as const, outcome: "datos" };
  if (orgId) {
    const org = await store.findOrg(orgId);
    if (!org) return { ok: false as const, outcome: "ausente" };
    if (email) {
      const matches = await store.findOrgsByEmail(email);
      if (!matches.some((item) => item.organizationId === org.organizationId)) {
        return { ok: false as const, outcome: "ausente" };
      }
    }
    return { ok: true as const, orgs: [org] };
  }
  const orgs = await store.findOrgsByEmail(email);
  if (orgs.length === 0) return { ok: false as const, outcome: "ausente" };
  return { ok: true as const, orgs };
}

export async function runOrgComputerEnroll(
  input: OrgEnrollInput,
  env: OrgEnrollEnv = process.env,
  options: { store?: OrgEnrollStore; lookupImpl?: LookupImpl; log?: (fields: OrgEnrollLog) => void } = {},
) {
  const log = options.log ?? (() => undefined);
  const store = options.store ?? prismaStore();
  const inspectOnly = !input.machineId?.trim() && !input.baseUrl?.trim();
  const dryRun = input.dryRun === true || inspectOnly;
  const action = dryRun ? "consultar" : "asignar";
  const resolved = await resolveOrgs(store, input);
  if (!resolved.ok) {
    log({ action, outcome: resolved.outcome });
    return 1;
  }
  if (inspectOnly || resolved.orgs.length !== 1) {
    if (!inspectOnly && !dryRun) {
      log({ action, outcome: "varias" });
      return 1;
    }
    for (const org of resolved.orgs) log(emitView("consultar", "ok", org));
    return 0;
  }
  const org = resolved.orgs[0];
  if (!org) {
    log({ action, outcome: "ausente" });
    return 1;
  }
  if (dryRun) {
    log(emitView("consultar", "ok", org));
    return 0;
  }
  if (org.isQa) {
    log(emitView(action, "qa", org));
    return 1;
  }
  if (org.suspended) {
    log(emitView(action, "suspendida", org));
    return 1;
  }
  const machineId = input.machineId?.trim() ?? "";
  const baseUrl = input.baseUrl?.trim() ?? "";
  if (!ID.test(machineId) || !baseUrl) {
    log(emitView(action, "datos", org));
    return 1;
  }
  const token = env.COMPUTER_LEASE_TOKEN?.trim() ?? "";
  if (token.length < 16 || token.length > 200) {
    log(emitView(action, "datos", org));
    return 1;
  }
  let key: Buffer;
  try {
    key = readMasterKey(env);
  } catch {
    log(emitView(action, "boveda_sin_clave", org));
    return 1;
  }
  const hinted = declaredOrigin(baseUrl);
  const current = await store.findComputer(org.organizationId);
  if (current && hinted && sameLease(current, machineId, hinted)) {
    await store.markPowerReady(org.organizationId, machineId, current.leaseEpoch);
    const fresh = (await store.findOrg(org.organizationId)) ?? org;
    log(emitView(action, "ok", fresh));
    return 0;
  }
  if (current && current.machineId && current.machineId !== machineId) {
    log(emitView(action, "ocupada", org));
    return 1;
  }
  const holder = await store.machineHolder(machineId);
  if (holder && holder.organizationId !== org.organizationId) {
    if (!holder.isQa) {
      log(emitView(action, "maquina", org));
      return 1;
    }
    if (!input.reassignFromQa) {
      log(emitView(action, "maquina", org));
      return 1;
    }
    const revoked = await store.revokeQa(holder.organizationId, machineId, holder.leaseEpoch);
    if (revoked !== "ok") {
      log(emitView(action, revoked === "no_qa" ? "maquina" : "conflicto", org));
      return 1;
    }
  }
  const target = await classifyEndpoint(baseUrl, { lookupImpl: options.lookupImpl });
  if (!target.ok) {
    log(emitView(action, "datos", org));
    return 1;
  }
  const sealed = encryptSecret(token, key, computerTokenAad(org.organizationId, machineId));
  const row: OrgComputerRow = {
    clientId: org.organizationId,
    machineId,
    status: "RUNNING",
    agentEndpoint: target.origin,
    agentPinnedAddress: target.pin,
    agentTokenCiphertext: sealed.ciphertext,
    agentTokenIv: sealed.iv,
    agentTokenAuthTag: sealed.authTag,
    leaseEpoch: 1,
  };
  const saved = await store.assign(row);
  if (saved === "duplicado") {
    const again = await store.findComputer(org.organizationId);
    if (!again || !sameLease(again, machineId, target.origin)) {
      log(emitView(action, "conflicto", org));
      return 1;
    }
    row.leaseEpoch = again.leaseEpoch;
  }
  await store.markPowerReady(org.organizationId, machineId, row.leaseEpoch);
  const fresh = (await store.findOrg(org.organizationId)) ?? {
    ...org,
    computerStatus: "RUNNING",
    machineId,
    leaseEpoch: row.leaseEpoch,
    powerState: "READY",
  };
  log(emitView(action, "ok", fresh));
  return 0;
}
