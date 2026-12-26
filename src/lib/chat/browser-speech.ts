export type SpeechAlternative = { transcript: string };

export type SpeechResult = ArrayLike<SpeechAlternative> & { isFinal?: boolean };

export type SpeechResultEvent = {
  resultIndex?: number;
  results: ArrayLike<SpeechResult>;
};

export type BrowserSpeech = {
  lang: string;
  interimResults: boolean;
  continuous?: boolean;
  start: () => void;
  stop?: () => void;
  abort: () => void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

function createBrowserSpeech() {
  const Ctor = speechCtor();
  if (!Ctor) return null;
  return new Ctor();
}

export function speechCtor() {
  if (typeof window === "undefined") return null;
  const host = window as Window & {
    SpeechRecognition?: new () => BrowserSpeech;
    webkitSpeechRecognition?: new () => BrowserSpeech;
  };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

export function browserSpeechSupported() {
  return speechCtor() !== null;
}

function speechError(code?: string) {
  if (code === "aborted") return "abort";
  if (code === "not-allowed" || code === "service-not-allowed") return "denied";
  if (code === "language-not-supported") return "language";
  return "voz";
}

function joinSpeech(left: string, right: string) {
  const a = left.trim();
  const b = right.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

/** Junta resultados finales e interinos. Sin `isFinal`, el tramo cuenta como final. */
export function collectSpeech(results: ArrayLike<SpeechResult>) {
  let finals = "";
  let interim = "";
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const piece = result?.[0]?.transcript ?? "";
    if (result?.isFinal === false) interim = joinSpeech(interim, piece);
    else finals = joinSpeech(finals, piece);
  }
  return { finals: finals.trim(), text: joinSpeech(finals, interim) };
}

/** Empieza una escucha. Al terminar se sueltan los handlers. `stop` cierra aunque el motor no avise. */
export function listenInBrowser(lang: "es-CL" | "es-ES", create: () => BrowserSpeech | null = createBrowserSpeech) {
  const recognition = create();
  if (!recognition) return null;
  recognition.lang = lang;
  recognition.interimResults = false;
  let settled = false;
  const release = () => {
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  };
  const finish = (value: string | Error) => {
    if (settled) return;
    settled = true;
    release();
    if (value instanceof Error) rejectRef(value);
    else resolveRef(value);
  };
  let resolveRef: (value: string) => void = () => {};
  let rejectRef: (error: Error) => void = () => {};
  const result = new Promise<string>((resolve, reject) => {
    resolveRef = resolve;
    rejectRef = reject;
    recognition.onresult = (event) => finish(event.results[0]?.[0]?.transcript?.trim() ?? "");
    recognition.onerror = (event) => finish(new Error(speechError(event.error)));
    recognition.onend = () => finish("");
    try {
      recognition.start();
    } catch {
      finish(new Error("voz"));
    }
  });
  return {
    result,
    stop() {
      try {
        recognition.abort();
      } catch {
        // El motor puede no existir. Igual cerramos la espera.
      }
      finish(new Error("abort"));
    },
  };
}

/**
 * Escucha continua con resultados parciales.
 * `stop` pide el cierre suave para conservar lo ya dicho. `abort` descarta.
 */
export function listenLiveInBrowser(
  lang: "es-CL" | "es-ES",
  onText: (text: string, meta: { final: boolean }) => void,
  create: () => BrowserSpeech | null = createBrowserSpeech,
) {
  const recognition = create();
  if (!recognition) return null;
  recognition.lang = lang;
  recognition.interimResults = true;
  recognition.continuous = true;
  let settled = false;
  let stopping = false;
  let latest = "";
  let finals = "";
  const release = () => {
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  };
  const finish = (value: string | Error) => {
    if (settled) return;
    settled = true;
    release();
    if (value instanceof Error) rejectRef(value);
    else resolveRef(value);
  };
  let resolveRef: (value: string) => void = () => {};
  let rejectRef: (error: Error) => void = () => {};
  const restart = () => {
    if (settled || stopping) return false;
    try {
      recognition.start();
      return true;
    } catch {
      return false;
    }
  };
  const result = new Promise<string>((resolve, reject) => {
    resolveRef = resolve;
    rejectRef = reject;
    recognition.onresult = (event) => {
      const collected = collectSpeech(event.results);
      finals = collected.finals;
      latest = collected.text;
      onText(latest, { final: collected.finals === latest && latest.length > 0 });
    };
    recognition.onerror = (event) => {
      const reason = speechError(event.error);
      if (reason === "abort" && stopping) {
        finish(latest.trim() || finals.trim());
        return;
      }
      if ((event.error === "no-speech" || event.error === "network") && !stopping && latest) {
        return;
      }
      if (event.error === "no-speech" && !stopping && restart()) return;
      finish(new Error(reason));
    };
    recognition.onend = () => {
      if (stopping) {
        finish(latest.trim() || finals.trim());
        return;
      }
      if (restart()) return;
      finish(latest.trim() || finals.trim());
    };
    try {
      recognition.start();
    } catch {
      finish(new Error("voz"));
    }
  });
  return {
    result,
    stop() {
      if (settled) return;
      stopping = true;
      try {
        if (typeof recognition.stop === "function") recognition.stop();
        else recognition.abort();
      } catch {
        finish(latest.trim() || finals.trim());
        return;
      }
      setTimeout(() => finish(latest.trim() || finals.trim()), 500);
    },
    abort() {
      try {
        recognition.abort();
      } catch {
        // El motor puede no existir. Igual cerramos la espera.
      }
      finish(new Error("abort"));
    },
  };
}
