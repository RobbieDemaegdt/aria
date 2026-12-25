/**
 * What ARIA does by itself, behind Customize › Proactive (docs/proactive-plan.md): your rules for what matters, what they
 * filtered, and the rules offered from your feedback.
 */
import {
  GitHubRulesSchema,
  MailRulesSchema,
  type AttentionSettings,
  type EngineEvent,
  type FilterAiStatus,
  type FilterLogEntry,
  type FilterRuleOffer,
  type CardItem,
  type FilterSource,
  type ProactiveSettings,
  type ProactiveState,
  type SetProactiveInput,
  type Suggestion,
  type Task,
  type TaskPlan,
  type TrackerUpdateCardPayload,
  type TryFilterResult,
  type TryFilterRulesInput,
  type UtilitySettings,
} from "@aria/protocol";
import { inboxRuleOffers } from "../filters/github.ts";
import { mailRuleOffers } from "../filters/mail.ts";
import { createHash, randomUUID } from "node:crypto";
import type { AttentionEvent } from "../attention/attention.ts";
import type { Clock } from "../attention/clock.ts";
import type { TaskTracker } from "../trackers/types.ts";
import { planTask, type PlannerDeps } from "./planner.ts";
import { Suggestions, type SuggestionsDeps } from "./suggestions.ts";
import type { UtilitySummaryRequest, UtilitySummaryResult } from "../runtime/types.ts";
import type { FilterLogRecord, Store, SuggestionRow } from "../store/store.ts";
import type { KnownOutlookMail, OutlookWatcher } from "../watchers/outlook.ts";
import { InboxSorter, type InboxBatchCard, type InboxSorterDeps } from "./inbox-sorter.ts";
import { patchProactiveSettings, readProactiveSettings } from "./settings.ts";

const DAY_MS = 24 * 60 * 60_000;
/** How long Hidden shows what was filtered. */
export const HIDDEN_DAYS = 7;
/** How long the log keeps anything. */
export const FILTER_LOG_DAYS = 30;

export interface ProactiveDeps {
  db: () => Store;
  isOpen: () => boolean;
  clock: Clock;
  /** Today, in your time zone. */
  today: () => string;
  emit: (event: EngineEvent) => void;
  attentionSettings: () => AttentionSettings;
  utilitySettings: () => UtilitySettings;
  runUtility: ((request: UtilitySummaryRequest) => Promise<UtilitySummaryResult>) | undefined;
  budgetReached: () => boolean;
  outlook: () => OutlookWatcher | undefined;
  /** GitHub, and the inbox watch. */
  inbox: Pick<InboxSorterDeps, "github" | "inbox" | "markedRead">;
  tracker: () => TaskTracker;
  /** Names and addresses that are yours, as a comment's author. */
  yourNames: () => readonly string[];
  /** Everything a plan needs but the settings. */
  planner: Omit<PlannerDeps, "mapping" | "model"> & { model: (profileId: string | undefined) => ReturnType<PlannerDeps["model"]> };
  startPlan: (input: { repoId: number; title: string; brief: string; trackerTaskId: string; profileId?: string | undefined }) => Promise<Task>;
  queue: Pick<SuggestionsDeps, "ready" | "tasksWaiting" | "spent">;
  attention: (event: AttentionEvent) => void;
  digest: (line: string) => void;
  saveCard: (card: InboxBatchCard | SuggestionsCard) => void;
  removeCard: (cardId: string) => void;
  log: (line: string) => void;
}

export type SuggestionsCard = Extract<CardItem, { cardType: "suggestions" }>;
const PLAN = "task_plan";
/** What the window shows of the queue: the newest. */
const SHOWN = 30;

export class Proactive {
  private cached: ProactiveSettings | undefined;

  private readonly sorter: InboxSorter;
  private readonly suggestions: Suggestions;

  constructor(private readonly deps: ProactiveDeps) {
    this.sorter = new InboxSorter({
      ...deps.inbox,
      db: deps.db,
      now: () => deps.clock.now(),
      settings: () => ({ ...this.settings().github, sort: this.settings().enabled && this.settings().github.sort }),
      ai: () => this.ai(),
      utilitySettings: deps.utilitySettings,
      runUtility: deps.runUtility,
      saveCard: deps.saveCard,
      removeCard: deps.removeCard,
      changed: () => this.changed(),
      log: deps.log,
    });
    this.suggestions = new Suggestions({
      ...deps.queue,
      db: deps.db,
      clock: deps.clock,
      today: deps.today,
      enabled: () => this.settings().enabled,
      limits: () => this.settings().limits,
      dailyLimit: () => this.settings().plans.dailyLimit,
      budgetReached: deps.budgetReached,
      prepare: (work) => planTask({ ...deps.planner, mapping: () => this.settings().plans.projects, model: () => deps.planner.model(this.settings().plans.profileId) }, work),
      changed: (row) => this.suggestionChanged(row),
      log: deps.log,
    });
  }

  /** The runtime is up: what waits can be prepared. */
  start(): void {
    this.suggestions.start();
    this.suggestions.pump();
  }

  async stop(): Promise<void> {
    this.sorter.stop();
    await this.suggestions.stop();
  }

  /** What anything here costs, toward what ARIA may spend by itself. */
  recordUsage(nanoAiu: number): void {
    if (this.deps.isOpen()) this.suggestions.recordUsage(nanoAiu);
  }

  settings(): ProactiveSettings {
    return (this.cached ??= readProactiveSettings(this.deps.db()));
  }

  mailAi(): FilterAiStatus {
    return this.deps.attentionSettings().outlookTriageMode === "rules_only" ? "rules_only" : this.ai();
  }

  private ai(): FilterAiStatus {
    const utility = this.deps.utilitySettings();
    if (!utility.enabled || !utility.model || !this.deps.runUtility) return "utility_off";
    return this.deps.budgetReached() || this.suggestions.limitReached() ? "budget" : "on";
  }

  state(): ProactiveState {
    const outlook = this.deps.outlook();
    const suggested = outlook?.suggestedAddress();
    return {
      settings: this.settings(),
      mail: { detectedAddresses: outlook?.detectedAddresses() ?? [], ...(suggested ? { suggestedAddress: suggested } : {}), ai: this.mailAi() },
      github: { ai: this.ai(), ...(this.sorter.problem ? { problem: this.sorter.problem } : {}) },
      suggestions: this.shownSuggestions(),
      today: { credits: this.suggestions.creditsToday, plans: this.suggestions.usage().made[PLAN] ?? 0, markedRead: this.markedReadToday() },
    };
  }

  private lastEmitted = "";

  /** Tells the window when something it shows here changed. */
  changed(): void {
    if (!this.deps.isOpen()) return;
    const state = this.state();
    const text = JSON.stringify(state);
    if (text === this.lastEmitted) return;
    this.lastEmitted = text;
    this.deps.emit({ type: "proactive", proactive: state });
  }

  /** The emails that are here are judged again at once: hard rules cost nothing, new AI rules ask the model. */
  set(input: SetProactiveInput): ProactiveState {
    this.cached = patchProactiveSettings(this.deps.db(), input);
    this.changed();
    if (input.mail) void this.deps.outlook()?.rejudge().then(() => this.changed());
    this.suggestions.pump();
    if (input.github || input.enabled !== undefined) {
      this.sorter.problem = undefined;
      void this.sorter.sort();
    }
    return this.state();
  }

  /** The AI switch or the triage mode changed. */
  aiChanged(): void {
    this.changed();
    void this.deps.outlook()?.rejudge();
    void this.sorter.sort();
  }

  /** ARIA looked at the GitHub inbox. */
  inboxRead(): void {
    void this.sorter.sort();
  }

  markInboxBatch(cardId: string, threadIds: readonly string[]): Promise<void> {
    return this.sorter.markBatch(cardId, threadIds);
  }

  batchDismissed(card: InboxBatchCard): void {
    this.sorter.dismissed(card);
  }

  private markedReadToday(): number {
    const midnight = new Date(this.deps.clock.now());
    midnight.setHours(0, 0, 0, 0);
    return this.deps.db().listFilterLog("github", "read", midnight.getTime()).length;
  }

  // ── suggestions ─────────────────────────────────────────────────────────────────────────────────────────────

  private shownSuggestions(): Suggestion[] {
    const rows = this.deps.db().listSuggestions(["queued", "working", "needs_project", "ready", "failed"], SHOWN);
    return rows.reverse().map((row) => this.toSuggestion(row));
  }

  private toSuggestion(row: SuggestionRow): Suggestion {
    const d = row.data as Partial<Suggestion> & { plan?: TaskPlan };
    const note = row.state === "queued" ? this.suggestions.waitingFor(row) : undefined;
    return {
      id: row.id,
      kind: "task_plan",
      state: row.state,
      by: row.by,
      title: d.title ?? "",
      trackerTaskId: d.trackerTaskId ?? "",
      trackerId: d.trackerId ?? "",
      url: d.url ?? "",
      ...(d.trackerProject ? { trackerProject: d.trackerProject } : {}),
      ...(d.repoId !== undefined ? { repoId: d.repoId } : {}),
      ...(d.repoName ? { repoName: d.repoName } : {}),
      ...(d.plan ? { plan: d.plan } : {}),
      ...(d.brief ? { brief: d.brief } : {}),
      ...(d.stale ? { stale: true } : {}),
      ...(note ? { note } : {}),
      ...(row.state === "failed" && d.error ? { error: d.error } : {}),
      ...(d.credits !== undefined ? { credits: d.credits } : {}),
      ...(d.taskId ? { taskId: d.taskId } : {}),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** The card follows the queue, and something that's ready is news: a milestone, once. */
  private suggestionChanged(row: SuggestionRow): void {
    const waiting = this.deps.db().listSuggestions(["needs_project", "ready"], SHOWN).map((r) => r.id);
    const card = this.deps.db().listCards("suggestions").at(-1);
    const now = this.deps.clock.now();
    const news = (row.state === "ready" && row.data.stale !== true) || row.state === "needs_project";
    if (news && !card?.payload.ids.includes(row.id)) {
      // One card, where you'll see it: the new one takes the old one's place, at the end of the chat.
      if (card) this.deps.removeCard(card.id);
      const next: SuggestionsCard = { kind: "card", id: `suggestions-${randomUUID()}`, cardType: "suggestions", createdAt: now, payload: { ids: waiting } };
      this.deps.saveCard(next);
      const where = `${this.deps.tracker().label} #${String(row.data.trackerTaskId)}`;
      this.deps.digest(row.state === "ready" ? `[prepared] ARIA's plan for ${where} is ready (list_suggestions has it).` : `[prepared] ARIA needs to know which project ${where} is about before it can plan it: the user picks it on the card.`);
      this.deps.attention({
        kind: "suggestion",
        title: row.state === "ready" ? `Plan ready · ${where}` : `Which project? · ${where}`,
        body: String(row.data.title ?? ""),
        cardId: next.id,
      });
    } else if (card) {
      const ids = card.payload.ids.filter((id) => waiting.includes(id));
      if (ids.length === 0) this.deps.removeCard(card.id);
      else if (ids.length !== card.payload.ids.length) this.deps.saveCard({ ...card, payload: { ids }, updatedAt: now });
    }
    this.changed();
  }

  /** A tracker task as ARIA last saw it, for its plan. */
  private plannable(trackerTaskId: string): { sourceKey: string; fingerprint: string; status?: string; taskType?: string; closed: boolean; data: Record<string, unknown> } | undefined {
    const tracker = this.deps.tracker();
    const entry = this.deps.db().getTrackerTaskCache(tracker.id, trackerTaskId);
    if (!entry) return undefined;
    const snapshot = (entry.lastSeen as { _ariaSnapshot?: Record<string, unknown> } | undefined)?._ariaSnapshot ?? {};
    const fields = { ...tracker.tasks.lastSeenFields(entry.lastSeen ?? {}), ...snapshot } as { status?: string; taskType?: string; comment?: string; commentKey?: string; projectName?: string; customerName?: string };
    const status = entry.status ?? fields.status;
    const trackerProject = fields.projectName ?? fields.customerName;
    return {
      sourceKey: `${tracker.id}:${trackerTaskId}`,
      // What it says: a new status or priority isn't another task.
      fingerprint: createHash("sha256").update(JSON.stringify([entry.title, fields.comment ?? "", fields.commentKey ?? ""])).digest("hex").slice(0, 16),
      ...(status ? { status } : {}),
      ...(fields.taskType ? { taskType: fields.taskType } : {}),
      closed: tracker.tasks.isClosedStatus(status),
      data: { trackerTaskId, trackerId: tracker.id, title: entry.title, url: tracker.taskUrl(trackerTaskId), ...(trackerProject ? { trackerProject } : {}) },
    };
  }

  /** The tracker's check found news: a task that is new to you, or a new comment by someone else, gets a plan. */
  trackerUpdated(updates: readonly TrackerUpdateCardPayload[], assignedTaskIds: readonly string[]): void {
    const { plans } = this.settings();
    // Not on your list any more (closed, or someone else's): nothing is prepared for it, and a plan that's ready says so.
    const assigned = new Set(assignedTaskIds);
    for (const row of this.deps.db().listSuggestions(["queued", "working", "needs_project", "ready"])) {
      if (row.kind !== PLAN || row.data.trackerId !== this.deps.tracker().id || assigned.has(String(row.data.trackerTaskId))) continue;
      if (row.state === "ready") this.suggestions.stale(PLAN, row.sourceKey);
      else this.suggestions.outdate(PLAN, row.sourceKey);
    }
    const yours = new Set(this.deps.yourNames().map((n) => n.trim().toLowerCase()));
    for (const update of updates) {
      const task = this.plannable(update.taskId);
      if (!task) continue;
      if (task.closed) {
        this.suggestions.outdate(PLAN, task.sourceKey);
        continue;
      }
      if (update.event !== "assigned" && update.event !== "comment_added") continue;
      if (update.event === "comment_added" && update.commentBy && yours.has(update.commentBy.trim().toLowerCase())) continue;
      const fits = (allowed: readonly string[], value: string | undefined) => allowed.length === 0 || (value !== undefined && allowed.some((a) => a.toLowerCase() === value.toLowerCase()));
      // Work on it has started: a plan would come too late.
      const started = this.deps.planner.tasks().some((t) => t.trackerTaskId === update.taskId && (t.trackerId ?? task.data.trackerId) === task.data.trackerId);
      const wanted = plans.mode === "auto" && fits(plans.statuses, task.status) && fits(plans.types, task.taskType) && !started;
      const added = wanted ? this.suggestions.add({ kind: PLAN, sourceKey: task.sourceKey, fingerprint: task.fingerprint, by: "aria", data: task.data }) : undefined;
      if (!added) this.suggestions.stale(PLAN, task.sourceKey);
    }
  }

  /** The Plan button. */
  planTask(ref: string): void {
    const taskId = this.deps.tracker().parseTaskRef(ref) ?? ref;
    const task = this.plannable(taskId);
    if (!task) throw new Error("ARIA hasn't read that task yet. Refresh My work first.");
    this.suggestions.add({ kind: PLAN, sourceKey: task.sourceKey, fingerprint: task.fingerprint, by: "you", data: task.data });
  }

  setSuggestionProject(id: string, repoId: number, remember: boolean): void {
    const row = this.suggestions.get(id);
    if (repoId !== 0 && !this.deps.planner.projects().some((p) => p.id === repoId)) throw new Error("That project doesn't exist anymore.");
    const trackerProject = typeof row.data.trackerProject === "string" ? row.data.trackerProject : undefined;
    if (remember && trackerProject) {
      const { projects } = this.settings().plans;
      const others = projects.filter((p) => p.trackerProject.toLowerCase() !== trackerProject.toLowerCase());
      this.cached = patchProactiveSettings(this.deps.db(), { plans: { projects: [...others, { trackerProject, repoId }] } });
    }
    this.suggestions.requeue(id, { repoId });
  }

  async startSuggestion(input: { id: string; brief: string; profileId?: string | undefined }): Promise<Task> {
    const row = this.suggestions.get(input.id);
    if (row.state !== "ready") throw new Error(row.state === "used" ? "You started that one already." : "That plan isn't ready any more.");
    // Taken before the task is made: a second click finds it used.
    this.suggestions.used(input.id, {});
    try {
      const task = await this.deps.startPlan({
        repoId: Number(row.data.repoId ?? 0),
        title: String(row.data.title ?? "").slice(0, 80) || `Task ${String(row.data.trackerTaskId)}`,
        brief: input.brief,
        trackerTaskId: String(row.data.trackerTaskId),
        ...(input.profileId ? { profileId: input.profileId } : {}),
      });
      this.suggestions.used(input.id, { taskId: task.id });
      return task;
    } catch (error) {
      this.suggestions.restore(row);
      throw error;
    }
  }

  dismissSuggestion(id: string): void {
    this.suggestions.dismiss(id);
  }

  retrySuggestion(id: string): void {
    this.suggestions.requeue(id);
  }

  /** For ARIA's own conversation: what is ready, with the plans (a model's words, from the task's text). */
  forAria(): unknown[] {
    return this.shownSuggestions().map((s) => ({
      id: s.id,
      state: s.state,
      task: s.trackerTaskId,
      ...(s.repoName ? { project: s.repoName } : {}),
      ...(s.note ? { note: s.note } : {}),
      ...(s.error ? { error: s.error } : {}),
      ...(s.plan ? { plan: s.plan } : {}),
    }));
  }

  // ── what was filtered ───────────────────────────────────────────────────────────────────────────────────────

  mailDecided(mails: readonly KnownOutlookMail[]): void {
    const db = this.deps.db();
    const at = this.deps.clock.now();
    for (const { msg, decision } of mails) {
      db.saveFilterLog({
        source: "mail",
        itemId: msg.messageId,
        at,
        decision: decision.show ? "shown" : "hidden",
        by: decision.by,
        reason: decision.reason,
        title: msg.subject,
        meta: {
          from: msg.fromName,
          ...(msg.fromAddress ? { fromAddress: msg.fromAddress } : {}),
          ...(decision.role === "list" && msg.toAddresses[0]?.includes("@") ? { list: msg.toAddresses[0] } : {}),
          ...(msg.webLink ? { url: msg.webLink } : {}),
        },
      });
    }
    db.pruneFilterLog(at - FILTER_LOG_DAYS * DAY_MS);
  }

  log(source: FilterSource, decision: FilterLogEntry["decision"]): FilterLogEntry[] {
    const days = decision === "read" ? FILTER_LOG_DAYS : HIDDEN_DAYS;
    return this.deps.db().listFilterLog(source, decision, this.deps.clock.now() - days * DAY_MS).map(entryOf);
  }

  /** "Not for me" or "This was for me": this item now, and rules for the next ones like it to pick from. */
  async feedback(source: FilterSource, itemId: string, forMe: boolean): Promise<FilterRuleOffer[]> {
    const db = this.deps.db();
    if (source === "github") {
      // Not important: read now. One that was marked as read can't come back, but the next ones like it can stay.
      if (!forMe) await this.sorter.markOne(itemId);
      const read = db.getFilterLog(source, itemId);
      if (!read) throw new Error("ARIA doesn't have that notification any more.");
      db.setFilterFeedback(source, itemId, forMe ? "for_me" : "not_for_me", this.deps.clock.now());
      return inboxRuleOffers({ title: read.title, repo: read.meta.from, reason: read.meta.why }, forMe);
    }
    this.deps.outlook()?.setOverride(itemId, forMe);
    const record = db.getFilterLog(source, itemId);
    if (!record) throw new Error("ARIA doesn't have that email any more.");
    db.setFilterFeedback(source, itemId, forMe ? "for_me" : "not_for_me", this.deps.clock.now());
    return mailRuleOffers({ title: record.title, from: record.meta.from, fromAddress: record.meta.fromAddress, list: record.meta.list }, forMe);
  }

  async tryRules(input: TryFilterRulesInput): Promise<TryFilterResult> {
    if (input.source === "github") return this.sorter.tryRules(GitHubRulesSchema.parse(input.rules), input.aiRules, input.withAi);
    const rules = MailRulesSchema.parse(input.rules);
    const outlook = this.deps.outlook();
    return outlook ? outlook.tryRules(rules, input.aiRules, input.withAi) : { rows: [], undecided: 0 };
  }
}

const entryOf = (r: FilterLogRecord): FilterLogEntry => ({
  source: r.source,
  itemId: r.itemId,
  at: r.at,
  decision: r.decision === "shown" || r.decision === "read" ? r.decision : "hidden",
  by: r.by,
  reason: r.reason,
  title: r.title,
  ...(r.meta.from ? { from: r.meta.from } : {}),
  ...(r.meta.url ? { url: r.meta.url } : {}),
});
