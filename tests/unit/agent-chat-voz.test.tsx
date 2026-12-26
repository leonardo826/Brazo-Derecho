/** @vitest-environment happy-dom */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AgentChat } from "@/components/agent-chat";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));

type SpeechPiece = { transcript: string };
type SpeechResult = SpeechPiece[] & { isFinal?: boolean };

type FakeEngine = {
  lang: string;
  aborted: boolean;
  stopped: boolean;
  onresult: ((event: { results: SpeechResult[] }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

const engines: FakeEngine[] = [];
const recorders: FakeRecorder[] = [];
const tracks: FakeTrack[] = [];
const grants: Array<(stream: { getTracks: () => FakeTrack[] }) => void> = [];
let denyMic = false;
let deferMic = false;
let speechFails = false;
let recorderMime = "audio/webm";
let sttBody: { ok?: boolean; texto?: string; fallback?: boolean; error?: string } = { ok: true, texto: "nota de voz" };
const uploads: { name: string; type: string }[] = [];

type FakeTrack = { stopped: boolean; stop: () => void };

function makeTrack() {
  const track: FakeTrack = {
    stopped: false,
    stop() {
      this.stopped = true;
    },
  };
  tracks.push(track);
  return track;
}

function spoken(transcript: string, isFinal = true): SpeechResult {
  const result = [{ transcript }] as SpeechResult;
  result.isFinal = isFinal;
  return result;
}

class FakeRecorder {
  state = "inactive";
  mimeType = recorderMime;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream?: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType || recorderMime;
    recorders.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
  }
  finish() {
    this.ondataavailable?.({ data: new Blob(["audio"], { type: this.mimeType }) });
    this.onstop?.();
  }
  static isTypeSupported(mime: string) {
    if (recorderMime === "audio/mp4") return mime === "audio/mp4";
    return mime === "audio/webm" || mime === "audio/webm;codecs=opus";
  }
}

class FakeRecognition implements FakeEngine {
  lang = "";
  interimResults = false;
  continuous = false;
  aborted = false;
  stopped = false;
  onresult: FakeEngine["onresult"] = null;
  onerror: FakeEngine["onerror"] = null;
  onend: FakeEngine["onend"] = null;
  start() {
    if (speechFails) throw new Error("start");
    engines.push(this);
  }
  stop() {
    this.stopped = true;
    this.onend?.();
  }
  abort() {
    this.aborted = true;
    this.onerror?.({ error: "aborted" });
  }
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("micrófono del Contador", () => {
  let root: Root;
  let host: HTMLDivElement;
  const fetches: string[] = [];

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    engines.length = 0;
    recorders.length = 0;
    fetches.length = 0;
    uploads.length = 0;
    denyMic = false;
    deferMic = false;
    speechFails = false;
    recorderMime = "audio/webm";
    grants.length = 0;
    tracks.length = 0;
    sttBody = { ok: true, texto: "nota de voz" };
    vi.stubGlobal("SpeechRecognition", FakeRecognition);
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetches.push(url);
      if (url.includes("/api/voz/stt") && init?.body instanceof FormData) {
        const audio = init.body.get("audio");
        if (audio instanceof File) uploads.push({ name: audio.name, type: audio.type });
      }
      const body = url.includes("/api/voz/stt") ? sttBody : {};
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => {
          if (denyMic) return Promise.reject(new DOMException("denied", "NotAllowedError"));
          if (deferMic) {
            return new Promise((resolve) => {
              grants.push(resolve);
            });
          }
          const track = makeTrack();
          return Promise.resolve({ getTracks: () => [track] });
        },
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  function render(voice: "navegador" | "xai" = "navegador", speech = true) {
    if (!speech) {
      vi.stubGlobal("SpeechRecognition", undefined);
      vi.stubGlobal("webkitSpeechRecognition", undefined);
    }
    const node: ReactNode = createElement(AgentChat, { open: true, messages: [], used: 0, limit: 200, voice });
    act(() => root.render(node));
  }

  function mic() {
    const button = [...host.querySelectorAll("button")].find((item) => /Micrófono|Detener grabación/.test(item.textContent ?? ""));
    if (!button) throw new Error("sin botón de micrófono");
    return button;
  }

  function composer() {
    const box = host.querySelector("textarea");
    if (!box) throw new Error("sin compositor");
    return box;
  }

  function writeDraft(text: string) {
    const box = composer();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }

  test("dos clics seguidos detienen la escucha y no envían nada", async () => {
    render();
    writeDraft("borrador");
    await act(async () => {
      mic().click();
      mic().click();
    });
    await flush();
    expect(engines).toHaveLength(1);
    expect(engines[0]?.stopped).toBe(true);
    expect(composer().value).toBe("borrador");
    expect(fetches).toEqual([]);
    expect(host.textContent).not.toContain("No pude usar el micrófono");
  });

  test("detener sin resultado conserva el borrador", async () => {
    render();
    writeDraft("borrador");
    await act(async () => {
      mic().click();
    });
    expect(engines).toHaveLength(1);
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(composer().value).toBe("borrador");
    expect(fetches).toEqual([]);
    expect(engines).toHaveLength(1);
  });

  test("un permiso denegado no reintenta otro idioma", async () => {
    render();
    await act(async () => {
      mic().click();
    });
    expect(engines).toHaveLength(1);
    await act(async () => {
      engines[0]?.onerror?.({ error: "not-allowed" });
    });
    await flush();
    expect(engines).toHaveLength(1);
    expect(host.textContent).toContain("No pude usar el micrófono");
    expect(fetches).toEqual([]);
  });

  test("al desmontar se cierra y un resultado tardío no escribe ni reintenta", async () => {
    render();
    await act(async () => {
      mic().click();
    });
    const late = engines[0]?.onresult;
    act(() => root.unmount());
    expect(engines[0]?.stopped || engines[0]?.aborted).toBe(true);
    late?.({ results: [spoken("tarde")] });
    await flush();
    expect(engines).toHaveLength(1);
    expect(fetches).toEqual([]);
  });

  test("un parcial se ve en vivo y el final queda al detener", async () => {
    render("xai");
    writeDraft("borrador");
    await act(async () => {
      mic().click();
    });
    const engine = engines[0];
    await act(async () => {
      engine?.onresult?.({ results: [spoken("IVA", false)] });
    });
    expect(composer().value).toBe("borrador IVA");
    await act(async () => {
      engine?.onresult?.({ results: [spoken("IVA del mes", true)] });
    });
    expect(composer().value).toBe("borrador IVA del mes");
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(composer().value).toContain("IVA del mes");
    expect(fetches.filter((url) => url.includes("/api/voz/stt"))).toEqual([]);
    expect(fetches.some((url) => url.includes("/api/chat"))).toBe(false);
  });

  test("un resultado queda y el cierre tardío no lo borra", async () => {
    render();
    await act(async () => {
      mic().click();
    });
    const engine = engines[0];
    await act(async () => {
      engine?.onresult?.({ results: [spoken("IVA del mes")] });
    });
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(composer().value).toContain("IVA del mes");
    engine?.onend?.();
    engine?.onerror?.({ error: "not-allowed" });
    await flush();
    expect(composer().value).toContain("IVA del mes");
    expect(engines).toHaveLength(1);
    expect(host.textContent).not.toContain("No pude usar el micrófono");
    expect(fetches).toEqual([]);
  });

  test("tres clics dejan viva la escucha nueva cuando el cierre viejo llega tarde", async () => {
    render();
    await act(async () => {
      mic().click();
      mic().click();
      mic().click();
    });
    await flush();
    expect(engines).toHaveLength(2);
    expect(engines[0]?.stopped).toBe(true);
    expect(engines[1]?.stopped).toBe(false);
    await act(async () => {
      mic().click();
    });
    expect(engines[1]?.stopped).toBe(true);
    expect(engines).toHaveLength(2);
    expect(fetches).toEqual([]);
  });

  test("sin Web Speech, el servidor transcribe y no envía el chat", async () => {
    render("xai", false);
    writeDraft("borrador");
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(recorders).toHaveLength(1);
    expect(recorders[0]?.state).toBe("recording");
    await act(async () => {
      mic().click();
    });
    expect(recorders[0]?.state).toBe("inactive");
    await act(async () => {
      recorders[0]?.finish();
    });
    await flush();
    expect(fetches.filter((url) => url.includes("/api/voz/stt"))).toHaveLength(1);
    expect(fetches.some((url) => url.includes("/api/chat"))).toBe(false);
    expect(composer().value).toContain("borrador");
    expect(composer().value).toContain("nota de voz");
    expect(uploads[0]?.name).toBe("nota.webm");
  });

  test("si MediaRecorder solo acepta mp4, el archivo sale como nota.mp4", async () => {
    recorderMime = "audio/mp4";
    render("xai", false);
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(recorders[0]?.mimeType).toBe("audio/mp4");
    await act(async () => {
      mic().click();
      recorders[0]?.finish();
    });
    await flush();
    expect(uploads[0]).toEqual({ name: "nota.mp4", type: "audio/mp4" });
  });

  test("si el motor en vivo no arranca, cae al servidor", async () => {
    speechFails = true;
    render("xai");
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(engines).toHaveLength(0);
    expect(recorders).toHaveLength(1);
    expect(recorders[0]?.state).toBe("recording");
  });

  test("el onstop viejo, retenido, no suelta la sesión nueva ni deja pistas abiertas", async () => {
    render("xai", false);
    await act(async () => {
      mic().click();
    });
    await flush();
    const first = recorders[0];
    const firstTrack = tracks[0];
    expect(first?.state).toBe("recording");
    expect(first?.onstop).toBeTypeOf("function");
    await act(async () => {
      mic().click();
    });
    expect(first?.state).toBe("inactive");
    expect(first?.onstop).toBeTypeOf("function");
    expect(recorders).toHaveLength(1);
    await act(async () => {
      mic().click();
      mic().click();
    });
    await flush();
    const second = recorders[1];
    const secondTrack = tracks[1];
    expect(recorders).toHaveLength(2);
    expect(second?.state).toBe("recording");
    expect(firstTrack?.stopped).toBe(true);
    expect(secondTrack?.stopped).toBe(false);
    await act(async () => {
      first?.finish();
    });
    await flush();
    expect(second?.state).toBe("recording");
    expect(secondTrack?.stopped).toBe(false);
    expect(tracks.filter((item) => !item.stopped)).toEqual([secondTrack]);
    expect(fetches.filter((url) => url.includes("/api/voz/stt"))).toEqual([]);
    await act(async () => {
      mic().click();
    });
    expect(second?.state).toBe("inactive");
    expect(mic().textContent).toMatch(/Detener grabación/);
    await act(async () => {
      second?.finish();
    });
    await flush();
    expect(tracks.every((item) => item.stopped)).toBe(true);
    expect(fetches.some((url) => url.includes("/api/chat"))).toBe(false);
    expect(fetches.filter((url) => url.includes("/api/voz/stt"))).toHaveLength(1);
  });

  test("un permiso que llega después de parar cierra las pistas y no graba", async () => {
    deferMic = true;
    render("xai", false);
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(grants).toHaveLength(1);
    await act(async () => {
      mic().click();
    });
    const track = makeTrack();
    await act(async () => {
      grants[0]?.({ getTracks: () => [track] });
    });
    await flush();
    expect(track.stopped).toBe(true);
    expect(recorders).toHaveLength(0);
    expect(fetches.filter((url) => url.includes("/api/voz/stt"))).toEqual([]);
    expect(fetches.some((url) => url.includes("/api/chat"))).toBe(false);
    expect(tracks.every((item) => item.stopped)).toBe(true);
  });

  test("dos permisos resueltos al revés no dejan la primera captura viva", async () => {
    deferMic = true;
    render("xai", false);
    await act(async () => {
      mic().click();
    });
    await flush();
    await act(async () => {
      mic().click();
      mic().click();
    });
    await flush();
    expect(grants).toHaveLength(2);
    const second = makeTrack();
    const first = makeTrack();
    await act(async () => {
      grants[1]?.({ getTracks: () => [second] });
    });
    await flush();
    expect(recorders).toHaveLength(1);
    expect(second.stopped).toBe(false);
    await act(async () => {
      grants[0]?.({ getTracks: () => [first] });
    });
    await flush();
    expect(first.stopped).toBe(true);
    expect(recorders).toHaveLength(1);
    expect(recorders[0]?.state).toBe("recording");
    expect(tracks.every((item) => item === second || item.stopped)).toBe(true);
  });

  test("inicio, parar y desmontar no dejan pistas colgadas", async () => {
    deferMic = true;
    render("xai", false);
    await act(async () => {
      mic().click();
    });
    await flush();
    await act(async () => {
      mic().click();
    });
    act(() => root.unmount());
    const track = makeTrack();
    await act(async () => {
      grants[0]?.({ getTracks: () => [track] });
    });
    await flush();
    expect(track.stopped).toBe(true);
    expect(recorders).toHaveLength(0);
    expect(fetches.filter((url) => url.includes("/api/voz/stt"))).toEqual([]);
    expect(fetches.some((url) => url.includes("/api/chat"))).toBe(false);
  });

  test("el fallback del servidor avisa y no deja la captura abierta", async () => {
    sttBody = { ok: false, fallback: true };
    render("xai", false);
    writeDraft("borrador");
    await act(async () => {
      mic().click();
    });
    await flush();
    await act(async () => {
      mic().click();
      recorders[0]?.finish();
    });
    await flush();
    expect(host.textContent).toContain("No pude transcribir en el servidor");
    expect(composer().value).toBe("borrador");
    expect(fetches.some((url) => url.includes("/api/chat"))).toBe(false);
    expect(tracks.every((item) => item.stopped)).toBe(true);
    expect(mic().textContent).toMatch(/Micrófono/);
  });

  test("sin permiso de grabación no arranca el servidor", async () => {
    denyMic = true;
    render("xai", false);
    await act(async () => {
      mic().click();
    });
    await flush();
    expect(recorders).toHaveLength(0);
    expect(engines).toHaveLength(0);
    expect(host.textContent).toContain("No pude usar el micrófono");
    expect(fetches).toEqual([]);
  });

  test("desmontar durante la grabación no transcribe el audio tardío", async () => {
    render("xai", false);
    writeDraft("borrador");
    await act(async () => {
      mic().click();
    });
    await flush();
    const pending = recorders[0];
    act(() => root.unmount());
    await act(async () => {
      pending?.finish();
    });
    await flush();
    expect(fetches.filter((url) => url.includes("/api/voz/stt"))).toEqual([]);
    expect(fetches.some((url) => url.includes("/api/chat"))).toBe(false);
  });
});
