/**
 * Which emails are for you (docs/proactive-plan.md, Part 1). In order: what you said about this email, your hard rules, ARIA's own
 * rules for automated mail, the AI with your sentences, and ARIA's own rules when there is no AI. An email the AI should
 * have decided and didn't is shown.
 */
import type { FilterCondition, FilterDecider, FilterOutcome, FilterRule, FilterRuleOffer, OutlookMailUrgency } from "@aria/protocol";
import { MAX_AI_RULE_TEXT } from "@aria/protocol";
import type { TaskTracker } from "../trackers/types.ts";
import type { ParsedOutlookMessage } from "../watchers/outlook.ts";
import { firstMatch, type FieldValue } from "./rules.ts";

/** "list": you're in neither To nor CC, so it reached you some other way (a distribution list, or BCC). */
export type RecipientRole = "to" | "cc" | "list";

const AUTOMATED_ADDRESS_RE = /^(?:no-?reply|donotreply|do-not-reply|mailer-daemon|postmaster|notifications|automated|bounce|auto-?confirm)@/i;
const GITHUB_SENDER_RE = /(?:^|@)(?:notifications\.)?github\.com$/i;
const AUTO_REPLY_SUBJECT_RE = /^(?:automatic reply|out of office|auto-?reply|accepted:|declined:|tentative:|canceled:)/i;
const URGENT_CUE_RE = /\b(?:urgent|blocker|blocking|asap|action required|immediate(?:ly)?|production\s+down|sev\s*[01]|critical|escalation|overdue)\b/i;
const REQUEST_CUE_RE = /\b(?:please\s+(?:review|confirm|approve|check|reply|let\s+me\s+know|update|sign\s+off)|can\s+you|could\s+you|would\s+you|need\s+your\s+(?:input|review|approval|help|sign-?off)|waiting\s+(?:on|for)\s+you|by\s+(?:eod|tomorrow|friday|monday)|thoughts\b|wdyt\b)\b/i;

export interface OutlookRuleEvaluation {
  candidate: boolean;
  urgency: OutlookMailUrgency;
  reason: string;
  recipientRole: RecipientRole;
  /** Not the AI's to judge: read, a draft, your own, automated, or flagged by you. */
  fixed?: boolean;
  /** Read, a draft or your own: no rule of yours brings it back either. */
  never?: boolean;
}

/** Your place among the recipients. Without an address of yours: To when anyone is in To, as ARIA can't tell. */
export function recipientRole(msg: Pick<ParsedOutlookMessage, "toAddresses" | "ccAddresses">, addresses: readonly string[]): RecipientRole {
  if (addresses.length === 0) return msg.toAddresses.length > 0 || msg.ccAddresses.length === 0 ? "to" : "cc";
  const mine = new Set(addresses.map((a) => a.trim().toLowerCase()));
  if (msg.toAddresses.some((a) => mine.has(a.toLowerCase()))) return "to";
  if (msg.ccAddresses.some((a) => mine.has(a.toLowerCase()))) return "cc";
  return "list";
}

/** ARIA's own rules, without a model: what counts when no rule of yours and no AI decides. */
export function evaluateOutlookMessageRules(tracker: TaskTracker, msg: ParsedOutlookMessage, options: { addresses?: readonly string[] } = {}): OutlookRuleEvaluation {
  const addresses = options.addresses ?? [];
  const known = addresses.length > 0;
  const role = recipientRole(msg, addresses);
  const no = (reason: string, fixed = false): OutlookRuleEvaluation => ({ candidate: false, urgency: "action_needed", reason, recipientRole: role, ...(fixed ? { fixed } : {}) });
  const yes = (urgency: OutlookMailUrgency, reason: string, fixed = false): OutlookRuleEvaluation => ({ candidate: true, urgency, reason, recipientRole: role, ...(fixed ? { fixed } : {}) });

  if (msg.isDraft || msg.isRead) return { ...no("Already read or draft.", true), never: true };
  const from = msg.fromAddress?.toLowerCase() ?? "";
  if (from && addresses.some((a) => a.trim().toLowerCase() === from)) return { ...no("Sent by you.", true), never: true };
  if ((from && (AUTOMATED_ADDRESS_RE.test(from) || GITHUB_SENDER_RE.test(from))) || AUTO_REPLY_SUBJECT_RE.test(msg.subject.trim())) return no("Automated notification.", true);
  if (msg.flagged) return yes("urgent", "Flagged for follow-up in Outlook.", true);

  const text = `${msg.subject} ${msg.preview ?? ""}`;
  if (msg.importance === "high") {
    return role === "list" ? yes("action_needed", "Marked High importance, sent to a list you're on.") : yes("urgent", "Marked High importance in Outlook.");
  }
  if (URGENT_CUE_RE.test(text) && role === "to") return yes("urgent", "Mentions an urgent blocker or action required.");
  if (msg.trackerTaskId) return yes("action_needed", `References ${tracker.label} task #${msg.trackerTaskId}.`);
  if (role === "list") return no("Sent to a list, not to you by name.");
  if (role === "to" && (text.includes("?") || REQUEST_CUE_RE.test(text))) return yes("action_needed", "Asks a question or requests action from you.");
  // In CC a question mark alone is anyone's question.
  if (role === "cc" && REQUEST_CUE_RE.test(text)) return yes("action_needed", "Copied on a thread with an action request.");
  if (role === "to" && msg.importance !== "low") return yes("action_needed", known ? `Sent directly to you by ${msg.fromName}.` : `Sent by ${msg.fromName}. ARIA doesn't know your address yet.`);
  return no("FYI / CC only.");
}

export interface AiVerdict {
  verdict: "urgent" | "action_needed" | "ignore";
  reason?: string;
  needsReply?: boolean;
  /** Which of your sentences it used (from 1). */
  rule?: number;
}

export interface MailDecision {
  show: boolean;
  urgency: OutlookMailUrgency;
  reason: string;
  by: FilterDecider;
  role: RecipientRole;
  needsReply?: boolean;
  /** Your rule says to draft a reply, or not to. */
  draft?: "always" | "never";
  /** The AI has to be asked: until it answers, this is what counts. */
  askAi?: boolean;
}

/** Whether ARIA drafts a reply by itself: your rule says so, or the AI says one is needed and no rule says never. */
export const wantsDraft = (d: MailDecision): boolean => d.show && d.draft !== "never" && (d.draft === "always" || d.needsReply === true);

export interface MailFilters {
  addresses: readonly string[];
  rules: readonly FilterRule[];
  /** Whether the AI can be asked now. */
  ai: boolean;
}

function mailField(msg: ParsedOutlookMessage, addresses: readonly string[]): (field: string) => FieldValue {
  return (field) => {
    switch (field) {
      case "from":
        return { texts: [msg.fromAddress, msg.fromName] };
      case "role":
        // Without an address of yours nobody can say where you are in it.
        return addresses.length > 0 ? { choice: recipientRole(msg, addresses) } : undefined;
      case "recipients":
        return { texts: [...msg.toAddresses, ...msg.ccAddresses] };
      case "recipient_count":
        return { count: msg.toAddresses.length + msg.ccAddresses.length };
      case "subject":
        return { texts: [msg.subject] };
      case "text":
        return { texts: [msg.subject, msg.preview] };
      case "from_or_subject":
        return { texts: [msg.fromAddress, msg.fromName, msg.subject] };
      case "importance":
        return { choice: msg.importance };
      case "flagged":
        return { choice: msg.flagged ? "yes" : "no" };
      case "tracker_task":
        return { choice: msg.trackerTaskId ? "yes" : "no" };
      default:
        return undefined;
    }
  };
}

export function decideMail(
  tracker: TaskTracker,
  msg: ParsedOutlookMessage,
  filters: MailFilters,
  known: { verdict?: AiVerdict | undefined; override?: boolean | undefined; answered?: boolean | undefined } = {},
): MailDecision {
  const own = evaluateOutlookMessageRules(tracker, msg, { addresses: filters.addresses });
  const role = own.recipientRole;
  if (own.never) return { show: false, urgency: own.urgency, reason: own.reason, by: "builtin", role };
  if (known.override !== undefined) {
    return { show: known.override, urgency: own.urgency, reason: known.override ? "You said this was for you." : "You said this isn't for you.", by: "you", role };
  }
  if (known.answered) return { show: false, urgency: own.urgency, reason: "You answered it.", by: "builtin", role };
  const hard = firstMatch(filters.rules, mailField(msg, filters.addresses));
  if (hard && hard.rule.outcome !== "ai") {
    const { outcome } = hard.rule;
    return { show: outcome !== "hide", urgency: outcome === "urgent" ? "urgent" : "action_needed", reason: `Your rule ${hard.number}.`, by: "rule", role, ...(hard.rule.draft ? { draft: hard.rule.draft } : {}) };
  }
  const draft = hard?.rule.draft ? { draft: hard.rule.draft } : {};
  if (!hard && own.fixed) return { show: own.candidate, urgency: own.urgency, reason: own.reason, by: "builtin", role };
  const verdict = known.verdict;
  if (verdict) {
    return {
      show: verdict.verdict !== "ignore",
      urgency: verdict.verdict === "urgent" ? "urgent" : "action_needed",
      reason: `${verdict.reason ?? own.reason}${verdict.rule ? ` (your AI rule ${verdict.rule})` : ""}`,
      by: "ai",
      role,
      ...(verdict.needsReply !== undefined ? { needsReply: verdict.needsReply } : {}),
      ...draft,
    };
  }
  if (filters.ai) {
    return { show: true, urgency: own.urgency, reason: own.candidate ? own.reason : "The AI check didn't answer, so it's shown.", by: "builtin", role, askAi: true, ...draft };
  }
  if (hard) return { show: true, urgency: own.urgency, reason: `Your rule ${hard.number} leaves it to the AI, which is off.`, by: "rule", role, ...draft };
  return { show: own.candidate, urgency: own.urgency, reason: own.reason, by: "builtin", role };
}

/** A subject without Re:, Fwd: and the like, so a rule on it matches the next one too. */
export const bareSubject = (subject: string): string => subject.replace(/^(?:\s*(?:re|fwd?|aw|wg|antw|tr|vs)\s*(?:\[\d+\])?\s*:)+/i, "").trim();

/** Rules for "Not for me" and "This was for me", from the item it was said about. */
export function mailRuleOffers(item: { title: string; from?: string | undefined; fromAddress?: string | undefined; list?: string | undefined }, forMe: boolean): FilterRuleOffer[] {
  const outcome: FilterOutcome = forMe ? "show" : "hide";
  const verb = forMe ? "Always show" : "Always hide";
  const offer = (label: string, conditions: FilterCondition[]): FilterRuleOffer => ({ label, rule: { conditions, outcome } });
  const offers: FilterRuleOffer[] = [];
  if (item.fromAddress) offers.push(offer(`${verb} email from ${item.fromAddress}`, [{ field: "from", value: item.fromAddress }]));
  if (item.list) offers.push(offer(`${verb} email to ${item.list}`, [{ field: "recipients", value: item.list }]));
  const subject = bareSubject(item.title).slice(0, 120).trim();
  if (subject.length >= 4 && subject !== "(no subject)") offers.push(offer(`${verb} “${subject}”`, [{ field: "subject", value: subject }]));
  const from = item.from ? ` from ${item.from}` : "";
  offers.push({ label: "Tell the AI", aiText: `Emails like "${subject || "this one"}"${from} are${forMe ? "" : "n't"} for me.`.slice(0, MAX_AI_RULE_TEXT) });
  return offers;
}
