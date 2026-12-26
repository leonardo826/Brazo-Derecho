import { describe, expect, test } from "vitest";
import { audioFileName, pickRecorderMime, recorderBlob } from "@/lib/chat/recorder";

describe("grabación de voz", () => {
  test("prefiere webm y cae a mp4 cuando el navegador no lo soporta", () => {
    expect(pickRecorderMime((mime) => mime === "audio/webm" || mime.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(pickRecorderMime((mime) => mime === "audio/mp4")).toBe("audio/mp4");
    expect(pickRecorderMime(() => false)).toBe("");
  });

  test("el nombre del archivo sigue el MIME real", () => {
    expect(audioFileName("audio/webm;codecs=opus")).toBe("nota.webm");
    expect(audioFileName("audio/mp4")).toBe("nota.mp4");
    expect(audioFileName("audio/ogg")).toBe("nota.ogg");
    const blob = recorderBlob([new Blob(["voz"], { type: "audio/mp4" })], "audio/mp4");
    expect(blob.type).toBe("audio/mp4");
  });
});
