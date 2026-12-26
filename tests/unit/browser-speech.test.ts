import { describe, expect, test } from "vitest";
import { collectSpeech, listenInBrowser, listenLiveInBrowser, type BrowserSpeech, type SpeechResult } from "@/lib/chat/browser-speech";

function fakeEngine() {
  const engine: BrowserSpeech = {
    lang: "",
    interimResults: true,
    continuous: false,
    start() {},
    stop() {
      engine.onend?.();
    },
    abort() {
      engine.onerror?.({ error: "aborted" });
    },
    onresult: null,
    onerror: null,
    onend: null,
  };
  return { create: () => engine, engine };
}

function speechResult(transcript: string, isFinal?: boolean): SpeechResult {
  const result = [{ transcript }] as SpeechResult;
  if (isFinal !== undefined) result.isFinal = isFinal;
  return result;
}

describe("escucha del navegador", () => {
  test("sin motor no deja una promesa colgada", () => {
    expect(listenInBrowser("es-CL", () => null)).toBeNull();
    expect(listenLiveInBrowser("es-CL", () => {}, () => null)).toBeNull();
  });

  test("detener aborta y la promesa termina", async () => {
    const fake = fakeEngine();
    const session = listenInBrowser("es-CL", fake.create);
    expect(session).not.toBeNull();
    session?.stop();
    await expect(session?.result).rejects.toThrow("abort");
  });

  test("un permiso denegado no es un fallo genérico", async () => {
    const fake = fakeEngine();
    const session = listenInBrowser("es-CL", fake.create);
    fake.engine.onerror?.({ error: "not-allowed" });
    await expect(session?.result).rejects.toThrow("denied");
  });

  test("un resultado no lo pisa un cierre o un error tardío", async () => {
    const fake = fakeEngine();
    const session = listenInBrowser("es-CL", fake.create);
    const onend = fake.engine.onend;
    const onerror = fake.engine.onerror;
    fake.engine.onresult?.({ results: [[{ transcript: "hola" }]] });
    expect(fake.engine.onresult).toBeNull();
    expect(fake.engine.onend).toBeNull();
    expect(fake.engine.onerror).toBeNull();
    onend?.();
    onerror?.({ error: "not-allowed" });
    await expect(session?.result).resolves.toBe("hola");
  });

  test("detener cierra aunque el motor no avise", async () => {
    const engine: BrowserSpeech = {
      lang: "",
      interimResults: true,
      start() {},
      abort() {},
      onresult: null,
      onerror: null,
      onend: null,
    };
    const session = listenInBrowser("es-CL", () => engine);
    session?.stop();
    await expect(session?.result).rejects.toThrow("abort");
  });

  test("un texto reconocido se devuelve", async () => {
    const fake = fakeEngine();
    const session = listenInBrowser("es-CL", fake.create);
    fake.engine.onresult?.({ results: [[{ transcript: "  IVA del mes  " }]] });
    await expect(session?.result).resolves.toBe("IVA del mes");
  });
});

describe("escucha en vivo", () => {
  test("junta parciales y finales", () => {
    expect(collectSpeech([speechResult("hola", false)])).toEqual({ finals: "", text: "hola" });
    expect(collectSpeech([speechResult("hola", true), speechResult("qué tal", false)])).toEqual({
      finals: "hola",
      text: "hola qué tal",
    });
  });

  test("muestra el parcial y conserva el final al detener", async () => {
    const fake = fakeEngine();
    const seen: string[] = [];
    const session = listenLiveInBrowser("es-CL", (text) => seen.push(text), fake.create);
    expect(fake.engine.interimResults).toBe(true);
    expect(fake.engine.continuous).toBe(true);
    fake.engine.onresult?.({ results: [speechResult("IVA", false)] });
    fake.engine.onresult?.({ results: [speechResult("IVA del mes", true)] });
    expect(seen).toEqual(["IVA", "IVA del mes"]);
    session?.stop();
    await expect(session?.result).resolves.toBe("IVA del mes");
  });

  test("un permiso denegado corta la escucha en vivo", async () => {
    const fake = fakeEngine();
    const session = listenLiveInBrowser("es-CL", () => {}, fake.create);
    fake.engine.onerror?.({ error: "not-allowed" });
    await expect(session?.result).rejects.toThrow("denied");
  });

  test("detener cierra aunque el motor no avise", async () => {
    const engine: BrowserSpeech = {
      lang: "",
      interimResults: true,
      start() {},
      abort() {},
      onresult: null,
      onerror: null,
      onend: null,
    };
    const session = listenLiveInBrowser("es-CL", () => {}, () => engine);
    engine.onresult?.({ results: [speechResult("listo", true)] });
    session?.stop();
    await expect(session?.result).resolves.toBe("listo");
  });
});
