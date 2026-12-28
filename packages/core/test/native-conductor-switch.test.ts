/**
 * ARIA Preview's switch moves ARIA's conversation (docs/standalone-harness-plan.md, Phase 3; D96). The conversation on
 * the runtime it leaves can't move, so the Conductor starts a fresh one on the other, between answers, at once or at
 * start. Its first message says why it has no history, and the chat stays. Your model is kept, so it comes back when
 * the Conductor moves back. Offline: Copilot's runtime is the fake one, ARIA's own runs on a scripted model.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, NativeRuntime, RoutingRuntime, ScriptedProvider, type SessionKind } from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { ModelRequest } from "../src/runtime/native/model.ts";

const PREVIEW = "0.6.0-beta.2";
const STABLE = "0.6.0";
const FRESH = "<fresh_conversation>";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function dataDir(): string {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-conductor-switch-"));
  temps.push(base);
  return path.join(base, "data");
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * An engine of this version, routing between the fake Copilot runtime (Fake Light, Fake Strong) and ARIA's own (only
 * Fake Light, as anthropic/fake-light), with its conversation open.
 */
async function start(dir: string, appVersion: string, options: { nativeKinds?: SessionKind[]; fromEnvironment?: boolean } = {}) {
  const copilot = new FakeRuntime();
  const provider = new ScriptedProvider();
  const native = new NativeRuntime({ providers: [provider], copilotModels: () => copilot.listModels() });
  const routing = new RoutingRuntime({ copilot, native, nativeKinds: options.nativeKinds ?? [] });
  const engine = new AriaEngine({ dataDir: dir, runtime: routing, projectRoots: [], appVersion, resumeSettleMs: 10, ...(options.fromEnvironment ? { nativeRuntimeFromEnvironment: true } : {}) });
  engines.push(engine);
  await engine.start();
  await ready(engine);
  return { engine, copilot, provider, routing };
}

async function stop(engine: AriaEngine): Promise<void> {
  await engine.stop();
  engines.splice(engines.indexOf(engine), 1);
}

const ready = (engine: AriaEngine, model?: string) => until(() => engine.getState().status.state === "ready" && (model === undefined || engine.getState().status.model === model));

const notices = (engine: AriaEngine, cause: string) => engine.getState().timeline.filter((item) => item.kind === "notice" && item.cause === cause);

/** The text of the last message in a request ARIA's own runtime sent its model: your message, with its digest. */
const lastText = (request: ModelRequest) => JSON.stringify(request.messages.at(-1)?.parts ?? []);

/** Copilot's session for ARIA's conversation other than `but`: the fresh one. */
const freshCopilotSession = (copilot: FakeRuntime, but: string[]) => [...copilot.sessions.entries()].find(([id]) => id.startsWith("aria-conductor") && !but.includes(id));

describe("ARIA Preview's switch moves ARIA's conversation", () => {
  it("moves it to ARIA's own runtime between answers, in a fresh conversation that says so once, keeps your model, and moves it back the same way", async () => {
    const { engine, copilot, provider, routing } = await start(dataDir(), PREVIEW);
    await engine.setConductorModel({ model: "fake-strong", reasoningEffort: "high" });
    copilot.replies.push({ text: "Hello from Copilot's runtime." });
    await engine.sendMessage("Hello");
    await ready(engine);
    expect(copilot.sessions.get("aria-conductor")!.prompts).toHaveLength(1);

    engine.setAttention({ nativeRuntimeKinds: ["conductor"] });
    expect(routing.nameFor("conductor")).toBe("native");
    // It moves at once: Fake Strong isn't on ARIA's own runtime, so it runs on that runtime's default there.
    await ready(engine, "anthropic/fake-light");
    expect(notices(engine, "conductor_moved").map((n) => (n.kind === "notice" ? n.message : ""))).toEqual([
      "ARIA runs on ARIA's own runtime now, in a fresh conversation: the one on Copilot's runtime can't move over. Your messages above stay here, but ARIA doesn't remember the earlier conversation.",
    ]);
    expect(engine.nativeRuntimeState().kinds.find((k) => k.kind === "conductor")).toEqual({
      kind: "conductor",
      runtime: "native",
      note:
        "ARIA's model, Fake Strong, isn't on ARIA's own runtime: it uses Fake Light (native) there until you pick another for ARIA. " +
        // Svc is in Copilot's setup only.
        "ARIA can't reach Svc itself, so ARIA doesn't have its tools there. ARIA's own sign-in, in Customize › Integrations, can change that.",
    });
    // Your chat stays.
    expect(engine.getState().timeline.some((item) => item.kind === "chat" && item.content === "Hello from Copilot's runtime.")).toBe(true);

    // Its first message says why it has no history; the next one doesn't.
    provider.script({ text: "Hello from ARIA's own runtime." }, { text: "Still here." });
    await engine.sendMessage("Are you there?");
    await until(() => provider.requests.length === 1);
    await ready(engine);
    expect(lastText(provider.requests[0]!)).toContain(FRESH);
    expect(lastText(provider.requests[0]!)).toContain("you now run on ARIA's own runtime");
    expect(provider.requests[0]!.messages).toHaveLength(1);
    await engine.sendMessage("And now?");
    await until(() => provider.requests.length === 2);
    await ready(engine);
    expect(lastText(provider.requests[1]!)).not.toContain(FRESH);
    expect(copilot.sessions.get("aria-conductor")!.prompts).toHaveLength(1);

    // Back on Copilot's runtime: a fresh conversation there too, on the model you picked, which nobody replaced.
    engine.setAttention({ nativeRuntimeKinds: [] });
    await ready(engine, "fake-strong");
    expect(engine.conductorSettings()).toEqual({ model: "fake-strong", reasoningEffort: "high" });
    expect(notices(engine, "model_unavailable")).toEqual([]);
    copilot.replies.push({ text: "Back on Copilot's runtime." });
    await engine.sendMessage("Back?");
    await ready(engine);
    const [, back] = freshCopilotSession(copilot, ["aria-conductor"])!;
    expect(back.prompts[0]).toContain(FRESH);
    expect(back.prompts[0]).toContain("you now run on Copilot's runtime");
    expect(copilot.sessions.get("aria-conductor")!.prompts).toHaveLength(1);
  });

  it("at start, a conversation on the runtime the switch no longer names starts fresh where it does", async () => {
    const dir = dataDir();
    const first = await start(dir, PREVIEW);
    first.engine.setAttention({ nativeRuntimeKinds: ["conductor"] });
    await ready(first.engine, "anthropic/fake-light");
    await stop(first.engine);

    // Stable ARIA ignores the switch: ARIA's conversation is on Copilot's runtime again, in a fresh one.
    const stable = await start(dir, STABLE);
    expect(stable.engine.getState().status.model).toBe("fake-light");
    expect(notices(stable.engine, "conductor_moved").filter((n) => n.kind === "notice" && n.message.startsWith("ARIA runs on Copilot's runtime now"))).toHaveLength(1);
    stable.copilot.replies.push({ text: "Hi." });
    await stable.engine.sendMessage("Hi");
    await ready(stable.engine);
    const [, session] = freshCopilotSession(stable.copilot, [])!;
    expect(session.prompts[0]).toContain("you now run on Copilot's runtime");
  });

  it("a conversation that starts on ARIA's own runtime, with none before it, is a plain one", async () => {
    const { engine, provider } = await start(dataDir(), PREVIEW, { nativeKinds: ["conductor"], fromEnvironment: true });
    expect(engine.getState().status.model).toBe("anthropic/fake-light");
    expect(notices(engine, "conductor_moved")).toEqual([]);
    provider.script({ text: "Hello." });
    await engine.sendMessage("Hi");
    await until(() => provider.requests.length === 1);
    expect(lastText(provider.requests[0]!)).not.toContain(FRESH);
  });
});
