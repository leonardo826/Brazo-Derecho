import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/chat/desktop-task", () => ({
  executeDesktopRequest: vi.fn(async () => ({ kind: "reply" as const, text: "Resultado del computador de la empresa." })),
}));

vi.mock("@/lib/computer/lease", () => ({
  loadTenantLease: vi.fn(async () => ({ state: "ausente" as const })),
}));

vi.mock("@/lib/chat/store", () => ({
  saveUserMessage: vi.fn(),
  saveCountedAssistantMessage: vi.fn(),
  saveConfirmation: vi.fn(),
  saveAssistantMessage: vi.fn(),
  loadHistory: vi.fn(),
  missingTable: () => false,
  toPublic: (message: { id: string; role: "USER" | "ASSISTANT"; body: string }) => ({
    id: message.id,
    role: message.role,
    kind: "TEXT",
    body: message.body,
    action: "",
    actionTitle: "",
    confirmation: null,
    createdAt: "2026-11-07T22:02:00.000Z",
    attachments: [],
  }),
}));

vi.mock("@/lib/xai/client", () => ({
  createXaiClient: vi.fn(),
  xaiUsesNetwork: () => false,
}));

vi.mock("@/lib/credentials/repo", () => ({
  prismaCredentialRepo: vi.fn(() => {
    throw new Error("no debía leer la bóveda");
  }),
}));

vi.mock("@/lib/usage-store", () => ({
  usedThisMonth: vi.fn(async () => 1),
  reserveUsage: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/meter-store", () => ({
  recordModelCall: vi.fn(),
  recordCompletedTask: vi.fn(),
  reserveDailyTask: vi.fn(async () => ({ ok: true, reservationId: null })),
  releaseDailyTask: vi.fn(async () => {}),
}));

vi.mock("@/lib/prisma", () => ({
  Prisma: { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {} },
  prisma: {},
}));

import { executeDesktopRequest } from "@/lib/chat/desktop-task";
import { saveCountedAssistantMessage, saveUserMessage } from "@/lib/chat/store";
import { streamChatTurn } from "@/lib/chat/run";
import { createXaiClient } from "@/lib/xai/client";

function bubble(id: string, role: "USER" | "ASSISTANT", body: string) {
  return {
    id,
    role,
    kind: "TEXT" as const,
    body,
    action: "",
    actionTitle: "",
    confirmation: null,
    createdAt: "2026-11-07T22:02:00.000Z",
    attachments: [],
  };
}

describe("computador desde el chat de los tres agentes", () => {
  beforeEach(() => {
    vi.mocked(executeDesktopRequest).mockClear();
    vi.mocked(saveUserMessage).mockReset();
    vi.mocked(saveCountedAssistantMessage).mockReset();
    vi.mocked(createXaiClient).mockReset();
    vi.mocked(saveUserMessage).mockImplementation(async ({ body }: { body: string }) => ({
      threadId: "thread-a",
      message: bubble("user-1", "USER", body),
    }));
    vi.mocked(saveCountedAssistantMessage).mockImplementation(async (_org: string, _thread: string, body: string) =>
      bubble("asst-1", "ASSISTANT", body),
    );
  });

  test.each([
    ["ACCOUNTING", "contador"],
    ["MARKETING", "marketing"],
    ["WHATSAPP", "whatsapp"],
  ] as const)("%s invoca el computador cuando piden una tarea de navegador", async (agent, conversationId) => {
    const events = [];
    for await (const event of streamChatTurn({
      organizationId: "org-real-1",
      organizationName: "Taller Real",
      actorUserId: "user-a",
      agent,
      text: "Usa el computador y abre https://example.com",
      files: [],
    })) {
      events.push(event);
    }
    expect(executeDesktopRequest).toHaveBeenCalledTimes(1);
    expect(vi.mocked(executeDesktopRequest).mock.calls[0]?.[0]).toMatchObject({
      organizationId: "org-real-1",
      conversationId,
      agentKind: agent,
      text: "Usa el computador y abre https://example.com",
    });
    expect(createXaiClient).not.toHaveBeenCalled();
    const assistant = events.find((event) => event.type === "message" && event.message.role === "ASSISTANT");
    expect(assistant && assistant.type === "message" ? assistant.message.body : "").toContain("computador");
  });
});
