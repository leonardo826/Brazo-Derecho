import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { accountantChatInstructions } from "@/lib/chat/accountant";
import { signRequest } from "@/lib/computer/request-sign";
import { AGENT_CATALOG } from "@/lib/catalog";
import {
  DESKTOP_COPY,
  executeDesktopRequest,
  planDesktopTask,
  resetDesktopIntent,
  type ComputerLease,
  type LeaseState,
} from "@/lib/chat/desktop-task";

const SECRET = "Secreto-latam-88";
const ORG = "org-a";
const USER = "persona-a";
const THREAD = "contador";

const lease = (organizationId = ORG): ComputerLease => ({
  organizationId,
  machineId: "machine-1",
  baseUrl: "https://example.com",
  pin: "93.184.216.34",
  epoch: 1,
  token: "lease-de-esa-maquina",
});

const ready = (organizationId = ORG): LeaseState => ({ state: "listo", lease: lease(organizationId) });

function run(text: string, extra: Partial<Parameters<typeof executeDesktopRequest>[0]> = {}) {
  return executeDesktopRequest({
    organizationId: ORG,
    userId: USER,
    conversationId: THREAD,
    agentKind: "ACCOUNTING",
    text,
    loadLease: async () => ({ state: "ausente" }),
    reserve: async () => ({ ok: true, reservationId: "reserva" }),
    ensureReady: async () => ({ ok: true }),
    beginTask: async () => true,
    endTask: async () => undefined,
    ...extra,
  });
}

beforeEach(() => {
  process.env.COMPUTER_FEATURE_ENABLED = "true";
  process.env.COMPUTER_ENABLED_ORGS = "org-a,org-b";
});

afterEach(() => {
  resetDesktopIntent();
  delete process.env.COMPUTER_AGENT_URL;
  delete process.env.COMPUTER_AGENT_TOKEN;
  delete process.env.COMPUTER_FEATURE_ENABLED;
  delete process.env.COMPUTER_ENABLED_ORGS;
});

describe("contrato del computador en el chat", () => {
  test("sin el interruptor el viaje sigue al chat y no llama al computador", async () => {
    delete process.env.COMPUTER_FEATURE_ENABLED;
    const loadLease = vi.fn(async () => ready());
    const fetchImpl = vi.fn();
    const result = await run("Cotiza vuelos CCP SCL", { loadLease, fetchImpl: fetchImpl as typeof fetch });
    expect(result).toEqual({ kind: "chat" });
    expect(loadLease).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("la especialidad no prohíbe la herramienta y un viaje pide la fecha", async () => {
    const instructions = `${AGENT_CATALOG.ACCOUNTING.instructions}\n${accountantChatInstructions("QA")}`;
    expect(instructions).not.toMatch(/no operas un computador/i);
    expect(instructions).toMatch(/no rechaces un pedido por ser el contador/i);
    expect(planDesktopTask("Explícame el IVA del F29").kind).toBe("chat");
    const asked = await run("Cotiza vuelos CCP SCL");
    expect(asked).toEqual({ kind: "reply", text: "¿Qué fecha y es solo ida o ida y vuelta?" });
  });

  test("la segunda respuesta completa la intención y no cae en el chat", async () => {
    const order: string[] = [];
    await run("Cotiza vuelos CCP SCL");
    const result = await run("12 de diciembre, solo ida", {
      loadLease: async () => ({ state: "transporte" }),
      reserve: async () => {
        order.push("reserva");
        return { ok: true, reservationId: "reserva" };
      },
      fetchImpl: (async () => {
        order.push("fetch");
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.text).toBe(DESKTOP_COPY.TRANSPORT);
    expect(order).toEqual([]);
    const other = await executeDesktopRequest({
      organizationId: "org-b",
      userId: USER,
      conversationId: THREAD,
      agentKind: "ACCOUNTING",
      text: "12 de diciembre, solo ida",
      loadLease: async () => ready(),
      fetchImpl: (async () => {
        throw new Error("no debía llamar");
      }) as typeof fetch,
    });
    expect(other.kind).toBe("chat");
  });

  test("sin arriendo alcanzable no usa la red interna ni un token global", async () => {
    process.env.COMPUTER_AGENT_URL = "http://app.internal:8787";
    process.env.COMPUTER_AGENT_TOKEN = "token-global";
    const fetchImpl = (async () => {
      throw new Error("no debía llamar");
    }) as typeof fetch;
    const absent = await run("Cotiza vuelos CCP SCL el 12 de diciembre, solo ida", { fetchImpl });
    expect(absent).toEqual({ kind: "reply", text: DESKTOP_COPY.ABSENT });
    const internal = await run("Cotiza vuelos CCP SCL el 12 de diciembre, solo ida", {
      loadLease: async () => ({
        state: "listo",
        lease: { ...lease(), baseUrl: "http://iabot-desk-empresa.internal:8787" },
      }),
      fetchImpl,
    });
    expect(internal).toEqual({ kind: "reply", text: DESKTOP_COPY.TRANSPORT });
  });

  test("un DONE con solo captura no acredita fuente y la respuesta no trae secreto", async () => {
    const bodies: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ""));
      const headers = JSON.stringify(init?.headers);
      expect(headers).toContain("x-iabot-signature");
      expect(headers).not.toContain("lease-de-esa-maquina");
      expect(headers).not.toContain(SECRET);
      return new Response(
        JSON.stringify({
          status: "DONE",
          xaiMode: "live",
          steps: [{ kind: "screenshot", bytes: 10 }],
          result: `Listo. clave: ${SECRET}`,
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const result = await run("Cotiza vuelos CCP SCL el 12 de diciembre, solo ida", {
      loadLease: async () => ready(),
      fetchImpl,
    });
    expect(result).toEqual({ kind: "reply", text: DESKTOP_COPY.NOT_REAL });
    const sent = JSON.parse(bodies[0]) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(["agentKind", "epoch", "goal", "machineId", "taskId"]);
    expect(JSON.stringify(sent)).not.toContain(SECRET);
  });

  test("la reserva ocurre antes de la llamada y el tope no llama", async () => {
    const order: string[] = [];
    const blocked = await run("Usa el computador y abre https://example.com", {
      loadLease: async () => ready(),
      reserve: async () => {
        order.push("reserva");
        return { ok: false };
      },
      fetchImpl: (async () => {
        order.push("fetch");
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    expect(blocked).toEqual({ kind: "reply", text: DESKTOP_COPY.LIMITE });
    expect(order).toEqual(["reserva"]);
  });

  test("comprar pide confirmación", async () => {
    const result = await run("Compra el pasaje del viaje el 12 de diciembre, solo ida", {
      loadLease: async () => ready(),
      fetchImpl: (async () => {
        throw new Error("no debía llamar");
      }) as typeof fetch,
    });
    expect(result).toEqual({ kind: "confirm" });
  });

  test("cancelar avisa al runtime y no deja un resultado", async () => {
    const calls: string[] = [];
    const controller = new AbortController();
    const pending = run("Usa el computador y abre https://example.com", {
      loadLease: async () => ready(),
      signal: controller.signal,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        calls.push(String(url));
        if (String(url).endsWith("/task/cancel")) return new Response("{}", { status: 200 });
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("abort"), { name: "AbortError" })));
        });
      }) as typeof fetch,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    const result = await pending;
    expect(result).toEqual({ kind: "reply", text: DESKTOP_COPY.CANCELLED });
    expect(calls.some((url) => url.endsWith("/task/cancel"))).toBe(true);
  });

  test("si el tiempo se agota se cancela y no se usa el resultado que llega después", async () => {
    const calls: string[] = [];
    const result = await run("Usa el computador y abre https://example.com", {
      timeoutMs: 30,
      loadLease: async () => ready(),
      fetchImpl: (async (url: string) => {
        calls.push(String(url));
        if (String(url).endsWith("/task/cancel")) return new Response("{}", { status: 200 });
        await new Promise((resolve) => setTimeout(resolve, 80));
        return new Response(
          JSON.stringify({
            status: "DONE",
            xaiMode: "live",
            result: "example.com lease-de-esa-maquina",
            steps: [{ kind: "action", action: { type: "goto", url: "https://example.com/" } }],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    expect(result).toEqual({ kind: "reply", text: DESKTOP_COPY.TIMEOUT });
    expect(calls.some((url) => url.endsWith("/task/cancel"))).toBe(true);
  });

  test("un resultado real no repite el token ni lo deja en el registro", async () => {
    const calls: string[] = [];
    const logs: string[] = [];
    const result = await run("Usa el computador y abre https://example.com", {
      loadLease: async () => ready(),
      log: (fields) => logs.push(JSON.stringify(fields)),
      fetchImpl: (async (url: string, init?: RequestInit) => {
        calls.push(String(url));
        expect(String(init?.body)).not.toContain("lease-de-esa-maquina");
        return new Response(
          JSON.stringify({
            status: "DONE",
            xaiMode: "live",
            result: "Título en example.com. token: lease-de-esa-maquina",
            steps: [{ kind: "action", action: { type: "goto", url: "https://example.com/" } }],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    expect(result.kind).toBe("reply");
    if (result.kind !== "reply") return;
    expect(result.text).toContain("example.com");
    expect(result.text).not.toContain("lease-de-esa-maquina");
    expect(logs.join("\n")).not.toContain("lease-de-esa-maquina");
    expect(calls.some((url) => url.endsWith("/task/cancel"))).toBe(false);
  });

  test("sin READY no llama al computador y avisa que está encendiendo", async () => {
    const order: string[] = [];
    const result = await run("Usa el computador y abre https://example.com", {
      loadLease: async () => ready(),
      ensureReady: async () => {
        order.push("encender");
        return { ok: false, message: DESKTOP_COPY.WARMING, reason: "tiempo" };
      },
      reserve: async () => {
        order.push("reserva");
        return { ok: true, reservationId: "reserva" };
      },
      fetchImpl: (async () => {
        order.push("fetch");
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    expect(result).toEqual({ kind: "reply", text: DESKTOP_COPY.WARMING });
    expect(order).toEqual(["encender"]);
  });

  test("si la máquina ya tiene una tarea no se manda otra llamada", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const result = await run("Usa el computador y abre https://example.com", {
      loadLease: async () => ready(),
      beginTask: async () => false,
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(result).toEqual({ kind: "reply", text: DESKTOP_COPY.WARMING });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("si el encendido falla, no llama y dice que no hay transporte", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const result = await run("Usa el computador y abre https://example.com", {
      loadLease: async () => ready(),
      ensureReady: async () => {
        throw new Error("caida");
      },
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(result).toEqual({ kind: "reply", text: DESKTOP_COPY.TRANSPORT });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("dos agentes de la misma empresa firman agentKind distinto", async () => {
    const seen: { body: string; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const headers = init?.headers;
      const flat: Record<string, string> = {};
      if (headers && !Array.isArray(headers) && !(headers instanceof Headers)) {
        for (const [key, value] of Object.entries(headers)) flat[key.toLowerCase()] = String(value);
      }
      seen.push({ body: String(init?.body ?? ""), headers: flat });
      return new Response(
        JSON.stringify({
          status: "DONE",
          xaiMode: "live",
          result: "Título en example.com",
          steps: [{ kind: "action", action: { type: "goto", url: "https://example.com/" } }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const loadLease = async () => ready();
    await run("Usa el computador y abre https://example.com", { agentKind: "ACCOUNTING", loadLease, fetchImpl });
    resetDesktopIntent();
    await run("Usa el computador y abre https://example.com", { agentKind: "MARKETING", loadLease, fetchImpl });
    const kinds = seen.map((item) => (JSON.parse(item.body) as { agentKind: string }).agentKind);
    expect(kinds).toEqual(["ACCOUNTING", "MARKETING"]);
    resetDesktopIntent();
    await run("Usa el computador y abre https://example.com", { agentKind: "WHATSAPP", loadLease, fetchImpl });
    expect(seen.map((item) => (JSON.parse(item.body) as { agentKind: string }).agentKind)).toEqual([
      "ACCOUNTING",
      "MARKETING",
      "WHATSAPP",
    ]);
    expect(seen[0].body).not.toBe(seen[1].body);
    expect(seen[0].headers["x-iabot-signature"]).not.toBe(seen[1].headers["x-iabot-signature"]);
    for (const item of seen) {
      const again = signRequest({
        token: "lease-de-esa-maquina",
        method: "POST",
        path: "/task",
        body: item.body,
        host: "example.com",
        timestamp: item.headers["x-iabot-timestamp"],
        nonce: item.headers["x-iabot-nonce"],
      });
      expect(item.headers["x-iabot-signature"]).toBe(again["x-iabot-signature"]);
    }
    const swapped = signRequest({
      token: "lease-de-esa-maquina",
      method: "POST",
      path: "/task",
      body: seen[0].body.replace("ACCOUNTING", "WHATSAPP"),
      host: "example.com",
      timestamp: seen[0].headers["x-iabot-timestamp"],
      nonce: seen[0].headers["x-iabot-nonce"],
    });
    expect(swapped["x-iabot-signature"]).not.toBe(seen[0].headers["x-iabot-signature"]);
    const blocked = await run("Usa el computador y abre https://example.com", {
      agentKind: "QUOTES" as "ACCOUNTING",
      loadLease,
      fetchImpl: (async () => {
        throw new Error("no debía llamar");
      }) as typeof fetch,
    });
    expect(blocked).toEqual({ kind: "reply", text: DESKTOP_COPY.FAILED });
  });
});
