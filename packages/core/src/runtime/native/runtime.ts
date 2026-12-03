/**
 * ARIA's own runtime (D92, docs/standalone-harness-plan.md): sessions on ARIA's loop and the providers' models, next to
 * Copilot's runtime behind `RoutingRuntime`. Phase 1 runs the Utility summaries on it. Its sessions live in memory for
 * now: the Conductor needs a store of its own first (Phase 3), so the switch doesn't move it here yet, but the runtime
 * contract runs it to check the loop. MCP, the helper sessions and workers stay on Copilot's.
 */
import type { TranscriptEntry } from "@aria/protocol";
import type {
  AgentRuntime,
  ConductorConfig,
  ConductorHandle,
  McpActionOutcome,
  RuntimeModel,
  SignInStart,
  TimekeeperSessionResult,
  ToolInventory,
  UtilitySummaryRequest,
  UtilitySummaryResult,
  WorkerHandle,
} from "../types.ts";
import type { SessionKind } from "../routing.ts";
import { AnthropicProvider } from "./anthropic.ts";
import { creditsPerUsd, usdToNano } from "./credits.ts";
import { runTurn } from "./loop.ts";
import type { ModelMessage, ModelProvider } from "./model.ts";

/** The kinds of session ARIA's own runtime runs so far (what `ARIA_NATIVE_RUNTIME` can move to it). */
export const NATIVE_KINDS: readonly SessionKind[] = ["utility"];

/** How long a summary may take, every model call included, when the caller doesn't say. */
const SUMMARY_TIMEOUT_MS = 60_000;

export interface NativeRuntimeOptions {
  /** Whose models it runs (default: Anthropic's). */
  providers?: ModelProvider[];
  /** Copilot's models, whose prices give the AI-credit rate (D92). */
  copilotModels?: () => Promise<RuntimeModel[]>;
  /** AI credits per US dollar, set by hand; it wins over the rate from Copilot's prices. */
  creditsPerUsd?: number;
  /** Where to say what it couldn't do (no rate, so costs aren't counted). */
  log?: (line: string) => void;
}

interface NativeSession {
  config: ConductorConfig;
  history: ModelMessage[];
  transcript: Map<string, TranscriptEntry>;
  counter: number;
  /** Turns run one after another, each after the one before has ended. */
  queue: Promise<void>;
  turn?: AbortController;
}

const ignore = (): void => undefined;

const notYet = (what: string) => new Error(`ARIA's own runtime doesn't run ${what} yet; it runs on Copilot's.`);

export class NativeRuntime implements AgentRuntime {
  private running = false;
  private readonly providers: ModelProvider[];
  private readonly sessions = new Map<string, NativeSession>();
  private rate: Promise<number | undefined> | undefined;
  private warnedNoRate = false;

  constructor(private readonly options: NativeRuntimeOptions = {}) {
    this.providers = options.providers ?? [new AnthropicProvider()];
  }

  async start(): Promise<void> {
    this.running = true;
  }

  async stop(): Promise<void> {
    this.running = false;
    for (const session of this.sessions.values()) session.turn?.abort();
  }

  async isAlive(): Promise<boolean> {
    return this.running;
  }

  /** AI credits per US dollar: the one set by hand, else Copilot's prices', found once; undefined when there's neither. */
  private creditRate(): Promise<number | undefined> {
    if (this.options.creditsPerUsd !== undefined) return Promise.resolve(this.options.creditsPerUsd);
    this.rate ??= (async () => {
      const copilot = await this.options.copilotModels?.().catch(() => []);
      const rate = creditsPerUsd(copilot ?? [], this.providers.flatMap((p) => p.models()));
      // Copilot's list may simply not be there yet: ask again next time.
      if (rate === undefined) this.rate = undefined;
      return rate;
    })();
    return this.rate;
  }

  /** Nano AI credits for this cost, saying once when there's no rate to count it at. */
  private async nano(usd: number): Promise<number> {
    if (usd <= 0) return 0;
    const rate = await this.creditRate();
    if (rate === undefined && !this.warnedNoRate) {
      this.warnedNoRate = true;
      this.options.log?.("ARIA's own runtime has no AI-credit rate (no model of its own has a Copilot price), so what it spends isn't counted in the daily budget.");
    }
    return usdToNano(usd, rate);
  }

  async listModels(): Promise<RuntimeModel[]> {
    const rate = await this.creditRate();
    return this.providers.flatMap((provider) =>
      provider.models().map((model) => ({
        id: `${provider.name}/${model.id}`,
        name: model.name,
        ...(model.category ? { category: model.category } : {}),
        ...(rate !== undefined && model.inputUsd !== undefined ? { inputPrice: model.inputUsd * rate } : {}),
        ...(rate !== undefined && model.outputUsd !== undefined ? { outputPrice: model.outputUsd * rate } : {}),
        efforts: [...model.efforts],
        enabled: true,
      })),
    );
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
    return this.sessions.has(sessionId);
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.get(sessionId)?.turn?.abort();
    this.sessions.delete(sessionId);
  }

  async openConductor(config: ConductorConfig): Promise<ConductorHandle> {
    this.resolve(config.model);
    const existing = this.sessions.get(config.sessionId);
    const session: NativeSession = existing ?? { config, history: [], transcript: new Map(), counter: 0, queue: Promise.resolve() };
    session.config = config;
    this.sessions.set(config.sessionId, session);
    const emit = (event: Parameters<ConductorConfig["onEvent"]>[0]) => session.config.onEvent(event);

    const play = async (text: string) => {
      const { config: current } = session;
      const { provider, id } = this.resolve(current.model);
      const turn = new AbortController();
      session.turn = turn;
      try {
        await runTurn(text, {
          provider,
          model: id,
          ...(current.reasoningEffort ? { effort: current.reasoningEffort } : {}),
          system: current.systemPrompt,
          history: session.history,
          tools: current.tools,
          policy: current.policy,
          signal: turn.signal,
          newId: (prefix) => `${prefix}-${current.sessionId}-${++session.counter}`,
          emit,
          record: (entry) => {
            session.transcript.set(entry.id, entry);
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
      resumed: existing !== undefined,
      send: async (text) => {
        if (!this.sessions.has(config.sessionId)) throw new Error("This session was deleted.");
        session.queue = session.queue.then(() => play(text)).catch((error: unknown) => emit({ type: "error", message: error instanceof Error ? error.message : String(error) }));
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
        // In memory, there's nothing to let go of; the session stays for a resume.
      },
    };
  }

  async openWorker(): Promise<WorkerHandle> {
    throw notYet("workers");
  }

  async runMcpAction(): Promise<McpActionOutcome> {
    return { ok: false, error: notYet("MCP actions").message };
  }

  async runTimekeeper(): Promise<TimekeeperSessionResult> {
    return { ok: false, error: notYet("the Timekeeper").message };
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
