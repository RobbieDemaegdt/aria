import { describe, expect, it } from "vitest";
import { chooseVoice } from "../src/renderer/src/voice";

const voice = (name: string, lang: string, isDefault = false) => ({ name, lang, voiceURI: `uri:${name}`, default: isDefault, localService: true }) as SpeechSynthesisVoice;
/** As speech-dispatcher gives them, with espeak-ng (tried on Ubuntu 24.04). */
const linux = [voice("Afrikaans espeak-ng", "af", true), voice("English (Great Britain) espeak-ng", "en-GB"), voice("English (America) espeak-ng", "en-US"), voice("Nederlands espeak-ng", "nl")];
const desktop = (language: string) => ({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Electron/44", language });

describe("the voice ARIA speaks with", () => {
  it("is the one you named, by its name or its address", () => {
    expect(chooseVoice(linux, " nederlands ESPEAK-ng ", desktop("en-US"))?.lang).toBe("nl");
    expect(chooseVoice(linux, "uri:Nederlands espeak-ng", desktop("en-US"))?.lang).toBe("nl");
  });

  it("is an English one on a Linux desktop, which has no choice of its own", () => {
    expect(chooseVoice(linux, undefined, desktop("en-GB"))?.lang).toBe("en-GB");
    for (const language of ["en-US", "nl-BE", "en-AU"]) expect(chooseVoice(linux, "", desktop(language))?.lang, language).toBe("en-US");
    expect(chooseVoice(linux, "gone", desktop("en-US"))?.lang).toBe("en-US");
    expect(chooseVoice([linux[0]!], undefined, desktop("en-US"))).toBeUndefined();
  });

  it("is left to the system on Windows and on a phone", () => {
    for (const userAgent of ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Mozilla/5.0 (Linux; Android 16; Pixel 9)"]) expect(chooseVoice(linux, undefined, { userAgent, language: "en-US" })).toBeUndefined();
  });
});
