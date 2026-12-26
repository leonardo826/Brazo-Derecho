import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { encryptSecret } from "@/lib/credentials/crypto";

const KEY = Buffer.alloc(32, 7);
const TOKEN = "lease-token-org-real-0001";
const ORG = "org-real-1";
const MACHINE = "maq-real-1";

const orgs = new Map<string, { suspendedAt: Date | null; isQa: boolean }>();
const computers = new Map<string, Record<string, string | number>>();

vi.mock("@/lib/prisma", () => ({
  Prisma: { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {} },
  prisma: {
    organization: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => orgs.get(where.id) ?? null),
    },
    computer: {
      findUnique: vi.fn(async ({ where }: { where: { clientId: string } }) => computers.get(where.clientId) ?? null),
    },
  },
}));

import { LOCAL_HARNESS, loadTenantLease } from "@/lib/computer/lease";
import { executeDesktopRequest, resetDesktopIntent } from "@/lib/chat/desktop-task";

function sealedRow(organizationId: string) {
  const sealed = encryptSecret(TOKEN, KEY, `v1\n${organizationId}\n${MACHINE}`);
  return {
    clientId: organizationId,
    machineId: MACHINE,
    status: "RUNNING",
    agentEndpoint: "http://127.0.0.1:8787",
    agentPinnedAddress: "127.0.0.1",
    agentTokenCiphertext: sealed.ciphertext,
    agentTokenIv: sealed.iv,
    agentTokenAuthTag: sealed.authTag,
    leaseEpoch: 1,
  };
}

describe("arriendo de una empresa real", () => {
  beforeEach(() => {
    orgs.clear();
    computers.clear();
    process.env.CREDENTIALS_MASTER_KEY = KEY.toString("base64");
    process.env.COMPUTER_FEATURE_ENABLED = "true";
    process.env.COMPUTER_ENABLED_ORGS = ORG;
  });

  afterEach(() => {
    resetDesktopIntent();
    delete process.env.COMPUTER_FEATURE_ENABLED;
    delete process.env.COMPUTER_ENABLED_ORGS;
    delete process.env.CREDENTIALS_MASTER_KEY;
  });

  test("una org real en la lista carga el arriendo y usa el computador", async () => {
    orgs.set(ORG, { suspendedAt: null, isQa: false });
    computers.set(ORG, sealedRow(ORG));
    const lease = await loadTenantLease(ORG, process.env, { harness: LOCAL_HARNESS });
    expect(lease.state).toBe("listo");
    if (lease.state !== "listo") return;
    expect(lease.lease.organizationId).toBe(ORG);
    expect(lease.lease.machineId).toBe(MACHINE);
    expect(lease.lease.token).toBe(TOKEN);

    const publicLease = {
      organizationId: ORG,
      machineId: MACHINE,
      baseUrl: "https://example.com",
      pin: "93.184.216.34",
      epoch: 1,
      token: TOKEN,
    };
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: "DONE",
          xaiMode: "live",
          result: "Título en example.com",
          steps: [{ kind: "action", action: { type: "goto", url: "https://example.com/" } }],
        }),
        { status: 200 },
      ),
    );
    const used = await executeDesktopRequest({
      organizationId: ORG,
      userId: "user-a",
      conversationId: "contador",
      agentKind: "ACCOUNTING",
      text: "Usa el computador y abre https://example.com",
      loadLease: async () => ({ state: "listo" as const, lease: publicLease }),
      reserve: async () => ({ ok: true, reservationId: "reserva" }),
      ensureReady: async () => ({ ok: true }),
      beginTask: async () => true,
      endTask: async () => undefined,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(used.kind).toBe("reply");
    if (used.kind !== "reply") return;
    expect(used.text).toContain("example.com");
    expect(fetchImpl).toHaveBeenCalled();
  });

  test("una org real fuera de COMPUTER_ENABLED_ORGS queda bloqueada", async () => {
    orgs.set(ORG, { suspendedAt: null, isQa: false });
    computers.set(ORG, sealedRow(ORG));
    process.env.COMPUTER_ENABLED_ORGS = "otra-org";
    expect(await loadTenantLease(ORG, process.env, { harness: LOCAL_HARNESS })).toEqual({ state: "ausente" });
    process.env.COMPUTER_FEATURE_ENABLED = "false";
    process.env.COMPUTER_ENABLED_ORGS = ORG;
    expect(await loadTenantLease(ORG, process.env, { harness: LOCAL_HARNESS })).toEqual({ state: "ausente" });
    const loadLease = vi.fn((organizationId: string) => loadTenantLease(organizationId, process.env, { harness: LOCAL_HARNESS }));
    const blocked = await executeDesktopRequest({
      organizationId: ORG,
      userId: "user-a",
      conversationId: "contador",
      agentKind: "MARKETING",
      text: "Usa el computador y abre https://example.com",
      loadLease,
    });
    expect(blocked).toEqual({ kind: "chat" });
    expect(loadLease).not.toHaveBeenCalled();
  });

  test("una cuenta isQa sigue cargando el arriendo aunque no esté en la lista", async () => {
    orgs.set("org-qa-1", { suspendedAt: null, isQa: true });
    computers.set("org-qa-1", sealedRow("org-qa-1"));
    process.env.COMPUTER_ENABLED_ORGS = "";
    const lease = await loadTenantLease("org-qa-1", process.env, { harness: LOCAL_HARNESS });
    expect(lease.state).toBe("listo");
  });
});
