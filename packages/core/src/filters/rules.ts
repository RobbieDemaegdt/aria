/** Hard rules (docs/proactive-plan.md, Part 1): plain code, top to bottom, the first rule whose conditions all match wins. */
import type { FilterCondition, FilterRule } from "@aria/protocol";

/** A field's value on an item: texts are searched, a number is compared, a choice has to be equal (or one of several). Undefined: unknown, so it never matches. */
export type FieldValue = { texts: ReadonlyArray<string | undefined> } | { count: number } | { choice: string | readonly string[] } | undefined;
export type FieldReader = (field: string) => FieldValue;

function matches(condition: FilterCondition, read: FieldReader): boolean {
  const wanted = condition.value.trim().toLowerCase();
  if (!wanted) return false;
  const value = read(condition.field);
  if (value === undefined) return false;
  if ("texts" in value) return value.texts.some((text) => text !== undefined && text.toLowerCase().includes(wanted));
  if ("count" in value) return /^\d+$/.test(wanted) && value.count > Number(wanted);
  // Letter case ignored: GitHub writes its kinds as PullRequest.
  return (typeof value.choice === "string" ? [value.choice] : value.choice).some((c) => c.toLowerCase() === wanted);
}

/** The first enabled rule that matches, with its place in the list (from 1, as the window numbers them). */
export function firstMatch(rules: readonly FilterRule[], read: FieldReader): { rule: FilterRule; number: number } | undefined {
  for (const [index, rule] of rules.entries()) {
    if (rule.enabled && rule.conditions.length > 0 && rule.conditions.every((c) => matches(c, read))) return { rule, number: index + 1 };
  }
  return undefined;
}
