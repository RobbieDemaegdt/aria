/** Customize › Proactive's texts and small steps (docs/proactive-plan.md): pure, so a unit test reads them. */
import { FILTER_FIELDS, FILTER_OUTCOMES, conditionProblem, type FilterAiStatus, type FilterCondition, type FilterRule, type FilterRuleOffer, type FilterSource, type SetProactiveInput } from "@aria/protocol";

export const newId = (): string => `rule-${crypto.randomUUID().slice(0, 8)}`;

/** A condition as you'd say it: “From contains "alice"”, “I'm in CC”. */
export function conditionText(source: FilterSource, condition: FilterCondition): string {
  const info = FILTER_FIELDS[source].find((f) => f.field === condition.field);
  if (!info) return `${condition.field} ${condition.value}`;
  if (info.kind === "choice") {
    const choice = info.choices?.find((c) => c.value === condition.value)?.label ?? condition.value;
    if (condition.value === "yes") return info.label;
    if (condition.value === "no") return `Not: ${info.label.charAt(0).toLowerCase()}${info.label.slice(1)}`;
    return `${info.label} ${choice}`;
  }
  return info.kind === "number" ? `${info.label} ${condition.value}` : `${info.label} “${condition.value}”`;
}

export const outcomeText = (source: FilterSource, rule: Pick<FilterRule, "outcome">): string => FILTER_OUTCOMES[source].find((o) => o.value === rule.outcome)?.label ?? rule.outcome;

/** The first problem of a rule being written, or undefined. */
export function ruleProblem(source: FilterSource, rule: Pick<FilterRule, "conditions">): string | undefined {
  if (rule.conditions.length === 0) return "A rule needs at least one condition.";
  for (const condition of rule.conditions) {
    const problem = conditionProblem(source, condition);
    if (problem) return problem;
  }
  return undefined;
}

/** `list` with the item at `from` moved by `by` places (the same list when there's no room). */
export function moved<T>(list: readonly T[], from: number, by: number): T[] {
  const to = from + by;
  const next = [...list];
  if (to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

export function aiStatusText(status: FilterAiStatus): string | undefined {
  switch (status) {
    case "utility_off":
      return "Your AI rules aren't used: the Utility model is off. Until you turn it on, ARIA's built-in rules decide what no hard rule does.";
    case "rules_only":
      return "Your AI rules aren't used: the triage mode is “Hard rules only”.";
    case "budget":
      return "Your AI rules wait: today's AI budget is used up.";
    default:
      return undefined;
  }
}

/** An offer you picked, as the change to save. A new rule goes on top, so it wins over what was there. */
export function acceptOffer(source: FilterSource, offer: FilterRuleOffer, settings: { rules: readonly FilterRule[]; aiRules: ReadonlyArray<{ id: string; enabled: boolean; text: string }> }, aiText?: string): SetProactiveInput {
  const change = offer.rule
    ? { rules: [{ id: newId(), enabled: true, ...offer.rule }, ...settings.rules] }
    : { aiRules: [...settings.aiRules, { id: newId(), enabled: true, text: (aiText ?? offer.aiText ?? "").trim() }] };
  return { [source]: change } as SetProactiveInput;
}
