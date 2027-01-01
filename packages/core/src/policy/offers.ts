/**
 * "Always allow this" (PLAN.md §5.3, D26–D29): the exact Auto rules that would let a command a task asked about (or
 * your rule refused) run on its own, worked out when ARIA decided it, with the task's policy context minus its
 * grants (a rule is about every task). Never for a fixed rule's refusal, a destructive command, a command a rule can't
 * name exactly, or one that reaches outside the worktree without the sandbox (a rule widens which programs run, not
 * where). The offer is checked by construction: with its rules added, the policy engine must let the same request run.
 */
import { randomUUID } from "node:crypto";
import type { PolicyRule, RuleOffer, RuleScope } from "@aria/protocol";
import type { PermissionAsk, ShellKind } from "../runtime/types.ts";
import { WorkerPolicy } from "../tasks/policy.ts";
import { checkRule } from "./breadth.ts";
import { commandStem, GLOBAL_VALUE_OPTIONS, readCommands, type ParsedCommand } from "./command.ts";
import { ruleKey } from "./settings.ts";
import { shellOf } from "./shell/index.ts";
import { decideWorker, destroysOf, fixedRefusal, namesFolder, type PolicyDecision, type WorkerPolicyContext } from "./worker.ts";

export type OfferDraft = Pick<RuleOffer, "rules" | "exactRules" | "decided" | "scope" | "overrides">;
export type OfferResult = { offer: OfferDraft } | { none: string };

/** A word a rule can name as it is: nothing its shell would need quotes for, and for PowerShell no `@` in front (splatting). */
const plainFor = (shell: ShellKind) => (arg: string) => (shell === "powershell" ? /^[\w.:/\\=+%@-]+$/.test(arg) && !arg.startsWith("@") : /^[\w.:/=+%@,-]+$/.test(arg));
const none = (why: string): OfferResult => ({ none: why });
const collapse = (match: string) => match.trim().replace(/\s+/g, " ");

/** An option that takes the next word as its value before the subcommand (`git -C dir`, `npm --prefix x`). */
const globalValue = (parsed: ParsedCommand) => {
  const options = GLOBAL_VALUE_OPTIONS[parsed.program] ?? [];
  const first = parsed.positionalAt[0] ?? parsed.args.length;
  return parsed.args.slice(0, first).some((arg) => options.includes(arg));
};

/** Options before the subcommand that relocate local paths (`git -C`, `npm --prefix`), unlike `gh -R owner/repo`. */
const localGlobalValue = (parsed: ParsedCommand) => (parsed.program === "gh" ? false : globalValue(parsed));

export function ruleOffer(ask: PermissionAsk, ctx: WorkerPolicyContext, decision: PolicyDecision): OfferResult {
  if (ask.kind !== "shell") return none("only commands have rules");
  if (decision.effect === "auto") return none("it runs on its own");
  // An offer is about every task: the task's own grants don't count.
  const base: WorkerPolicyContext = { ...ctx, grants: [] };
  const plainAsk = ask.sandboxBlock ? { ...ask, sandboxBlock: undefined } : ask;
  // The same code that refuses it: never offered for a fixed rule's refusal.
  if (fixedRefusal(plainAsk, base)) return none("a fixed rule refuses it");
  const shell = shellOf(ask, ctx.worktree);
  const plainWord = plainFor(shell);
  const segments: Array<{ text: string; parsed: ParsedCommand }> = [];
  for (const { text, parsed } of readCommands(ask, shell)) {
    if (!parsed) return none(`ARIA can't read \`${text}\``);
    if (parsed.unreadable) return none(`\`${text}\` can't be named exactly: ${parsed.unreadable}`);
    if (parsed.withEmpty) return none(`\`${text}\` has an empty argument`);
    if (parsed.bash?.sets.length) return none(`\`${text}\` sets a variable`);
    if (!plainWord(parsed.programToken) || namesFolder(parsed.programToken)) return none(`\`${text}\` names its program by its folder or with quotes`);
    segments.push({ text, parsed });
  }
  if (destroysOf(segments, ctx, ask.cwd ?? ctx.worktree).some((what) => what !== undefined)) return none("it's destructive: it asks every time");
  if (!ctx.sandboxed || ask.sandboxBlock) {
    // A rule could only make the program count as allowed: its arguments are still checked.
    const why = new WorkerPolicy({ worktree: ctx.worktree, readTools: ctx.readTools, extraAllow: () => true }).check(shell === "powershell" ? { ...plainAsk, segments: segments.map((segment) => segment.text) } : plainAsk);
    if (why) return none(`a rule couldn't make it run on its own: ${why}`);
  }
  const scope: RuleScope = ask.sandboxBlock ? "unsandboxed" : ctx.sandboxed ? "sandboxed" : "everywhere";
  const stemRules: OfferDraft["rules"] = [];
  const exactRules: OfferDraft["rules"] = [];
  let canStemAll = true;
  let canExactAll = true;
  let exactProblem: string | undefined;
  const overrides: NonNullable<OfferDraft["overrides"]> = [];
  for (const { text, parsed } of segments) {
    // One rule per command of the line that doesn't run on its own already.
    const alone = decideWorker({ ...ask, command: text, segments: [text] }, base);
    if (alone.effect === "auto") continue;
    const exactMatch = [parsed.programToken, ...parsed.args].join(" ");
    if (!parsed.args.every(plainWord)) {
      canExactAll = false;
      exactProblem ??= `\`${text}\` has an argument a rule can't name as it is (it needs quotes)`;
    } else if (globalValue(parsed)) {
      canExactAll = false;
      exactProblem ??= `\`${text}\` has an option before its command that takes a value`;
    } else {
      const check = checkRule({ match: exactMatch, effect: "auto", exact: true, scope });
      if (check.problems.length > 0) {
        canExactAll = false;
        exactProblem ??= check.problems[0]!;
      } else if (!exactRules.some((r) => r.match === exactMatch)) {
        exactRules.push({ match: exactMatch, exact: true });
      }
    }
    // Overriding a user's Never rule stays exact so their Never rule keeps blocking everything else (ruling 2).
    const stem = alone.effect === "never" || localGlobalValue(parsed) ? undefined : commandStem(parsed);
    if (stem && checkRule({ match: stem, effect: "auto", exact: false, scope }).problems.length === 0) {
      if (!stemRules.some((r) => r.match === stem)) stemRules.push({ match: stem, exact: false });
    } else {
      canStemAll = false;
    }
    if (alone.effect === "never" && alone.rule && !overrides.some((o) => o.ruleId === alone.rule!.id)) {
      overrides.push({ ruleId: alone.rule.id, match: alone.rule.match, sameRule: alone.rule.exact === true && collapse(alone.rule.match) === exactMatch });
    }
  }
  if (!canStemAll && !canExactAll) return none(exactProblem ?? "a rule couldn't make it run on its own");
  if ((canStemAll ? stemRules : exactRules).length === 0) return none("each command in it runs on its own already");

  const worksWith = (candidate: OfferDraft["rules"]) => {
    if (candidate.length === 0) return { ok: false as const, after: decideWorker(ask, base) };
    const probe: OfferDraft = { rules: candidate, decided: decision.effect, scope, ...(overrides.length ? { overrides } : {}) };
    const after = decideWorker(ask, { ...base, rules: applyOffer(ctx.rules, probe, candidate, { note: "" }) });
    return { ok: after.effect === "auto", after };
  };

  const stemTry = canStemAll ? worksWith(stemRules) : undefined;
  const exactTry = canExactAll ? worksWith(exactRules) : undefined;
  if (stemTry?.ok) {
    const distinctExact = exactTry?.ok && (exactRules.length !== stemRules.length || exactRules.some((r, i) => r.match !== stemRules[i]?.match || r.exact !== stemRules[i]?.exact));
    return {
      offer: {
        rules: stemRules,
        ...(distinctExact ? { exactRules } : {}),
        decided: decision.effect,
        scope,
        ...(overrides.length ? { overrides } : {}),
      },
    };
  }
  if (exactTry?.ok) {
    return { offer: { rules: exactRules, decided: decision.effect, scope, ...(overrides.length ? { overrides } : {}) } };
  }
  const failed = (stemTry ?? exactTry)?.after;
  return none(failed?.effect === "never" ? `it would still be refused: ${failed.reason}` : (exactProblem ?? "it would still ask"));
}

/**
 * Your rules with an offer's rules saved (as you edited them): a rule with the same key is replaced (it keeps its id);
 * your Never rule for exactly this command becomes the Auto rule; any other rule is added at the end.
 */
export function applyOffer(
  existing: readonly PolicyRule[],
  offer: Pick<RuleOffer, "scope" | "overrides">,
  rules: ReadonlyArray<{ match: string; exact: boolean }>,
  options: { note: string; newId?: () => string },
): PolicyRule[] {
  const next = existing.map((rule) => ({ ...rule }));
  for (const input of rules) {
    const match = collapse(input.match);
    const made = (id: string): PolicyRule => ({ id, match, effect: "auto", ...(options.note ? { note: options.note } : {}), ...(input.exact ? { exact: true } : {}), scope: offer.scope });
    const same = input.exact ? offer.overrides?.find((o) => o.sameRule && collapse(o.match) === match) : undefined;
    const at = same ? next.findIndex((r) => r.id === same.ruleId) : -1;
    const key = ruleKey({ match, exact: input.exact, scope: offer.scope });
    const index = at >= 0 ? at : next.findIndex((r) => ruleKey(r) === key);
    if (index >= 0) next[index] = made(next[index]!.id);
    else next.push(made(options.newId?.() ?? randomUUID()));
  }
  return next;
}
