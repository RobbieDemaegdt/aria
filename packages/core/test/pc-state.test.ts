/** What only the PC knows (its keyring, its tray), and what waits for the keyring (docs/linux-plan.md, Phase C). */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AriaEngine, type TelegramSecretStore } from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";

let engine: AriaEngine | undefined;
let dir = "";
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** An engine whose secrets wait for a keyring that's locked. */
async function start() {
  dir = mkdtempSync(path.join(os.tmpdir(), "aria-pc-"));
  const ring = { open: false };
  const telegramSecretStore: TelegramSecretStore = {
    hasBotToken: () => true,
    getBotToken() {
      if (!ring.open) throw new Error("Your keyring is locked, so ARIA can't read the Telegram bot token yet.");
      return "123456:not-a-real-token-for-a-test-0123456789";
    },
    setBotToken() {},
  };
  const asked: string[] = [];
  const made = new AriaEngine({
    dataDir: path.join(dir, "data"),
    runtime: new FakeRuntime(),
    projectRoots: [],
    worktreeRoot: path.join(dir, "wt"),
    telegramSecretStore,
    voiceFetch: async () => new Response("", { status: 500 }),
    telegramFetch: (async (url: string | URL | Request) => {
      asked.push(String(url instanceof Request ? url.url : url));
      return Response.json({ ok: true, result: String(url).endsWith("getMe") ? { username: "aria_test_bot" } : [] });
    }) as typeof fetch,
  });
  engine = made;
  const events: EngineEvent[] = [];
  made.onEvent((event) => events.push(event));
  await made.start();
  return { engine: made, events, ring, asked };
}

describe("what only the PC knows", () => {
  it("is in the state and told as it changes, and the doctor has a line on the keys", async () => {
    const { engine, events } = await start();
    expect(engine.getState().pc?.platform).toBe(process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux");
    expect((await engine.runDoctor()).checks.map((c) => c.id)).not.toContain("keys");
    engine.setPc({ tray: false });
    engine.setPc({ keys: { state: "locked", file: "/f" } });
    const told = events.filter((e): e is Extract<EngineEvent, { type: "pc" }> => e.type === "pc").map((e) => e.pc);
    expect(told.at(-1)).toMatchObject({ tray: false, keys: { state: "locked" } });
    expect(engine.getState().pc).toEqual(told.at(-1));
    expect((await engine.runDoctor()).checks.find((c) => c.id === "keys")).toMatchObject({ status: "warning" });
  });

  it("the engine runs with a locked keyring, and what waited for it starts when it opens", async () => {
    const { engine, events, ring, asked } = await start();
    expect(engine.getState().status.state).toBe("ready");
    engine.setAttention({ telegramEnabled: true, telegramChatId: "42" });
    await vi.waitFor(() => expect(engine.getState().telegram?.state).toBe("error"));
    expect(engine.getState().telegram?.error).toContain("Your keyring is locked");
    expect(asked).toEqual([]);
    ring.open = true;
    events.length = 0;
    engine.keysReadable();
    expect(events.map((e) => e.type)).toContain("integrations");
  });
});
