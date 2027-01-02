/**
 * Conductor shell command policy: evaluates shell execution requests (`kind: "shell"`) from ARIA's main chat
 * using the Copilot App model (unsandboxed, auto-running safe read-only commands and Auto rules, prompting via inline
 * permission cards for everything else, and requiring every-time approval for destructive/sensitive/unreadable commands).
 */
import path from "node:path";
import type { ConductorGrant, PolicyRule, RuleOffer } from "@aria/protocol";
import { DISGUISE_CHARS } from "../integrations/actions.ts";
import { checkRule } from "../policy/breadth.ts";
import { commandIdentity, commandStem, readCommands, type Identity, type ParsedCommand } from "../policy/command.ts";
import { ruleOffer } from "../policy/offers.ts";
import { extractBriefPaths, reachesSecrets } from "../policy/sandbox.ts";
import { shellArgs, shellOf } from "../policy/shell/index.ts";
import { hasEscapeHatch } from "../policy/shell/powershell.ts";
import {
  compileRules,
  destroysOf,
  namesFolder,
  readingsOf,
  ruleFor,
  type PermissionRequestDetails,
  type WorkerPolicyContext,
} from "../policy/worker.ts";
import type { PermissionAsk, ShellKind } from "../runtime/types.ts";
import { insideDir } from "../util/places.ts";

export interface ConductorShellContext {
  /** Folders the Conductor may read without asking (registered projects, attachments, extension roots). */
  readableRoots: readonly string[];
  /** Fallback working directory when `ask.cwd` is omitted. */
  defaultCwd: string;
  /** Protected directories (e.g. ARIA's `dataDir`) that commands must not inspect or mutate. */
  protectedDirs: readonly string[];
  /** User permission rules from Customize › Permissions (`PolicyStore.rules()`). */
  rules: readonly PolicyRule[];
  /** Active session grants from "Approve for this session". */
  grants: readonly ConductorGrant[];
  /** Resolved git aliases, externals, and gh aliases for accurate command analysis. */
  gitAliases?: ReadonlyMap<string, string>;
  gitExternals?: ReadonlySet<string> | null;
  ghAliases?: ReadonlyMap<string, string> | null;
}

export type ConductorShellDecision =
  | { effect: "auto" }
  | { effect: "never"; reason: string; rule?: PolicyRule }
  | { effect: "ask"; request: PermissionRequestDetails; offer?: RuleOffer };

/**
 * Read-only inspection and CLI status commands that run automatically in the Conductor chat when free of escape
 * hatches and scoped inside `readableRoots`. Write/mutating commands (even `git commit`, `npm test`, `npm install`)
 * require user approval or an explicit `Auto` rule because the Conductor runs unsandboxed on the user's checkouts.
 */
const CONDUCTOR_SAFE_READ_ALLOW: RegExp[] = [
  /^(Get-Content|Get-ChildItem|Test-Path|Select-String|Select-Object|Sort-Object|Measure-Object|Out-Null|Out-String|Format-Table|Format-List|Write-Output|Write-Host|echo|cat|type|ls|dir|pwd|Get-Location|which|where|where\.exe|head|tail|wc)(\s|$)/i,
  /^git(\.exe)?\s+(?:--no-pager\s+)?(status|diff|log|show|ls-files|rev-parse|grep|blame|--version|version)(\s|$)/i,
  /^git(\.exe)?\s+(?:--no-pager\s+)?branch(\s+--show-current|\s+--list)?\s*$/i,
  /^gh(\.exe)?\s+(auth\s+status|--version|version)(\s|$)/i,
  /^(node|npm|pnpm|yarn|bun|dotnet|cargo|go|python3?|py|rustc|java|tsc)(\.exe)?\s+(--version|-v|-V|version|--info)(\s|$)/i,
];

/** Pure CLI status/version checks that do not touch files in the working directory. */
const PURE_VERSION_OR_STATUS =
  /^(?:git(?:\.exe)?\s+--version|git(?:\.exe)?\s+version|gh(?:\.exe)?\s+(?:auth\s+status|--version|version)|(?:node|npm|pnpm|yarn|bun|dotnet|cargo|go|python3?|py|rustc|java|tsc)(?:\.exe)?\s+(?:--version|-v|-V|version|--info)|pwd|Get-Location)$/i;

const TARGET_OPTIONS = /(?:^|\s)(--prefix|--output|--output-file|-o|--git-dir|--work-tree|--config|--global|--system|--exec|--exec-path|--upload-pack|--receive-pack|--ext-diff|--userconfig|--registry|--cache)(?:\s|=|$)/i;

const granted = (grants: readonly ConductorGrant[], identity: Identity) =>
  grants.some((g) => g.key === identity.key && g.target === identity.target);

function sensitiveReason(parsed: ParsedCommand | undefined): string | undefined {
  if (!parsed) return undefined;
  const [word, sub] = parsed.words;
  if (parsed.program === "git") {
    if (word === "push") return "Pushes commits to a remote repository.";
    if (word === "config" && parsed.options.some((o) => /^--(?:global|system)$/i.test(o))) {
      return "Reads or modifies global/system git configuration.";
    }
    if (word === "rebase" && parsed.args.some((a) => /^--exec(?:=|$)|^-[A-Za-z]*x/i.test(a))) {
      return "Executes shell commands during git rebase.";
    }
    if ((word === "bisect" && sub === "run") || (word === "submodule" && sub === "foreach") || word === "filter-branch") {
      return `Runs a subcommand across repository state (\`git ${word}\`).`;
    }
  }
  if (parsed.program === "gh") {
    if (word === "pr" && sub === "merge") return "Merges a pull request on GitHub.";
    if (word === "auth" && sub !== "status") return "Modifies or reads GitHub CLI authentication state.";
    if (word === "repo" && sub && ["delete", "archive", "rename"].includes(sub)) {
      return `Modifies or deletes a GitHub repository (\`gh repo ${sub}\`).`;
    }
    if (word === "api") {
      const hasWriteMethod = parsed.args.some((a, i) => {
        if (/^(?:-X|--method)=/i.test(a)) return !/=(?:GET|HEAD)$/i.test(a);
        if (/^(?:-X|--method)$/i.test(a)) return !/^(?:GET|HEAD)$/i.test(parsed.args[i + 1] ?? "");
        return /^(-F|-f|--field|--raw-field|--input)$/i.test(a);
      });
      if (hasWriteMethod) return "Mutates remote GitHub state via `gh api`.";
    }
  }
  return undefined;
}

function insideAnyRoot(target: string, roots: readonly string[]): boolean {
  return roots.some((root) => insideDir(target, root));
}

function safeReadPathsCheck(
  ask: Extract<PermissionAsk, { kind: "shell" }>,
  segments: readonly string[],
  shell: ShellKind,
  cwd: string,
  roots: readonly string[],
): string | undefined {
  if (ask.possibleUrls.length > 0) return "contacts a URL";
  if (shell === "powershell" && hasEscapeHatch(ask.command)) return "uses variables, subexpressions, script blocks, or redirection";
  if (TARGET_OPTIONS.test(ask.command)) return "uses options that redirect where a tool reads or writes";
  if (/(^|[\s"'\\/])\.\.([\\/]|$)/.test(ask.command)) return "refers to a parent folder";

  const pureCheck = segments.every((s) => PURE_VERSION_OR_STATUS.test(s.trim()));
  if (!pureCheck && !insideAnyRoot(cwd, roots)) {
    return "runs outside your registered project folders";
  }
  for (const p of ask.possiblePaths) {
    if (!insideAnyRoot(path.resolve(cwd, p), roots)) return `refers to ${p} outside your registered projects`;
  }
  for (const segment of segments) {
    const [cmd = "", ...args] = shellArgs(segment.trim(), shell);
    if (!cmd) continue;
    for (const arg of args) {
      if (arg.startsWith("-") || (shell === "powershell" && /^\/[A-Za-z?]/.test(arg))) continue;
      if (arg.startsWith("~")) return "refers to your home folder";
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) return "contacts a URL";
      const looksLikePath = /[\\/]/.test(arg) || /^[A-Za-z]:/.test(arg) || /\.[A-Za-z0-9]{1,8}$/.test(arg);
      if (looksLikePath && !pureCheck) {
        const resolved = path.resolve(cwd, arg);
        if (!insideAnyRoot(resolved, roots)) return `refers to ${arg} outside your registered projects`;
      }
    }
  }
  return undefined;
}

/** Evaluates a Conductor shell permission ask against ARIA's rules, safe read-only list, destructive guards, and session grants. */
export function evaluateConductorShell(
  ask: Extract<PermissionAsk, { kind: "shell" }>,
  ctx: ConductorShellContext,
): ConductorShellDecision {
  const rawCommand = ask.command.trim();
  if (!rawCommand) return { effect: "never", reason: "Empty command." };
  if (DISGUISE_CHARS.test(ask.command) || ask.segments.some((s) => DISGUISE_CHARS.test(s))) {
    return { effect: "never", reason: "The command contains invisible or control characters." };
  }

  const cwd = ask.cwd ?? ctx.defaultCwd;
  const shell = shellOf(ask, cwd);
  const candidatePaths = [...ask.possiblePaths, ...extractBriefPaths(ask.command)].map((p) => path.resolve(cwd, p));
  if (candidatePaths.some((p) => reachesSecrets(p, ctx.protectedDirs))) {
    return { effect: "never", reason: "Accessing credential folders or ARIA's own data directory isn't allowed." };
  }
  if (ask.cwd && !ctx.protectedDirs.some((d) => path.resolve(d) === path.resolve(cwd)) && reachesSecrets(cwd, ctx.protectedDirs)) {
    return { effect: "never", reason: "Running commands inside credential folders or ARIA's own data directory isn't allowed." };
  }

  const segments = readCommands(ask, shell);
  for (const { text } of segments) {
    const [, ...args] = shellArgs(text.trim(), shell);
    for (const arg of args) {
      if (!arg || arg.startsWith("-")) continue;
      if (/[\\/]|\.[A-Za-z0-9]{1,8}$/.test(arg) && reachesSecrets(path.resolve(cwd, arg), ctx.protectedDirs)) {
        return { effect: "never", reason: "Accessing credential folders or ARIA's own data directory isn't allowed." };
      }
    }
  }
  if (segments.length === 0) {
    return {
      effect: "ask",
      request: {
        kind: "shell",
        what: rawCommand,
        ...(ask.cwd ? { where: ask.cwd } : {}),
        ...(ask.intention ? { why: ask.intention } : {}),
        reason: "ARIA couldn't parse this command statically, so it asks every time.",
        scope: `run ${rawCommand}`,
        grants: [],
        everyTime: true,
      },
    };
  }

  const compiled = compileRules(ctx.rules, shell);
  const ruleOf = (parsed: ParsedCommand | undefined): PolicyRule | undefined => {
    let best: PolicyRule | undefined;
    for (const reading of readingsOf(parsed)) {
      const candidate = ruleFor(compiled, reading, false);
      if (!candidate) continue;
      if (!best) best = candidate;
      else if (candidate.effect === "never" || (candidate.effect === "ask" && best.effect === "auto")) best = candidate;
    }
    return best;
  };

  const destroys = destroysOf(segments, { gitAliases: ctx.gitAliases, ghAliases: ctx.ghAliases, worktree: cwd }, cwd);
  const analyzed = segments.map((seg, i) => ({
    ...seg,
    rule: ruleOf(seg.parsed),
    destroys: destroys[i],
    sensitive: readingsOf(seg.parsed).map(sensitiveReason).find(Boolean),
    unreadable: !seg.parsed || seg.parsed.unreadable !== undefined || Boolean(seg.parsed.bash?.sets.length),
  }));

  const neverSeg = analyzed.find((s) => s.rule?.effect === "never");
  if (neverSeg) {
    return {
      effect: "never",
      reason: `\`${neverSeg.text}\` is blocked by your permission rules${neverSeg.rule!.note ? ` (${neverSeg.rule!.note})` : ""}.`,
      rule: neverSeg.rule!,
    };
  }

  const everyTime =
    analyzed.some((s) => s.destroys !== undefined || s.sensitive !== undefined || s.unreadable) ||
    (shell === "powershell" && hasEscapeHatch(ask.command));
  const hasExplicitAsk = analyzed.some((s) => s.rule?.effect === "ask");

  if (!everyTime && !hasExplicitAsk) {
    const allAutoByRule = analyzed.every((s) => s.rule?.effect === "auto" && s.parsed && !namesFolder(s.parsed.programToken));
    if (allAutoByRule) return { effect: "auto" };

    const allSafeRead = analyzed.every((s) => CONDUCTOR_SAFE_READ_ALLOW.some((re) => re.test(s.text.trim())));
    if (
      allSafeRead &&
      !safeReadPathsCheck(
        ask,
        segments.map((s) => s.text),
        shell,
        cwd,
        ctx.readableRoots,
      )
    ) {
      return { effect: "auto" };
    }
  }

  const identities: Array<Identity & { label: string }> = everyTime
    ? []
    : analyzed.map((s) => ({
        ...(s.parsed ? commandIdentity(s.parsed, cwd) : { key: JSON.stringify(s.text), target: cwd }),
        label: ask.cwd ? `${s.text} (in ${cwd})` : s.text,
      }));

  if (!everyTime && identities.length > 0 && identities.every((id) => granted(ctx.grants, id))) {
    return { effect: "auto" };
  }

  const reasons = analyzed
    .map((s) => {
      if (s.destroys) return `\`${s.text}\` ${s.destroys}.`;
      if (s.sensitive) return s.sensitive;
      if (s.unreadable) return s.parsed?.unreadable ?? "Command arguments are computed dynamically at runtime.";
      if (s.rule?.effect === "ask") return s.rule.note ?? `\`${s.rule.match}\` requires your approval.`;
      return undefined;
    })
    .filter((r): r is string => Boolean(r));

  const reason =
    reasons.length > 0
      ? reasons.join(" ")
      : safeReadPathsCheck(
          ask,
          segments.map((s) => s.text),
          shell,
          cwd,
          ctx.readableRoots,
        ) ?? "This command runs unsandboxed on your PC and isn't on the automatic read-only list.";

  const request: PermissionRequestDetails = {
    kind: "shell",
    what: rawCommand,
    ...(ask.cwd ? { where: ask.cwd } : {}),
    ...(ask.intention ? { why: ask.intention } : {}),
    reason,
    scope: `run ${identities.map((i) => i.label).join(" and ") || rawCommand}`,
    grants: identities,
    ...(everyTime ? { everyTime: true } : {}),
  };

  let offer: RuleOffer | undefined;
  if (!everyTime && analyzed.every((s) => s.parsed && !s.unreadable && !s.parsed.withEmpty && !s.parsed.bash?.sets.length)) {
    const matchedRoot = ctx.readableRoots.find((r) => insideDir(cwd, r)) ?? cwd;
    const workerCtx: WorkerPolicyContext = {
      worktree: matchedRoot,
      sandboxed: false,
      readTools: new Set(),
      rules: ctx.rules,
      grants: [],
      ...(ctx.gitAliases ? { gitAliases: ctx.gitAliases } : {}),
      ...(ctx.gitExternals !== undefined ? { gitExternals: ctx.gitExternals } : {}),
      ...(ctx.ghAliases !== undefined ? { ghAliases: ctx.ghAliases } : {}),
    };
    const result = ruleOffer(ask, workerCtx, { effect: "ask", request });
    if ("offer" in result) {
      offer = {
        id: `offer-${Date.now()}`,
        at: Date.now(),
        command: rawCommand,
        ...(ask.cwd ? { cwd: ask.cwd } : {}),
        ...(ask.toolCallId ? { toolCallId: ask.toolCallId } : {}),
        ...result.offer,
      };
    } else {
      // Commands that workers allow on their own (e.g. `npm test`) still prompt in Conductor; build an offer for them too.
      const plainWord = (arg: string) =>
        shell === "powershell" ? /^[\w.:/\\=+%@-]+$/.test(arg) && !arg.startsWith("@") : /^[\w.:/=+%@,-]+$/.test(arg);
      const stemRules: RuleOffer["rules"] = [];
      const exactRules: RuleOffer["rules"] = [];
      let canStem = true;
      let canExact = true;
      for (const s of analyzed) {
        const parsed = s.parsed!;
        if (!plainWord(parsed.programToken) || namesFolder(parsed.programToken)) {
          canStem = false;
          canExact = false;
          break;
        }
        const exactMatch = [parsed.programToken, ...parsed.args].join(" ");
        if (parsed.args.every(plainWord) && checkRule({ match: exactMatch, effect: "auto", exact: true, scope: "everywhere" }).problems.length === 0) {
          if (!exactRules.some((r) => r.match === exactMatch)) exactRules.push({ match: exactMatch, exact: true });
        } else {
          canExact = false;
        }
        const stem = commandStem(parsed);
        if (stem && checkRule({ match: stem, effect: "auto", exact: false, scope: "everywhere" }).problems.length === 0) {
          if (!stemRules.some((r) => r.match === stem)) stemRules.push({ match: stem, exact: false });
        } else {
          canStem = false;
        }
      }
      const chosen = canStem && stemRules.length > 0 ? stemRules : canExact && exactRules.length > 0 ? exactRules : [];
      if (chosen.length > 0) {
        const distinctExact =
          canStem &&
          canExact &&
          exactRules.length > 0 &&
          (exactRules.length !== stemRules.length || exactRules.some((r, i) => r.match !== stemRules[i]?.match || r.exact !== stemRules[i]?.exact));
        offer = {
          id: `offer-${Date.now()}`,
          at: Date.now(),
          command: rawCommand,
          ...(ask.cwd ? { cwd: ask.cwd } : {}),
          ...(ask.toolCallId ? { toolCallId: ask.toolCallId } : {}),
          rules: chosen,
          ...(distinctExact ? { exactRules } : {}),
          decided: "ask",
          scope: "everywhere",
        };
      }
    }
  }

  return { effect: "ask", request, ...(offer ? { offer } : {}) };
}
