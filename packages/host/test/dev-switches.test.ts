import { describe, expect, it } from "vitest";
import { dropDevSwitches } from "../src/dev-switches.ts";

describe("dropDevSwitches", () => {
  const env = () => ({
    ELECTRON_RENDERER_URL: "https://attacker.example",
    ARIA_DATA_DIR: "C:\\elsewhere",
    ARIA_CLI_MCP_CONFIG: "C:\\elsewhere\\mcp.json",
    ARIA_PROJECT_ROOTS: "C:\\elsewhere",
    ARIA_FAKE_RUNTIME: "ui-cards",
    aria_model: "other-case",
    ARIA_LOG_LEVEL: "debug",
    ARIA_WHISPER_BIN: "C:\\whisper\\main.exe",
    ARIA_WHISPER_MODEL: "C:\\whisper\\model.bin",
    // Yours, for your tasks on Linux: it names variables, and moves nothing of ARIA's.
    ARIA_PASS_ENV: "MY_FEED",
    PATH: "C:\\bin",
  });

  it("removes every development switch from a packaged build, in any letter case", () => {
    const packaged = env();
    dropDevSwitches(true, packaged);
    expect(packaged).toEqual({
      ARIA_LOG_LEVEL: "debug",
      ARIA_WHISPER_BIN: "C:\\whisper\\main.exe",
      ARIA_WHISPER_MODEL: "C:\\whisper\\model.bin",
      ARIA_PASS_ENV: "MY_FEED",
      PATH: "C:\\bin",
    });
  });

  it("leaves a development build's environment alone", () => {
    const dev = env();
    dropDevSwitches(false, dev);
    expect(dev).toEqual(env());
  });
});
