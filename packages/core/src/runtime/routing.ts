/**
 * The routing runtime (docs/standalone-harness-plan.md, Phase 0; D92): the one AgentRuntime the rest of ARIA talks to.
 * It sends each kind of session to Copilot's runtime or to ARIA's own (native) one. Every kind goes to Copilot unless
 * the switch moves it, and without a native runtime nothing can move: then it does exactly what Copilot's does alone.
 *
 * A session stays on the runtime that started it. Each runtime answers for its own sessions (`sessionExists`), so a
 * stored id (the Conductor's, a task's, a helper's) resumes where it was created, whatever the switch says now, and
 * ARIA's store needs no record of its own. Only a new session goes where the switch sends its kind. The switch can move
 * while ARIA runs (`setNativeKinds`, D96): each new session asks it then.
 */
import type { NativeCreditRate } from "@aria/protocol";
import type { NativeSessionStore } from "./native/sessions.ts";
import type {
  AgentRuntime,
  ConductorConfig,
  ConductorHandle,
  McpActionOutcome,
  McpActionRequest,
  RuntimeModel,
  RuntimeStart,
  SignInStart,
  TaskPlannerSessionRequest,
  TimekeeperSessionRequest,
  TimekeeperSessionResult,
  ToolInventory,
  TrackerDrafterSessionRequest,
  UtilitySummaryRequest,
  UtilitySummaryResult,
  WorkerConfig,
  WorkerHandle,
} from "./types.ts";

export type RuntimeName = "copilot" | "native";

/**
 * The kinds of session the switch moves, one at a time (the plan's phases): `utility` the summaries, `drafter` the
 * tracker drafter, `timekeeper` its drafts, `helper` the setup checks and sign-ins (inventory, signIn,
 * testMcpServerDirect), `action` an approved MCP write, `conductor` ARIA's conversation, `worker` a task.
 */
export const SESSION_KINDS = ["utility", "drafter", "timekeeper", "helper", "action", "conductor", "worker"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/** The kinds of session that call no tools (the Utility summaries): the only ones a model that can't call tools runs. */
export const TOOLLESS_KINDS: readonly SessionKind[] = ["utility"];

/** Whether a session of `kind` can run on `model`: one that can't call tools (a local model) runs only `TOOLLESS_KINDS`. */
export const runsKind = (model: { tools?: false }, kind: SessionKind): boolean => model.tools !== false || TOOLLESS_KINDS.includes(kind);

/** The providers of ARIA's own runtime (D92). A native model's id starts with its provider: `anthropic/<model>`. */
export const NATIVE_PROVIDERS = ["anthropic", "openai", "ollama", "copilot"] as const;

/** The runtime a model runs on, by its id: one with a native provider's prefix is ARIA's own, any other is Copilot's. */
export function modelRuntime(model: string): RuntimeName {
  const slash = model.indexOf("/");
  return slash > 0 && (NATIVE_PROVIDERS as readonly string[]).includes(model.slice(0, slash)) ? "native" : "copilot";
}

/** What's wrong with running `model` on `runtime`, or undefined when it runs there. */
export function modelMismatch(model: string, runtime: RuntimeName): string | undefined {
  if (modelRuntime(model) === runtime) return undefined;
  return runtime === "copilot"
    ? `${model} is a model of ARIA's own runtime, but this session runs on Copilot's. Pick a Copilot model for it in Customize › Models.`
    : `${model} is a Copilot model, but this session runs on ARIA's own runtime. Pick one of its models (such as anthropic/…) in Customize › Models.`;
}

/**
 * The same model on `runtime`, from `models`: Copilot's `claude-sonnet-5.5` is ARIA's own `anthropic/claude-sonnet-5-5`.
 * For a session that borrows another's model (the tracker drafter, the Timekeeper's) and may run on the other runtime.
 * The model itself when it runs there already; undefined when that runtime has no such model, or none a session can run
 * on (`enabled: false`: OpenAI's with no key, D92).
 */
export function sameModelOn(model: string, runtime: RuntimeName, models: readonly { id: string; enabled?: boolean }[]): string | undefined {
  if (modelRuntime(model) === runtime) return model;
  const bare = (id: string) => (modelRuntime(id) === "native" ? id.slice(id.indexOf("/") + 1) : id).replace(/\./g, "-");
  return models.find((m) => modelRuntime(m.id) === runtime && m.enabled !== false && bare(m.id) === bare(model))?.id;
}

/**
 * The switch (`ARIA_NATIVE_RUNTIME=utility,conductor`): the kinds of session it moves to the native runtime, and what
 * to warn about. A name it doesn't know is left out, and so is a kind the native runtime can't run yet (`supported`);
 * those stay on Copilot's.
 */
export function nativeSwitch(value: string | undefined, supported: readonly SessionKind[]): { kinds: SessionKind[]; warnings: string[] } {
  const names = (value ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const known = new Set<string>(SESSION_KINDS);
  const named = [...new Set(names.filter((name): name is SessionKind => known.has(name)))];
  const unknown = names.filter((name) => !known.has(name));
  const kinds = named.filter((kind) => supported.includes(kind));
  const notYet = named.filter((kind) => !supported.includes(kind));
  const warnings: string[] = [];
  if (unknown.length) warnings.push(`ARIA_NATIVE_RUNTIME names ${unknown.join(", ")}, which isn't a kind of session (${SESSION_KINDS.join(", ")}).`);
  if (notYet.length) {
    const can = supported.length ? `it runs ${supported.join(", ")} so far` : "it runs none yet";
    warnings.push(`ARIA_NATIVE_RUNTIME moves ${notYet.join(", ")} to ARIA's own runtime, which can't run ${notYet.length === 1 ? "it" : "them"} yet (${can}): ${notYet.length === 1 ? "it stays" : "they stay"} on Copilot's.`);
  }
  return { kinds, warnings };
}

export interface RoutingOptions {
  copilot: AgentRuntime;
  native?: AgentRuntime;
  /** The kinds of session that start on `native` (none without it), until `setNativeKinds` moves them. */
  nativeKinds?: Iterable<SessionKind>;
}

/**
 * The kinds whose runtime is settled when the routing is made: the direct MCP calls (an approved write, a server's test)
 * are bound to it then. Both stay Copilot's: they're for the servers only its runtime reaches (its CLI setup, plugins,
 * GitHub's built-in server, its own sign-ins), and ARIA's own MCP client checks and calls the ones ARIA reaches itself.
 */
const FIXED_KINDS: readonly SessionKind[] = ["action", "helper"];

/** Puts the model check of `runtime` on a handle's model switch; the rest of the handle is the runtime's own. */
function checkModels<H extends { setModel(model: string, reasoningEffort?: string): Promise<void> }>(handle: H, runtime: RuntimeName): H {
  const setModel = async (model: string, reasoningEffort?: string): Promise<void> => {
    const wrong = modelMismatch(model, runtime);
    if (wrong) throw new Error(wrong);
    await handle.setModel(model, reasoningEffort);
  };
  // A proxy, not a copy: a handle's optional methods (a worker's setAgent, readPlan, …) stay exactly as present as they were.
  return new Proxy(handle, { get: (target, key, receiver) => (key === "setModel" ? setModel : Reflect.get(target, key, receiver)) });
}

export class RoutingRuntime implements AgentRuntime {
  private readonly copilot: AgentRuntime;
  private readonly native: AgentRuntime | undefined;
  private nativeKinds: ReadonlySet<SessionKind>;

  // Optional methods are only there when the runtime that serves them has them: callers check for them (an approved write
  // goes direct only through a runtime with callMcpToolDirect). Each one looks the method up when it's called.
  runtimeFallback?: AgentRuntime["runtimeFallback"];
  readCliMcpConfig?: AgentRuntime["readCliMcpConfig"];
  callMcpToolDirect?: AgentRuntime["callMcpToolDirect"];
  testMcpServerDirect?: AgentRuntime["testMcpServerDirect"];
  runTrackerDrafter?: AgentRuntime["runTrackerDrafter"];
  runTaskPlanner?: AgentRuntime["runTaskPlanner"];
  runUtilitySummary?: AgentRuntime["runUtilitySummary"];
  addMarketplace?: AgentRuntime["addMarketplace"];
  removeMarketplace?: AgentRuntime["removeMarketplace"];
  browseMarketplace?: AgentRuntime["browseMarketplace"];
  refreshMarketplaces?: AgentRuntime["refreshMarketplaces"];
  installPlugin?: AgentRuntime["installPlugin"];
  uninstallPlugin?: AgentRuntime["uninstallPlugin"];
  updatePlugin?: AgentRuntime["updatePlugin"];
  setPluginEnabled?: AgentRuntime["setPluginEnabled"];
  setSkillEnabled?: AgentRuntime["setSkillEnabled"];

  constructor(options: RoutingOptions) {
    this.copilot = options.copilot;
    this.native = options.native;
    this.nativeKinds = new Set(options.nativeKinds ?? []);
    if (this.nativeKinds.size && !this.native) throw new Error(`No native runtime to run ${[...this.nativeKinds].join(", ")} on.`);

    // Copilot's alone: its CLI, and plugins and marketplaces (it installs them; the native runtime will read the folders).
    const c = this.copilot;
    if (c.runtimeFallback) this.runtimeFallback = () => c.runtimeFallback!();
    if (c.readCliMcpConfig) this.readCliMcpConfig = () => c.readCliMcpConfig!();
    if (c.addMarketplace) this.addMarketplace = (...args) => c.addMarketplace!(...args);
    if (c.removeMarketplace) this.removeMarketplace = (...args) => c.removeMarketplace!(...args);
    if (c.browseMarketplace) this.browseMarketplace = (...args) => c.browseMarketplace!(...args);
    if (c.refreshMarketplaces) this.refreshMarketplaces = (...args) => c.refreshMarketplaces!(...args);
    if (c.installPlugin) this.installPlugin = (...args) => c.installPlugin!(...args);
    if (c.uninstallPlugin) this.uninstallPlugin = (...args) => c.uninstallPlugin!(...args);
    if (c.updatePlugin) this.updatePlugin = (...args) => c.updatePlugin!(...args);
    if (c.setPluginEnabled) this.setPluginEnabled = (...args) => c.setPluginEnabled!(...args);
    if (c.setSkillEnabled) this.setSkillEnabled = (...args) => c.setSkillEnabled!(...args);

    // A plan for a tracker task (D101) reads code with the readers of Copilot's runtime, on a worker profile's model.
    if (c.runTaskPlanner) {
      this.runTaskPlanner = async (request: TaskPlannerSessionRequest): Promise<TimekeeperSessionResult> => {
        const wrong = modelMismatch(request.model, "copilot");
        return wrong ? { ok: false, error: wrong } : c.runTaskPlanner!(request);
      };
    }

    // By kind of session. An approved write and a server's test stay where the routing was made (FIXED_KINDS).
    const action = this.runtimeFor("action");
    if (action.callMcpToolDirect) this.callMcpToolDirect = (...args) => action.callMcpToolDirect!(...args);
    const helper = this.runtimeFor("helper");
    if (helper.testMcpServerDirect) this.testMcpServerDirect = (...args) => helper.testMcpServerDirect!(...args);
    // A draft and a summary go where the switch sends their kind when they start, so it can move while ARIA runs.
    const native = this.native;
    if (c.runTrackerDrafter || native?.runTrackerDrafter) {
      this.runTrackerDrafter = async (request: TrackerDrafterSessionRequest): Promise<TimekeeperSessionResult> => {
        // The engine keeps a draft on Copilot's runtime when ARIA can't reach its server itself; none moves the other way.
        const name = request.runtime === "copilot" ? "copilot" : this.nameFor("drafter");
        const drafter = this.byName(name);
        if (!drafter.runTrackerDrafter) return { ok: false, error: "This runtime can't draft configs." };
        const wrong = modelMismatch(request.model, name);
        return wrong ? { ok: false, error: wrong } : drafter.runTrackerDrafter(request);
      };
    }
    if (c.runUtilitySummary || native?.runUtilitySummary) {
      this.runUtilitySummary = async (request: UtilitySummaryRequest): Promise<UtilitySummaryResult> => {
        const name = this.nameFor("utility");
        const utility = this.byName(name);
        if (!utility.runUtilitySummary) return { ok: false, error: "This runtime can't write summaries." };
        const wrong = modelMismatch(request.model, name);
        return wrong ? { ok: false, error: wrong } : utility.runUtilitySummary(request);
      };
    }
  }

  /**
   * Moves kinds of session between the runtimes while ARIA runs (D96): a new session of a kind in `kinds` starts on the
   * native runtime, any other on Copilot's. A session that's running stays where it started. `action` and `helper`
   * keep the runtime they had when the routing was made (FIXED_KINDS).
   */
  setNativeKinds(kinds: Iterable<SessionKind>): void {
    const next = new Set(kinds);
    if (next.size && !this.native) throw new Error(`No native runtime to run ${[...next].join(", ")} on.`);
    const fixed = FIXED_KINDS.filter((kind) => next.has(kind) !== this.nativeKinds.has(kind));
    if (fixed.length) throw new Error(`${fixed.join(" and ")} can't move to another runtime while ARIA runs.`);
    this.nativeKinds = next;
  }

  /** Whether there's a native runtime to move kinds of session to. */
  hasNative(): boolean {
    return this.native !== undefined;
  }

  /** The native runtime's AI-credit rate: Copilot's runtime bills in AI credits itself. */
  async creditRate(): Promise<NativeCreditRate | undefined> {
    return this.native?.creditRate?.();
  }

  setCreditsPerUsd(rate: number | undefined): void {
    this.native?.setCreditsPerUsd?.(rate);
  }

  /** The native runtime keeps its sessions in ARIA's store; Copilot's keeps its own. */
  useSessionStore(store: NativeSessionStore): void {
    this.native?.useSessionStore?.(store);
  }

  /** The runtime a new session of this kind starts on. */
  nameFor(kind: SessionKind): RuntimeName {
    return this.native && this.nativeKinds.has(kind) ? "native" : "copilot";
  }

  private runtimeFor(kind: SessionKind): AgentRuntime {
    return this.byName(this.nameFor(kind));
  }

  private byName(name: RuntimeName): AgentRuntime {
    return name === "native" && this.native ? this.native : this.copilot;
  }

  /**
   * The runtime the session with this id lives on, else (a new session) `target`. The native runtime is asked first: it
   * reads ARIA's store, Copilot's is a call to its process, and one only `target` would get needs no asking.
   */
  async sessionRuntime(sessionId: string, target: RuntimeName = "copilot"): Promise<RuntimeName> {
    if (!this.native) return "copilot";
    if (await this.native.sessionExists(sessionId)) return "native";
    if (target === "copilot") return "copilot";
    return (await this.copilot.sessionExists(sessionId)) ? "copilot" : "native";
  }

  async start(options?: RuntimeStart): Promise<void> {
    await Promise.all([this.copilot.start(options), this.native?.start(options)]);
  }

  async stop(): Promise<void> {
    const results = await Promise.allSettled([this.copilot.stop(), this.native?.stop()]);
    const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  async isAlive(): Promise<boolean> {
    const alive = await Promise.all([this.copilot.isAlive(), this.native?.isAlive() ?? true]);
    return alive.every(Boolean);
  }

  async listModels(): Promise<RuntimeModel[]> {
    const [copilot, native] = await Promise.all([this.copilot.listModels(), this.native?.listModels() ?? []]);
    return [...copilot, ...native];
  }

  inventory(options?: Parameters<AgentRuntime["inventory"]>[0]): Promise<ToolInventory> {
    return this.runtimeFor("helper").inventory(options);
  }

  signIn(options: Parameters<AgentRuntime["signIn"]>[0]): Promise<SignInStart> {
    return this.runtimeFor("helper").signIn(options);
  }

  /** Sandboxed workers stay on Copilot's runtime (D92), so its sandbox is the one there is. */
  sandboxSupport(): Promise<{ supported: boolean; reason?: string }> {
    return this.copilot.sandboxSupport();
  }

  /** Only when Copilot's runtime can: a test's may not. */
  get runSandboxed(): AgentRuntime["runSandboxed"] {
    return this.copilot.runSandboxed?.bind(this.copilot);
  }

  sandboxToolPaths(): string[] {
    return this.copilot.sandboxToolPaths();
  }

  async sessionExists(sessionId: string): Promise<boolean> {
    return (await this.native?.sessionExists(sessionId)) || this.copilot.sessionExists(sessionId);
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.byName(await this.sessionRuntime(sessionId)).deleteSession(sessionId);
  }

  async openConductor(config: ConductorConfig): Promise<ConductorHandle> {
    const name = await this.sessionRuntime(config.sessionId, this.nameFor("conductor"));
    const wrong = modelMismatch(config.model, name);
    if (wrong) throw new Error(wrong);
    return checkModels(await this.byName(name).openConductor(config), name);
  }

  async openWorker(config: WorkerConfig): Promise<WorkerHandle> {
    // A task in the sandbox, in the cloud or shared to GitHub needs Copilot's runtime (D92): only a plain local one moves.
    const target = config.sandbox || config.cloud || config.remote ? "copilot" : this.nameFor("worker");
    const name = await this.sessionRuntime(config.sessionId, target);
    const wrong = modelMismatch(config.model, name);
    if (wrong) throw new Error(wrong);
    return checkModels(await this.byName(name).openWorker(config), name);
  }

  async runMcpAction(request: McpActionRequest): Promise<McpActionOutcome> {
    // A call can come without a model (main's background polls): the runtime then calls the tool itself, or says it can't.
    const wrong = request.model ? modelMismatch(request.model, this.nameFor("action")) : undefined;
    return wrong ? { ok: false, error: wrong } : this.runtimeFor("action").runMcpAction(request);
  }

  async runTimekeeper(request: TimekeeperSessionRequest): Promise<TimekeeperSessionResult> {
    // As a draft: the engine keeps a run on Copilot's runtime when ARIA can't reach one of its servers itself.
    const name = request.runtime === "copilot" ? "copilot" : this.nameFor("timekeeper");
    const wrong = modelMismatch(request.model, name);
    return wrong ? { ok: false, error: wrong } : this.byName(name).runTimekeeper(request);
  }
}
