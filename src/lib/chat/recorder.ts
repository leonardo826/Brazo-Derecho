const RECORDER_MIMES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg", "audio/wav"];

/** Elige un MIME que MediaRecorder soporte. En Safari suele ser mp4, no webm. */
export function pickRecorderMime(isTypeSupported: (mime: string) => boolean = defaultSupported) {
  for (const mime of RECORDER_MIMES) {
    try {
      if (isTypeSupported(mime)) return mime;
    } catch {
      // Algunos motores tiran si el tipo no existe.
    }
  }
  return "";
}

export function audioFileName(mime: string) {
  const type = mime.toLowerCase();
  if (type.includes("mp4") || type.includes("m4a") || type.includes("aac")) return "nota.mp4";
  if (type.includes("ogg")) return "nota.ogg";
  if (type.includes("wav")) return "nota.wav";
  if (type.includes("mpeg") || type.includes("mp3")) return "nota.mp3";
  return "nota.webm";
}

export function recorderBlob(chunks: Blob[], mime: string) {
  const type = mime.trim() || chunks.find((chunk) => chunk.type)?.type || "audio/webm";
  return new Blob(chunks, { type });
}

function defaultSupported(mime: string) {
  return typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(mime);
}
