/**
 * The AgentRuntime adapter (PLAN.md §4.2): the rest of ARIA talks to this interface, and only `copilot.ts` imports
 * `@microsoft/copilot-sdk` (technical preview: its API changes). `fake.ts` replays scripted turns for tests.
 */
import type {
  CloudRepo,
  DiscoveredAgentItem,
  DiscoveredSkillItem,
  InstalledPluginItem,
  MarketplaceCatalogPlugin,
  MarketplaceItem,
  NativeCreditRate,
  TaskMode,
  TranscriptEntry,
} from "@aria/protocol";
import type { z } from "zod";
import type { RuntimeAttachment } from "../attachments.ts";
import type { McpServerTransport, RuntimeMcpServerConfig } from "../integrations/config.ts";
import type { DirectMcpTestResult } from "../integrations/mcp-client.ts";
import type { ServerEntry, ToolEntry } from "../integrations/scope.ts";
import type { NativeSessionStore } from "./native/sessions.ts";
import type { RuntimeName, SessionKind } from "./routing.ts";
import type { HostShell } from "../util/host.ts";

export interface RuntimeModel {
  id: string;
  name: string;
  category?: string;
  priceCategory?: string;
  inputPrice?: number;
  outputPrice?: number;
  efforts: string[];
  enabled: boolean;
  /** False when it can't call tools: only the sessions that call none (`TOOLLESS_KINDS`, the Utility summaries) run on it. */
  tools?: false;
}

/** A tool ARIA implements itself (custom tool). */
export interface AriaTool<TArgs = unknown> {
  name: string;
  description: string;
  parameters: z.ZodType<TArgs>;
  /** True for tools that don't change anything outside ARIA's own state; they skip the permission prompt. */
  readOnly: boolean;
  handler: (args: TArgs) => Promise<unknown> | unknown;
}

/** A list of tools with different arguments, each handler getting only what its own `parameters` parsed. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- AriaTool<unknown> won't do: its handler takes its arguments.
export type AnyAriaTool = AriaTool<any>;

/** The shells ARIA reads commands for. `unknown`: another one, whose commands can't be told. */
export type ShellKind = "powershell" | "bash" | "unknown";

/** What a session asks permission for, in ARIA's own terms (mapped from the SDK's permission request). `intention` is
 * what the agent says it's for. */
export type PermissionAsk =
  | { kind: "read"; path: string; intention?: string; sandboxBlock?: true }
  | { kind: "write"; path: string; intention?: string; sandboxBlock?: true }
  | {
      kind: "shell";
      /** The shell it's for, when the runtime says: a cloud task's is bash, also when ARIA runs on Windows. */
      shell?: ShellKind;
      command: string;
      /** The runtime's parsed segments ("git status --short", "Select-String foo"); every one is checked. */
      segments: readonly string[];
      /** Shell type reported by the runtime (e.g. "powershell" or "bash"). */
      shellType?: string;
      /** Where the command runs (the runtime's resolved working directory). */
      cwd?: string;
      possiblePaths: readonly string[];
      possibleUrls: readonly string[];
      intention?: string;
      /** The tool call it's for, when the runtime says (the session view finds the step by it). */
      toolCallId?: string;
      sandboxBlock?: true;
    }
  | { kind: "mcp"; server: string; tool: string; args: unknown; sandboxBlock?: true }
  | { kind: "custom-tool"; tool: string; sandboxBlock?: true }
  | { kind: "url"; url: string; intention?: string; sandboxBlock?: true }
  | { kind: "other"; detail: string; sandboxBlock?: true };

/** `unavailable`: nobody can answer (ARIA is shutting down); the runtime is told the user isn't available. */
export type PermissionVerdict = { approve: true } | { approve: false; reason: string; unavailable?: boolean };

export interface PolicyDecider {
  decide(ask: PermissionAsk): PermissionVerdict | Promise<PermissionVerdict>;
}

/** A skill as a runtime of ARIA's own offers it: its name, what it's for, and its SKILL.md (or the folder that has it). */
export interface SkillRef {
  name: string;
  description: string;
  path: string;
}

export interface ConductorConfig {
  sessionId: string;
  name: string;
  model: string;
  reasoningEffort?: string;
  workingDirectory: string;
  systemPrompt: string;
  tools: AnyAriaTool[];
  availableTools: string[];
  disabledMcpServers: string[];
  mcpServers?: Record<string, RuntimeMcpServerConfig>;
  pluginDirectories?: string[];
  skillDirectories?: string[];
  agentDirectories?: string[];
  disabledSkills?: string[];
  /**
   * The skills a runtime of ARIA's own offers through its `skill` tool (docs/standalone-harness-plan.md, Phase 3), read
   * at each turn: the ones in Customize › Plugins & skills that you haven't turned off. Copilot's runtime finds its own.
   */
  skills?: () => SkillRef[];
  policy: PolicyDecider;
  /**
   * Summarizes the conversation (`conversation`, as text) when a runtime of ARIA's own makes room in it
   * (docs/standalone-harness-plan.md, Phase 3): the engine's Utility model, its cost counted in the daily budget.
   * Nothing (or a failure): that runtime summarizes with the session's own model. Copilot's runtime compacts by itself.
   */
  summarize?: (conversation: string, signal: AbortSignal) => Promise<string | undefined>;
  /** Registered before the session is created or resumed, so early events (resume warnings) aren't missed. */
  onEvent: (event: RuntimeEvent) => void;
}

/** Normalized session events (root agent only). */
export type RuntimeEvent =
  | { type: "turn_start" }
  | { type: "delta"; messageId: string; text: string }
  | { type: "message"; messageId: string; text: string; model?: string }
  | { type: "tool_start"; toolCallId: string; toolName: string; args?: unknown }
  | { type: "tool_output"; toolCallId: string; chunk: string }
  | { type: "tool_end"; toolCallId: string; success: boolean; result?: string; error?: string }
  | { type: "idle" }
  | { type: "error"; message: string }
  | { type: "model_change"; model: string; previousModel?: string; reasoningEffort?: string; cause?: string }
  | { type: "warning"; warningType?: string; message: string }
  | { type: "usage"; nanoAiu: number }
  /** New or updated entries for the inspector (PLAN.md §5.3), made by the same code as `getTranscript`. */
  | { type: "transcript"; entries: TranscriptEntry[] };

export interface ConductorHandle {
  readonly sessionId: string;
  /** True when an existing session was resumed rather than created. */
  readonly resumed: boolean;
  send(text: string, attachments?: RuntimeAttachment[]): Promise<void>;
  /** Everything the session did so far, read from the runtime's session store (no model call). The messages you typed
   * are whole; tool arguments and results are cut at a size limit. */
  getTranscript(): Promise<TranscriptEntry[]>;
  setModel(model: string, reasoningEffort?: string): Promise<void>;
  /** Replaces the session's custom tools (e.g. when the profiles behind start_task change). */
  setTools(tools: AnyAriaTool[]): Promise<void>;
  abort(): Promise<void>;
  disconnect(): Promise<void>;
}

export type SignInOutcome = { status: "connected" } | { status: "failed"; error: string } | { status: "timed_out" } | { status: "cancelled" };

export interface SignInStart {
  url?: string;
  done: Promise<SignInOutcome>;
  cancel(): Promise<void>;
}

export interface ToolInventory {
  tools: ToolEntry[];
  servers: ServerEntry[];
  marketplaces?: MarketplaceItem[];
  plugins?: InstalledPluginItem[];
  agents?: DiscoveredAgentItem[];
  skills?: DiscoveredSkillItem[];
}

export interface McpActionRequest {
  sessionId: string;
  model?: string;
  reasoningEffort?: string;
  server: string;
  tool: string;
  wireName: string;
  github?: boolean;
  disabledMcpServers: string[];
  mcpServers?: Record<string, RuntimeMcpServerConfig>;
  pluginDirectories?: string[];
  approvedArgs: Record<string, unknown>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type McpActionOutcome =
  | { ok: true; result: string }
  | { ok: false; error: string; blocked?: boolean };

export interface TimekeeperSessionRequest {
  sessionId: string;
  model: string;
  reasoningEffort?: string;
  systemPrompt: string;
  prompt: string;
  tools: AnyAriaTool[];
  availableTools: string[];
  disabledMcpServers: string[];
  mcpServers?: Record<string, RuntimeMcpServerConfig>;
  pluginDirectories?: string[];
  policy: PolicyDecider;
  /** Each MCP tool's whole result (not the copy the model gets, which may be cut), with the tool's wire name. */
  onMcpToolResult?: (toolName: string, result: unknown) => void;
  /** What the session cost, in nano AI credits, for the daily budget (D75); called once per model call. */
  onUsage?: (nanoAiu: number) => void;
  /**
   * The routing runtime's pick for this one session (docs/standalone-harness-plan.md, Phase 2): `copilot` keeps it on
   * Copilot's runtime when its kind's is ARIA's own but ARIA can't reach one of its servers itself. A runtime ignores it.
   */
  runtime?: "copilot" | "native";
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface TimekeeperSessionResult {
  ok: boolean;
  error?: string;
  /** The session didn't finish within its time limit. */
  timedOut?: boolean;
}

/**
 * The tracker drafter's session (D83): like the Timekeeper's, short-lived, with one server's read tools and one custom
 * tool of its own (`propose_tracker_config`); `onUsage` counts what it costs toward the daily budget (D75).
 */
export interface TrackerDrafterSessionRequest extends Omit<TimekeeperSessionRequest, "onMcpToolResult"> {
  /**
   * Asked before every MCP call (D98): the runtime asks no permission for a tool marked read-only, so `policy` alone
   * can't refuse one. A call it refuses doesn't run; one it approves runs without a permission request.
   */
  beforeTool?: (call: { tool: string; args: Record<string, unknown> }) => PermissionVerdict | Promise<PermissionVerdict>;
  /**
   * Told each MCP call's end, with the whole answer's texts however large (`failed`: there is none). What it returns is
   * what the model gets in place of an answer (undefined: the answer as it is).
   */
  shapeResult?: (answer: { tool: string; texts: readonly string[]; failed?: boolean }) => string | undefined;
}

/**
 * The task planner's session (docs/proactive-plan.md, Part 3): short-lived, in a copy of a project's code it can only read, with the
 * runtime's file readers and one tool of ARIA's. `beforeTool` decides every call, as the runtime asks no permission for
 * a read. The project's own MCP and plugin configuration isn't loaded.
 */
export interface TaskPlannerSessionRequest extends Omit<TrackerDrafterSessionRequest, "shapeResult" | "mcpServers" | "pluginDirectories"> {
  /** Unset: a plan without code. */
  workingDirectory?: string;
}

export interface UtilitySummaryRequest {
  sessionId: string;
  model: string;
  reasoningEffort?: string;
  systemPrompt: string;
  prompt: string;
  disabledMcpServers: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
  /** What the summary cost, in nano AI credits, for the daily budget (D75); called once per model call. */
  onUsage?: (nanoAiu: number) => void;
}

export type UtilitySummaryResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

// ── Workers (Phase 2) ───────────────────────────────────────────────────────────────────────────────────────────

export interface WorkerQuestion {
  question: string;
  choices?: string[];
  allowFreeform: boolean;
}

export interface WorkerAnswer {
  answer: string;
  wasFreeform: boolean;
}

/** A plan a worker in plan mode wants approved (`exit_plan_mode`). */
export interface WorkerPlan {
  summary: string;
  plan?: string;
  /** What the runtime offers, e.g. ["autopilot", "interactive", "exit_only"]. */
  actions: string[];
  recommended?: string;
}

/** approved with a mode: it continues in that mode; not approved: it revises with the feedback, or stops. */
export interface WorkerPlanDecision {
  approved: boolean;
  mode?: "autopilot" | "interactive";
  feedback?: string;
}

/** The runtime sandbox for a worker's session (D20; built by policy/sandbox.ts). */
export interface WorkerSandbox {
  readwrite: string[];
  readonly: string[];
  /** What the runtime would give it by itself, and it doesn't get. */
  denied?: string[];
  allowedHosts: string[];
  blockedHosts: string[];
  /** Workspace sandbox mode: outbound + loopback network open without proxy host-list filtering so intra-sandbox loopback works. */
  unfilteredNetwork?: boolean;
  /** Workspace sandbox mode: enable the runtime's standard developer tool grants (`allowDevToolAccess`). */
  allowDevToolAccess?: boolean;
  /** The shell the sandbox's commands run in. */
  shell: HostShell;
  /** A script for that shell, which every command runs first (package caches). */
  initScript: string;
  /** What the shell is started with; none leaves it to the runtime. */
  processFlags: string[];
}

/** A command of ARIA's own for the sandbox (`AgentRuntime.runSandboxed`). */
export interface SandboxedCommand {
  /** Unset: outside any sandbox, to ask about the runtime itself. */
  sandbox?: WorkerSandbox;
  workingDirectory: string;
  command: string;
  timeoutMs?: number;
}

export interface SandboxedResult {
  /** It ran and ended with 0. */
  ok: boolean;
  /** What it said, and what the sandbox said when it couldn't run it. */
  output: string;
}

export interface CloudWorkerConfig {
  repository: CloudRepo;
}

export interface WorkerConfig {
  /** Resumed when it exists, created otherwise. */
  sessionId: string;
  name: string;
  model: string;
  reasoningEffort?: string;
  /** Optional custom or plugin agent ID/name to activate for this worker session. */
  agent?: string;
  mode: TaskMode;
  /** The task's worktree (required for local tasks; omitted for cloud tasks). */
  workingDirectory?: string;
  /** Phase 8A: Run the session in the cloud through Mission Control (`PLAN.md` §4.4, Appendix A.8). */
  cloud?: CloudWorkerConfig;
  /** Phase 8A: Share a local session to GitHub web and mobile through Mission Control (`PLAN.md` §4.7). */
  remote?: boolean;
  /** Phase 8A: Timeout in ms waiting for `session.start` (`producer === "copilot-agent"`) on cloud tasks (default 60_000). */
  cloudStartTimeoutMs?: number;
  /** Phase 9: Per-task AI credit budget cap (or live getter) used when answering `session_limits_exhausted.requested`. */
  budgetCredits?: number;
  getBudgetCredits?: () => number | undefined;
  availableTools: string[];
  disabledMcpServers: string[];
  mcpServers?: Record<string, RuntimeMcpServerConfig>;
  pluginDirectories?: string[];
  skillDirectories?: string[];
  agentDirectories?: string[];
  disabledSkills?: string[];
  policy: PolicyDecider;
  /**
   * ARIA's own tools for the worker (docs/sandbox-access-plan.md, Phase B: `fetch_ref`, `request_access`). They run in
   * ARIA's process, outside the sandbox; `availableTools` has to name each one (`custom:<name>`). Local tasks only.
   */
  tools?: AnyAriaTool[];
  /** Runs the session in the runtime's sandbox (local tasks only); opening fails if that can't be set. */
  sandbox?: WorkerSandbox;
  /** A question from the worker (`ask_user`); resolves when you answer (D17). */
  onQuestion: (question: WorkerQuestion) => Promise<WorkerAnswer>;
  /** A plan from a worker in plan mode; resolves when you approve, ask for a revision or cancel. */
  onPlan: (plan: WorkerPlan) => Promise<WorkerPlanDecision>;
  /** Registered before the session is created or resumed. */
  onEvent: (event: WorkerEvent) => void;
}

/** Normalized worker events. Transcript entries come ready-made from the adapter, so the live view and the history
 * after a restart (`getTranscript`) are built by the same code. */
export type WorkerEvent =
  /** The root agent started working (a turn, a tool, a message): an earlier idle wasn't the end. */
  | { type: "activity" }
  | { type: "intent"; intent: string }
  | { type: "message"; text: string }
  | { type: "task_complete"; summary?: string }
  | { type: "idle"; autopilot: boolean }
  | { type: "error"; message: string }
  | { type: "model_change"; model: string; previousModel?: string; reasoningEffort?: string; cause?: string }
  | { type: "warning"; warningType?: string; message: string }
  /** The agent the session was asked to run as isn't installed (renamed or removed): it runs as the default coding agent. */
  | { type: "agent_missing"; agent: string }
  /** Cost of one model call, sub-agents included, in nano AI credits. */
  | { type: "usage"; nanoAiu: number }
  | { type: "transcript"; entries: TranscriptEntry[] }
  /** Mission Control URL emitted via `session.info` (`infoType === "remote"`, PLAN.md §4.4, Appendix A.8). */
  | { type: "remote_info"; url: string; message?: string }
  /** SDK runtime reached its session AI credit limit (`session_limits_exhausted.requested`, Phase 9, D75). */
  | { type: "budget_exhausted"; usedAiCredits: number; maxAiCredits: number };

export interface WorkerHandle {
  readonly sessionId: string;
  readonly resumed: boolean;
  /** `steer` delivers it into the running turn ("immediate"); otherwise it's queued after the current work. */
  send(text: string, options?: { steer?: boolean; attachments?: RuntimeAttachment[] }): Promise<void>;
  /** Validated by the caller. Also narrows the session's allowed models to this one, so it can't fall back silently. */
  setModel(model: string, reasoningEffort?: string): Promise<void>;
  /** Selects a custom/plugin agent for subsequent turns, or returns to the default coding agent when null. */
  setAgent?(agent: string | null): Promise<void>;
  /** Switches the session's execution mode (e.g. when approving a plan captured at idle). */
  setMode?(mode: TaskMode): Promise<void>;
  /** Reads the session's current `plan.md` content when available. */
  readPlan?(): Promise<string | undefined>;
  /** Puts a new sandbox on the open session: a path or host you allowed through `request_access` (Phase B, B4). */
  updateSandbox?(sandbox: WorkerSandbox): Promise<void>;
  abort(): Promise<void>;
  /** Everything the session did so far (messages, tool calls with arguments and results, permissions). */
  getTranscript(): Promise<TranscriptEntry[]>;
  disconnect(): Promise<void>;
}

/**
 * The Copilot CLI ARIA found first couldn't be used, so it started the runtime bundled with its SDK instead: so far
 * only for a CLI whose wire protocol the SDK doesn't speak (a CLI that updated itself past the pinned SDK).
 */
export interface RuntimeFallback {
  /** The CLI that couldn't be used. */
  from: string;
  /** The runtime that runs instead (bundled with ARIA's SDK). */
  to: string;
  /** Why, as the SDK said it. */
  reason: string;
  /** The wire protocol `from` reported; unset when it reported none. */
  cliProtocol?: number;
  /** The wire protocols ARIA's SDK speaks, lowest and highest. */
  sdkProtocols?: { min: number; max: number };
  /** The bundled runtime's version, when it said in time. */
  version?: string;
}

export interface RuntimeStart {
  tempDir?: string;
  environment?: Record<string, string>;
}

export interface AgentRuntime {
  /**
   * `tempDir`: the runtime's TEMP, TMP and TMPDIR (the sandbox grants the runtime's temp folder, so it shouldn't be the user's).
   * `environment`: what it and every command get, when that isn't ARIA's own environment (`runtimeEnv`).
   */
  start(options?: RuntimeStart): Promise<void>;
  /** Set while the running runtime isn't the CLI ARIA looked for first; what to tell you about it. */
  runtimeFallback?(): RuntimeFallback | undefined;
  stop(): Promise<void>;
  /** Whether it's running and answers (no model call). It says nothing by itself when it ends or hangs. */
  isAlive(): Promise<boolean>;
  listModels(): Promise<RuntimeModel[]>;
  /**
   * Every tool and server a default session would get, found without any model call, in a short-lived session with
   * this id (the caller keeps the id, so one left behind by a crash can be deleted later).
   */
  inventory(options?: {
    sessionId?: string;
    mcpServers?: Record<string, RuntimeMcpServerConfig>;
    pluginDirectories?: string[];
    skillDirectories?: string[];
    agentDirectories?: string[];
    disabledSkills?: string[];
    projectPaths?: string[];
    disabledMcpServers?: string[];
  }): Promise<ToolInventory>;
  /**
   * Starts signing in to an MCP server that needs it, in a short-lived session with this id (persistent token storage, no
   * server disabled): `url` is the sign-in page to open (none when a stored token already worked); `done` settles when
   * the server connects or fails, the time is up, or it's cancelled. The session is deleted then, and `cancel()` returns
   * only once it is. `signal` cancels it while it starts (before there's a page): it returns without one, as cancelled.
   */
  signIn(options: {
    serverName: string;
    sessionId: string;
    installationId?: string;
    mcpServers?: Record<string, RuntimeMcpServerConfig>;
    pluginDirectories?: string[];
    disabledMcpServers?: string[];
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<SignInStart>;
  /**
   * Phase 7A: Optional runtime discovery of CLI-configured MCP servers and plugin directories.
   */
  readCliMcpConfig?(): Promise<{
    servers?: Array<{
      name: string;
      displayName?: string;
      transport?: McpServerTransport;
      url?: string;
      command?: string;
      args?: string[];
      cwd?: string;
      env?: Record<string, string>;
      headers?: Record<string, string>;
      enabled?: boolean;
      sourcePlugin?: string;
    }>;
    pluginDirectories?: string[];
  }>;
  /**
   * Phase 7A: Optional direct tool execution hook used by `FakeRuntime` in offline tests (zero model sessions).
   */
  callMcpToolDirect?(request: {
    server: string;
    tool: string;
    wireName: string;
    approvedArgs: Record<string, unknown>;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<McpActionOutcome>;
  /**
   * Phase 7A: Optional server connectivity probe for built-in runtime servers or `FakeRuntime`.
   */
  testMcpServerDirect?(
    serverName: string,
    options?: {
      timeoutMs?: number;
      signal?: AbortSignal;
      mcpServers?: Record<string, RuntimeMcpServerConfig>;
      pluginDirectories?: string[];
      disabledMcpServers?: string[];
    },
  ): Promise<DirectMcpTestResult | undefined>;
  /** Whether this PC can run the runtime's sandbox (D20), as far as the runtime can tell without running anything in it. */
  sandboxSupport(): Promise<{ supported: boolean; reason?: string }>;
  /** Runs one command in this sandbox, in a session of its own that's gone afterwards. No model is asked. */
  runSandboxed?(request: SandboxedCommand): Promise<SandboxedResult>;
  /**
   * The runtime's own programs that its built-in tools run inside a task's sandbox (`grep` and `glob` run its
   * ripgrep), for the sandbox to grant read-only. Known once it has started; empty when they aren't found, and then
   * those tools find nothing in a sandbox.
   */
  sandboxToolPaths(): string[];
  /**
   * The runtime a new session of this kind starts on, when this one routes sessions between runtimes (D92): its model
   * has to be one of that runtime's (`modelRuntime`). A runtime that doesn't route has none.
   */
  nameFor?(kind: SessionKind): RuntimeName;
  /** Moves kinds of session to the native runtime while ARIA runs (D96), when this one routes sessions; see `nameFor`. */
  setNativeKinds?(kinds: Iterable<SessionKind>): void;
  /** Whether this routing has a native runtime to move kinds of session to. */
  hasNative?(): boolean;
  /**
   * The AI-credit rate a runtime of ARIA's own counts what it spends at (D92), and where it comes from; undefined when
   * there's no such runtime.
   */
  creditRate?(): Promise<NativeCreditRate | undefined>;
  /**
   * Sets the AI credits per US dollar a runtime of ARIA's own counts at (ARIA Preview's runtime section, D96), from its
   * next cost on; undefined goes back to Copilot's prices. A rate fixed when it was made (`ARIA_NATIVE_CREDITS_PER_USD`)
   * still wins.
   */
  setCreditsPerUsd?(rate: number | undefined): void;
  /**
   * Where a runtime of ARIA's own keeps its sessions: ARIA's store, given as it opens, before the runtime starts
   * (docs/standalone-harness-plan.md, Phase 3). Copilot's runtime keeps its own.
   */
  useSessionStore?(store: NativeSessionStore): void;
  sessionExists(sessionId: string): Promise<boolean>;
  /** Resumes `config.sessionId` if it exists, otherwise creates it. */
  openConductor(config: ConductorConfig): Promise<ConductorHandle>;
  /** Resumes `config.sessionId` if it exists, otherwise creates it, sets its mode and pins its sub-agents' model. */
  openWorker(config: WorkerConfig): Promise<WorkerHandle>;
  /**
   * Runs one approved MCP tool call in a short-lived session with only `mcp:<wireName>` enabled, enforcing the
   * exact-payload check in the permission handler and returning the tool's own result (PLAN.md §4.13, D10, D19).
   */
  runMcpAction(request: McpActionRequest): Promise<McpActionOutcome>;
  /**
   * Runs a short-lived read-only Timekeeper session (Phase 5C, PLAN.md §4.12, §4.14) that gathers Work IQ and task-tracker
   * read data and calls `propose_timesheet`.
   */
  runTimekeeper(request: TimekeeperSessionRequest): Promise<TimekeeperSessionResult>;
  /** Runs the short-lived, read-only tracker drafter session (D83) until it ends its turn, the time is up or it's cancelled. */
  runTrackerDrafter?(request: TrackerDrafterSessionRequest): Promise<TimekeeperSessionResult>;
  /** Writes a plan for a tracker task (docs/proactive-plan.md): reads code, and can't change or run anything. */
  runTaskPlanner?(request: TaskPlannerSessionRequest): Promise<TimekeeperSessionResult>;
  /**
   * Runs a short-lived, tool-free Utility model session (Phase 6B, PLAN.md §4.12, §10 Phase 6B) to write a brief prose
   * summary from plain-code facts.
   */
  runUtilitySummary?(request: UtilitySummaryRequest): Promise<UtilitySummaryResult>;
  deleteSession(sessionId: string): Promise<void>;

  // ── Marketplaces, Plugins, Agents & Skills ────────────────────────────────────────────────────────────────────
  addMarketplace?(source: string, workingDirectory?: string): Promise<{ name: string }>;
  removeMarketplace?(name: string, force?: boolean): Promise<{ removed: boolean; dependentPlugins?: string[] }>;
  browseMarketplace?(name: string): Promise<MarketplaceCatalogPlugin[]>;
  refreshMarketplaces?(name?: string): Promise<void>;
  installPlugin?(
    source: string,
    workingDirectory?: string,
  ): Promise<{
    plugin: InstalledPluginItem;
    skillsInstalled: number;
    postInstallMessage?: string;
    deprecationWarning?: string;
  }>;
  uninstallPlugin?(name: string, directSourceId?: string): Promise<void>;
  updatePlugin?(name?: string): Promise<{ updatedCount: number; message?: string }>;
  setPluginEnabled?(name: string, enabled: boolean, workingDirectory?: string): Promise<void>;
  setSkillEnabled?(name: string, enabled: boolean): Promise<void>;
}
