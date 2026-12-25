/** Customize › Proactive's texts and small steps (docs/proactive-plan.md): pure, so a unit test reads them. */
import { DRAFT_GAP, FILTER_OUTCOMES, conditionProblem, type FilterAiStatus, type FilterRule, type FilterRuleOffer, type FilterSource, type SetProactiveInput, type DraftSuggestion, type PreparedCounts, type Suggestion } from "@aria/protocol";

export const newId = (): string => `rule-${crypto.randomUUID().slice(0, 8)}`;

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

export function aiStatusText(status: FilterAiStatus, source: FilterSource): string | undefined {
  switch (status) {
    case "utility_off":
      return `Your AI rules aren't used: the Utility model is off. Until you turn it on, ${source === "mail" ? "ARIA's built-in rules decide what no hard rule does" : "what no hard rule matches stays unread"}.`;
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

/** Your list, with what was saved elsewhere since you began (a rule from a card, or from "This was for me"): that isn't undone by your Save. */
export function withSavedElsewhere<T extends { id: string }>(mine: readonly T[], base: readonly T[], saved: readonly T[], onTop: boolean): T[] {
  const known = new Set([...mine, ...base].map((r) => r.id));
  const added = saved.filter((r) => !known.has(r.id));
  return onTop ? [...added, ...mine] : [...mine, ...added];
}

/** A suggestion's second line. */
export function suggestionStatus(s: Suggestion): string {
  if (s.kind === "mail_draft") return draftStatus(s);
  switch (s.state) {
    case "queued":
      return s.note ?? "Next in line.";
    case "working":
      return "ARIA is reading the task and the code…";
    case "needs_project":
      return "ARIA doesn't know which project it's about.";
    case "failed":
      return `No plan: ${s.error ?? "it didn't work."}`;
    case "ready": {
      const size = s.plan ? { S: "small", M: "medium", L: "large" }[s.plan.size] : undefined;
      const questions = s.plan?.questions.length ?? 0;
      return [s.stale ? "The task changed since" : "Plan ready", s.repoName, size, questions > 0 ? `${questions} open question${questions === 1 ? "" : "s"}` : undefined].filter(Boolean).join(" · ");
    }
    default:
      return "";
  }
}

/** Words separated by commas, as a list without repeats. */
export const listOf = (text: string): string[] => [...new Set(text.split(",").map((w) => w.trim()).filter(Boolean))];

function draftStatus(s: DraftSuggestion): string {
  switch (s.state) {
    case "queued":
      return s.note ?? "Next in line.";
    case "working":
      return s.draft ? "Writing it again…" : "Reading the thread and writing a reply…";
    case "failed":
      return `No draft: ${s.error ?? "it didn't work."}`;
    case "ready":
      return `Draft ready · to ${s.from}`;
    default:
      return "";
  }
}

/** The first place in a draft that still has to be filled in. */
export const firstGap = (text: string): string | undefined => text.match(DRAFT_GAP)?.[0];

/** Addresses in a line: the first few, and how many more. */
export const addressLine = (addresses: readonly string[], max = 3): string => (addresses.length <= max ? addresses.join(", ") : `${addresses.slice(0, max).join(", ")} and ${addresses.length - max} more`);

/** "2 plans · 1 draft": what the morning brief says is waiting. */
export function preparedText(p: PreparedCounts): string {
  const count = (n: number, one: string, many = `${one}s`) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  return [...count(p.plans, "plan"), ...count(p.drafts, "draft reply", "draft replies"), ...count(p.questions, "question"), ...count(p.notifications, "notification to clear", "notifications to clear")].join(" · ");
}
