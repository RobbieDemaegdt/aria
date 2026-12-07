/**
 * ARIA Preview's switch for ARIA's own runtime (D96), in the engine: the setting moves the kinds of session that runtime
 * runs (the Utility summaries, Draft a config, the Timekeeper's drafts, ARIA's conversation) at start and while ARIA runs, their models
 * follow them to the same model on the other runtime (or that runtime's default, and the section says so), stable ARIA
 * ignores it, and a development build's ARIA_NATIVE_RUNTIME wins over it. Offline: ARIA's own runtime has a scripted model.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NATIVE_RUNTIME_KINDS, type EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, NATIVE_KINDS, NativeRuntime, RoutingRuntime, ScriptedProvider, type AnthropicKeyStore, type SessionKind } from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";

const PREVIEW = "0.6.0-beta.2";
const STABLE = "0.6.0";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function dataDir(): string {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-native-setting-"));
  temps.push(base);
  return path.join(base, "data");
}

/** An engine of this version, routing between the scripted Copilot runtime and ARIA's own (Fake Light, as anthropic/fake-light). */
async function engineFor(dir: string, appVersion: string, options: { nativeKinds?: SessionKind[]; fromEnvironment?: boolean; anthropicKeyStore?: AnthropicKeyStore } = {}) {
  const copilot = new FakeRuntime();
  const native = new NativeRuntime({ providers: [new ScriptedProvider()], copilotModels: () => copilot.listModels() });
  const routing = new RoutingRuntime({ copilot, native, nativeKinds: options.nativeKinds ?? [] });
  const engine = new AriaEngine({
    dataDir: dir,
    runtime: routing,
    projectRoots: [],
    appVersion,
    ...(options.fromEnvironment ? { nativeRuntimeFromEnvironment: true } : {}),
    ...(options.anthropicKeyStore ? { anthropicKeyStore: options.anthropicKeyStore } : {}),
  });
  engines.push(engine);
  const events: EngineEvent[] = [];
  engine.onEvent((event) => events.push(event));
  await engine.start();
  return { engine, routing, events };
}

async function stop(engine: AriaEngine): Promise<void> {
  await engine.stop();
  engines.splice(engines.indexOf(engine), 1);
}

const where = (engine: AriaEngine) => Object.fromEntries(engine.nativeRuntimeState().kinds.map((k) => [k.kind, k.runtime]));

describe("ARIA Preview's switch for ARIA's own runtime (D96)", () => {
  it("lists the kinds ARIA's own runtime runs, no more and no fewer", () => {
    expect([...NATIVE_RUNTIME_KINDS]).toEqual([...NATIVE_KINDS]);
  });

  it("moves a kind at start, and not in stable ARIA, which ignores the setting", async () => {
    const dir = dataDir();
    const first = await engineFor(dir, PREVIEW);
    first.engine.setAttention({ nativeRuntimeKinds: ["utility", "utility"] });
    expect(first.engine.attentionSettings().nativeRuntimeKinds).toEqual(["utility"]);
    await stop(first.engine);

    // Started again: the setting applies before any session starts.
    const preview = await engineFor(dir, PREVIEW);
    expect(preview.routing.nameFor("utility")).toBe("native");
    expect(preview.engine.nativeRuntimeState()).toEqual({
      available: true,
      fromEnvironment: false,
      anthropicKey: false,
      // Fake Light: 10 and 50 AI credits on Copilot's runtime, $1 and $5 on ARIA's own.
      creditRate: { perUsd: 10, source: "copilot", copilot: 10 },
      kinds: [
        { kind: "utility", runtime: "native" },
        { kind: "drafter", runtime: "copilot" },
        { kind: "timekeeper", runtime: "copilot" },
        { kind: "conductor", runtime: "copilot" },
      ],
    });
    expect(preview.engine.getState().nativeRuntime).toEqual(preview.engine.nativeRuntimeState());
    expect(preview.events).toContainEqual({ type: "native_runtime", nativeRuntime: preview.engine.nativeRuntimeState() });
    await stop(preview.engine);

    // The same data in stable ARIA: everything stays on Copilot's runtime, and a change moves nothing.
    const stable = await engineFor(dir, STABLE);
    expect(stable.routing.nameFor("utility")).toBe("copilot");
    expect(stable.engine.nativeRuntimeState().available).toBe(false);
    stable.engine.setAttention({ nativeRuntimeKinds: ["utility", "drafter"] });
    expect(stable.routing.nameFor("drafter")).toBe("copilot");
    expect(stable.events.some((e) => e.type === "native_runtime")).toBe(false);
  });

  it("moves a kind while ARIA runs, and its model follows to the same model on the other runtime", async () => {
    const { engine, routing, events } = await engineFor(dataDir(), PREVIEW);
    engine.setUtilitySettings({ enabled: true, model: "fake-light", reasoningEffort: "high" });
    events.length = 0;

    engine.setAttention({ nativeRuntimeKinds: ["utility"] });
    expect(routing.nameFor("utility")).toBe("native");
    expect(engine.utilitySettings()).toEqual({ enabled: true, model: "anthropic/fake-light", reasoningEffort: "high" });
    // The pickers, the Utility model and the section hear of it.
    const models = events.find((e): e is Extract<EngineEvent, { type: "models" }> => e.type === "models");
    expect(models?.models.find((m) => m.id === "anthropic/fake-light")?.kinds).toEqual(["utility"]);
    expect(events).toContainEqual({ type: "utility", utility: engine.utilitySettings() });
    expect(events).toContainEqual({ type: "native_runtime", nativeRuntime: engine.nativeRuntimeState() });
    expect(where(engine)).toEqual({ utility: "native", drafter: "copilot", timekeeper: "copilot", conductor: "copilot" });

    // Back on Copilot's runtime, the model it was set to.
    engine.setAttention({ nativeRuntimeKinds: [] });
    expect(routing.nameFor("utility")).toBe("copilot");
    expect(engine.utilitySettings().model).toBe("fake-light");
  });

  it("uses the other runtime's default when it doesn't have the model, and says so", async () => {
    const { engine } = await engineFor(dataDir(), PREVIEW);
    engine.setUtilitySettings({ enabled: true, model: "fake-strong" });
    engine.setAttention({ nativeRuntimeKinds: ["utility"] });
    expect(engine.utilitySettings().model).toBe("anthropic/fake-light");
    expect(engine.nativeRuntimeState().kinds[0]).toEqual({
      kind: "utility",
      runtime: "native",
      note: "Its model, Fake Strong, isn't on ARIA's own runtime: it uses Fake Light (native) there until you pick another under Utility model.",
    });
    // What you picked stays: back on Copilot's runtime, it's Fake Strong again.
    engine.setAttention({ nativeRuntimeKinds: [] });
    expect(engine.utilitySettings().model).toBe("fake-strong");
    expect(engine.nativeRuntimeState().kinds[0]).toEqual({ kind: "utility", runtime: "copilot" });
  });

  it("moves the Timekeeper too: its model follows it, the pickers hear of it, and a model the other runtime lacks is said", async () => {
    const { engine, routing, events } = await engineFor(dataDir(), PREVIEW);
    engine.setTimekeeperSettings({ model: "fake-light", reasoningEffort: "high" });
    events.length = 0;

    engine.setAttention({ nativeRuntimeKinds: ["timekeeper"] });
    expect(routing.nameFor("timekeeper")).toBe("native");
    expect(engine.timekeeperSettings()).toMatchObject({ model: "anthropic/fake-light", reasoningEffort: "high" });
    expect(events).toContainEqual({ type: "timekeeper", timekeeper: engine.timekeeperSettings() });
    expect(engine.nativeRuntimeState().kinds.find((k) => k.kind === "timekeeper")).toEqual({ kind: "timekeeper", runtime: "native" });

    // Fake Strong isn't on ARIA's own runtime: the Timekeeper uses that runtime's default there, and the section says so.
    engine.setAttention({ nativeRuntimeKinds: [] });
    engine.setTimekeeperSettings({ model: "fake-strong" });
    engine.setAttention({ nativeRuntimeKinds: ["timekeeper"] });
    expect(engine.timekeeperSettings().model).toBe("anthropic/fake-light");
    expect(engine.nativeRuntimeState().kinds.find((k) => k.kind === "timekeeper")?.note).toBe(
      "Its model, Fake Strong, isn't on ARIA's own runtime: it uses Fake Light (native) there until you pick another for the Timekeeper.",
    );
    // Saving the work hours there (Customize sends the model it shows) keeps the model you picked.
    engine.setTimekeeperSettings({ ...engine.timekeeperSettings(), workStart: "08:00" });
    engine.setAttention({ nativeRuntimeKinds: [] });
    expect(engine.timekeeperSettings()).toMatchObject({ model: "fake-strong", workStart: "08:00" });
  });

  it("keeps the Utility model you picked when you save its other settings on the other runtime", async () => {
    const { engine } = await engineFor(dataDir(), PREVIEW);
    engine.setUtilitySettings({ enabled: true, model: "fake-strong" });
    engine.setAttention({ nativeRuntimeKinds: ["utility"] });
    engine.setUtilitySettings({ ...engine.utilitySettings(), enabled: false });
    engine.setAttention({ nativeRuntimeKinds: [] });
    expect(engine.utilitySettings()).toMatchObject({ enabled: false, model: "fake-strong" });
  });

  it("lets a development build's ARIA_NATIVE_RUNTIME win over the setting", async () => {
    const { engine, routing } = await engineFor(dataDir(), PREVIEW, { nativeKinds: ["drafter"], fromEnvironment: true });
    engine.setAttention({ nativeRuntimeKinds: ["utility"] });
    expect(where(engine)).toEqual({ utility: "copilot", drafter: "native", timekeeper: "copilot", conductor: "copilot" });
    expect(routing.nameFor("utility")).toBe("copilot");
    expect(engine.nativeRuntimeState()).toMatchObject({ available: true, fromEnvironment: true });
  });

  it("keeps the Anthropic API key you save, trimmed, says there is one, refuses what isn't a key, and removes it", async () => {
    let stored: string | null = null;
    const keychain: AnthropicKeyStore = { hasKey: () => stored !== null, getKey: () => stored ?? undefined, setKey: (key) => void (stored = key) };
    const { engine, events } = await engineFor(dataDir(), PREVIEW, { anthropicKeyStore: keychain });
    expect(engine.nativeRuntimeState().anthropicKey).toBe(false);
    events.length = 0;

    expect(engine.setAnthropicApiKey("  sk-ant-api03-abc  ").anthropicKey).toBe(true);
    expect(stored).toBe("sk-ant-api03-abc");
    expect(engine.getState().nativeRuntime?.anthropicKey).toBe(true);
    expect(events).toContainEqual({ type: "native_runtime", nativeRuntime: engine.nativeRuntimeState() });

    // A key is one word: a space or a line break inside isn't one, and the saved key stays.
    expect(() => engine.setAnthropicApiKey("sk-ant api03")).toThrow("That isn't an Anthropic API key: a key has no spaces or special characters.");
    expect(() => engine.setAnthropicApiKey("sk-ant\napi03")).toThrow(/isn't an Anthropic API key/);
    expect(stored).toBe("sk-ant-api03-abc");

    expect(engine.setAnthropicApiKey("   ").anthropicKey).toBe(false);
    expect(stored).toBeNull();
    expect(engine.setAnthropicApiKey("sk-ant-api03-def").anthropicKey).toBe(true);
    expect(engine.setAnthropicApiKey(null).anthropicKey).toBe(false);
    expect(stored).toBeNull();
  });

  it("has nowhere to keep a key without the keychain (stable ARIA)", async () => {
    const { engine } = await engineFor(dataDir(), STABLE);
    expect(engine.nativeRuntimeState().anthropicKey).toBe(false);
    expect(() => engine.setAnthropicApiKey("sk-ant-api03-abc")).toThrow("ARIA has nowhere to keep an Anthropic API key here.");
  });

  it("counts at the AI-credit rate you set, keeps it, prices its models at it, and goes back to Copilot's prices (D92)", async () => {
    const dir = dataDir();
    const fakeLight = (engine: AriaEngine) => engine.listModels().find((m) => m.id === "anthropic/fake-light");
    const first = await engineFor(dir, PREVIEW);
    expect(first.engine.nativeRuntimeState().creditRate).toEqual({ perUsd: 10, source: "copilot", copilot: 10 });
    expect(fakeLight(first.engine)).toMatchObject({ inputPrice: 10, outputPrice: 50 });
    first.events.length = 0;

    const state = await first.engine.setNativeCreditRate(25);
    expect(state.creditRate).toEqual({ perUsd: 25, source: "setting", copilot: 10 });
    expect(await first.routing.creditRate()).toEqual(state.creditRate);
    // The pickers get its models' prices at the new rate.
    expect(fakeLight(first.engine)).toMatchObject({ inputPrice: 25, outputPrice: 125 });
    expect(first.events).toContainEqual({ type: "models", models: first.engine.listModels() });
    expect(first.events).toContainEqual({ type: "native_runtime", nativeRuntime: state });
    expect(first.engine.getState().nativeRuntime?.creditRate).toEqual(state.creditRate);

    // Out of range: refused, and the rate stays.
    await expect(first.engine.setNativeCreditRate(0)).rejects.toThrow("An AI-credit rate is a number above 0, up to 100,000 credits per US dollar.");
    await expect(first.engine.setNativeCreditRate(100_001)).rejects.toThrow(/An AI-credit rate/);
    await expect(first.engine.setNativeCreditRate(Number.NaN)).rejects.toThrow(/An AI-credit rate/);
    expect(first.engine.nativeRuntimeState().creditRate.perUsd).toBe(25);
    await stop(first.engine);

    // Stable ARIA ignores it, and has no rate to set.
    const stable = await engineFor(dir, STABLE);
    expect(await stable.routing.creditRate()).toEqual({ perUsd: 10, source: "copilot", copilot: 10 });
    await expect(stable.engine.setNativeCreditRate(30)).rejects.toThrow("ARIA's own runtime isn't there to set a rate for.");
    await stop(stable.engine);

    // ARIA Preview again: it counts at the rate set, before any session starts, and empty goes back to Copilot's prices.
    const again = await engineFor(dir, PREVIEW);
    expect(again.engine.nativeRuntimeState().creditRate).toEqual({ perUsd: 25, source: "setting", copilot: 10 });
    expect(fakeLight(again.engine)).toMatchObject({ inputPrice: 25 });
    expect((await again.engine.setNativeCreditRate(null)).creditRate).toEqual({ perUsd: 10, source: "copilot", copilot: 10 });
    expect(fakeLight(again.engine)).toMatchObject({ inputPrice: 10 });
  });
});
