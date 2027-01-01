/**
 * ARIA's own runtime (D92, docs/standalone-harness-plan.md): sessions on ARIA's loop and the providers' models, next to
 * Copilot's runtime behind `RoutingRuntime`. Phase 1 runs the Utility summaries on it, Phase 2 the tracker drafter and
 * the Timekeeper, with the MCP servers ARIA reaches itself (a command it starts, an address it holds the headers or a
 * sign-in of its own for). Its sessions are kept in ARIA's store (Phase 3, `sessions.ts`), so a conversation resumes
 * after ARIA restarts; the switch doesn't move the Conductor here until the rest of Phase 3 is built, but the runtime
 * contract runs it to check the loop. Workers stay on Copilot's,
 * and so do its setup checks, sign-ins and MCP actions: they're for the servers only that runtime reaches. ARIA's own MCP
 * client checks and calls the ones ARIA reaches itself, with no session at all, and this runtime reaches no others.
 */
import type { NativeCreditRate, NativeCreditRateSource, TranscriptEntry } from "@aria/protocol";
import type {
  AgentRuntime,
  ConductorConfig,
  ConductorHandle,
  McpActionOutcome,
  RuntimeModel,
  SignInStart,
  TimekeeperSessionRequest,
  TimekeeperSessionResult,
  ToolInventory,
  TrackerDrafterSessionRequest,
  UtilitySummaryRequest,
  UtilitySummaryResult,
  WorkerHandle,
} from "../types.ts";
import type { SessionKind } from "../routing.ts";
import { toTranscriptAttachments, type RuntimeAttachment } from "../../attachments.ts";
import { AnthropicProvider } from "./anthropic.ts";
import { attachmentParts } from "./attachments.ts";
import { builtinTools } from "./builtins.ts";
import { CONTEXT_SUMMARY_PROMPT, renderConversation, SUMMARIZE_ACTIVITY, summaryMessage } from "./context.ts";
import { creditsPerUsd, usdToNano } from "./credits.ts";
import { runTurn } from "./loop.ts";
import { openMcpTools, type McpToolSet, type McpTransportFactory, type OpenMcpOptions } from "./mcp.ts";
import type { ModelMessage, ModelProvider, ModelToolCall } from "./model.ts";
import { nextPrefix, type SessionPrefix } from "./prefix.ts";
import { conductorPromptParts } from "./prompt.ts";
import { MemorySessionStore, replay, type NativeSessionStore, type SessionEvent } from "./sessions.ts";

/** The kinds of session ARIA's own runtime runs so far (what `ARIA_NATIVE_RUNTIME` can move to it). */
export const NATIVE_KINDS: readonly SessionKind[] = ["utility", "drafter", "timekeeper", "conductor"];

/** How long a summary may take, every model call included, when the caller doesn't say. */
const SUMMARY_TIMEOUT_MS = 60_000;
/** How long a drafting session may take, as on Copilot's runtime. */
const DRAFTER_TIMEOUT_MS = 600_000;
/**
 * Model calls a drafting session may make: room for its own limits (30 reads, a few drafts) even one call each, since its
 * policy and its tool stop it, not the loop. Copilot's runtime has no such limit.
 */
const DRAFTER_MODEL_CALLS = 60;
/** How long the Timekeeper's session may take, as on Copilot's runtime. */
const TIMEKEEPER_TIMEOUT_MS = 180_000;
/**
 * Model calls the Timekeeper's session may make: a day's reads (time zone, calendar, chats, mail, the tracker's tasks and
 * logged time) even one call each, and its draft. Copilot's runtime has no such limit.
 */
const TIMEKEEPER_MODEL_CALLS = 40;

export interface NativeRuntimeOptions {
  /** Whose models it runs (default: Anthropic's). */
  providers?: ModelProvider[];
  /** Copilot's models, whose prices give the AI-credit rate (D92). */
  copilotModels?: () => Promise<RuntimeModel[]>;
  /**
   * AI credits per US dollar, fixed by hand (`ARIA_NATIVE_CREDITS_PER_USD` in a development build): it wins over the rate
   * set while it runs (`setCreditsPerUsd`) and over the one from Copilot's prices.
   */
  creditsPerUsd?: number;
  /** Where to say what it couldn't do (no rate, so costs aren't counted; a server it couldn't reach). */
  log?: (line: string) => void;
  /** How to reach an MCP server instead of what its config says (tests: an in-memory server). */
  mcpTransport?: McpTransportFactory;
  /**
   * The access token of ARIA's own sign-in to a remote server (the desktop app's `AriaSignIns.tokenFor`): a server
   * signed in only through Copilot's runtime isn't reachable here without it.
   */
  mcpAccessToken?: (server: string, url: string) => Promise<string | undefined>;
  /**
   * gh's token (the desktop app's `AriaEngine.githubMcpToken`), for GitHub's own MCP server: Copilot's runtime has that
   * server built in, and this one reaches GitHub's hosted one itself (mcp.ts) when a session's scope names its tools.
   */
  githubToken?: () => Promise<string | undefined>;
  /** How it reaches a remote MCP server (default: Node's fetch; tests: a stand-in). */
  mcpFetch?: OpenMcpOptions["fetch"];
  /** Where its sessions are kept until ARIA's store is given (`useSessionStore`); default: in memory. */
  sessions?: NativeSessionStore;
}

interface NativeSession {
  config: ConductorConfig;
  history: ModelMessage[];
  transcript: Map<string, TranscriptEntry>;
  counter: number;
  /** Turns run one after another, each after the one before has ended. */
  queue: Promise<void>;
  turn?: AbortController;
  /** Its MCP servers' tools, opened at its first turn and let go when it disconnects or is deleted. */
  mcp?: Promise<McpToolSet>;
  /** Why it can't take another message: deleted, or the runtime stopped. Nothing it does after that is kept. */
  closed?: string;
  /** How many tokens the conversation filled after its last answer (when to summarize it); unknown after a summary. */
  tokens?: number;
  /** The system prompt and environment it sends (prefix.ts); none until its next turn: new, or just summarized. */
  prefix?: SessionPrefix;
  /** How much earlier thinking its last answer went without, as last logged. */
  droppedThinking?: number;
}

/** Where the summary is cut in the transcript's line about it. */
const MAX_SUMMARY_DETAIL = 4_000;

/** What a tool call ARIA closed in the middle of gets as its result. */
const INTERRUPTED = "Interrupted: ARIA closed before this finished.";

const ignore = (): void => undefined;

const notYet = (what: string) => new Error(`ARIA's own runtime doesn't run ${what} yet; it runs on Copilot's.`);

export class NativeRuntime implements AgentRuntime {
  private running = false;
  private readonly providers: ModelProvider[];
  private readonly sessions = new Map<string, NativeSession>();
  /** The rate Copilot's prices give, found once. */
  private copilotRate: Promise<number | undefined> | undefined;
  /** The rate set while it runs (ARIA Preview's runtime section, D96); a fixed one (`creditsPerUsd`) wins. */
  private setRate: number | undefined;
  private warnedNoRate = false;
  private store: NativeSessionStore;
  private warnedNotSaved = false;

  constructor(private readonly options: NativeRuntimeOptions = {}) {
    this.providers = options.providers ?? [new AnthropicProvider()];
    this.store = options.sessions ?? new MemorySessionStore();
  }

  /** Keeps its sessions in ARIA's store from now on (the engine gives it as its store opens, before the runtime starts). */
  useSessionStore(store: NativeSessionStore): void {
    this.store = store;
  }

  async start(): Promise<void> {
    this.running = true;
  }

  /**
   * Stops every turn, and lets go of its sessions: what they do after this isn't kept (the store may close next), and
   * one that's opened again is read back from the store.
   */
  async stop(): Promise<void> {
    this.running = false;
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    for (const session of sessions) this.close(session, "ARIA's own runtime stopped. Open the conversation again.");
    await Promise.all(sessions.map((session) => this.closeMcp(session)));
  }

  private close(session: NativeSession, reason: string): void {
    session.closed ??= reason;
    session.turn?.abort();
  }

  /** Keeps a session's events. When the store can't, the session goes on in memory, and the log says so once. */
  private save(session: NativeSession, events: readonly SessionEvent[]): void {
    if (session.closed) return;
    try {
      this.store.appendNativeSessionEvents(session.config.sessionId, events);
    } catch (error) {
      this.notSaved(error);
    }
  }

  /** Writes a session's log again from what it holds now: its steps, and the conversation (after a summary). */
  private rewrite(session: NativeSession): void {
    if (session.closed) return;
    const entries = [...session.transcript.values()].map((entry): SessionEvent => ({ type: "entry", entry }));
    try {
      const after: SessionEvent[] = [
        ...(session.tokens !== undefined ? [{ type: "tokens" as const, tokens: session.tokens }] : []),
        ...(session.prefix ? [{ type: "prefix" as const, prefix: session.prefix }] : []),
      ];
      // After the history: a history on its own says the conversation starts fresh.
      this.store.replaceNativeSessionEvents(session.config.sessionId, [{ type: "created" }, ...entries, { type: "history", messages: session.history }, ...after]);
    } catch (error) {
      this.notSaved(error);
    }
  }

  private notSaved(error: unknown): void {
    if (this.warnedNotSaved) return;
    this.warnedNotSaved = true;
    this.options.log?.(`ARIA's own runtime couldn't keep its session in ARIA's store, so it won't resume after a restart: ${error instanceof Error ? error.message : String(error)}`);
  }

  async isAlive(): Promise<boolean> {
    return this.running;
  }

  /** AI credits per US dollar from Copilot's prices, found once; undefined while none of its models has one. */
  private rateFromCopilot(): Promise<number | undefined> {
    this.copilotRate ??= (async () => {
      const copilot = await this.options.copilotModels?.().catch(() => []);
      const rate = creditsPerUsd(copilot ?? [], this.providers.flatMap((p) => p.models()));
      // Copilot's list may simply not be there yet: ask again next time.
      if (rate === undefined) this.copilotRate = undefined;
      return rate;
    })();
    return this.copilotRate;
  }

  /**
   * The AI-credit rate it counts at and where it comes from (D92): the one fixed when it was made
   * (`ARIA_NATIVE_CREDITS_PER_USD`), else the one set while it runs, else Copilot's prices'. With none, it counts nothing.
   */
  async creditRate(): Promise<NativeCreditRate> {
    const copilot = await this.rateFromCopilot();
    const found: [number | undefined, NativeCreditRateSource][] = [
      [this.options.creditsPerUsd, "environment"],
      [this.setRate, "setting"],
      [copilot, "copilot"],
    ];
    const [perUsd, source] = found.find(([rate]) => rate !== undefined) ?? [];
    return { ...(perUsd !== undefined ? { perUsd, source } : {}), ...(copilot !== undefined ? { copilot } : {}) };
  }

  /** Sets the rate from its next cost on (ARIA Preview's runtime section, D96); undefined goes back to Copilot's prices. */
  setCreditsPerUsd(rate: number | undefined): void {
    if (rate !== undefined && !(Number.isFinite(rate) && rate > 0)) throw new Error(`${rate} isn't an AI-credit rate: it has to be a number above 0.`);
    this.setRate = rate;
  }

  /** The AI credits per US dollar it counts at now, in `creditRate`'s order; Copilot's list is read only when needed. */
  private async rateNow(): Promise<number | undefined> {
    return this.options.creditsPerUsd ?? this.setRate ?? (await this.rateFromCopilot());
  }

  /** Nano AI credits for this cost, saying once when there's no rate to count it at. */
  private async nano(usd: number): Promise<number> {
    if (usd <= 0) return 0;
    const perUsd = await this.rateNow();
    if (perUsd === undefined && !this.warnedNoRate) {
      this.warnedNoRate = true;
      this.options.log?.(
        "ARIA's own runtime has no AI-credit rate (none set, and no model of its own has a Copilot price), so what it spends isn't counted in the daily budget.",
      );
    }
    return usdToNano(usd, perUsd);
  }

  /**
   * Its providers' models, priced in AI credits at the rate it counts at; a provider's that has no key aren't offered.
   * A provider that finds its models (Ollama) looks again first.
   */
  async listModels(): Promise<RuntimeModel[]> {
    await Promise.all(this.providers.map((provider) => provider.refresh?.().catch(() => undefined)));
    const rate = await this.rateNow();
    return this.providers.flatMap((provider) => {
      const ready = provider.ready?.() ?? true;
      return provider.models().map((model) => ({
        id: `${provider.name}/${model.id}`,
        name: model.name,
        ...(model.category ? { category: model.category } : {}),
        ...(rate !== undefined && model.inputUsd !== undefined ? { inputPrice: model.inputUsd * rate } : {}),
        ...(rate !== undefined && model.outputUsd !== undefined ? { outputPrice: model.outputUsd * rate } : {}),
        efforts: [...model.efforts],
        enabled: ready,
        ...(model.tools === false ? { tools: false as const } : {}),
      }));
    });
  }

  /** The provider and its own id for one of ARIA's model ids (`anthropic/claude-haiku-5-5`). */
  private resolve(model: string): { provider: ModelProvider; id: string } {
    const slash = model.indexOf("/");
    const provider = slash > 0 ? this.providers.find((p) => p.name === model.slice(0, slash)) : undefined;
    const id = model.slice(slash + 1);
    if (!provider || !provider.models().some((m) => m.id === id)) throw new Error(`${model} isn't one of the models ARIA's own runtime runs.`);
    return { provider, id };
  }

  async inventory(): Promise<ToolInventory> {
    throw notYet("tool inventories");
  }

  async signIn(): Promise<SignInStart> {
    throw notYet("MCP sign-ins");
  }

  async sandboxSupport(): Promise<{ supported: boolean; reason?: string }> {
    return { supported: false, reason: "ARIA's own runtime has no sandbox." };
  }

  sandboxToolPaths(): string[] {
    return [];
  }

  async sessionExists(sessionId: string): Promise<boolean> {
    return this.sessions.has(sessionId) || this.store.nativeSessionExists(sessionId);
  }

  async deleteSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session) this.close(session, "This session was deleted.");
    this.sessions.delete(sessionId);
    this.store.deleteNativeSession(sessionId);
    if (session) await this.closeMcp(session);
  }

  /** The MCP tools a session's scope gives it; what couldn't be reached is said (`say`) and left out. */
  private openMcp(scope: { mcpServers?: ConductorConfig["mcpServers"]; availableTools: readonly string[]; disabledMcpServers: readonly string[] }, say: (line: string) => void, signal?: AbortSignal): Promise<McpToolSet> {
    return openMcpTools({
      servers: scope.mcpServers,
      availableTools: scope.availableTools,
      disabledMcpServers: scope.disabledMcpServers,
      ...(this.options.mcpTransport ? { transport: this.options.mcpTransport } : {}),
      ...(this.options.mcpAccessToken ? { accessToken: this.options.mcpAccessToken } : {}),
      ...(this.options.githubToken ? { githubToken: this.options.githubToken } : {}),
      ...(this.options.mcpFetch ? { fetch: this.options.mcpFetch } : {}),
      ...(signal ? { signal } : {}),
    }).then((set) => {
      for (const problem of set.problems) say(problem);
      return set;
    });
  }

  private async closeMcp(session: NativeSession): Promise<void> {
    const open = session.mcp;
    delete session.mcp;
    await (await open?.catch(() => undefined))?.close();
  }

  /**
   * The session open in memory, else the one kept in the store, played back, else a new one. Tool calls ARIA closed in
   * the middle of (its last answer's, with no results) fail, and the session says so (`interrupted_tools`).
   */
  async openConductor(config: ConductorConfig): Promise<ConductorHandle> {
    this.resolve(config.model);
    const open = this.sessions.get(config.sessionId);
    const kept = !open && this.store.nativeSessionExists(config.sessionId);
    let session: NativeSession;
    let interrupted: ModelToolCall[] = [];
    if (open) {
      // A resume may bring other servers or another scope: its next turn opens them as they are now.
      await this.closeMcp(open);
      session = open;
      session.config = config;
    } else if (kept) {
      const played = replay(config.sessionId, this.store.nativeSessionEvents(config.sessionId));
      session = {
        config,
        history: played.history,
        transcript: played.transcript,
        counter: played.counter,
        queue: Promise.resolve(),
        ...(played.tokens !== undefined ? { tokens: played.tokens } : {}),
        ...(played.prefix ? { prefix: played.prefix } : {}),
      };
      interrupted = played.interrupted;
    } else {
      session = { config, history: [], transcript: new Map(), counter: 0, queue: Promise.resolve() };
      this.save(session, [{ type: "created" }]);
    }
    this.sessions.set(config.sessionId, session);
    const emit = (event: Parameters<ConductorConfig["onEvent"]>[0]) => session.config.onEvent(event);
    const newId = (prefix: string) => `${prefix}-${session.config.sessionId}-${++session.counter}`;
    if (interrupted.length > 0) this.interrupt(session, interrupted, emit);

    const play = async (text: string, attachments: readonly RuntimeAttachment[]) => {
      const { config: current } = session;
      const target = this.resolve(current.model);
      const { provider, id } = target;
      const turn = new AbortController();
      session.turn = turn;
      try {
        await this.compactIfFull(session, target, turn.signal, emit, newId);
        session.mcp ??= this.openMcp(current, (message) => emit({ type: "warning", warningType: "mcp", message }));
        const mcp = await session.mcp;
        const builtins = builtinTools(current);
        const prompt = conductorPromptParts(current.systemPrompt, { builtins: builtins.map((tool) => tool.name), workingDirectory: current.workingDirectory });
        const attached = attachments.length ? { attachmentParts: await attachmentParts(attachments), attachments: toTranscriptAttachments(attachments) } : {};
        // Last, with nothing to wait for before the turn starts: what it keeps as told is what your message then says.
        const update = this.keepPrefix(session, prompt);
        await runTurn(text, {
          provider,
          model: id,
          // What you attached goes in your message: a picture as a picture, a PDF as a document, a text file as text.
          ...attached,
          ...(current.reasoningEffort ? { effort: current.reasoningEffort } : {}),
          // ARIA's prompt, with the part Copilot's runtime writes there before it (how tools work, files, safety) and the date after.
          // As the conversation started with them, so its earlier thinking still counts; what's new goes after your message.
          system: session.prefix!.system,
          environment: session.prefix!.environment,
          ...(update ? { update } : {}),
          onDroppedThinking: (blocks) => this.droppedThinking(session, blocks),
          // Kept for an hour: your next message often comes minutes after the last, and then reads the conversation back.
          cache: "1h",
          history: session.history,
          onHistory: (change) => this.save(session, [change]),
          onTokens: (tokens) => {
            session.tokens = tokens;
            this.save(session, [{ type: "tokens", tokens }]);
          },
          tools: current.tools,
          builtins,
          mcpTools: mcp.tools,
          policy: current.policy,
          signal: turn.signal,
          newId,
          emit,
          record: (entry) => {
            session.transcript.set(entry.id, entry);
            this.save(session, [{ type: "entry", entry }]);
            emit({ type: "transcript", entries: [entry] });
          },
          onCost: (usd) =>
            void this.nano(usd).then((nanoAiu) => {
              if (nanoAiu > 0) emit({ type: "usage", nanoAiu });
            }),
        });
      } finally {
        if (session.turn === turn) delete session.turn;
      }
    };

    return {
      sessionId: config.sessionId,
      resumed: open !== undefined || kept,
      send: async (text, attachments) => {
        if (session.closed) throw new Error(session.closed);
        session.queue = session.queue.then(() => play(text, attachments ?? [])).catch((error: unknown) => emit({ type: "error", message: error instanceof Error ? error.message : String(error) }));
      },
      getTranscript: async () => [...session.transcript.values()],
      setModel: async (model, reasoningEffort) => {
        this.resolve(model);
        const previousModel = session.config.model;
        session.config = { ...session.config, model };
        if (reasoningEffort) session.config.reasoningEffort = reasoningEffort;
        else delete session.config.reasoningEffort;
        emit({ type: "model_change", model, previousModel, ...(reasoningEffort ? { reasoningEffort } : {}) });
      },
      setTools: async (tools) => {
        session.config = { ...session.config, tools };
      },
      abort: async () => {
        session.turn?.abort();
      },
      disconnect: async () => {
        // The session stays in memory for a resume; its servers are let go of (a resume opens them again).
        await this.closeMcp(session);
      },
    };
  }

  /**
   * Brings a session's system prompt and environment up to the current ones without changing what it already sent
   * (prefix.ts), and gives what this turn's message says about them. When something left the prompt, the conversation
   * starts from the new one instead, and what earlier messages said about it goes too.
   */
  private keepPrefix(session: NativeSession, current: { system: string; environment: string }): string | undefined {
    const next = nextPrefix(session.prefix, current);
    const changed = JSON.stringify(next.prefix) !== JSON.stringify(session.prefix);
    session.prefix = next.prefix;
    if (next.restarted) {
      for (const message of session.history) delete message.update;
      this.rewrite(session);
    } else if (changed) {
      this.save(session, [{ type: "prefix", prefix: next.prefix }]);
    }
    return next.update;
  }

  /** Says in the log, when it grows, that the model is answering without some of its earlier thinking. */
  private droppedThinking(session: NativeSession, blocks: number): void {
    if (blocks <= (session.droppedThinking ?? 0)) return;
    session.droppedThinking = blocks;
    this.options.log?.(`ARIA's own runtime: the model answered without ${blocks} of its earlier thinking blocks, because the prompt or the tools changed since they were written.`);
  }

  /**
   * Summarizes a session's conversation, before the turn's message, when it fills what its model should take
   * (`compactAt`; context.ts): with the engine's Utility model when it gives one (`summarize`), else the conversation's own.
   * The model then gets the summary and your message, and the log is written again, shorter. When no summary comes, the
   * turn goes on with the whole conversation, and the transcript says why.
   */
  private async compactIfFull(
    session: NativeSession,
    target: { provider: ModelProvider; id: string },
    signal: AbortSignal,
    emit: ConductorConfig["onEvent"],
    newId: (prefix: string) => string,
  ): Promise<void> {
    const limit = target.provider.models().find((model) => model.id === target.id)?.compactAt;
    if (limit === undefined || session.tokens === undefined || session.tokens < limit || session.history.length === 0) return;
    const conversation = renderConversation(session.history);
    const activity = newId("summary");
    emit({ type: "tool_start", toolCallId: activity, toolName: SUMMARIZE_ACTIVITY });
    let summary: string | undefined;
    let problem: string | undefined;
    try {
      const { summarize } = session.config;
      summary = (await summarize?.(conversation, signal).catch(() => undefined))?.trim() || undefined;
      if (!summary && !signal.aborted) summary = await this.summarizeWith(target, session.config.reasoningEffort, conversation, signal, emit);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      emit({ type: "tool_end", toolCallId: activity, success: summary !== undefined });
    }
    // Stopped meanwhile: the turn ends without asking the model, and the conversation stays as it was.
    if (signal.aborted) return;
    const record = (entry: TranscriptEntry) => {
      session.transcript.set(entry.id, entry);
      emit({ type: "transcript", entries: [entry] });
    };
    if (!summary) {
      const entry: TranscriptEntry = { kind: "info", id: newId("info"), at: Date.now(), level: "warning", text: `ARIA couldn't summarize the conversation to make room (${problem ?? "no summary came back"}), so the model still gets all of it.` };
      this.save(session, [{ type: "entry", entry }]);
      record(entry);
      return;
    }
    const removed = session.history.length;
    session.history.splice(0, removed, summaryMessage(summary));
    delete session.tokens;
    // No earlier thinking is left to keep, so the next turn starts from the prompt as it is now.
    delete session.prefix;
    delete session.droppedThinking;
    const detail = summary.length > MAX_SUMMARY_DETAIL ? { detail: summary.slice(0, MAX_SUMMARY_DETAIL), detailCut: summary.length - MAX_SUMMARY_DETAIL } : { detail: summary };
    const note: TranscriptEntry = {
      kind: "info",
      id: newId("info"),
      at: Date.now(),
      level: "info",
      text: `ARIA summarized the conversation to make room (${removed} earlier messages: yours, the answers and the tool calls). From here on the model works from the summary, not the details.`,
      ...detail,
    };
    session.transcript.set(note.id, note);
    this.rewrite(session);
    record(note);
  }

  /** A summary written by the conversation's own model, its cost counted as the session's; undefined when it didn't end. */
  private async summarizeWith(
    target: { provider: ModelProvider; id: string },
    effort: string | undefined,
    conversation: string,
    signal: AbortSignal,
    emit: ConductorConfig["onEvent"],
  ): Promise<string | undefined> {
    const answer = await target.provider.answer({
      model: target.id,
      ...(effort ? { effort } : {}),
      system: CONTEXT_SUMMARY_PROMPT,
      messages: [{ role: "user", parts: [{ type: "text", text: conversation }] }],
      tools: [],
      signal,
    });
    void this.nano(answer.costUsd).then((nanoAiu) => {
      if (nanoAiu > 0) emit({ type: "usage", nanoAiu });
    });
    return answer.stop === "end" && answer.text.trim() ? answer.text.trim() : undefined;
  }

  /**
   * Each tool call gets a failed result, so the conversation is one the model accepts again, and its step in the
   * transcript fails. All of it is kept, so it's said once.
   */
  private interrupt(session: NativeSession, calls: readonly ModelToolCall[], emit: ConductorConfig["onEvent"]): void {
    const message: ModelMessage = { role: "user", parts: calls.map((call) => ({ type: "tool_result", callId: call.id, content: INTERRUPTED, isError: true })) };
    session.history.push(message);
    const failed = calls.flatMap((call) => {
      const step = session.transcript.get(call.id);
      return step?.kind === "tool" && step.success === undefined ? [{ ...step, success: false, error: INTERRUPTED }] : [];
    });
    for (const step of failed) session.transcript.set(step.id, step);
    this.save(session, [{ type: "message", message }, ...failed.map((entry) => ({ type: "entry" as const, entry }))]);
    if (failed.length > 0) emit({ type: "transcript", entries: failed });
    emit({ type: "warning", warningType: "interrupted_tools", message: `ARIA closed while ${calls.length === 1 ? "a tool was" : `${calls.length} tools were`} running, so ${calls.length === 1 ? "it" : "they"} didn't finish.` });
  }

  async openWorker(): Promise<WorkerHandle> {
    throw notYet("workers");
  }

  async runMcpAction(): Promise<McpActionOutcome> {
    return { ok: false, error: notYet("MCP actions").message };
  }

  /**
   * The Timekeeper's session (Phase 5C): one turn with its own tool (`propose_timesheet`) and the read tools its scope
   * names, as the drafter's. Each MCP result goes to `onMcpToolResult` whole, as on Copilot's runtime, so the Timekeeper
   * reads the meetings, chats and logged time from it.
   */
  async runTimekeeper(request: TimekeeperSessionRequest): Promise<TimekeeperSessionResult> {
    const { onMcpToolResult } = request;
    return this.runReadSession(request, {
      timeoutMs: TIMEKEEPER_TIMEOUT_MS,
      maxModelCalls: TIMEKEEPER_MODEL_CALLS,
      ...(onMcpToolResult ? { onMcpResult: onMcpToolResult } : {}),
    });
  }

  /**
   * The tracker drafter's session (D83): one turn with its own tool (`propose_tracker_config`) and the server's read
   * tools. The loop asks `policy` before every MCP call, so `beforeTool` isn't needed here (D98).
   */
  async runTrackerDrafter(request: TrackerDrafterSessionRequest): Promise<TimekeeperSessionResult> {
    return this.runReadSession(request, { timeoutMs: DRAFTER_TIMEOUT_MS, maxModelCalls: DRAFTER_MODEL_CALLS });
  }

  /**
   * A short-lived session with custom tools and the MCP tools its scope names, every call judged by its policy, in no
   * session of its own (nothing is left behind): the Timekeeper's and the drafter's. Its cost goes to `onUsage`.
   */
  private async runReadSession(
    request: TrackerDrafterSessionRequest,
    limits: { timeoutMs: number; maxModelCalls: number; onMcpResult?: (wireName: string, result: unknown) => void },
  ): Promise<TimekeeperSessionResult> {
    if (request.signal?.aborted) return { ok: false, error: "Cancelled." };
    let target: { provider: ModelProvider; id: string };
    try {
      target = this.resolve(request.model);
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
    const mcp = await this.openMcp(request, (line) => this.options.log?.(line), request.signal);
    const costs: Promise<void>[] = [];
    let counter = 0;
    try {
      const result = await runTurn(request.prompt, {
        provider: target.provider,
        model: target.id,
        ...(request.reasoningEffort ? { effort: request.reasoningEffort } : {}),
        system: request.systemPrompt,
        // Its calls come seconds apart, each reading back what the one before it sent.
        cache: "5m",
        history: [],
        tools: request.tools,
        mcpTools: mcp.tools,
        policy: request.policy,
        ...(limits.onMcpResult ? { onMcpResult: limits.onMcpResult } : {}),
        ...(request.shapeResult ? { shapeMcpResult: request.shapeResult } : {}),
        timeoutMs: request.timeoutMs ?? limits.timeoutMs,
        maxModelCalls: limits.maxModelCalls,
        ...(request.signal ? { signal: request.signal } : {}),
        newId: (prefix) => `${prefix}-${request.sessionId}-${++counter}`,
        emit: ignore,
        record: ignore,
        onCost: (usd) =>
          void costs.push(
            this.nano(usd).then((nano) => {
              if (nano > 0) request.onUsage?.(nano);
            }),
          ),
      });
      await Promise.all(costs);
      return result.ok ? { ok: true } : { ok: false, error: result.error, ...(result.timedOut ? { timedOut: true } : {}) };
    } finally {
      await mcp.close();
    }
  }

  /** One turn without tools, in no session of its own (nothing is left behind); its cost goes to `onUsage`. */
  async runUtilitySummary(request: UtilitySummaryRequest): Promise<UtilitySummaryResult> {
    if (request.signal?.aborted) return { ok: false, error: "Cancelled." };
    let target: { provider: ModelProvider; id: string };
    try {
      target = this.resolve(request.model);
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
    const costs: Promise<void>[] = [];
    let counter = 0;
    const result = await runTurn(request.prompt, {
      provider: target.provider,
      model: target.id,
      ...(request.reasoningEffort ? { effort: request.reasoningEffort } : {}),
      system: request.systemPrompt,
      history: [],
      tools: [],
      timeoutMs: request.timeoutMs ?? SUMMARY_TIMEOUT_MS,
      ...(request.signal ? { signal: request.signal } : {}),
      newId: (prefix) => `${prefix}-${request.sessionId}-${++counter}`,
      // A summary is no session anyone watches: its events and transcript go nowhere.
      emit: ignore,
      record: ignore,
      onCost: (usd) =>
        void costs.push(
          this.nano(usd).then((nano) => {
            if (nano > 0) request.onUsage?.(nano);
          }),
        ),
    });
    await Promise.all(costs);
    if (!result.ok) return { ok: false, error: result.error };
    const text = result.text.trim();
    return text ? { ok: true, text } : { ok: false, error: "The utility model returned an empty summary." };
  }
}
