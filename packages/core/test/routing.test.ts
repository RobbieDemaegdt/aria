/**
 * The routing runtime (docs/standalone-harness-plan.md, Phase 0; D92): which runtime each kind of session goes to, that
 * a session stays where it started, and that a model can't run on the other runtime's sessions. Two scripted runtimes
 * stand in for Copilot's and ARIA's own.
 */
import { describe, expect, it } from "vitest";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { modelRuntime, nativeSwitch, RoutingRuntime, sameModelOn, SESSION_KINDS, type SessionKind } from "../src/runtime/routing.ts";
import type { AgentRuntime, ConductorConfig, WorkerConfig, WorkerSandbox } from "../src/runtime/types.ts";

const NATIVE_MODEL = "anthropic/claude-test";

function runtimes(nativeKinds: SessionKind[] = []) {
  const copilot = new FakeRuntime();
  const native = new FakeRuntime();
  native.models = [{ id: NATIVE_MODEL, name: "Claude (test)", efforts: ["low", "high"], enabled: true }];
  const routing = new RoutingRuntime({ copilot, native, nativeKinds });
  return { copilot, native, routing };
}

const conductor = (sessionId: string, model = "fake-light"): ConductorConfig => ({
  sessionId,
  name: "ARIA",
  model,
  workingDirectory: "C:\\projects",
  systemPrompt: "You are ARIA.",
  tools: [],
  availableTools: [],
  disabledMcpServers: [],
  policy: { decide: () => ({ approve: true }) },
  onEvent: () => {},
});

const worker = (sessionId: string, extra: Partial<WorkerConfig> = {}): WorkerConfig => ({
  sessionId,
  name: "ARIA · Task",
  model: "fake-light",
  mode: "interactive",
  workingDirectory: "C:\\wt\\repo\\task",
  availableTools: [],
  disabledMcpServers: [],
  policy: { decide: () => ({ approve: true }) },
  onQuestion: async () => ({ answer: "", wasFreeform: true }),
  onPlan: async () => ({ approved: true }),
  onEvent: () => {},
  ...extra,
});

const sandbox: WorkerSandbox = { readwrite: [], readonly: [], allowedHosts: [], blockedHosts: [], shell: "powershell", initScript: "", processFlags: [] };

describe("models say their runtime", () => {
  it("runs a model with a native provider's prefix on ARIA's own runtime, and any other on Copilot's", () => {
    for (const id of ["anthropic/claude-x", "openai/gpt-x", "ollama/qwen3:8b", "ollama/hf.co/org/model", "copilot/gpt-x"]) expect(modelRuntime(id)).toBe("native");
    for (const id of ["gpt-6.1-terra", "claude-haiku-5.5", "fake-light", "someone/model", "/anthropic", "anthropic"]) expect(modelRuntime(id)).toBe("copilot");
  });

  it("finds the same model on the other runtime, for a session that borrows another's", () => {
    const models = [{ id: "claude-sonnet-5.5" }, { id: "gpt-6.1-terra" }, { id: "anthropic/claude-sonnet-5-5" }, { id: "anthropic/claude-haiku-5-5" }];
    expect(sameModelOn("claude-sonnet-5.5", "native", models)).toBe("anthropic/claude-sonnet-5-5");
    expect(sameModelOn("anthropic/claude-sonnet-5-5", "copilot", models)).toBe("claude-sonnet-5.5");
    expect(sameModelOn("claude-sonnet-5.5", "copilot", models)).toBe("claude-sonnet-5.5");
    expect(sameModelOn("gpt-6.1-terra", "native", models)).toBeUndefined();
    expect(sameModelOn("anthropic/claude-haiku-5-5", "copilot", models)).toBeUndefined();
    // Only a dot and a dash differ: a name as long as another is still another model.
    expect(sameModelOn("gpt-6.1-terra", "native", [{ id: "anthropic/claude-opus-6" }])).toBeUndefined();
    expect(sameModelOn("anthropic/claude-opus-6", "copilot", [{ id: "gpt-6.1-terra" }])).toBeUndefined();
  });
});

describe("the switch (ARIA_NATIVE_RUNTIME)", () => {
  it("reads the kinds it moves, and warns about a name it doesn't know", () => {
    expect(nativeSwitch(" Utility, conductor,utility ,", SESSION_KINDS)).toEqual({ kinds: ["utility", "conductor"], warnings: [] });
    const odd = nativeSwitch("utility,summaries", SESSION_KINDS);
    expect(odd.kinds).toEqual(["utility"]);
    expect(odd.warnings).toEqual([expect.stringContaining("summaries, which isn't a kind of session")]);
    expect(nativeSwitch(undefined, SESSION_KINDS)).toEqual({ kinds: [], warnings: [] });
  });

  it("moves only the kinds the native runtime runs so far, and says which stay on Copilot's", () => {
    const some = nativeSwitch("utility,conductor", ["utility"]);
    expect(some.kinds).toEqual(["utility"]);
    expect(some.warnings).toEqual([expect.stringMatching(/moves conductor .* can't run it yet \(it runs utility so far\): it stays on Copilot's/)]);
    expect(nativeSwitch("utility", [])).toEqual({ kinds: [], warnings: [expect.stringContaining("it runs none yet")] });
    expect(nativeSwitch("", [])).toEqual({ kinds: [], warnings: [] });
    expect(() => new RoutingRuntime({ copilot: new FakeRuntime(), nativeKinds: ["utility"] })).toThrow(/No native runtime/);
  });
});

describe("RoutingRuntime with only Copilot's runtime (Phase 0: ARIA as today)", () => {
  it("sends every kind of session to Copilot's runtime", async () => {
    const copilot = new FakeRuntime();
    const routing = new RoutingRuntime({ copilot });
    for (const kind of SESSION_KINDS) expect(routing.nameFor(kind)).toBe("copilot");
    await routing.start({ tempDir: "C:\\tmp" });
    expect(copilot.startOptions).toEqual({ tempDir: "C:\\tmp" });
    expect(await routing.isAlive()).toBe(true);
    expect(await routing.listModels()).toEqual(copilot.models);
    const handle = await routing.openConductor(conductor("aria-conductor"));
    expect(copilot.sessions.has("aria-conductor")).toBe(true);
    expect(await routing.sessionExists("aria-conductor")).toBe(true);
    await handle.setModel("fake-strong", "high");
    expect(copilot.sessions.get("aria-conductor")!.model).toBe("fake-strong");
    expect(await routing.runUtilitySummary!({ sessionId: "aria-integrations-u", model: "fake-light", systemPrompt: "", prompt: "Facts", disabledMcpServers: [] })).toMatchObject({ ok: true });
    expect(copilot.utilityCalls).toHaveLength(1);
    await routing.deleteSession("aria-conductor");
    expect(copilot.deletedSessions).toContain("aria-conductor");
    await routing.stop();
    expect(await routing.isAlive()).toBe(false);
  });

  it("has the optional methods Copilot's runtime has, and no others", () => {
    const routing = new RoutingRuntime({ copilot: new FakeRuntime() });
    for (const name of ["callMcpToolDirect", "testMcpServerDirect", "runUtilitySummary", "runTrackerDrafter", "runTaskPlanner", "readCliMcpConfig", "installPlugin", "runtimeFallback"] as const) {
      expect(typeof routing[name]).toBe("function");
    }
    // A runtime without them (Copilot's has no callMcpToolDirect: an approved write then starts a session).
    const bare: AgentRuntime = Object.assign(new FakeRuntime(), { callMcpToolDirect: undefined, testMcpServerDirect: undefined, runUtilitySummary: undefined, runTaskPlanner: undefined, installPlugin: undefined });
    const plain = new RoutingRuntime({ copilot: bare });
    expect(plain.callMcpToolDirect).toBeUndefined();
    expect(plain.testMcpServerDirect).toBeUndefined();
    expect(plain.runUtilitySummary).toBeUndefined();
    expect(plain.runTaskPlanner).toBeUndefined();
    expect(plain.installPlugin).toBeUndefined();
  });

  it("looks a method up when it's called, so one replaced later is the one that runs", async () => {
    const copilot = new FakeRuntime();
    const routing = new RoutingRuntime({ copilot });
    let delayed = 0;
    const open = copilot.openConductor.bind(copilot);
    copilot.openConductor = async (config) => {
      delayed++;
      return open(config);
    };
    await routing.openConductor(conductor("aria-conductor"));
    expect(delayed).toBe(1);
  });

  it("refuses a native model for a Copilot session, also on a switch", async () => {
    const copilot = new FakeRuntime();
    const routing = new RoutingRuntime({ copilot });
    await expect(routing.openConductor(conductor("aria-conductor", NATIVE_MODEL))).rejects.toThrow(/model of ARIA's own runtime, but this session runs on Copilot's/);
    expect(copilot.conductorOpens).toBe(0);
    const handle = await routing.openConductor(conductor("aria-conductor"));
    await expect(handle.setModel(NATIVE_MODEL)).rejects.toThrow(/runs on Copilot's/);
    expect(copilot.sessions.get("aria-conductor")!.model).toBe("fake-light");
    const task = await routing.openWorker(worker("aria-task-1"));
    await expect(task.setModel(NATIVE_MODEL)).rejects.toThrow(/runs on Copilot's/);
    // The worker's own optional methods are still there.
    expect(typeof task.setMode).toBe("function");
    expect(await routing.runUtilitySummary!({ sessionId: "u", model: NATIVE_MODEL, systemPrompt: "", prompt: "", disabledMcpServers: [] })).toEqual({ ok: false, error: expect.stringContaining("runs on Copilot's") });
    expect(copilot.utilityCalls).toHaveLength(0);
  });
});

describe("RoutingRuntime with a native runtime", () => {
  it("starts a new session of a moved kind on the native runtime, and every other on Copilot's", async () => {
    const { copilot, native, routing } = runtimes(["conductor", "utility"]);
    await routing.start();
    expect(await routing.listModels()).toEqual([...copilot.models, ...native.models]);
    await routing.openConductor(conductor("aria-conductor-2", NATIVE_MODEL));
    expect(native.sessions.has("aria-conductor-2")).toBe(true);
    expect(copilot.sessions.size).toBe(0);
    await routing.runUtilitySummary!({ sessionId: "u", model: NATIVE_MODEL, systemPrompt: "", prompt: "Facts", disabledMcpServers: [] });
    expect(native.utilityCalls).toHaveLength(1);
    await routing.openWorker(worker("aria-task-1"));
    expect(copilot.workers.has("aria-task-1")).toBe(true);
    // Its model must be the native runtime's.
    await expect(routing.openConductor(conductor("aria-conductor-3"))).rejects.toThrow(/is a Copilot model, but this session runs on ARIA's own runtime/);
  });

  it("resumes a session on the runtime that started it, whatever the switch says now", async () => {
    // Started on Copilot's before the Conductor moved.
    const { copilot, native, routing } = runtimes(["conductor", "worker"]);
    await new RoutingRuntime({ copilot }).openConductor(conductor("aria-conductor"));
    const resumed = await routing.openConductor(conductor("aria-conductor"));
    expect(resumed.resumed).toBe(true);
    expect(native.conductorOpens).toBe(0);
    await expect(resumed.setModel(NATIVE_MODEL)).rejects.toThrow(/runs on Copilot's/);

    // Started on the native runtime, then the switch moved workers back.
    await routing.openWorker(worker("aria-task-2", { model: NATIVE_MODEL }));
    expect(native.workers.has("aria-task-2")).toBe(true);
    const back = new RoutingRuntime({ copilot, native });
    const task = await back.openWorker(worker("aria-task-2", { model: NATIVE_MODEL }));
    expect(task.resumed).toBe(true);
    expect(copilot.workers.has("aria-task-2")).toBe(false);
    expect(await back.sessionExists("aria-task-2")).toBe(true);
    await back.deleteSession("aria-task-2");
    expect(native.deletedSessions).toEqual(["aria-task-2"]);
    expect(copilot.deletedSessions).toEqual([]);
    expect(await back.sessionExists("aria-task-2")).toBe(false);
  });

  it("keeps a task in the sandbox, in the cloud or shared to GitHub on Copilot's runtime (D92)", async () => {
    const { copilot, native, routing } = runtimes(["worker"]);
    await routing.openWorker(worker("aria-task-sandboxed", { sandbox }));
    await routing.openWorker(worker("aria-cloud-1", { cloud: { repository: { owner: "me", name: "repo" } }, workingDirectory: undefined }));
    await routing.openWorker(worker("aria-task-remote", { remote: true }));
    expect([...copilot.workers.keys()]).toEqual(["aria-task-sandboxed", "aria-cloud-1", "aria-task-remote"]);
    await routing.openWorker(worker("aria-task-plain", { model: NATIVE_MODEL }));
    expect([...native.workers.keys()]).toEqual(["aria-task-plain"]);
    // The sandbox there is is Copilot's.
    copilot.sandboxSupported = false;
    expect(await routing.sandboxSupport()).toEqual({ supported: false, reason: expect.any(String) });
  });

  it("starts, checks and stops both, and stops the other when one fails to stop", async () => {
    const { copilot, native, routing } = runtimes();
    await routing.start();
    expect(copilot.started && native.started).toBe(true);
    native.started = false;
    expect(await routing.isAlive()).toBe(false);
    native.started = true;
    copilot.stop = async () => {
      throw new Error("fake: stuck");
    };
    await expect(routing.stop()).rejects.toThrow("fake: stuck");
    expect(native.started).toBe(false);
  });
});

describe("a draft the engine keeps on Copilot's runtime (Phase 2)", () => {
  it("sends a draft to Copilot's runtime when the engine says so, and every other one where the switch moves drafters", async () => {
    const { copilot, native, routing } = runtimes(["drafter"]);
    const draft = { sessionId: "aria-integrations-d", systemPrompt: "", prompt: "Draft", tools: [], availableTools: [], disabledMcpServers: [], policy: { decide: () => ({ approve: true as const }) } };
    // A server ARIA can't reach itself: Copilot's runtime, with a Copilot model.
    expect(await routing.runTrackerDrafter!({ ...draft, model: "fake-strong", runtime: "copilot" })).toMatchObject({ ok: true });
    expect(copilot.drafterCalls).toHaveLength(1);
    expect(await routing.runTrackerDrafter!({ ...draft, model: NATIVE_MODEL, runtime: "copilot" })).toEqual({ ok: false, error: expect.stringContaining("runs on Copilot's") });
    // Otherwise where the switch says, and no request moves one there that the switch doesn't.
    expect(await routing.runTrackerDrafter!({ ...draft, model: NATIVE_MODEL })).toMatchObject({ ok: true });
    expect(native.drafterCalls).toHaveLength(1);
    const { routing: allCopilot } = runtimes([]);
    expect(await allCopilot.runTrackerDrafter!({ ...draft, model: NATIVE_MODEL, runtime: "native" })).toEqual({ ok: false, error: expect.stringContaining("runs on Copilot's") });
  });

  it("does the same for a Timekeeper run, and moves the Timekeeper with the switch", async () => {
    const { copilot, native, routing } = runtimes(["timekeeper"]);
    const run = { sessionId: "aria-integrations-t", systemPrompt: "", prompt: "Timesheet", tools: [], availableTools: [], disabledMcpServers: [], policy: { decide: () => ({ approve: true as const }) } };
    // Work IQ that ARIA can't reach itself: Copilot's runtime, with a Copilot model.
    expect(await routing.runTimekeeper({ ...run, model: "fake-strong", runtime: "copilot" })).toMatchObject({ ok: true });
    expect(copilot.timekeeperCalls).toHaveLength(1);
    expect(await routing.runTimekeeper({ ...run, model: NATIVE_MODEL })).toMatchObject({ ok: true });
    expect(native.timekeeperCalls).toHaveLength(1);
    routing.setNativeKinds([]);
    expect(await routing.runTimekeeper({ ...run, model: NATIVE_MODEL, runtime: "native" })).toEqual({ ok: false, error: expect.stringContaining("runs on Copilot's") });
    expect(await routing.runTimekeeper({ ...run, model: "fake-strong" })).toMatchObject({ ok: true });
    expect(copilot.timekeeperCalls).toHaveLength(2);
  });
});

describe("a plan for a tracker task (D101)", () => {
  it("is written on Copilot's runtime whatever the switch says, as its file readers are", async () => {
    const { copilot, native, routing } = runtimes(["utility", "drafter", "timekeeper", "conductor"]);
    const plan = (model: string) => routing.runTaskPlanner!({ sessionId: "aria-plan", model, systemPrompt: "Plan.", prompt: "Plan it.", tools: [], availableTools: [], disabledMcpServers: [], policy: { decide: () => ({ approve: true }) } });
    await plan("fake-light");
    expect(copilot.plannerCalls).toHaveLength(1);
    expect(native.plannerCalls).toHaveLength(0);
    expect(await plan(NATIVE_MODEL)).toMatchObject({ ok: false, error: expect.stringContaining("Copilot") });
    expect(copilot.plannerCalls).toHaveLength(1);
  });
});

describe("moving kinds of session while ARIA runs (ARIA Preview's switch, D96)", () => {
  const summary = (model: string) => ({ sessionId: "aria-integrations-u", model, systemPrompt: "", prompt: "Facts", disabledMcpServers: [] });
  const draft = (model: string) => ({ sessionId: "aria-integrations-d", systemPrompt: "", prompt: "Draft", tools: [], availableTools: [], disabledMcpServers: [], policy: { decide: () => ({ approve: true as const }) }, model });

  it("sends the next summary and draft where the switch says now, with no new routing", async () => {
    const { copilot, native, routing } = runtimes();
    expect(routing.hasNative()).toBe(true);
    expect(await routing.runUtilitySummary!(summary("fake-light"))).toMatchObject({ ok: true });
    expect(copilot.utilityCalls).toHaveLength(1);

    routing.setNativeKinds(["utility", "drafter"]);
    expect(routing.nameFor("utility")).toBe("native");
    expect(await routing.runUtilitySummary!(summary(NATIVE_MODEL))).toMatchObject({ ok: true });
    expect(native.utilityCalls).toHaveLength(1);
    expect(await routing.runTrackerDrafter!(draft(NATIVE_MODEL))).toMatchObject({ ok: true });
    expect(native.drafterCalls).toHaveLength(1);
    // A Copilot model now goes nowhere: the summaries run on ARIA's own runtime.
    expect(await routing.runUtilitySummary!(summary("fake-light"))).toEqual({ ok: false, error: expect.stringContaining("runs on ARIA's own runtime") });

    routing.setNativeKinds([]);
    expect(await routing.runUtilitySummary!(summary("fake-light"))).toMatchObject({ ok: true });
    expect(await routing.runTrackerDrafter!(draft("fake-strong"))).toMatchObject({ ok: true });
    expect(copilot.utilityCalls).toHaveLength(2);
    expect(copilot.drafterCalls).toHaveLength(1);
  });

  it("keeps a session that's running on the runtime it started on", async () => {
    const { copilot, native, routing } = runtimes();
    const running = await routing.openConductor(conductor("aria-conductor"));
    routing.setNativeKinds(["conductor"]);
    // The running one resumes where it started; a new one starts on ARIA's own runtime.
    const resumed = await routing.openConductor(conductor("aria-conductor"));
    expect(resumed.resumed).toBe(true);
    expect(native.conductorOpens).toBe(0);
    await expect(running.setModel(NATIVE_MODEL)).rejects.toThrow(/runs on Copilot's/);
    await routing.openConductor(conductor("aria-conductor-2", NATIVE_MODEL));
    expect(native.conductorOpens).toBe(1);
    expect(copilot.conductorOpens).toBe(2);
  });

  it("passes on an approved call that has no model, as a background poll does before one is picked", async () => {
    const { copilot, routing } = runtimes();
    const call = { sessionId: "aria-action-1", server: "Acme", tool: "fetch", wireName: "Acme-fetch", disabledMcpServers: [], approvedArgs: {} };
    expect(await routing.runMcpAction(call)).toMatchObject({ ok: true });
    expect(copilot.actionCalls).toMatchObject([{ wireName: "Acme-fetch", model: "none" }]);
  });

  it("moves nothing without a native runtime, and leaves an approved write and a server's test where they were", () => {
    const alone = new RoutingRuntime({ copilot: new FakeRuntime() });
    expect(alone.hasNative()).toBe(false);
    expect(() => alone.setNativeKinds(["utility"])).toThrow("No native runtime to run utility on.");
    alone.setNativeKinds([]);

    const { routing } = runtimes(["action"]);
    expect(() => routing.setNativeKinds(["utility"])).toThrow("action can't move to another runtime while ARIA runs.");
    expect(() => routing.setNativeKinds(["action", "helper"])).toThrow("helper can't move to another runtime while ARIA runs.");
    routing.setNativeKinds(["action", "utility"]);
    expect(routing.nameFor("utility")).toBe("native");
  });
});
