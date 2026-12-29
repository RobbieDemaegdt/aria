/**
 * Picking models ARIA may run on (runtime/models.ts). On 2026-12-02 a first start on the bundled Copilot runtime 1.0.98
 * seeded Quick with gemini-3.8-flash: the cheapest "lightweight" model by price and id, but only the runtime's built-in
 * catalog names it, the account's models.list doesn't, and Copilot refused every Quick task with "400 The requested
 * model is not available for integrator "copilot-sdk"". The catalog below is shaped like that day's list.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { conductorSettingsFrom, timekeeperSettingsFrom, utilitySettingsFrom } from "../src/conductor/model-settings.ts";
import { AriaEngine } from "../src/engine.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { byPrice, cheapestUsable, effortFor, isIntegratorRefusal } from "../src/runtime/models.ts";
import type { RuntimeModel } from "../src/runtime/types.ts";
import { profileModelProblem, Profiles, unavailableProfilesNotice } from "../src/tasks/profiles.ts";
import { Store } from "../src/store/store.ts";
import { commitFile, makeRepo, waitMs } from "./helpers.ts";

const REFUSED = "gemini-3.8-flash";
/** Copilot's words when a task runs on it, as the task saw them. */
const REFUSAL = 'Execution failed: 400 The requested model is not available for integrator "copilot-sdk"';

const catalog: RuntimeModel[] = [
  { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", category: "versatile", priceCategory: "low", inputPrice: 100, outputPrice: 500, efforts: ["low", "medium", "high", "xhigh", "max"], enabled: true },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", category: "versatile", priceCategory: "medium", inputPrice: 150, outputPrice: 750, efforts: ["low", "medium", "high"], enabled: true },
  { id: "gpt-6-luna", name: "GPT-6 Luna", category: "lightweight", priceCategory: "low", inputPrice: 10, outputPrice: 50, efforts: ["none", "low", "medium", "high", "xhigh", "max"], enabled: true },
  { id: "mai-code-2-flash", name: "MAI Code 2 Flash", category: "lightweight", priceCategory: "low", inputPrice: 10, outputPrice: 50, efforts: ["low", "medium", "high", "xhigh", "max"], enabled: true },
  { id: "mai-code-2", name: "MAI Code 2", category: "powerful", priceCategory: "low", inputPrice: 100, outputPrice: 500, efforts: ["low", "medium", "high"], enabled: true },
  { id: "gemini-4-argon", name: "Gemini 4 Argon", category: "powerful", priceCategory: "high", inputPrice: 400, outputPrice: 2000, efforts: ["low", "medium", "high"], enabled: true },
  // Only in the runtime's built-in catalog: copilot.ts lists it by name, as unavailable.
  { id: REFUSED, name: "Gemini 3.8 Flash", category: "lightweight", priceCategory: "low", inputPrice: 10, outputPrice: 50, efforts: ["low", "medium", "high"], enabled: false },
];
const refused = catalog.find((m) => m.id === REFUSED)!;

function profilesOn(models: RuntimeModel[]) {
  const db = new Store(":memory:");
  return new Profiles({ db: () => db, models: () => models });
}

describe("picking a model a task can run on", () => {
  it("passes over the cheapest lightweight model when Copilot refuses it", () => {
    // The trap: by price, then id, the refused model comes first.
    expect([...catalog].sort(byPrice).find((m) => m.category === "lightweight")?.id).toBe(REFUSED);
    expect(cheapestUsable(catalog, "lightweight")?.id).toBe("gpt-6-luna");
    expect(cheapestUsable(catalog, "versatile", "lightweight")?.id).toBe("gpt-6.1-terra");
    // No usable model in the category: the cheapest usable one of any kind, never the refused one.
    expect(cheapestUsable(catalog, "agentic")?.id).toBe("gpt-6-luna");
    expect(cheapestUsable([refused], "lightweight")).toBeUndefined();
  });

  it("seeds Default, Quick, Deep and CI fix only with models a task can run on, each with an effort a save accepts", () => {
    const profiles = profilesOn(catalog);
    expect(profiles.seedIfEmpty()).toBe(true);
    const list = profiles.list();
    expect(list.map((p) => [p.name, p.model, p.reasoningEffort])).toEqual([
      ["Default", "gpt-6.1-terra", "medium"],
      ["Quick", "gpt-6-luna", "low"],
      ["Deep", "mai-code-2", "high"],
      ["CI fix", "gpt-6.1-terra", "medium"],
    ]);
    // Each seeded profile saves again as it is: no model a save would refuse, no missing or foreign effort.
    for (const p of list) {
      expect(() => profiles.save({ id: p.id, name: p.name, model: p.model, reasoningEffort: p.reasoningEffort, mode: p.mode, budgetCredits: p.budgetCredits })).not.toThrow();
    }
    // Without an effort, gpt-6.1-terra refuses the save, as the runtime does.
    const everyday = list[0]!;
    expect(() => profiles.save({ id: everyday.id, name: everyday.name, model: everyday.model, mode: everyday.mode })).toThrow(/supports these effort levels/);
    // Nor can you save a profile on the refused model.
    expect(() => profiles.save({ name: "Gemini", model: REFUSED, reasoningEffort: "low", mode: "autopilot" })).toThrow(/isn't an available model/);
  });

  it("seeds nothing while the only models are ones a task can't run on", () => {
    const profiles = profilesOn([refused]);
    expect(profiles.seedIfEmpty()).toBe(false);
    expect(profiles.list()).toEqual([]);
  });

  it("seeds none for a model whose only effort is none, and no effort for one without an effort setting", () => {
    const odd: RuntimeModel[] = [
      { id: "only-none", name: "Only None", category: "lightweight", inputPrice: 5, outputPrice: 5, efforts: ["none"], enabled: true },
      { id: "no-effort", name: "No Effort", category: "versatile", inputPrice: 50, outputPrice: 50, efforts: [], enabled: true },
      { id: "big", name: "Big", category: "powerful", inputPrice: 500, outputPrice: 500, efforts: ["none", "low", "high", "max"], enabled: true },
    ];
    const profiles = profilesOn(odd);
    expect(profiles.seedIfEmpty()).toBe(true);
    expect(profiles.list().map((p) => [p.name, p.model, p.reasoningEffort])).toEqual([
      ["Default", "no-effort", undefined],
      ["Quick", "only-none", "none"],
      ["Deep", "big", "high"],
      ["CI fix", "no-effort", undefined],
    ]);

    expect(effortFor(odd[2]!, ["xhigh"], "high")).toBe("max");
    expect(effortFor(odd[2]!, ["xhigh"])).toBe("low");
    expect(effortFor(odd[2]!, ["xhigh", "high"])).toBe("high");
  });

  it("defaults the Conductor, the Timekeeper and the utility model to models a session can run on", () => {
    expect(conductorSettingsFrom(undefined, catalog, undefined)).toEqual({ model: "gpt-6.1-terra", reasoningEffort: "low" });
    expect(timekeeperSettingsFrom(undefined, catalog, undefined)).toMatchObject({ model: "gpt-6.1-terra", reasoningEffort: "medium" });
    expect(utilitySettingsFrom(undefined, catalog, undefined)).toEqual({ enabled: false, model: "gpt-6-luna", reasoningEffort: "low" });

    // A configured default or a stored choice of the refused model is passed over the same way.
    expect(conductorSettingsFrom(undefined, catalog, REFUSED).model).toBe("gpt-6.1-terra");
    expect(conductorSettingsFrom({ model: REFUSED, reasoningEffort: "low" }, catalog, undefined).model).toBe("gpt-6.1-terra");
    expect(timekeeperSettingsFrom({ model: REFUSED }, catalog, REFUSED).model).toBe("gpt-6.1-terra");
    expect(utilitySettingsFrom({ enabled: true, model: REFUSED, reasoningEffort: "low" }, catalog, REFUSED)).toEqual({ enabled: true, model: "gpt-6-luna", reasoningEffort: "low" });
  });
});

describe("a profile stored with a model a task can't run on", () => {
  it("says which profile, which model, and what to do", () => {
    expect(profileModelProblem({ name: "Quick", model: REFUSED }, catalog)).toBe(
      "Quick uses Gemini 3.8 Flash, which isn't available to ARIA. Pick another model for Quick in Customize › Models, or start the task with another profile.",
    );
    expect(profileModelProblem({ name: "Quick", model: "gpt-6-luna" }, catalog)).toBeUndefined();
    // Before the catalog is loaded there's nothing to check against.
    expect(profileModelProblem({ name: "Quick", model: REFUSED }, [])).toBeUndefined();

    expect(unavailableProfilesNotice([{ name: "Default", model: "gpt-6.1-terra" }, { name: "Quick", model: REFUSED }], catalog)).toBe(
      "Quick uses Gemini 3.8 Flash, which isn't available to ARIA, so Quick's tasks can't start. Pick another model for Quick in Customize › Models.",
    );
    expect(
      unavailableProfilesNotice(
        [
          { name: "Quick", model: REFUSED },
          { name: "Docs", model: REFUSED },
          { name: "Old", model: "gpt-4o" },
        ],
        catalog,
      ),
    ).toBe("Quick, Docs and Old use models that aren't available to ARIA (Gemini 3.8 Flash, gpt-4o), so their tasks can't start. Pick other models for them in Customize › Models.");
    expect(unavailableProfilesNotice([{ name: "Quick", model: "gpt-6-luna" }], catalog)).toBeUndefined();
    expect(unavailableProfilesNotice([{ name: "Quick", model: REFUSED }], [])).toBeUndefined();
  });

  it("knows Copilot's refusal when it sees it", () => {
    expect(isIntegratorRefusal(REFUSAL)).toBe(true);
    expect(isIntegratorRefusal(`Couldn't start: ${REFUSAL}`)).toBe(true);
    expect(isIntegratorRefusal("Execution failed: 429 Too Many Requests")).toBe(false);
  });
});

describe("the engine with a model Copilot refuses", () => {
  const temps: string[] = [];
  const engines: AriaEngine[] = [];
  afterEach(async () => {
    await Promise.all(engines.splice(0).map((e) => e.stop()));
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  function setup() {
    const base = mkdtempSync(path.join(os.tmpdir(), "aria-model-pick-"));
    temps.push(base);
    const projects = path.join(base, "GitHub");
    const repo = makeRepo(projects, "Moonrise");
    commitFile(repo, "README.md", "# Moonrise\n", "Initial commit");
    const runtime = new FakeRuntime();
    runtime.models = catalog.map((m) => ({ ...m }));
    const make = () => {
      const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime, projectRoots: [projects], resumeSettleMs: 10, worktreeRoot: path.join(base, "wt"), taskSettleMs: 20 });
      engines.push(engine);
      return engine;
    };
    return { runtime, make };
  }

  async function until(check: () => boolean, ms = 5000): Promise<void> {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  const repoId = (engine: AriaEngine) => engine.getState().projects[0]!.id;
  const taskOf = (engine: AriaEngine, id: string) => engine.getState().tasks.find((t) => t.id === id);
  const profileNotices = (engine: AriaEngine) => engine.getState().timeline.filter((i) => i.kind === "notice" && i.cause === "profile_model_unavailable");

  it("tells an install whose Quick was seeded with it so at startup, and doesn't start Quick's tasks", async () => {
    const { runtime, make } = setup();
    // ARIA before the fix listed the built-in catalog's model as available, and seeded Quick with it.
    runtime.models = catalog.map((m) => (m.id === REFUSED ? { ...m, enabled: true } : { ...m }));
    const before = make();
    await before.start();
    expect(before.getState().profiles.find((p) => p.name === "Quick")?.model).toBe(REFUSED);
    await before.stop();

    runtime.models = catalog.map((m) => ({ ...m }));
    const after = make();
    await after.start();
    expect(profileNotices(after)).toEqual([
      expect.objectContaining({
        level: "warning",
        message: "Quick uses Gemini 3.8 Flash, which isn't available to ARIA, so Quick's tasks can't start. Pick another model for Quick in Customize › Models.",
      }),
    ]);
    const quick = after.getState().profiles.find((p) => p.name === "Quick")!;
    await expect(after.startTask({ repoId: repoId(after), brief: "Fix a typo in the README", profileId: quick.id })).rejects.toThrow(
      "Quick uses Gemini 3.8 Flash, which isn't available to ARIA. Pick another model for Quick in Customize › Models, or start the task with another profile.",
    );
    expect(after.getState().tasks).toEqual([]);
    // Your profile is left as you have it: you pick its new model.
    expect(after.getState().profiles.find((p) => p.name === "Quick")?.model).toBe(REFUSED);
  });

  it("starts one session on a model and effort you picked, over the profile's, which stays as it is (D106)", async () => {
    const { runtime, make } = setup();
    const engine = make();
    await engine.start();
    // Quick on a model that isn't available: another one can still run its tasks.
    const quick = engine.getState().profiles.find((p) => p.name === "Quick")!;
    await engine.saveProfile({ id: quick.id, name: "Quick", model: "gpt-6-luna", reasoningEffort: "low", mode: "autopilot", budgetCredits: 7 });
    runtime.models = catalog.map((m) => (m.id === "gpt-6-luna" ? { ...m, enabled: false } : { ...m }));
    await engine.stop();
    const after = make();
    await after.start();
    const start = (over: Partial<Parameters<AriaEngine["startTask"]>[0]>) => after.startTask({ repoId: repoId(after), brief: "Fix a typo in the README", profileId: quick.id, ...over });
    await expect(start({})).rejects.toThrow(/isn't available to ARIA/);

    const task = await start({ model: "mai-code-2", reasoningEffort: "high" });
    expect(task).toMatchObject({ profileName: "Quick", model: "mai-code-2", reasoningEffort: "high", budgetCredits: 7, profileNote: "You picked MAI Code 2 · high for this session." });
    await until(() => runtime.workers.has(`aria-task-${task.id}`));
    expect(runtime.workers.get(`aria-task-${task.id}`)?.config).toMatchObject({ model: "mai-code-2", reasoningEffort: "high" });
    expect(after.getState().profiles.find((p) => p.name === "Quick")).toMatchObject({ model: "gpt-6-luna", reasoningEffort: "low" });

    // Checked as a running session's switch is.
    await expect(start({ model: REFUSED, reasoningEffort: "low" })).rejects.toThrow(/isn't an available model/);
    await expect(start({ model: "mai-code-2", reasoningEffort: "max" })).rejects.toThrow("MAI Code 2 supports these effort levels: low, medium, high.");
    // What the profile has anyway isn't noted as a pick.
    const usual = after.getState().profiles.find((p) => p.isDefault)!;
    const plain = await start({ profileId: usual.id, model: usual.model, reasoningEffort: usual.reasoningEffort });
    expect(plain.profileNote).toBeUndefined();
    // Only another effort, on the profile's own model.
    expect(await start({ profileId: usual.id, reasoningEffort: "xhigh" })).toMatchObject({ model: usual.model, reasoningEffort: "xhigh" });
  });

  it("says nothing at startup when every profile's model is available", async () => {
    const { make } = setup();
    const engine = make();
    await engine.start();
    expect(engine.getState().profiles.find((p) => p.name === "Quick")?.model).toBe("gpt-6-luna");
    expect(profileNotices(engine)).toEqual([]);
  });

  it("fails a task Copilot refuses the model for with what to do, not the bare 400", async () => {
    const { runtime, make } = setup();
    runtime.workerScripts.push({ steps: [{ error: REFUSAL }] });
    const engine = make();
    await engine.start();
    const started = await engine.startTask({ repoId: repoId(engine), brief: "Fix a typo in the README" });
    await until(() => taskOf(engine, started.id)?.state === "failed");
    expect(taskOf(engine, started.id)?.error).toBe(
      "Copilot doesn't let ARIA use GPT-6.1 Terra. Switch this task to another model in its session view and retry it, or pick another model for Default in Customize › Models.",
    );
  });
});
