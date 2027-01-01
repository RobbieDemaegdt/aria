/**
 * What ARIA does by itself, behind Customize › Proactive (docs/proactive-plan.md): your rules for what matters, what they
 * filtered, and the rules offered from your feedback.
 */
import {
  ANSWERED_ALREADY,
  GitHubRulesSchema,
  MailRulesSchema,
  type AttentionSettings,
  type EngineEvent,
  type FilterAiStatus,
  type FilterLogEntry,
  type FilterCondition,
  type FilterOutcome,
  type FilterRuleCardPayload,
  type FilterRuleOffer,
  type CardItem,
  type FilterSource,
  type ProactiveSettings,
  type ProactiveState,
  type SetProactiveInput,
  type DraftSuggestion,
  type OutlookMailCardPayload,
  type PlanSuggestion,
  type PreparedCounts,
  type Suggestion,
  type Task,
  type TrackerUpdateCardPayload,
  type TryFilterResult,
  type TryFilterRulesInput,
  type UtilitySettings,
} from "@aria/protocol";
import { inboxRuleOffers } from "../filters/github.ts";
import { mailRuleOffers, wantsDraft } from "../filters/mail.ts";
import { createHash, randomUUID } from "node:crypto";
import type { AttentionEvent } from "../attention/attention.ts";
import type { Clock } from "../attention/clock.ts";
import type { TaskTracker } from "../trackers/types.ts";
import { answeredAfter, draftReply, gapsIn, type DrafterDeps } from "./drafter.ts";
import { mailWrite, type MailWriteInput, type MailWriteKind } from "./mail-writes.ts";
import { planTask, type PlannerDeps } from "./planner.ts";
import type { ToolView } from "../integrations/rules.ts";
import type { McpActionOutcome } from "../runtime/types.ts";
import { Suggestions, type SuggestionsDeps } from "./suggestions.ts";
import type { UtilitySummaryRequest, UtilitySummaryResult } from "../runtime/types.ts";
import type { FilterLogRecord, Store, SuggestionRow } from "../store/store.ts";
import type { KnownOutlookMail, OutlookWatcher } from "../watchers/outlook.ts";
import { InboxSorter, type InboxBatchCard, type InboxSorterDeps } from "./inbox-sorter.ts";
import { assertRuleGrounded, FEEDBACK_DAYS, proposalProblem, ruleFromFeedback, rulesOf } from "./learning.ts";
import { newRuleId, patchProactiveSettings, readProactiveSettings } from "./settings.ts";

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
  /** The model drafts are written with: ARIA's own. */
  draftModel: DrafterDeps["model"];
  /** The setup's tools with your rules, to find the ones that answer an email. */
  mailTools: () => readonly ToolView[];
  /** The approved write (D10, D19): exactly these arguments, once. */
  write: (call: { server: string; tool: string; args: Record<string, unknown> }) => Promise<McpActionOutcome>;
  attention: (event: AttentionEvent) => void;
  digest: (line: string) => void;
  saveCard: (card: InboxBatchCard | SuggestionsCard | MailCard | RuleCard) => void;
  removeCard: (cardId: string) => void;
  log: (line: string) => void;
}

export type SuggestionsCard = Extract<CardItem, { cardType: "suggestions" }>;
type RuleCard = Extract<CardItem, { cardType: "filter_rule" }>;
/** Rules you said "No thanks" to: not proposed again. */
const DECLINED_KEY = "proactive.declinedRules";
type MailCard = Extract<CardItem, { cardType: "outlook_mail" }>;
const PLAN = "task_plan";
const DRAFT = "mail_draft";
/** Drafts ARIA may write by itself in a day: a bad rule shouldn't answer a whole mailbox. */
const DRAFTS_A_DAY = 20;
/** A draft nobody used for this long is about an old conversation. */
const DRAFT_DAYS = 7;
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
      dailyLimit: (kind) => (kind === DRAFT ? DRAFTS_A_DAY : this.settings().plans.dailyLimit),
      budgetReached: deps.budgetReached,
      prepare: (work) =>
        work.row.kind === DRAFT
          ? draftReply(
              {
                readThread: (mail, signal) => this.outlook().readThread(mail, signal),
                addresses: () => this.outlook().addresses(),
                notes: () => this.settings().mail.writingNotes,
                model: deps.draftModel,
                run: deps.runUtility,
                answered: (messageId) => this.answered(messageId),
              },
              work,
            )
          : planTask({ ...deps.planner, mapping: () => this.settings().plans.projects, model: () => deps.planner.model(this.settings().plans.profileId) }, work),
      changed: (row) => this.suggestionChanged(row),
      log: deps.log,
    });
  }

  /** The runtime is up: what waits can be prepared. */
  start(): void {
    // The tracker may be another one than when ARIA was closed.
    this.trackerChanged();
    // ARIA was closed while a reply went out: nobody knows whether it did, so it isn't simply ready again.
    for (const row of this.deps.db().listSuggestions(["ready"])) if (row.data.sending === true) this.suggestions.fail(row.id, "ARIA was closed while sending it. Look in Sent Items before you answer again.", { sending: undefined });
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
      mail: { detectedAddresses: outlook?.detectedAddresses() ?? [], ...(suggested ? { suggestedAddress: suggested } : {}), ai: this.mailAi(), cannot: this.cannotWrite() },
      github: { ai: this.ai(), ...(this.sorter.problem ? { problem: this.sorter.problem } : {}) },
      suggestions: this.shownSuggestions(),
      today: { credits: this.suggestions.creditsToday, plans: this.suggestions.usage().made[PLAN] ?? 0, drafts: this.suggestions.usage().made[DRAFT] ?? 0, markedRead: this.markedReadToday() },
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
      this.sorter.clearProblems();
      void this.sorter.sort();
    }
    return this.state();
  }

  /** What's stored changed under it (undoing an import of settings). */
  reload(): void {
    this.cached = undefined;
    this.sorter.clearProblems();
    this.aiChanged();
    this.suggestions.pump();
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
    return rows.filter((row) => this.inUse(row)).reverse().map((row) => this.toSuggestion(row));
  }

  /** Not a plan for another tracker's task: that one is kept, out of sight, until its tracker is back. */
  private inUse(row: SuggestionRow): boolean {
    return row.kind !== PLAN || row.data.trackerId === this.deps.tracker().id;
  }

  /** Another tracker is in use: what wasn't ready yet for the old one's tasks ends, and its plans leave the window. */
  trackerChanged(): void {
    for (const row of this.deps.db().listSuggestions(["queued", "working", "needs_project", "failed"])) if (!this.inUse(row)) this.suggestions.outdate(PLAN, row.sourceKey, false);
    this.suggestions.dropGone();
    const card = this.deps.db().listCards("suggestions").at(-1);
    if (card) this.trimCard(card, this.onCard().map((r) => r.id));
    this.changed();
  }

  private toSuggestion(row: SuggestionRow): Suggestion {
    const d = row.data;
    const text = (key: string): string | undefined => (typeof d[key] === "string" && d[key] !== "" ? d[key] : undefined);
    const addresses = (key: string): string[] => (Array.isArray(d[key]) ? d[key].filter((a): a is string => typeof a === "string") : []);
    const note = row.state === "queued" ? this.suggestions.waitingFor(row) : undefined;
    const error = row.state === "failed" ? text("error") : undefined;
    const base = {
      id: row.id,
      state: row.state,
      by: row.by,
      title: text("title") ?? "",
      ...(d.stale === true ? { stale: true } : {}),
      ...(note ? { note } : {}),
      ...(error ? { error } : {}),
      ...(typeof d.credits === "number" ? { credits: d.credits } : {}),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.kind === DRAFT) {
      const draft = text("text");
      const draftError = text("draftError");
      const url = text("url");
      return {
        ...base,
        kind: DRAFT,
        messageId: text("messageId") ?? "",
        from: text("from") ?? "",
        ...(url ? { url } : {}),
        ...(draft ? { draft: { text: draft, to: addresses("to"), all: addresses("all"), ...(d.elsewhere === true ? { elsewhere: true } : {}), ...(draftError ? { error: draftError } : {}) } } : {}),
      } satisfies DraftSuggestion;
    }
    const plan = d.plan as PlanSuggestion["plan"];
    const [trackerProject, repoName, brief, taskId] = [text("trackerProject"), text("repoName"), text("brief"), text("taskId")];
    return {
      ...base,
      kind: PLAN,
      trackerTaskId: text("trackerTaskId") ?? "",
      trackerId: text("trackerId") ?? "",
      url: text("url") ?? "",
      ...(trackerProject ? { trackerProject } : {}),
      ...(typeof d.repoId === "number" ? { repoId: d.repoId } : {}),
      ...(repoName ? { repoName } : {}),
      ...(plan ? { plan } : {}),
      ...(brief ? { brief } : {}),
      ...(taskId ? { taskId } : {}),
    } satisfies PlanSuggestion;
  }

  /** The card of an email, while it's in the chat: a draft for it shows there. */
  private mailCard(messageId: unknown): MailCard | undefined {
    return this.deps.db().listCards("outlook_mail").findLast((c) => c.payload.messageId === messageId);
  }

  /** What belongs on the card. One that's being written again stays where it is. */
  private onCard(): SuggestionRow[] {
    return this.deps
      .db()
      .listSuggestions(["needs_project", "ready", "queued", "working"], SHOWN)
      .filter((r) => this.inUse(r) && (r.state === "needs_project" || r.state === "ready" || r.data.told === true) && (r.kind !== DRAFT || !this.mailCard(r.data.messageId)));
  }

  private trimCard(card: SuggestionsCard, waiting: readonly string[]): void {
    const ids = card.payload.ids.filter((id) => waiting.includes(id));
    if (ids.length === 0) this.deps.removeCard(card.id);
    else if (ids.length !== card.payload.ids.length) this.deps.saveCard({ ...card, payload: { ids }, updatedAt: this.deps.clock.now() });
  }

  /** The card follows the queue, and something that's ready is news: a milestone, once. */
  private suggestionChanged(row: SuggestionRow): void {
    const db = this.deps.db();
    const waiting = this.onCard().map((r) => r.id);
    const card = db.listCards("suggestions").at(-1);
    const now = this.deps.clock.now();
    // Told once: not when only its mark changed, nor for a draft you had written again.
    const news = row.data.told !== true && (row.state === "ready" || row.state === "needs_project");
    if (news) {
      // Without another round here: only the mark changes.
      db.saveSuggestion({ ...row, data: { ...row.data, told: row.state === "ready" } });
      const mail = row.kind === DRAFT ? this.mailCard(row.data.messageId) : undefined;
      let cardId = mail?.id;
      if (!mail) {
        // One card, where you'll see it: the new one takes the old one's place, at the end of the chat.
        if (card) this.deps.removeCard(card.id);
        const next: SuggestionsCard = { kind: "card", id: `suggestions-${randomUUID()}`, cardType: "suggestions", createdAt: now, payload: { ids: waiting } };
        this.deps.saveCard(next);
        cardId = next.id;
      }
      const where = `${this.deps.tracker().label} #${String(row.data.trackerTaskId)}`;
      if (row.kind === DRAFT) this.deps.digest("[prepared] ARIA drafted a reply to an email: it's on the email's card, or in My work. The user sends it.");
      else if (row.state === "ready") this.deps.digest(`[prepared] ARIA's plan for ${where} is ready (list_suggestions has it).`);
      else this.deps.digest(`[prepared] ARIA needs to know which project ${where} is about before it can plan it: the user picks it on the card.`);
      this.deps.attention({
        kind: "suggestion",
        title: row.kind === DRAFT ? `Draft ready · ${String(row.data.from ?? "")}` : row.state === "ready" ? `Plan ready · ${where}` : `Which project? · ${where}`,
        body: String(row.data.title ?? ""),
        ...(cardId ? { cardId } : {}),
      });
    } else if (card) this.trimCard(card, waiting);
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
    const yours = isYou([...this.deps.yourNames(), ...(this.deps.outlook()?.addresses() ?? []).map((a) => a.split("@")[0]!)]);
    for (const update of updates) {
      const task = this.plannable(update.taskId);
      if (!task) continue;
      if (task.closed) {
        this.suggestions.outdate(PLAN, task.sourceKey);
        continue;
      }
      if (update.event !== "assigned" && update.event !== "comment_added") continue;
      if (update.event === "comment_added" && update.commentBy && yours(update.commentBy)) continue;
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

  /** Being started or sent right now: a second click is refused. */
  private readonly using = new Set<string>();

  async startSuggestion(input: { id: string; brief: string; profileId?: string | undefined }): Promise<Task> {
    const row = this.suggestions.get(input.id);
    if (row.state !== "ready" || row.kind !== PLAN || this.using.has(row.id)) throw new Error(row.state === "used" || this.using.has(row.id) ? "You started that one already." : "That plan isn't ready any more.");
    if (!this.inUse(row)) throw new Error("That plan is for a task of another task tracker. Switch back to it first.");
    // It stays where it is until the task is there, so what goes wrong is said next to it.
    this.using.add(row.id);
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
    } finally {
      this.using.delete(row.id);
    }
  }

  dismissSuggestion(id: string): void {
    this.suggestions.dismiss(id);
  }

  retrySuggestion(id: string): void {
    this.suggestions.requeue(id);
  }

  // ── replies ─────────────────────────────────────────────────────────────────────────────────────────────────

  private outlook(): OutlookWatcher {
    const outlook = this.deps.outlook();
    if (!outlook) throw new Error("ARIA doesn't watch Outlook now.");
    return outlook;
  }

  private queueDraft(messageId: string, by: "aria" | "you"): void {
    const mail = this.outlook().mail(messageId)?.msg;
    if (!mail) throw new Error("ARIA doesn't have that email any more. Open it in Outlook.");
    this.suggestions.add({
      kind: DRAFT,
      sourceKey: messageId,
      fingerprint: messageId,
      by,
      data: {
        messageId,
        title: mail.subject,
        from: mail.fromName,
        ...(mail.conversationId ? { conversationId: mail.conversationId } : {}),
        ...(mail.webLink ? { url: mail.webLink } : {}),
      },
    });
  }

  /** New emails that are for you: one that needs a reply gets a draft, when you turned that on. */
  mailArrived(mails: readonly KnownOutlookMail[]): void {
    const old = this.deps.clock.now() - DRAFT_DAYS * DAY_MS;
    for (const row of this.deps.db().listSuggestions(["queued", "ready"])) if (row.kind === DRAFT && row.updatedAt < old) this.suggestions.outdate(DRAFT, row.sourceKey);
    if (!this.settings().mail.autoDraft) return;
    for (const mail of mails) if (wantsDraft(mail.decision)) this.queueDraft(mail.msg.messageId, "aria");
  }

  /** Draft reply, on an email. */
  draftReply(messageId: string): void {
    this.queueDraft(messageId, "you");
  }

  rewriteDraft(input: { id: string; text: string; instruction: string }): void {
    if (this.suggestions.get(input.id).kind !== DRAFT) throw new Error("That isn't a draft.");
    if (this.using.has(input.id)) throw new Error("That reply is on its way already.");
    this.suggestions.redo(input.id, { text: input.text, instruction: input.instruction, draftError: undefined });
  }

  private cannotWrite(): ProactiveState["mail"]["cannot"] {
    const sample: MailWriteInput = { messageId: "id", subject: "s", to: ["a@b.c"], cc: [], text: "t" };
    const tools = this.deps.mailTools();
    const why = (kind: MailWriteKind) => {
      const write = mailWrite(tools, kind, sample);
      return write.ok ? undefined : write.reason;
    };
    const [reply, replyAll, draft] = [why("reply"), why("reply_all"), why("draft")];
    return { ...(reply ? { reply } : {}), ...(replyAll ? { reply_all: replyAll } : {}), ...(draft ? { draft } : {}) };
  }

  /** You answered it: it leaves the list, and a draft for it has nothing to do any more. */
  private answered(messageId: string): void {
    this.deps.outlook()?.markAnswered(messageId);
  }

  /** Your click: exactly the text on the card goes out, once, or into Outlook's drafts. */
  async finishDraft(input: { id: string; text: string; how: MailWriteKind; anyway?: boolean | undefined }): Promise<void> {
    const row = this.suggestions.get(input.id);
    if (row.kind !== DRAFT || row.state !== "ready" || this.using.has(row.id)) throw new Error(row.state === "used" || this.using.has(row.id) ? "That reply is on its way already." : "That draft isn't ready any more.");
    const gaps = gapsIn(input.text);
    if (input.how !== "draft" && gaps.length > 0) throw new Error(`Fill in ${gaps[0]} first.`);
    const { messageId, conversationId } = row.data;
    const addresses = (key: string): string[] => (Array.isArray(row.data[key]) ? (row.data[key] as string[]) : []);
    const write = mailWrite(this.deps.mailTools(), input.how, {
      messageId: String(messageId),
      subject: String(row.data.title ?? ""),
      to: addresses("to"),
      cc: [],
      text: input.text,
    });
    if (!write.ok) throw new Error(write.reason);
    // It stays where it is, with your text, until it's gone out: what goes wrong is said right there.
    this.using.add(row.id);
    this.suggestions.keep(row.id, { text: input.text, sending: true });
    let sent = false;
    try {
      if (input.how !== "draft" && !input.anyway) await this.refuseIfAnswered(String(messageId), typeof conversationId === "string" ? conversationId : undefined);
      const outcome = await this.deps.write({ server: write.server, tool: write.tool, args: write.args });
      if (!outcome.ok) throw new Error(`${outcome.error} ${input.how === "draft" ? "Look in your drafts" : "It may have gone out all the same: look in Sent Items"} before you try again.`);
      sent = true;
    } finally {
      this.using.delete(row.id);
      if (this.deps.isOpen()) {
        if (sent) this.suggestions.used(row.id, { sending: undefined });
        else this.suggestions.keep(row.id, { sending: undefined });
      }
    }
    if (!this.deps.isOpen()) return;
    const at = this.deps.clock.now();
    const card = this.mailCard(messageId);
    if (card) this.deps.saveCard({ ...card, payload: { ...card.payload, reply: { how: input.how, at } satisfies OutlookMailCardPayload["reply"] }, updatedAt: at });
    if (input.how !== "draft") this.answered(String(messageId));
    this.deps.digest(input.how === "draft" ? "[action] The user kept ARIA's draft of a reply in Outlook's drafts." : "[action] The user sent the reply ARIA drafted.");
    this.changed();
  }

  /** Between the draft and your click you may have answered it in Outlook. A thread that can't be read doesn't stop you. */
  private async refuseIfAnswered(messageId: string, conversationId: string | undefined): Promise<void> {
    const outlook = this.outlook();
    const thread = await outlook.readThread({ messageId, ...(conversationId ? { conversationId } : {}) }, AbortSignal.timeout(30_000)).catch(() => []);
    const mail = thread.find((m) => m.id === messageId);
    if (mail && answeredAfter(thread, mail.at, outlook.addresses())) throw new Error(ANSWERED_ALREADY);
  }

  /** For ARIA's own conversation: what is ready, with the plans (a model's words, from the task's text). No email is in it. */
  forAria(): unknown[] {
    return this.shownSuggestions().map((s) =>
      s.kind === DRAFT
        ? { id: s.id, kind: "email reply", state: s.state }
        : {
            id: s.id,
            kind: "plan",
            state: s.state,
            task: s.trackerTaskId,
            ...(s.repoName ? { project: s.repoName } : {}),
            ...(s.note ? { note: s.note } : {}),
            ...(s.error ? { error: s.error } : {}),
            ...(s.plan ? { plan: s.plan } : {}),
          },
    );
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
      this.keepFeedback(source, itemId, forMe);
      return inboxRuleOffers({ title: read.title, repo: read.meta.from, reason: read.meta.why }, forMe);
    }
    this.deps.outlook()?.setOverride(itemId, forMe);
    const record = db.getFilterLog(source, itemId);
    if (!record) throw new Error("ARIA doesn't have that email any more.");
    this.keepFeedback(source, itemId, forMe);
    return mailRuleOffers({ title: record.title, from: record.meta.from, fromAddress: record.meta.fromAddress, list: record.meta.list }, forMe);
  }

  /** Kept for a while: what you say again and again becomes a rule to propose. */
  private keepFeedback(source: FilterSource, itemId: string, forMe: boolean): void {
    const db = this.deps.db();
    const now = this.deps.clock.now();
    db.setFilterFeedback(source, itemId, forMe ? "for_me" : "not_for_me", now);
    const latest = db.getFilterLog(source, itemId);
    if (!latest) return;
    const proposed = ruleFromFeedback({
      source,
      latest,
      feedback: db.listFilterFeedback(source, now - FEEDBACK_DAYS * DAY_MS),
      rules: rulesOf(this.settings(), source),
      declined: new Set(this.declined()),
    });
    if (proposed) this.proposeRule({ source, why: proposed.why, rule: proposed.rule, key: proposed.key, status: "open" });
  }

  private declined(): string[] {
    const stored = this.deps.db().getSetting<unknown>(DECLINED_KEY);
    return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === "string") : [];
  }

  private proposeRule(payload: FilterRuleCardPayload): void {
    const same = (c: RuleCard) => c.payload.status === "open" && c.payload.source === payload.source && JSON.stringify([c.payload.rule, c.payload.aiText]) === JSON.stringify([payload.rule, payload.aiText]);
    if (this.deps.db().listCards("filter_rule").some(same)) return;
    this.deps.saveCard({ kind: "card", id: `rule-${randomUUID()}`, cardType: "filter_rule", createdAt: this.deps.clock.now(), payload });
  }

  /** ARIA's `propose_filter_rule`: a card with the rule you asked for in your own message. */
  proposeFromChat(message: string, input: { source: FilterSource; conditions?: FilterCondition[] | undefined; outcome?: string | undefined; aiText?: string | undefined }): void {
    assertRuleGrounded(message, input);
    const aiText = input.aiText?.trim();
    if (aiText) {
      this.proposeRule({ source: input.source, why: "You asked for it in the chat.", aiText: aiText.slice(0, 300), status: "open" });
      return;
    }
    const problem = proposalProblem(input.source, input);
    if (problem) throw new Error(problem);
    this.proposeRule({ source: input.source, why: "You asked for it in the chat.", rule: { conditions: input.conditions!, outcome: input.outcome as FilterOutcome }, status: "open" });
  }

  /** Save or No thanks on such a card. */
  decideRule(cardId: string, save: boolean): void {
    const card = this.deps.db().listCards("filter_rule").find((c) => c.id === cardId);
    if (!card) throw new Error("That card isn't in the chat any more.");
    if (card.payload.status !== "open") return;
    const { source, rule, aiText, key } = card.payload;
    if (save) {
      const current = this.settings()[source];
      // On top, so it wins over what was there. A GitHub rule that marks as read starts in preview, as every new one.
      this.set({ [source]: rule ? { rules: [{ id: newRuleId(), enabled: true, ...rule }, ...current.rules] } : { aiRules: [...current.aiRules, { id: newRuleId(), enabled: true, text: aiText ?? "" }] } });
    } else if (key) {
      this.deps.db().setSetting(DECLINED_KEY, [...new Set([...this.declined(), key])].slice(-200));
    }
    this.deps.saveCard({ ...card, payload: { ...card.payload, status: save ? "saved" : "declined" }, updatedAt: this.deps.clock.now() });
  }

  /** For the morning brief: what waits for you. */
  preparedCounts(): PreparedCounts {
    const rows = this.deps.db().listSuggestions(["ready", "needs_project"]).filter((row) => this.inUse(row));
    const batch = this.deps.db().listCards("inbox_batch").filter((c) => c.payload.status === "open").at(-1);
    return {
      plans: rows.filter((r) => r.kind === PLAN && r.state === "ready").length,
      drafts: rows.filter((r) => r.kind === DRAFT && r.state === "ready").length,
      questions: rows.filter((r) => r.state === "needs_project").length,
      notifications: batch?.payload.items.length ?? 0,
    };
  }

  async tryRules(input: TryFilterRulesInput): Promise<TryFilterResult> {
    if (input.source === "github") return this.sorter.tryRules(GitHubRulesSchema.parse(input.rules), input.aiRules, input.withAi);
    const rules = MailRulesSchema.parse(input.rules);
    const outlook = this.deps.outlook();
    return outlook ? outlook.tryRules(rules, input.aiRules, input.withAi) : { rows: [], undecided: 0 };
  }
}

/** A name's words, without accents and in any order: “Rivera, Sam”, “sam.rivera” and “Sam Rivera” are the same. */
const nameWords = (name: string): string[] => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whether a tracker's name for someone is you: it writes display names, where you have a login or an address. */
export function isYou(names: readonly string[]): (name: string) => boolean {
  const forms = (name: string) => [nameWords(name).join(""), nameWords(name).sort().join(" ")].filter(Boolean);
  const yours = new Set(names.flatMap(forms));
  return (name) => forms(name).some((form) => yours.has(form));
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
