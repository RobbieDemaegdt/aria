/**
 * What ARIA prepares by itself, and the rules that say what matters to you (docs/proactive-plan.md). Hard rules run from
 * top to bottom, the first match wins, and no model is used; AI rules are sentences for whatever no hard rule decided.
 */
import { z } from "zod";

/** What the rules sort: emails, or GitHub notifications. */
export type FilterSource = "mail" | "github";

export type MailRuleOutcome = "urgent" | "show" | "hide" | "ai";
export type FilterOutcome = MailRuleOutcome;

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
  github: [],
};

/** What a hard rule can do, per source. */
export const FILTER_OUTCOMES: Readonly<Record<FilterSource, ReadonlyArray<{ value: FilterOutcome; label: string }>>> = {
  mail: [
    { value: "urgent", label: "Urgent" },
    { value: "show", label: "Show" },
    { value: "hide", label: "Hide" },
    { value: "ai", label: "Let AI decide" },
  ],
  github: [],
};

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
export const AiRulesSchema = z.array(z.object({ id: ruleId, enabled: z.boolean(), text: z.string().trim().min(3).max(MAX_AI_RULE_TEXT) }).strict()).max(MAX_AI_RULES);

const address = z.string().trim().toLowerCase().regex(/^[^\s@<>"',;]+@[^\s@<>"',;]+$/, "That isn't an email address.").max(200);

export interface ProactiveMailSettings {
  /** Your own addresses, besides the ones ARIA found. */
  addresses: string[];
  rules: FilterRule[];
  aiRules: AiFilterRule[];
}

export interface ProactiveSettings {
  mail: ProactiveMailSettings;
}

export const SetProactiveInput = z
  .object({
    mail: z.object({ addresses: z.array(address).max(20), rules: MailRulesSchema, aiRules: AiRulesSchema }).partial().strict().optional(),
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
  };
}

/** What was filtered, for the Hidden list. Titles and names are other people's words. */
export interface FilterLogEntry {
  source: FilterSource;
  itemId: string;
  at: number;
  decision: "shown" | "hidden";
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

export const FilterFeedbackInput = z.object({ source: z.enum(["mail"]), itemId: z.string().min(1).max(1_000), forMe: z.boolean() }).strict();

export const TryFilterRulesInput = z
  .object({
    source: z.enum(["mail"]),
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

export const FilterLogInput = z.object({ source: z.enum(["mail"]), decision: z.enum(["shown", "hidden"]) }).strict();
