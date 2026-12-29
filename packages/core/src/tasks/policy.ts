/**
 * The Phase 2 worker policy (PLAN.md §4.8 "auto" rows): what a task may do on its own when it isn't sandboxed. From
 * Phase 3 the policy engine (policy/worker.ts) turns its refusals into permission cards; `decide` is the standalone
 * verdict.
 *
 * Ported from the Phase 0 strict policy (spike/src/lib/policy.ts). It is NOT a sandbox: an allowed `npm test` runs
 * whatever code the agent wrote (Phase 0). It keeps a task's tools inside its worktree and away from the network,
 * except lockfile installs (D18).
 */
import { argValues, clusterTails, GH_API_PATH, isTargetOption, URL_LIKE } from "../policy/arguments.ts";
import { whyBashAsks } from "../policy/bash-auto.ts";
import { readCommands, type ParsedCommand } from "../policy/command.ts";
import { shellArgs, shellOf } from "../policy/shell/index.ts";
import { hasEscapeHatch } from "../policy/shell/powershell.ts";
import type { PermissionAsk, PermissionVerdict, PolicyDecider } from "../runtime/types.ts";
import { insideWorktree, leadsOut, pathsOf, patternLeadsOut } from "../util/places.ts";

const LATER = "It needs your approval.";

/** Read-only or folder-local PowerShell segments (paths are checked separately). No cmdlets that take script blocks:
 * a script block runs arbitrary .NET code without showing up as another segment (Phase 0). */
const LOCAL = /^(Get-Content|Get-ChildItem|Test-Path|Select-String|Select-Object|Sort-Object|Measure-Object|Out-Null|Out-String|Format-Table|Format-List|Write-Output|Write-Host|echo|cat|type|ls|dir|pwd|Get-Location|New-Item|mkdir|md)(\s|$)/i;
const INSTALL_FLAGS = String.raw`(\s+--(no-audit|no-fund|prefer-offline|ignore-scripts|silent|no-progress|loglevel(=\w+)?))*`;

/** Exact operations a task may run in its worktree in PowerShell (bash-auto.ts has bash's). Programs alone (`git`, `node`, `npx`) are never
 * allowed: they reach the network or run anything (Phase 0). */
const WORKER_SHELL_ALLOW: RegExp[] = [
  LOCAL,
  /^git (?:--no-pager\s+)?(status|diff|log|show|add|commit|restore|mv|rm|ls-files|rev-parse|grep|blame)(\s|$)/i,
  /^git (?:--no-pager\s+)?branch( --show-current| --list)?\s*$/i,
  /^npm (test|t)(\s|$)/i,
  /^npm run(-script)? [\w:.-]+(\s|$)/i,
  // D18: dependencies from the lockfile only, no package names.
  new RegExp(String.raw`^npm (ci|install|i)${INSTALL_FLAGS}\s*$`, "i"),
  /^pnpm (test|run [\w:.-]+)(\s|$)/i,
  /^pnpm (install|i) --frozen-lockfile\s*$/i,
  /^yarn (test|run [\w:.-]+)(\s|$)/i,
  /^yarn( install)? --frozen-lockfile\s*$/i,
  /^dotnet (build|test|restore)(\s|$)/i,
  /^cargo (build|test|check)(\s|$)/i,
  /^go (build|test|vet)(\s|$)/i,
  /^(python3?|py) -m pytest(\s|$)/i,
  /^pytest(\s|$)/i,
];

/** PowerShell drives that aren't folders: environment variables, the registry, certificates, functions and so on. */
const PROVIDER_DRIVE = /^(alias|cert|env|function|hkcc|hkcr|hkcu|hklm|hku|temp|variable|wsman):/i;
/** A provider-qualified path (`FileSystem::C:\…`, `Microsoft.PowerShell.Core\Registry::…`), which ignores the current folder. */
const PROVIDER_PATH = /^(?:[\w.]+\\)?(filesystem|registry|alias|environment|function|variable|certificate|wsman)::/i;
/**
 * New-Item's item type, which PowerShell takes as any prefix (`-it j` makes a junction): only files and folders, since
 * a link inside the worktree could point anywhere. The parameter itself can be shortened too (`-It`, `-Ty`).
 */
function newItemTypeAllowed(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("-")) continue;
    const [rawName = "", ...rest] = arg.slice(1).split(":");
    const name = rawName.toLowerCase();
    const isType = (name.length >= 2 && "itemtype".startsWith(name)) || (name.length >= 1 && "type".startsWith(name));
    if (!isType) continue;
    const attached = rest.join(":");
    const value = (arg.includes(":") && attached ? attached : (args[i + 1] ?? "")).toLowerCase();
    if (!value || !("file".startsWith(value) || "directory".startsWith(value))) return false;
  }
  return true;
}

export class WorkerPolicy implements PolicyDecider {
  constructor(
    private readonly deps: {
      /** The task's worktree. */
      worktree: string;
      /** Wire names of the MCP tools the task may use. */
      readTools: ReadonlySet<string>;
      /** More commands that run on their own (your Auto rules); their arguments are still checked. `parsed`: bash's reading of it. */
      extraAllow?: (segment: string, parsed?: ParsedCommand) => boolean;
    },
  ) {}

  /** The standalone verdict (Phase 2): refusals explain themselves to the worker. */
  decide(ask: PermissionAsk): PermissionVerdict {
    const why = this.check(ask);
    if (why === undefined) return { approve: true };
    const text = ask.kind === "shell" ? `\`${ask.command.trim()}\` isn't allowed here: ${why}` : why[0]!.toUpperCase() + why.slice(1);
    return { approve: false, reason: `${text}. ${LATER}` };
  }

  /** Why the request isn't fine on its own (inside the worktree, an allowed operation), or undefined when it is. */
  check(ask: PermissionAsk): string | undefined {
    const { worktree } = this.deps;
    switch (ask.kind) {
      case "read":
        return insideWorktree(ask.path, worktree) && !leadsOut(ask.path, worktree) ? undefined : `reading ${ask.path} is outside this task's worktree`;
      case "write":
        return insideWorktree(ask.path, worktree) && !leadsOut(ask.path, worktree) ? undefined : `writing ${ask.path} is outside this task's worktree`;
      case "shell":
        return this.shell(ask);
      case "mcp":
        return this.deps.readTools.has(ask.tool) ? undefined : `${ask.tool} isn't available to tasks`;
      case "custom-tool":
        return undefined;
      case "url":
        return `opening ${ask.url} needs network access`;
      default:
        return `${ask.detail} isn't allowed in a task`;
    }
  }

  private shell(ask: Extract<PermissionAsk, { kind: "shell" }>): string | undefined {
    const { worktree } = this.deps;
    const shell = shellOf(ask, worktree);
    if (shell !== "powershell") return whyBashAsks(ask, readCommands(ask, shell), { worktree, extraAllow: this.deps.extraAllow });
    const text = ask.command.trim();
    const deny = (why: string) => why;
    if (ask.segments.length === 0) return deny("ARIA couldn't tell what it runs");
    const byExtra = (segment: string) => this.deps.extraAllow?.(segment) ?? false;
    const allowed = (segment: string) => WORKER_SHELL_ALLOW.some((re) => re.test(segment)) || byExtra(segment);
    const unknown = ask.segments.find((segment) => !allowed(segment.trim()));
    if (unknown !== undefined) return deny(`only tests, builds, lockfile installs, git status/diff/add/commit and read-only commands run without asking (not \`${unknown.trim()}\`)`);
    if (hasEscapeHatch(text)) return deny("variables, script blocks, redirection and options that change where a tool works aren't allowed");
    if (ask.cwd !== undefined && !insideWorktree(ask.cwd, worktree)) return deny("it would run outside the worktree");
    if (/(^|[\s"'\\/])\.\.([\\/]|$)/.test(text)) return deny("it refers to a parent folder");
    // A drive path anywhere in the text (not the `s://` inside a URL).
    const absolute = text.match(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"';|]*/g) ?? [];
    if (!absolute.every((p) => insideWorktree(p, worktree)) || !ask.possiblePaths.every((p) => insideWorktree(p, worktree))) {
      return deny("it refers to files outside the worktree");
    }
    const allRuleGitOrGh = ask.segments.every((segment) => {
      const trimmed = segment.trim();
      if (!byExtra(trimmed)) return false;
      const [cmd = ""] = shellArgs(trimmed, shell);
      return /^(?:git|gh)(?:\.exe)?$/i.test(cmd);
    });
    if (ask.possibleUrls.length > 0 && !allRuleGitOrGh) return deny("it contacts a URL");
    // Each argument as the program gets it (quotes removed): options that move a tool's target, and every value that can
    // name a file, which must stay inside the worktree and off its .git link.
    const cwd = ask.cwd ?? worktree;
    for (const segment of ask.segments) {
      const trimmed = segment.trim();
      const [command = "", ...args] = shellArgs(trimmed, shell);
      const cmdlet = LOCAL.test(trimmed);
      const ruleAllowed = byExtra(trimmed);
      const isGh = ruleAllowed && /^gh(?:\.exe)?$/i.test(command);
      const allowUrl = ruleAllowed && /^(?:git|gh)(?:\.exe)?$/i.test(command);
      if (/^new-item$/i.test(command) && !newItemTypeAllowed(args)) return deny("only files and folders can be created, not links");
      for (const arg of args) {
        if (arg === "--%") return deny("PowerShell's stop-parsing token isn't allowed");
        // PowerShell turns a leading ~ into your home folder, for programs too.
        if (arg.startsWith("~")) return deny("it refers to your home folder");
        if (arg.startsWith("-") && isTargetOption(arg, cmdlet)) return deny("options that change where a tool works aren't allowed");
        // dotnet (MSBuild) also takes switches as `/p:Name=Value`, `/nologo`.
        const switchLike = /^dotnet$/i.test(command) && /^\/[A-Za-z][\w-]*(?=[:=]|$)/.test(arg);
        for (const value of argValues(arg, switchLike)) {
          const why = this.outside(value, cwd, cmdlet, { allowUrl, isGh });
          if (why) return deny(why);
        }
        if (cmdlet) continue;
        for (const tail of clusterTails(arg)) {
          const why = this.outside(tail, cwd, false, { allowUrl, isGh });
          if (why) return deny(`${why} (if that's a short option's value, write it apart, as in \`-f file\`, so the path can be checked)`);
        }
      }
    }
    return undefined;
  }

  /** Why a value from a command's arguments reaches outside the worktree, if it does. */
  private outside(value: string, cwd: string, cmdlet: boolean, opts?: { allowUrl?: boolean; isGh?: boolean }): string | undefined {
    if (URL_LIKE.test(value)) return opts?.allowUrl ? undefined : "it contacts a URL";
    if (value.split(/[\\/]/).includes("..")) return "it refers to a parent folder";
    if (opts?.isGh && GH_API_PATH.test(value)) return undefined;
    // PowerShell's own commands also read `~` and drives like env: or HKLM:; programs get those as plain text.
    if (cmdlet && (value.startsWith("~") || PROVIDER_PATH.test(value) || PROVIDER_DRIVE.test(value))) return "it reads something other than the worktree's files";
    const target = pathsOf(this.deps.worktree).resolve(cwd, value);
    if (!insideWorktree(target, this.deps.worktree)) return "it refers to files outside the worktree, or to its .git link";
    const found = /[*?[]/.test(value) ? patternLeadsOut(value, cwd, this.deps.worktree) : undefined;
    if (found !== undefined) return `\`${value}\` can find ${found}, a link that leads outside the worktree`;
    const real = leadsOut(target, this.deps.worktree);
    return real === undefined ? undefined : `\`${value}\` is a link that leads to ${real}, outside the worktree`;
  }
}
