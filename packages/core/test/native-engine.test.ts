/**
 * Phase 1 of the standalone harness plan, end to end in the engine: with the Utility summaries on ARIA's own runtime
 * (`ARIA_NATIVE_RUNTIME=utility`), the morning brief is written by the native loop, what it cost shows in the daily
 * budget, and each model pick offers only its runtime's models. Offline: the native runtime runs a scripted model.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, BUILTIN_MORNING_BRIEF_ID, ManualClock, NativeRuntime, RoutingRuntime, ScriptedProvider } from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { acmeTracker } from "./helpers/acme.ts";
import { commitFile, makeRepo } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function setup() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-native-engine-"));
  temps.push(base);
  const projects = path.join(base, "GitHub");
  commitFile(makeRepo(projects, "Moonrise"), "README.md", "# Moonrise\n", "Initial commit");
  const copilot = new FakeRuntime();
  const provider = new ScriptedProvider();
  // Copilot's fake-light costs 10/50 AI credits per million tokens, the native one $1/$5: 10 AI credits per dollar.
  const native = new NativeRuntime({ providers: [provider], copilotModels: () => copilot.listModels() });
  const engine = new AriaEngine({
    dataDir: path.join(base, "data"),
    runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["utility"] }),
    projectRoots: [projects],
    worktreeRoot: path.join(base, "wt"),
    resumeSettleMs: 10,
    taskSettleMs: 20,
    autopilotGraceMs: 150,
    // Friday 2026-10-23, 03:00: before the morning brief's first-open run.
    attentionClock: new ManualClock(new Date(2026, 9, 23, 3, 0, 0, 0).getTime()),
    tracker: acmeTracker,
  });
  engines.push(engine);
  return { engine, copilot, provider };
}

const briefs = (engine: AriaEngine) =>
  engine.getState().timeline.filter((i): i is Extract<CardItem, { cardType: "morning_brief" }> => i.kind === "card" && i.cardType === "morning_brief");

describe("the Utility summaries on ARIA's own runtime (Phase 1)", () => {
  it("picks the Utility model from the native runtime's models, and every other slot from Copilot's", async () => {
    const { engine } = setup();
    await engine.start();
    expect(engine.utilitySettings()).toMatchObject({ model: "anthropic/fake-light", reasoningEffort: "low" });
    expect(engine.conductorSettings().model).not.toMatch(/^anthropic\//);
    expect(engine.timekeeperSettings().model).not.toMatch(/^anthropic\//);
    expect(() => engine.setUtilitySettings({ model: "fake-light" })).toThrow("fake-light isn't an available model.");
    await expect(engine.setConductorModel({ model: "anthropic/fake-light" })).rejects.toThrow("isn't an available model");
    // The pickers get the same split.
    const models = engine.listModels();
    expect(models.find((m) => m.id === "anthropic/fake-light")?.kinds).toEqual(["utility"]);
    expect(models.find((m) => m.id === "fake-light")?.kinds).not.toContain("utility");
    expect(models.find((m) => m.id === "fake-light")?.kinds).toContain("conductor");
  });

  it("writes the morning brief on the native loop, and counts what it cost in the daily budget", async () => {
    const { engine, copilot, provider } = setup();
    await engine.start();
    engine.setUtilitySettings({ enabled: true });
    provider.script({ text: "Good morning: a quiet Friday.", costUsd: 0.05 });
    expect(engine.dailyBudgetState().usedCredits).toBe(0);

    expect((await engine.runRoutine(BUILTIN_MORNING_BRIEF_ID)).lastStatus).toBe("ok");
    expect(briefs(engine)[0]!.payload).toMatchObject({ aiSummary: "Good morning: a quiet Friday.", aiModel: "anthropic/fake-light" });
    expect(provider.requests).toHaveLength(1);
    expect(copilot.utilityCalls).toHaveLength(0);
    // $0.05 at 10 AI credits per dollar.
    expect(engine.dailyBudgetState().usedCredits).toBe(0.5);
  });
});
