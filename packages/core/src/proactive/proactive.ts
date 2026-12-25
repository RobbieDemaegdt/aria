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
  type FilterSource,
  type ProactiveSettings,
  type ProactiveState,
  type SetProactiveInput,
  type TryFilterResult,
  type TryFilterRulesInput,
  type UtilitySettings,
} from "@aria/protocol";
import { inboxRuleOffers } from "../filters/github.ts";
import { mailRuleOffers } from "../filters/mail.ts";
import type { UtilitySummaryRequest, UtilitySummaryResult } from "../runtime/types.ts";
import type { FilterLogRecord, Store } from "../store/store.ts";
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
  now: () => number;
  emit: (event: EngineEvent) => void;
  attentionSettings: () => AttentionSettings;
  utilitySettings: () => UtilitySettings;
  runUtility: ((request: UtilitySummaryRequest) => Promise<UtilitySummaryResult>) | undefined;
  budgetReached: () => boolean;
  outlook: () => OutlookWatcher | undefined;
  /** GitHub, and the inbox watch. */
  inbox: Pick<InboxSorterDeps, "github" | "inbox" | "markedRead">;
  saveCard: (card: InboxBatchCard) => void;
  removeCard: (cardId: string) => void;
  log: (line: string) => void;
}

export class Proactive {
  private cached: ProactiveSettings | undefined;

  private readonly sorter: InboxSorter;

  constructor(private readonly deps: ProactiveDeps) {
    this.sorter = new InboxSorter({
      ...deps.inbox,
      db: deps.db,
      now: deps.now,
      settings: () => this.settings().github,
      ai: () => this.ai(),
      utilitySettings: deps.utilitySettings,
      runUtility: deps.runUtility,
      saveCard: deps.saveCard,
      removeCard: deps.removeCard,
      changed: () => this.changed(),
      log: deps.log,
    });
  }

  stop(): void {
    this.sorter.stop();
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
    return this.deps.budgetReached() ? "budget" : "on";
  }

  state(): ProactiveState {
    const outlook = this.deps.outlook();
    const suggested = outlook?.suggestedAddress();
    return {
      settings: this.settings(),
      mail: { detectedAddresses: outlook?.detectedAddresses() ?? [], ...(suggested ? { suggestedAddress: suggested } : {}), ai: this.mailAi() },
      github: { ai: this.ai(), ...(this.sorter.problem ? { problem: this.sorter.problem } : {}) },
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
    if (input.github) {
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

  // ── what was filtered ───────────────────────────────────────────────────────────────────────────────────────

  mailDecided(mails: readonly KnownOutlookMail[]): void {
    const db = this.deps.db();
    const at = this.deps.now();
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
    return this.deps.db().listFilterLog(source, decision, this.deps.now() - days * DAY_MS).map(entryOf);
  }

  /** "Not for me" or "This was for me": this item now, and rules for the next ones like it to pick from. */
  async feedback(source: FilterSource, itemId: string, forMe: boolean): Promise<FilterRuleOffer[]> {
    const db = this.deps.db();
    if (source === "github") {
      // Not important: read now. One that was marked as read can't come back, but the next ones like it can stay.
      if (!forMe) await this.sorter.markOne(itemId);
      const read = db.getFilterLog(source, itemId);
      if (!read) throw new Error("ARIA doesn't have that notification any more.");
      db.setFilterFeedback(source, itemId, forMe ? "for_me" : "not_for_me", this.deps.now());
      return inboxRuleOffers({ title: read.title, repo: read.meta.from, reason: read.meta.why }, forMe);
    }
    this.deps.outlook()?.setOverride(itemId, forMe);
    const record = db.getFilterLog(source, itemId);
    if (!record) throw new Error("ARIA doesn't have that email any more.");
    db.setFilterFeedback(source, itemId, forMe ? "for_me" : "not_for_me", this.deps.now());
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
