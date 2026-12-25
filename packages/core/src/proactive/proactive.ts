/**
 * What ARIA does by itself, behind Customize › Proactive (docs/proactive-plan.md): your rules for what matters, what they
 * filtered, and the rules offered from your feedback.
 */
import {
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
import { mailRuleOffers } from "../filters/mail.ts";
import type { FilterLogRecord, Store } from "../store/store.ts";
import type { KnownOutlookMail, OutlookWatcher } from "../watchers/outlook.ts";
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
  canAskUtility: boolean;
  budgetReached: () => boolean;
  outlook: () => OutlookWatcher | undefined;
}

export class Proactive {
  private cached: ProactiveSettings | undefined;

  constructor(private readonly deps: ProactiveDeps) {}

  settings(): ProactiveSettings {
    return (this.cached ??= readProactiveSettings(this.deps.db()));
  }

  mailAi(): FilterAiStatus {
    if (this.deps.attentionSettings().outlookTriageMode === "rules_only") return "rules_only";
    const utility = this.deps.utilitySettings();
    if (!utility.enabled || !utility.model || !this.deps.canAskUtility) return "utility_off";
    return this.deps.budgetReached() ? "budget" : "on";
  }

  state(): ProactiveState {
    const outlook = this.deps.outlook();
    const suggested = outlook?.suggestedAddress();
    return {
      settings: this.settings(),
      mail: { detectedAddresses: outlook?.detectedAddresses() ?? [], ...(suggested ? { suggestedAddress: suggested } : {}), ai: this.mailAi() },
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
    return this.state();
  }

  /** The AI switch or the triage mode changed. */
  aiChanged(): void {
    this.changed();
    void this.deps.outlook()?.rejudge();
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

  log(source: FilterSource, decision: "shown" | "hidden"): FilterLogEntry[] {
    return this.deps.db().listFilterLog(source, decision, this.deps.now() - HIDDEN_DAYS * DAY_MS).map(entryOf);
  }

  /** "Not for me" or "This was for me": this item now, and rules for the next ones like it to pick from. */
  feedback(source: FilterSource, itemId: string, forMe: boolean): FilterRuleOffer[] {
    const db = this.deps.db();
    this.deps.outlook()?.setOverride(itemId, forMe);
    const record = db.getFilterLog(source, itemId);
    if (!record) throw new Error("ARIA doesn't have that email any more.");
    db.setFilterFeedback(source, itemId, forMe ? "for_me" : "not_for_me", this.deps.now());
    return mailRuleOffers({ title: record.title, from: record.meta.from, fromAddress: record.meta.fromAddress, list: record.meta.list }, forMe);
  }

  async tryRules(input: TryFilterRulesInput): Promise<TryFilterResult> {
    const rules = MailRulesSchema.parse(input.rules);
    const outlook = this.deps.outlook();
    return outlook ? outlook.tryRules(rules, input.aiRules, input.withAi) : { rows: [], undecided: 0 };
  }
}

const entryOf = (r: FilterLogRecord): FilterLogEntry => ({
  source: r.source,
  itemId: r.itemId,
  at: r.at,
  decision: r.decision === "shown" ? "shown" : "hidden",
  by: r.by,
  reason: r.reason,
  title: r.title,
  ...(r.meta.from ? { from: r.meta.from } : {}),
  ...(r.meta.url ? { url: r.meta.url } : {}),
});
