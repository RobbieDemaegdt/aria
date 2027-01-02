/**
 * What ARIA prepares by itself, and the rules that say what matters to you (docs/proactive-plan.md). Hard rules run from
 * top to bottom, the first match wins, and no model is used; AI rules are sentences for whatever no hard rule decided.
 */
import { z } from "zod";

/** What the rules sort: emails, or GitHub notifications. */
export type FilterSource = "mail" | "github";

export type MailRuleOutcome = "urgent" | "show" | "hide" | "ai";
export type GitHubRuleOutcome = "keep" | "read" | "ai";
export type FilterOutcome = MailRuleOutcome | GitHubRuleOutcome;

export interface FilterCondition {
  field: string;
  /** Text (contained, letter case ignored), a number written as text, or one of the field's choices. */
  value: string;
}

/** A hard rule: every condition has to match. */
export interface FilterRule {
  id: string;
  enabled: boolean;
  conditions: FilterCondition[];
  outcome: FilterOutcome;
  /**
   * GitHub's “Mark as read” only: it does so by itself. Without it the rule is in preview, and what it matches goes on
   * the card for your click: GitHub can't mark a notification unread again.
   */
  live?: boolean;
  /** Email only: draft a reply to what it matches always, or never. Without it, when the AI says one is needed. */
  draft?: "always" | "never";
}

/** An AI rule: a sentence in your own words. */
export interface AiFilterRule {
  id: string;
  enabled: boolean;
  text: string;
}

export interface FilterFieldInfo {
  field: string;
  label: string;
  kind: "text" | "number" | "choice";
  choices?: ReadonlyArray<{ value: string; label: string }>;
  placeholder?: string;
}

const YES_NO = [
  { value: "yes", label: "yes" },
  { value: "no", label: "no" },
] as const;

/** The conditions a hard rule can have, per source: the window's menus and the checks both read this. */
export const FILTER_FIELDS: Readonly<Record<FilterSource, readonly FilterFieldInfo[]>> = {
  mail: [
    { field: "from", label: "From contains", kind: "text", placeholder: "alice@example.com, @example.com or Alice" },
    { field: "role", label: "I'm in", kind: "choice", choices: [{ value: "to", label: "To" }, { value: "cc", label: "CC" }, { value: "list", label: "neither (a list)" }] },
    { field: "recipients", label: "To or CC contains", kind: "text", placeholder: "all-staff@example.com" },
    { field: "recipient_count", label: "More recipients than", kind: "number", placeholder: "8" },
    { field: "subject", label: "Subject contains", kind: "text", placeholder: "Daily digest" },
    { field: "text", label: "Subject or preview contains", kind: "text", placeholder: "invoice" },
    { field: "from_or_subject", label: "From or subject contains", kind: "text", placeholder: "newsletter" },
    { field: "importance", label: "Importance is", kind: "choice", choices: [{ value: "high", label: "high" }, { value: "normal", label: "normal" }, { value: "low", label: "low" }] },
    { field: "flagged", label: "Flagged by me", kind: "choice", choices: YES_NO },
    { field: "tracker_task", label: "Mentions a tracker task", kind: "choice", choices: YES_NO },
  ],
  github: [
    { field: "repo", label: "Repository contains", kind: "text", placeholder: "owner/name" },
    {
      field: "reason",
      label: "You got it because",
      kind: "choice",
      choices: [
        { value: "subscribed", label: "you're subscribed" },
        { value: "review_requested", label: "your review was requested" },
        { value: "mention", label: "you were mentioned" },
        { value: "team_mention", label: "your team was mentioned" },
        { value: "assign", label: "you were assigned" },
        { value: "author", label: "you opened it" },
        { value: "comment", label: "you commented" },
        { value: "state_change", label: "you changed its state" },
        { value: "ci_activity", label: "a workflow run finished" },
      ],
    },
    {
      field: "type",
      label: "It's about",
      kind: "choice",
      choices: [
        { value: "PullRequest", label: "a pull request" },
        { value: "Issue", label: "an issue" },
        { value: "CheckSuite", label: "a workflow run" },
        { value: "Release", label: "a release" },
        { value: "Discussion", label: "a discussion" },
        { value: "Commit", label: "a commit" },
      ],
    },
    { field: "title", label: "Title contains", kind: "text", placeholder: "succeeded" },
    { field: "state", label: "The PR or issue is", kind: "choice", choices: [{ value: "done", label: "merged or closed" }, { value: "merged", label: "merged" }, { value: "closed", label: "closed without a merge" }, { value: "open", label: "open" }] },
    { field: "bot", label: "Opened by a bot", kind: "choice", choices: YES_NO },
  ],
};

/** What a hard rule can do, per source. */
export const FILTER_OUTCOMES: Readonly<Record<FilterSource, ReadonlyArray<{ value: FilterOutcome; label: string }>>> = {
  mail: [
    { value: "urgent", label: "Urgent" },
    { value: "show", label: "Show" },
    { value: "hide", label: "Hide" },
    { value: "ai", label: "Let AI decide" },
  ],
  github: [
    { value: "read", label: "Mark as read" },
    { value: "keep", label: "Keep unread" },
    { value: "ai", label: "Let AI decide" },
  ],
};

/** A condition as you'd say it: “From contains "alice"”, “I'm in CC”. */
export function conditionText(source: FilterSource, condition: FilterCondition): string {
  const info = FILTER_FIELDS[source].find((f) => f.field === condition.field);
  if (!info) return `${condition.field} ${condition.value}`;
  if (info.kind === "choice") {
    if (condition.value === "yes") return info.label;
    if (condition.value === "no") return `Not: ${info.label.charAt(0).toLowerCase()}${info.label.slice(1)}`;
    return `${info.label} ${info.choices?.find((c) => c.value === condition.value)?.label ?? condition.value}`;
  }
  return info.kind === "number" ? `${info.label} ${condition.value}` : `${info.label} “${condition.value}”`;
}

export const conditionsText = (source: FilterSource, rule: Pick<FilterRule, "conditions">): string => rule.conditions
    .map((c, i) => {
      const text = conditionText(source, c);
      // In the middle of the sentence, but "I'm" and "To or CC" keep their capitals.
      return i === 0 || /^(?:I'm|To )/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1);
    })
    .join(" and ");

/**
 * Notifications that need you, whatever a rule says: they're never marked as read without your click. (A review request
 * whose PR is merged or closed is one of them no longer; only the engine knows that.)
 */
export const NEEDS_YOU_REASONS: ReadonlySet<string> = new Set(["review_requested", "mention", "team_mention", "assign", "security_alert", "security_advisory_credit", "approval_requested"]);

export const MAX_FILTER_RULES = 200;
export const MAX_AI_RULES = 50;
export const MAX_AI_RULE_TEXT = 300;

/** Why a condition can't be saved, or undefined. */
export function conditionProblem(source: FilterSource, condition: FilterCondition): string | undefined {
  const info = FILTER_FIELDS[source].find((f) => f.field === condition.field);
  if (!info) return `"${condition.field}" isn't something a rule can look at.`;
  const value = condition.value.trim();
  if (!value) return `Fill in “${info.label}”.`;
  if (info.kind === "number" && !/^\d{1,4}$/.test(value)) return `“${info.label}” needs a whole number.`;
  if (info.kind === "choice" && !info.choices?.some((c) => c.value === value)) return `“${info.label}” can't be “${value}”.`;
  return undefined;
}

const ruleId = z.string().trim().min(1).max(100);
const conditionSchema = z.object({ field: z.string().min(1).max(40), value: z.string().trim().max(200) }).strict();

const hardRules = (source: FilterSource) =>
  z
    .array(
      z
        .object({
          id: ruleId,
          enabled: z.boolean(),
          conditions: z.array(conditionSchema).min(1, "A rule needs at least one condition.").max(8),
          outcome: z.enum(FILTER_OUTCOMES[source].map((o) => o.value) as [FilterOutcome, ...FilterOutcome[]]),
          live: z.boolean().optional(),
          draft: z.enum(["always", "never"]).optional(),
        })
        .strict(),
    )
    .max(MAX_FILTER_RULES)
    .superRefine((rules, ctx) => {
      if (new Set(rules.map((r) => r.id)).size !== rules.length) ctx.addIssue({ code: "custom", message: "Two rules have the same id." });
      rules.forEach((rule, i) => {
        for (const condition of rule.conditions) {
          const problem = conditionProblem(source, condition);
          if (problem) ctx.addIssue({ code: "custom", message: problem, path: [i] });
        }
      });
    });

export const MailRulesSchema = hardRules("mail");
export const GitHubRulesSchema = hardRules("github");
export const AiRulesSchema = z.array(z.object({ id: ruleId, enabled: z.boolean(), text: z.string().trim().min(3).max(MAX_AI_RULE_TEXT) }).strict()).max(MAX_AI_RULES);

const address = z.string().trim().toLowerCase().regex(/^[^\s@<>"',;]+@[^\s@<>"',;]+$/, "That isn't an email address.").max(200);

export interface ProactiveMailSettings {
  /** Your own addresses, besides the ones ARIA found. */
  addresses: string[];
  rules: FilterRule[];
  aiRules: AiFilterRule[];
  /** Draft replies by itself. Off until you turn it on: whole threads then go to the model. */
  autoDraft: boolean;
  /** How you write: tone, sign-off, what never to promise. */
  writingNotes: string;
}

export const MAX_WRITING_NOTES = 2_000;

export interface ProactiveGitHubSettings {
  /** Sort the notifications ARIA watches. Off: they're only listed. */
  sort: boolean;
  rules: FilterRule[];
  aiRules: AiFilterRule[];
}

/** When ARIA plans a tracker task by itself. */
export interface ProactivePlanSettings {
  /** auto: tasks newly assigned to you, and ones with a new comment; manual: only the Plan button. */
  mode: "auto" | "manual";
  /** Only tasks with one of these statuses or types (letter case ignored); empty: any. */
  statuses: string[];
  types: string[];
  /** Plans ARIA makes by itself in a day; your own clicks don't count. */
  dailyLimit: number;
  /** The worker profile whose model plans; unset: the default one. */
  profileId?: string;
  /** Which project a tracker's project (or customer) is about. */
  projects: Array<{ trackerProject: string; repoId: number }>;
}

/** What ARIA may spend by itself, and when. Your own clicks go through whatever these say. */
export interface ProactiveLimits {
  creditsPerDay: number;
  /** Unset: any time. */
  hours?: { from: string; to: string; workdaysOnly: boolean };
}

export interface ProactiveSettings {
  /** The master switch: off, ARIA prepares nothing and marks nothing by itself. Your email rules still sort. */
  enabled: boolean;
  mail: ProactiveMailSettings;
  github: ProactiveGitHubSettings;
  plans: ProactivePlanSettings;
  limits: ProactiveLimits;
}

const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm.");
const words = z.array(z.string().trim().min(1).max(80)).max(30);
export const PlanSettingsSchema = z
  .object({
    mode: z.enum(["auto", "manual"]),
    statuses: words,
    types: words,
    dailyLimit: z.number().int().min(0).max(100),
    profileId: z.string().min(1).max(100).nullable(),
    projects: z.array(z.object({ trackerProject: z.string().trim().min(1).max(200), repoId: z.number().int().min(0) }).strict()).max(200),
  })
  .partial()
  .strict();
export const LimitSettingsSchema = z
  .object({ creditsPerDay: z.number().min(0).max(100_000), hours: z.object({ from: hhmm, to: hhmm, workdaysOnly: z.boolean() }).strict().refine((h) => h.from < h.to, "The end has to be later than the start.").nullable() })
  .partial()
  .strict();

export const SetProactiveInput = z
  .object({
    enabled: z.boolean().optional(),
    plans: PlanSettingsSchema.optional(),
    limits: LimitSettingsSchema.optional(),
    mail: z.object({ addresses: z.array(address).max(20), rules: MailRulesSchema, aiRules: AiRulesSchema, autoDraft: z.boolean(), writingNotes: z.string().trim().max(MAX_WRITING_NOTES) }).partial().strict().optional(),
    github: z.object({ sort: z.boolean(), rules: GitHubRulesSchema, aiRules: AiRulesSchema }).partial().strict().optional(),
  })
  .strict();
export type SetProactiveInput = z.input<typeof SetProactiveInput>;

/** Who decided about an item: you (Not for me), a hard rule, the AI, or ARIA's built-in rules. */
export type FilterDecider = "you" | "rule" | "ai" | "builtin";

/** Whether the AI rules are used now, and if not, why. */
export type FilterAiStatus = "on" | "rules_only" | "utility_off" | "budget";

export interface ProactiveState {
  settings: ProactiveSettings;
  mail: {
    /** Addresses ARIA read from Microsoft 365. */
    detectedAddresses: string[];
    /** An address that is on most of your emails, when ARIA knows none: probably yours. */
    suggestedAddress?: string;
    ai: FilterAiStatus;
    /** Why ARIA can't reply, reply to everyone or save a draft with the mail server there is; absent when it can. */
    cannot: { reply?: string; reply_all?: string; draft?: string };
  };
  github: {
    ai: FilterAiStatus;
    /** Why ARIA can't mark notifications as read now (GitHub refused it). */
    problem?: string;
  };
  /** What ARIA prepared and is preparing, newest first. */
  suggestions: Suggestion[];
  /** What ARIA did by itself today; what you clicked for isn't in it. */
  today: { credits: number; plans: number; drafts: number; markedRead: number };
}

export type SuggestionKind = "task_plan" | "mail_draft";
/**
 * queued → working → ready → used (you took it) or dismissed. needs_project: ARIA doesn't know which project the task is
 * about. outdated: the task changed since. failed: `error` says why.
 */
export type SuggestionState = "queued" | "working" | "needs_project" | "ready" | "used" | "dismissed" | "outdated" | "failed";

/** A plan for a tracker task. Its words are a model's, written from the task's text and the project's code. */
export interface TaskPlan {
  asked: string;
  approach: string;
  /** Paths in the project; `isNew`: there's no such file yet. */
  files: Array<{ path: string; why: string; isNew?: boolean }>;
  testing: string;
  risks: string[];
  questions: string[];
  size: "S" | "M" | "L";
}

interface SuggestionBase {
  id: string;
  state: SuggestionState;
  /** Whose idea: ARIA's (it counts toward the limits) or yours (a button). */
  by: "aria" | "you";
  /** The tracker task's title, or the email's subject: someone else's words. */
  title: string;
  /** Something new happened on it since it was made, or it isn't on your list any more. */
  stale?: boolean;
  /** Why it's still waiting ("Waits for your working hours."). */
  note?: string;
  error?: string;
  credits?: number;
  createdAt: number;
  updatedAt: number;
}

export interface PlanSuggestion extends SuggestionBase {
  kind: "task_plan";
  trackerTaskId: string;
  trackerId: string;
  url: string;
  /** The tracker's own project, for remembering which of yours it is. */
  trackerProject?: string;
  repoId?: number;
  repoName?: string;
  plan?: TaskPlan;
  /** What Start would tell the task: the plan as a brief, yours to edit. */
  brief?: string;
  /** The ARIA task you started from it. */
  taskId?: string;
}

export interface DraftSuggestion extends SuggestionBase {
  kind: "mail_draft";
  messageId: string;
  from: string;
  url?: string;
  draft?: {
    text: string;
    /** Where Send goes, and where it goes to everyone. */
    to: string[];
    all: string[];
    /** The sender asked for answers at another address than theirs. */
    elsewhere?: boolean;
    /** Why the last rewrite didn't work; the text is the one before it. */
    error?: string;
  };
}

/** Something ARIA prepared. The plan's and the draft's words are a model's. */
export type Suggestion = PlanSuggestion | DraftSuggestion;

/** Why Send refuses when you answered in Outlook meanwhile: the window offers to send it anyway. */
export const ANSWERED_ALREADY = "You answered this email already.";

/** A place in a draft the model left for you: it can't be sent with one in it. */
export const DRAFT_GAP = /\[fill in:[^\]]*\]/gi;

/** The one card that says what is ready; it's updated in place. The details are in My work and on the card. */
export interface SuggestionsCardPayload {
  ids: string[];
}

export const PlanTrackerTaskInput = z.object({ trackerTaskId: z.string().trim().min(1).max(300) }).strict();
/** Which project a plan is for: 0 is none (a plan without code). */
export const SuggestionProjectInput = z.object({ id: z.string().min(1).max(100), repoId: z.number().int().min(0), remember: z.boolean() }).strict();
/** What a task can be told, at most: a plan is written to fit. */
export const MAX_BRIEF = 20_000;
export const StartSuggestionInput = z.object({ id: z.string().min(1).max(100), brief: z.string().trim().min(1).max(MAX_BRIEF), profileId: z.string().min(1).max(100).optional() }).strict();
export const SuggestionIdInput = z.object({ id: z.string().min(1).max(100) }).strict();

/** A notification on the card that proposes to mark some as read. Titles are other people's words, shown to you only. */
export interface InboxBatchItem {
  threadId: string;
  title: string;
  repo: string;
  number?: number;
  url: string;
  /** Why it looks unimportant. */
  reason: string;
  by: FilterDecider;
}

/** The one card that proposes to mark notifications as read; it's updated in place. */
export interface InboxBatchCardPayload {
  items: InboxBatchItem[];
  status: "open" | "working" | "done" | "dismissed";
  /** After your click: how many were marked, left because something new happened, or refused. */
  result?: { marked: number; changed: number; failed: number; error?: string };
}

/** A rule ARIA proposes, from what you keep saying or from what you asked in the chat. Your click saves it. */
export interface FilterRuleCardPayload {
  source: FilterSource;
  why: string;
  rule?: { conditions: FilterCondition[]; outcome: FilterOutcome };
  aiText?: string;
  status: "open" | "saved" | "declined";
  /** What a "No thanks" is remembered for. */
  key?: string;
}

export const DecideFilterRuleInput = z.object({ cardId: z.string().min(1).max(200), save: z.boolean() }).strict();

export const MarkInboxBatchInput = z.object({ cardId: z.string().min(1).max(200), threadIds: z.array(z.string().regex(/^\d{1,30}$/)).min(1).max(50) }).strict();

/** What was filtered, for the Hidden list. Titles and names are other people's words. */
export interface FilterLogEntry {
  source: FilterSource;
  itemId: string;
  at: number;
  /** "read": a notification ARIA marked as read. */
  decision: "shown" | "hidden" | "read";
  by: FilterDecider;
  reason: string;
  title: string;
  from?: string;
  url?: string;
}

/** A rule ARIA offers after "Not for me" or "This was for me". */
export interface FilterRuleOffer {
  label: string;
  rule?: { conditions: FilterCondition[]; outcome: FilterOutcome };
  aiText?: string;
}

export const FilterFeedbackInput = z.object({ source: z.enum(["mail", "github"]), itemId: z.string().min(1).max(1_000), forMe: z.boolean() }).strict();

export const TryFilterRulesInput = z
  .object({
    source: z.enum(["mail", "github"]),
    rules: z.array(z.unknown()).max(MAX_FILTER_RULES),
    aiRules: AiRulesSchema,
    /** Ask the model too: it spends credits. */
    withAi: z.boolean(),
  })
  .strict();
export type TryFilterRulesInput = z.input<typeof TryFilterRulesInput>;

export interface TryFilterRow {
  itemId: string;
  title: string;
  from: string;
  before: string;
  /** What it would be; absent when only the AI can say and it wasn't asked. */
  after?: string;
  reason?: string;
  changed: boolean;
}

export interface TryFilterResult {
  rows: TryFilterRow[];
  /** Rows only the AI can decide, when it wasn't asked or didn't answer. */
  undecided: number;
}

export const FilterLogInput = z.object({ source: z.enum(["mail", "github"]), decision: z.enum(["shown", "hidden", "read"]) }).strict();

export const MAX_DRAFT_TEXT = 10_000;
const draftText = z.string().trim().min(1, "Write something first.").max(MAX_DRAFT_TEXT);
export const DraftReplyInput = z.object({ messageId: z.string().min(1).max(1_000) }).strict();
export const RewriteDraftInput = z.object({ id: z.string().min(1).max(100), text: draftText, instruction: z.string().trim().min(1).max(500) }).strict();
/** Your click. `how`: send it to the sender, to everyone, or keep it in Outlook's drafts. `anyway`: although you answered already. */
export const FinishDraftInput = z.object({ id: z.string().min(1).max(100), text: draftText, how: z.enum(["reply", "reply_all", "draft"]), anyway: z.boolean().optional() }).strict();
