/**
 * ARIA Preview's switch for ARIA's own runtime (D96), in the engine: the setting moves the kinds of session that runtime
 * runs (the Utility summaries, Draft a config) at start and while ARIA runs, their models follow them to the same model on
 * the other runtime (or that runtime's default, and the section says so), stable ARIA ignores it, and a development
 * build's ARIA_NATIVE_RUNTIME wins over it. Offline: ARIA's own runtime has a scripted model.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NATIVE_RUNTIME_KINDS, type EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, NATIVE_KINDS, NativeRuntime, RoutingRuntime, ScriptedProvider, type SessionKind } from "../src/index.ts";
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
async function engineFor(dir: string, appVersion: string, options: { nativeKinds?: SessionKind[]; fromEnvironment?: boolean } = {}) {
  const copilot = new FakeRuntime();
  const native = new NativeRuntime({ providers: [new ScriptedProvider()], copilotModels: () => copilot.listModels() });
  const routing = new RoutingRuntime({ copilot, native, nativeKinds: options.nativeKinds ?? [] });
  const engine = new AriaEngine({
    dataDir: dir,
    runtime: routing,
    projectRoots: [],
    appVersion,
    ...(options.fromEnvironment ? { nativeRuntimeFromEnvironment: true } : {}),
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
      kinds: [
        { kind: "utility", runtime: "native" },
        { kind: "drafter", runtime: "copilot" },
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
    expect(where(engine)).toEqual({ utility: "native", drafter: "copilot" });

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

  it("lets a development build's ARIA_NATIVE_RUNTIME win over the setting", async () => {
    const { engine, routing } = await engineFor(dataDir(), PREVIEW, { nativeKinds: ["drafter"], fromEnvironment: true });
    engine.setAttention({ nativeRuntimeKinds: ["utility"] });
    expect(where(engine)).toEqual({ utility: "copilot", drafter: "native" });
    expect(routing.nameFor("utility")).toBe("copilot");
    expect(engine.nativeRuntimeState()).toMatchObject({ available: true, fromEnvironment: true });
  });
});
