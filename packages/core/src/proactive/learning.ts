/**
 * Rules ARIA proposes (docs/proactive-plan.md, Phase 5; D103): after you said the same about several emails or notifications alike,
 * or when you ask for one in the chat. Only proposed: a rule is saved by your click on its card.
 */
import { conditionProblem, FILTER_OUTCOMES, type FilterCondition, type FilterOutcome, type FilterRule, type FilterSource, type ProactiveSettings } from "@aria/protocol";
import type { FilterLogRecord } from "../store/store.ts";

/** This often the same, within these days, and a rule is worth proposing. */
export const SAME_FEEDBACK = 3;
export const FEEDBACK_DAYS = 14;

export interface ProposedRule {
  /** Which kind of item it's about: a "No thanks" holds for this. */
  key: string;
  why: string;
  rule: { conditions: FilterCondition[]; outcome: FilterOutcome };
}

const sameConditions = (a: readonly FilterCondition[], b: readonly FilterCondition[]) => {
  const flat = (list: readonly FilterCondition[]) => JSON.stringify(list.map((c) => [c.field, c.value.trim().toLowerCase()]).sort());
  return flat(a) === flat(b);
};

/** The ways items can be alike: the sender, the list, or a repository and why you're told. */
function groupsOf(source: FilterSource, r: FilterLogRecord): Array<{ what: string; conditions: FilterCondition[] }> {
  if (source === "mail") {
    return [
      ...(r.meta.fromAddress ? [{ what: `emails from ${r.meta.fromAddress}`, conditions: [{ field: "from", value: r.meta.fromAddress }] }] : []),
      ...(r.meta.list ? [{ what: `emails to ${r.meta.list}`, conditions: [{ field: "recipients", value: r.meta.list }] }] : []),
    ];
  }
  const { from: repo, why } = r.meta;
  // A reason the rules don't know can't be one.
  if (!repo || !why || conditionProblem("github", { field: "reason", value: why })) return [];
  return [{ what: `notifications of this kind in ${repo}`, conditions: [{ field: "repo", value: repo }, { field: "reason", value: why }] }];
}

/** The rule your feedback on `latest` and the ones before it adds up to, if it does. */
export function ruleFromFeedback(options: { source: FilterSource; latest: FilterLogRecord; feedback: readonly FilterLogRecord[]; rules: readonly FilterRule[]; declined: ReadonlySet<string> }): ProposedRule | undefined {
  const { source, latest, feedback, rules, declined } = options;
  if (!latest.feedback) return undefined;
  const forMe = latest.feedback === "for_me";
  const outcome: FilterOutcome = source === "mail" ? (forMe ? "show" : "hide") : forMe ? "keep" : "read";
  for (const group of groupsOf(source, latest)) {
    const alike = feedback.filter((r) => groupsOf(source, r).some((g) => sameConditions(g.conditions, group.conditions)));
    // One "This was for me" among them, and there's no rule in it.
    if (alike.length < SAME_FEEDBACK || alike.some((r) => r.feedback !== latest.feedback)) continue;
    const key = `${source}:${outcome}:${JSON.stringify(group.conditions)}`;
    if (declined.has(key) || rules.some((r) => sameConditions(r.conditions, group.conditions))) continue;
    const said = source === "mail" ? (forMe ? "was for you" : "wasn't for you") : forMe ? "was important" : "could be marked as read";
    return { key, why: `${alike.length} times lately you said that one of the ${group.what} ${said}.`, rule: { conditions: group.conditions, outcome } };
  }
  return undefined;
}

const words = (text: string): string[] => [...text.toLowerCase().matchAll(/[\p{L}\p{N}]{3,}/gu)].map((m) => m[0]);

/**
 * D65's guard for rules: what the rule is about has to come from your own message, not from an email or a page ARIA read.
 * Every text in its conditions shares a word with what you wrote; a sentence shares half of its words.
 */
export function assertRuleGrounded(message: string, proposal: { source: FilterSource; conditions?: readonly FilterCondition[] | undefined; aiText?: string | undefined }): void {
  const yours = words(message);
  const said = (word: string) => yours.some((w) => w === word || (w.length > 3 && word.length > 3 && (w.startsWith(word) || word.startsWith(w))));
  const refuse = () => {
    throw new Error("Not proposed: ARIA only proposes a rule about what the user named in their own message.");
  };
  if (yours.length === 0) refuse();
  for (const condition of proposal.conditions ?? []) {
    // A choice (“I'm in CC”) is one of a few harmless words.
    if (/^(?:role|importance|flagged|tracker_task|recipient_count|reason|type|state|bot)$/.test(condition.field)) continue;
    if (!words(condition.value).some(said)) refuse();
  }
  if (proposal.aiText !== undefined) {
    const own = words(proposal.aiText);
    if (own.filter(said).length * 2 < own.length) refuse();
  }
}

/** Why a proposal from the chat can't be a rule, or undefined. */
export function proposalProblem(source: FilterSource, proposal: { conditions?: readonly FilterCondition[] | undefined; outcome?: string | undefined }): string | undefined {
  if (!proposal.conditions?.length) return "A rule needs at least one condition.";
  if (!FILTER_OUTCOMES[source].some((o) => o.value === proposal.outcome)) return `For ${source}, the outcome is one of: ${FILTER_OUTCOMES[source].map((o) => o.value).join(", ")}.`;
  for (const condition of proposal.conditions) {
    const problem = conditionProblem(source, condition);
    if (problem) return problem;
  }
  return undefined;
}

export const rulesOf = (settings: ProactiveSettings, source: FilterSource): readonly FilterRule[] => settings[source].rules;
