/**
 * Drafting a tracker config (D83, docs/tracker-setup-plan.md §4): `/tracker new <server>` or Draft a config… on a
 * server's card.
 *
 * 1. Plain code finds the server's read tools ARIA may call on its own (`drafterScope`), with their descriptions and
 *    input schemas, and the server's other tools (for the time-log writes a config names).
 * 2. A short-lived session gets those reads and `propose_tracker_config`, and no write tool. It reads what it needs and
 *    proposes a config. A large answer reaches its model as a sample (`sample.ts`), and every read goes past the
 *    policy, read-only ones too (D98).
 * 3. Plain code finishes each proposal (`finishDraft`: the keys that reach prompts are its own) and runs the loader.
 *    A draft that doesn't load gets its `path: message` lines back, up to `MAX_INVALID` times.
 * 4. A draft that loads is tried (Try it, D82: the same reads, on that server, with no model) and the report goes back,
 *    up to `MAX_TRIES` times, or until a draft reads well.
 * 5. The card shows the best draft that loaded, its report, what ARIA would read without asking and the writes reserved
 *    for the Time view, with Import and Discard. Nothing is written to the trackers folder before Import.
 */
import { randomUUID } from "node:crypto";
import { draftReadsText, type CardItem, type TrackerDraft, type TrackerDraftCardPayload, type TrackerDraftReads, type TrackerTryReport } from "@aria/protocol";
import { z } from "zod";
import type { RuntimeMcpServerConfig } from "../../integrations/config.ts";
import { serverWirePrefix } from "../../integrations/scope.ts";
import type { AgentRuntime, AriaTool, PermissionAsk, PermissionVerdict } from "../../runtime/types.ts";
import { epochToLocalWallTime } from "../../timekeeper/checks.ts";
import { cleanUntrustedText } from "../../util/clean-text.ts";
import type { Logger } from "../../util/logger.ts";
import { parseTrackerConfig } from "../config/load.ts";
import { createConfigTracker } from "../config/tracker.ts";
import type { ReadToolContext } from "../servers.ts";
import { trackerReads, trackerReserved } from "../setup.ts";
import { previousWorkday } from "../try.ts";
import type { TaskTracker } from "../types.ts";
import { draftId, finishDraft, OWN_KEYS } from "./own.ts";
import { DRAFTER_SYSTEM_PROMPT, drafterPrompt } from "./prompt.ts";
import { sampleAnswer } from "./sample.ts";
import { DRAFTER_READ_MS, DRAFTER_TIMEOUT_MS, DrafterPolicy, drafterScope, MAX_DRAFTER_READS, PROPOSE_TOOL, type DrafterScope } from "./scope.ts";

export type TrackerDraftCard = Extract<CardItem, { cardType: "tracker_draft" }>;

/** Drafts that don't load, and drafts that are tried, before the drafter stops. */
export const MAX_INVALID = 5;
export const MAX_TRIES = 3;
const ERROR_MAX = 300;

/** What Import did with a draft's text (the engine's Import config… without the file dialog). */
export type DraftImportOutcome =
  | { status: "imported"; file: string; replaced: boolean; note?: string }
  | { status: "exists"; file: string; existingHash?: string; active: boolean }
  | { status: "invalid"; errors: string[] }
  | { status: "failed"; error: string };

export interface TrackerDrafterDeps {
  runtime: AgentRuntime;
  runtimeReady(): boolean;
  /**
   * The runtime a draft from `server` runs on: the drafter's, or Copilot's when the drafter's is ARIA's own and ARIA
   * can't reach the server itself. Undefined: the routing decides.
   */
  runtimeFor?(server: string): "copilot" | "native" | undefined;
  /**
   * The model that drafts: the Timekeeper's, which already reads tracker answers (on the draft's runtime, the same
   * model there). An error when that runtime has no such model.
   */
  model(runtime?: "copilot" | "native"): { model: string; reasoningEffort?: string } | { error: string } | undefined;
  readContext(): ReadToolContext;
  mcpServersForScope?(options: { disabledMcpServers: readonly string[]; allowedWireTools: readonly string[]; runtime?: "copilot" | "native" }): Record<string, RuntimeMcpServerConfig>;
  pluginDirectories?(): readonly string[];
  /** The ids of the configs in the trackers folder (a draft takes another). */
  takenIds(): ReadonlySet<string>;
  /** Try it (D82) with a tracker that isn't in the folder, on `server`. */
  tryReads(tracker: TaskTracker, server: string): Promise<TrackerTryReport>;
  importText(text: string, replace: boolean): DraftImportOutcome;
  helperId(): string;
  helperDone(id: string): void;
  card(cardId: string): TrackerDraftCard | undefined;
  cards(): TrackerDraftCard[];
  saveCard(card: TrackerDraftCard): void;
  /** What the session costs, toward the daily budget (D75); and whether today's is used up. */
  onUsage?(nanoAiu: number): void;
  budgetReached?(): boolean;
  now(): number;
  zone(): string;
  shutdownWaitMs?: number;
  /** ARIA's log: each call of the drafting session by name, size and time, never an answer's text. */
  log?: Logger;
}

const STATE_RANK = { failed: 0, warning: 1, ok: 2 } as const;
const cleanError = (error: unknown) => cleanUntrustedText(error instanceof Error ? error.message : String(error), ERROR_MAX);

/** The report as the session gets it: per read what was read and left out, with the server's own text under `fromServer`. */
export function reportForModel(report: TrackerTryReport): unknown {
  return {
    state: report.state,
    steps: report.steps.map((step) => ({
      part: step.part,
      state: step.state,
      ...(step.tool ? { tool: step.tool } : {}),
      ...(step.args ? { args: step.args } : {}),
      ...(step.date ? { date: step.date } : {}),
      ...(step.items !== undefined ? { items: step.items } : {}),
      ...(step.read !== undefined ? { read: step.read } : {}),
      ...(step.note ? { note: step.note } : {}),
      ...(step.dropped?.length ? { leftOut: step.dropped.map((d) => ({ count: d.count, reason: d.reason, key: d.key })) } : {}),
      ...(step.fields?.length
        ? { fields: step.fields.map((f) => `${f.key}: found on ${f.found} of ${step.read ?? 0}${f.expected ? (f.found === 0 ? " (expected: check its path)" : "") : " (often empty)"}`) }
        : {}),
      ...(step.keys?.length ? { answerKeys: step.keys } : {}),
      ...(step.samples?.length || step.raw || step.dropped?.some((d) => d.example)
        ? {
            fromServer: {
              ...(step.samples?.length ? { samples: step.samples } : {}),
              ...(step.dropped?.some((d) => d.example) ? { leftOutExamples: step.dropped.flatMap((d) => (d.example ? [d.example] : [])) } : {}),
              ...(step.raw ? { answerStart: step.raw } : {}),
            },
          }
        : {}),
    })),
  };
}

interface Running {
  cardId: string;
  server: string;
  abort: AbortController;
  promise: Promise<void>;
}

/** One drafting run's tally, and the best draft that loaded. */
interface Tally {
  proposed: number;
  invalid: number;
  loaded: number;
  tried: number;
  done: boolean;
  best?: { draft: TrackerDraft; report: TrackerTryReport };
  lastErrors?: string[];
  reads?: TrackerDraftReads;
}

/** Why there is no draft, with what the session did: a failure with no trace can't be looked into (D98). */
function failureText({ proposed, reads }: Tally, sessionError: string | undefined, timedOut: boolean): string {
  const drafts = proposed === 0 ? "" : proposed === 1 ? "The draft didn't load" : `None of the ${proposed} drafts loaded`;
  const made = reads ? draftReadsText(reads) : "";
  if (timedOut) return [`No draft after ${DRAFTER_TIMEOUT_MS / 60_000} minutes: ${made || "no reads"}.`, drafts && `${drafts}.`].filter(Boolean).join(" ");
  const after = made ? `, after ${made}` : "";
  if (sessionError) return `The drafting session stopped before a draft loaded${after}: ${sessionError}`;
  return `${drafts || "The drafter proposed no config"}${after}.`;
}

const ProposeArgs = z.object({
  config: z.record(z.string(), z.unknown()).describe(`The whole tracker config as an object, without the keys ARIA writes itself (${OWN_KEYS.join(", ")}).`),
});
type ProposeArgs = z.infer<typeof ProposeArgs>;

export class TrackerDrafter {
  private running: Running | undefined;
  private stopped = false;

  constructor(private readonly deps: TrackerDrafterDeps) {}

  /** The card of the draft being made, if any. */
  get drafting(): string | undefined {
    return this.running?.cardId;
  }

  /** At start: a card that was drafting when ARIA closed has no session any more. */
  recover(): void {
    for (const card of this.deps.cards()) {
      if (card.payload.status === "drafting") this.update(card.id, { status: "failed", error: "ARIA closed while it was drafting. Draft again to start over.", endedAt: this.deps.now() });
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const running = this.running;
    if (!running) return;
    running.abort.abort();
    await Promise.race([running.promise, new Promise((resolve) => setTimeout(resolve, this.deps.shutdownWaitMs ?? 5_000))]);
  }

  /** Starts drafting a config from `server`: the card's id, or why it can't. */
  start(server: string): { cardId: string } | { error: string } {
    if (this.stopped) return { error: "ARIA is closing." };
    if (this.running) return { error: `ARIA is already drafting a config from ${this.running.server}. Wait for its card, or Discard it.` };
    if (!this.deps.runtimeReady()) return { error: "ARIA's runtime isn't ready right now." };
    const run = this.deps.runtime.runTrackerDrafter?.bind(this.deps.runtime);
    if (!run) return { error: "This runtime can't draft configs." };
    const runtime = this.deps.runtimeFor?.(server);
    const model = this.deps.model(runtime);
    if (!model) return { error: "The drafter uses the Timekeeper's model, and none is picked. Pick one in Customize › Models, then draft again." };
    if ("error" in model) return { error: model.error };
    if (this.deps.budgetReached?.()) return { error: "Today's AI credit budget is used up, so ARIA won't start a drafting session. Raise it with /budget daily, or draft tomorrow." };
    const ctx = this.deps.readContext();
    const scoped = drafterScope(server, ctx.catalog, ctx.toolRules, ctx.mcpConfig);
    if (!scoped.ok) return { error: scoped.error };

    const now = this.deps.now();
    const card: TrackerDraftCard = {
      kind: "card",
      id: `tracker-draft-${randomUUID()}`,
      cardType: "tracker_draft",
      createdAt: now,
      payload: { server, status: "drafting", revision: 0, startedAt: now, attempts: { proposed: 0, loaded: 0, tried: 0 } },
    };
    this.deps.saveCard(card);
    const abort = new AbortController();
    const promise = this.run(card.id, server, scoped.scope, model, runtime, abort.signal, run)
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        this.deps.log?.warn("Drafting stopped", { server, error: cleanError(error) });
        this.update(card.id, { status: "failed", error: `Drafting stopped: ${cleanError(error)}`, endedAt: this.deps.now() });
      })
      .finally(() => {
        if (this.running?.cardId === card.id) this.running = undefined;
      });
    this.running = { cardId: card.id, server, abort, promise };
    return { cardId: card.id };
  }

  /** Discard on the card, and Stop while it drafts: nothing is written. */
  discard(cardId: string): void {
    const card = this.deps.card(cardId);
    if (!card) throw new Error("That draft card is gone.");
    if (card.payload.status === "imported") throw new Error(`That draft is imported already, as ${card.payload.imported?.file ?? "a config"}.`);
    if (card.payload.status === "discarded") return;
    if (this.running?.cardId === cardId) this.running.abort.abort();
    this.update(cardId, { status: "discarded", endedAt: this.deps.now() });
  }

  /** Import on the card: the draft of `revision` goes into the trackers folder, as Import config… would put it. */
  importDraft(cardId: string, revision: number, replace = false): void {
    const card = this.deps.card(cardId);
    if (!card) throw new Error("That draft card is gone.");
    const { payload } = card;
    if (payload.status !== "ready" || !payload.draft) throw new Error("There is no draft to import on this card.");
    if (payload.revision !== revision) throw new Error("The draft changed since you looked at it. Look at it again, then Import.");
    const outcome = this.deps.importText(payload.draft.text, replace);
    switch (outcome.status) {
      case "exists":
        this.update(cardId, { exists: { file: outcome.file, ...(outcome.existingHash ? { existingHash: outcome.existingHash } : {}), active: outcome.active } });
        return;
      case "invalid":
        throw new Error(`The draft doesn't load any more: ${outcome.errors.slice(0, 3).join("; ")}`);
      case "failed":
        throw new Error(outcome.error);
      case "imported":
        this.update(cardId, {
          status: "imported",
          imported: { file: outcome.file, replaced: outcome.replaced, ...(outcome.note ? { note: outcome.note } : {}) },
          endedAt: this.deps.now(),
        }, ["exists"]);
    }
  }

  /**
   * A change to a card, as a new revision (`clear` takes keys out); none once it was discarded or imported, but for
   * that: a run that ends after Discard says nothing.
   */
  private update(cardId: string, patch: Partial<TrackerDraftCardPayload>, clear: ReadonlyArray<keyof TrackerDraftCardPayload> = []): void {
    const card = this.deps.card(cardId);
    if (!card) return;
    if (card.payload.status === "discarded" || (card.payload.status === "imported" && patch.status !== "imported")) return;
    const payload: TrackerDraftCardPayload = { ...card.payload, ...patch, revision: card.payload.revision + 1 };
    for (const key of clear) delete payload[key];
    this.deps.saveCard({ ...card, payload, updatedAt: this.deps.now() });
  }

  /**
   * The drafting session's MCP calls: the policy decides each (the pre-tool hook asks it for read-only ones too), the
   * card counts them, the log names them, and a large answer is sampled for the model (D98).
   */
  private sessionCalls(server: string, policy: DrafterPolicy, tally: Tally, progress: () => void) {
    const prefix = serverWirePrefix(server);
    const toolOf = (wire: string) => (wire.startsWith(prefix) ? wire.slice(prefix.length) : wire);
    /** The calls with no answer yet, by wire name: when each started, and which read it was. */
    const open = new Map<string, Array<{ at: number; read: number }>>();
    const decide = (ask: PermissionAsk): PermissionVerdict => {
      const verdict = policy.decide(ask);
      if (ask.kind !== "mcp") return verdict;
      const tool = toolOf(ask.tool);
      if (!verdict.approve) {
        this.deps.log?.info("Refused a read", { server, tool, reason: verdict.reason });
        return verdict;
      }
      open.set(ask.tool, [...(open.get(ask.tool) ?? []), { at: this.deps.now(), read: policy.readCount }]);
      tally.reads = { count: policy.readCount, last: tool };
      progress();
      return verdict;
    };
    const answered = ({ tool: wire, texts, failed }: { tool: string; texts: readonly string[]; failed?: boolean }): string | undefined => {
      const call = open.get(wire)?.shift();
      const size = texts.reduce((sum, text) => sum + Buffer.byteLength(text, "utf8"), 0);
      let sample: string | undefined;
      try {
        sample = failed ? undefined : sampleAnswer(texts);
      } catch (error) {
        this.deps.log?.warn("Couldn't shorten an answer", { server, tool: toolOf(wire), error: cleanError(error) });
      }
      this.deps.log?.info(failed ? "A read failed" : "Read", {
        server,
        tool: toolOf(wire),
        ...(failed ? {} : { bytes: size }),
        ...(sample === undefined ? {} : { sampledTo: Buffer.byteLength(sample, "utf8") }),
        ...(call ? { ms: this.deps.now() - call.at } : {}),
      });
      if (call && tally.reads?.count === call.read) {
        tally.reads = { ...tally.reads, ...(failed ? { failed: true } : { bytes: size }) };
        progress();
      }
      return sample;
    };
    return { decide, answered };
  }

  private async run(
    cardId: string,
    server: string,
    scope: DrafterScope,
    model: { model: string; reasoningEffort?: string },
    runtime: "copilot" | "native" | undefined,
    signal: AbortSignal,
    runSession: NonNullable<AgentRuntime["runTrackerDrafter"]>,
  ): Promise<void> {
    const id = draftId(server, this.deps.takenIds());
    const startedAt = this.deps.now();
    const tally: Tally = { proposed: 0, invalid: 0, loaded: 0, tried: 0, done: false };
    const timeUp = () => tally.proposed === 0 && this.deps.now() - startedAt >= DRAFTER_READ_MS;
    const policy = new DrafterPolicy(scope.readWires, () => tally.done, MAX_DRAFTER_READS, timeUp);
    const attempts = () => ({ proposed: tally.proposed, loaded: tally.loaded, tried: tally.tried });
    const soFar = () => ({ attempts: attempts(), ...(tally.reads ? { reads: tally.reads } : {}), ...(tally.best ? tally.best : {}) });
    const progress = () => this.update(cardId, soFar());
    const calls = this.sessionCalls(server, policy, tally, progress);

    const propose: AriaTool<ProposeArgs> = {
      name: PROPOSE_TOOL,
      description:
        "Propose the tracker config. ARIA finishes it (the keys it writes itself), checks it with its loader and, once it loads, tries its reads on the server and answers with what it read.",
      parameters: ProposeArgs,
      readOnly: true,
      handler: async ({ config }) => {
        if (tally.done || signal.aborted) return { done: true, next: "The draft is done. End your turn now, without calling any tool." };
        tally.proposed++;
        const finished = finishDraft(config, { id, server, tools: scope.toolNames });
        const leftOut = finished.ok && finished.removed.length > 0 ? { leftOut: `ARIA writes these itself, so it took them out: ${finished.removed.join(", ")}` } : {};
        const parsed = finished.ok ? parseTrackerConfig(finished.text) : { ok: false as const, errors: [finished.error] };
        if (!parsed.ok || !finished.ok) {
          tally.invalid++;
          tally.lastErrors = parsed.ok ? [] : parsed.errors;
          tally.done = tally.invalid >= MAX_INVALID;
          this.deps.log?.info("A proposed config didn't load", { server, errors: tally.lastErrors.length });
          progress();
          return {
            loaded: false,
            errors: tally.lastErrors,
            ...leftOut,
            done: tally.done,
            next: tally.done ? "No attempts are left. End your turn now." : `Fix each error and call ${PROPOSE_TOOL} again (${MAX_INVALID - tally.invalid} attempts left).`,
          };
        }
        tally.loaded++;
        const tracker = createConfigTracker(parsed.config, { hash: parsed.hash, servers: [server] });
        let report: TrackerTryReport;
        const tryStarted = this.deps.now();
        try {
          report = await this.deps.tryReads(tracker, server);
        } catch (error) {
          report = { label: tracker.label, server, at: this.deps.now(), state: "failed", steps: [{ part: "myWork", state: "failed", note: `Try it couldn't run: ${cleanError(error)}` }] };
        }
        tally.tried++;
        this.deps.log?.info("Tried a proposed config", { server, state: report.state, ms: this.deps.now() - tryStarted });
        const draft: TrackerDraft = {
          text: finished.text,
          id,
          label: parsed.config.label,
          file: `${id}.json`,
          hash: parsed.hash,
          reads: trackerReads(tracker),
          reserved: trackerReserved(tracker),
          taskLink: parsed.config.info.urlTemplate,
        };
        if (!tally.best || STATE_RANK[report.state] >= STATE_RANK[tally.best.report.state]) tally.best = { draft, report };
        tally.done = report.state === "ok" || tally.tried >= MAX_TRIES;
        progress();
        return {
          loaded: true,
          ...leftOut,
          report: reportForModel(report),
          done: tally.done,
          next:
            report.state === "ok"
              ? "The draft reads well. End your turn now with one short sentence."
              : tally.done
                ? "No tries are left. End your turn now with one short sentence."
                : `Fix what the report shows and call ${PROPOSE_TOOL} again (${MAX_TRIES - tally.tried} tries left).`,
        };
      },
    };

    const mcpServers = this.deps.mcpServersForScope?.({ disabledMcpServers: scope.disabledMcpServers, allowedWireTools: scope.availableTools, ...(runtime ? { runtime } : {}) });
    const pluginDirectories = this.deps.pluginDirectories?.();
    const today = epochToLocalWallTime(this.deps.now(), this.deps.zone()).date;
    const prompt = drafterPrompt({
      server,
      prefix: serverWirePrefix(server),
      today,
      previousWorkday: previousWorkday(today),
      zone: this.deps.zone(),
      reads: scope.reads,
      others: scope.others,
    });
    const sessionId = this.deps.helperId();
    this.deps.log?.info("Drafting a tracker config", { server, model: model.model });
    let sessionError: string | undefined;
    let timedOut: boolean;
    try {
      const result = await runSession({
        sessionId,
        model: model.model,
        ...(model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}),
        systemPrompt: DRAFTER_SYSTEM_PROMPT,
        prompt,
        tools: [propose],
        availableTools: scope.availableTools,
        disabledMcpServers: scope.disabledMcpServers,
        ...(mcpServers && Object.keys(mcpServers).length > 0 ? { mcpServers } : {}),
        ...(pluginDirectories?.length ? { pluginDirectories: [...pluginDirectories] } : {}),
        policy: { decide: calls.decide },
        beforeTool: ({ tool, args }) => calls.decide({ kind: "mcp", server, tool, args }),
        shapeResult: calls.answered,
        timeoutMs: DRAFTER_TIMEOUT_MS,
        ...(this.deps.onUsage ? { onUsage: (nano: number) => this.deps.onUsage!(nano) } : {}),
        ...(runtime ? { runtime } : {}),
        signal,
      });
      if (!result.ok && result.error) sessionError = cleanError(result.error);
      timedOut = !result.ok && result.timedOut === true;
    } finally {
      this.deps.helperDone(sessionId);
    }
    if (signal.aborted) return;
    this.deps.log?.info("Drafting ended", { server, ms: this.deps.now() - startedAt, ...attempts(), reads: policy.readCount, ...(sessionError ? { error: sessionError } : {}) });
    if (tally.best) {
      this.update(cardId, { status: "ready", ...soFar(), endedAt: this.deps.now() });
      return;
    }
    const error = failureText(tally, sessionError, timedOut);
    this.update(cardId, { status: "failed", ...soFar(), error, ...(tally.lastErrors?.length ? { errors: tally.lastErrors } : {}), endedAt: this.deps.now() });
  }
}
