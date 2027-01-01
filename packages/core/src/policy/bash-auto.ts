/**
 * What a task's bash command may do on its own when it isn't sandboxed (PLAN.md §4.8, docs/linux-plan.md): read and look around in its
 * worktree, test, build, install from the lockfile, and the git commands of a commit. The same as in PowerShell (tasks/policy.ts), by
 * bash's commands. It's a list of what's known to be fine: anything else asks.
 */
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import type { PermissionAsk } from "../runtime/types.ts";
import { insideWorktree, isHere, leadsOut, pathsOf, patternLeadsOut } from "../util/places.ts";
import { argValues, clusterTails, GH_API_PATH, isTargetOption, URL_LIKE } from "./arguments.ts";
import type { ParsedCommand, ReadCommand } from "./command.ts";

type ShellAsk = Extract<PermissionAsk, { kind: "shell" }>;

/** Variables that only change how a tool talks. Any other could have it load or run something. */
const HARMLESS = /^(?:CI|FORCE_COLOR|NO_COLOR|CLICOLOR|TERM|TZ|LANG|LANGUAGE|LC_[A-Z]+|NODE_ENV|DEBUG|VERBOSE|COLUMNS|LINES|GIT_TERMINAL_PROMPT|GIT_OPTIONAL_LOCKS|GH_PROMPT_DISABLED|GH_NO_UPDATE_NOTIFIER|DOTNET_CLI_TELEMETRY_OPTOUT|DOTNET_NOLOGO)$/;
/** Pagers and editors that do nothing: `GIT_PAGER=cat git log`. */
const QUIET = /^(?:PAGER|GIT_PAGER|GH_PAGER|GIT_EDITOR|GIT_SEQUENCE_EDITOR)$/;
/** Whether this variable changes nothing about what a command does. */
export const harmlessVariable = ({ name, value }: { name: string; value?: string }): boolean =>
  value !== undefined && (HARMLESS.test(name) || (QUIET.test(name) && ["cat", "true", ":", ""].includes(value)));

/** Where a stream goes when nobody wants it. */
export const NOWHERE = new Set(["/dev/null", "/dev/stdout", "/dev/stderr", "/dev/stdin", "/dev/tty"]);
/** They print what they're given. */
const PRINTS = new Set(["echo", "printf", "true", "false", ":", "exit", "test", "["]);

/** Each operand can be a file. */
const FILES = new Set(["cat", "head", "tail", "wc", "stat", "basename", "dirname", "nl", "cmp", "mkdir", "touch", "realpath", "readlink"]);
/** With a pattern these do something else: a second file is written, folders are compared, or nobody knows where the rest runs. */
const NO_PATTERNS = new Set(["uniq", "diff", "cd"]);
const FIND_WITH_VALUE = new Set(["-name", "-iname", "-path", "-ipath", "-type", "-maxdepth", "-mindepth", "-size", "-mtime", "-mmin"]);
const FIND_ALONE = new Set(["-not", "!", "-o", "-or", "-a", "-and", "-prune", "-print", "-print0", "-empty", "(", ")", "-mount", "-xdev"]);

/**
 * For a command that only reads (or makes an empty file or folder): its arguments that can name a file. Undefined for any other command,
 * and for a form of these that does more.
 */
function localFiles(program: string, args: readonly string[]): readonly string[] | undefined {
  // After `--` nothing is an option.
  const dashes = args.indexOf("--");
  const end = dashes < 0 ? args.length : dashes;
  const isOption = (arg: string, i: number) => i < end && arg.startsWith("-") && arg !== "-";
  const operands = args.filter((arg, i) => i !== dashes && !isOption(arg, i));
  const options = args.filter(isOption);
  // A list of files, each read from another file.
  if (["wc", "du"].includes(program) && options.some((option) => option.startsWith("--f"))) return undefined;
  if (FILES.has(program)) return args;
  switch (program) {
    case "test":
    case "[":
      // `-v 'a[$(…)]'` runs what's in the brackets.
      return args.some((arg, i) => (arg === "-v" || arg === "-R") && !/^\w*$/.test(args[i + 1] ?? "")) ? undefined : args;
    case "ls":
    case "du":
      // `ls -LR` and `du -L` go through links.
      return options.some((option) => /^-[A-Za-z]*[LHD]/.test(option) || option.startsWith("--d")) ? undefined : args;
    case "file":
      // `-f` reads names from a file, `-C` writes one.
      return options.every((option) => /^-[bihkLNnprsz0]+$/.test(option) || option === "--brief" || option === "--mime-type" || option === "--mime") ? args : undefined;
    case "echo":
    case "true":
    case "false":
    case ":":
    case "pwd":
    case "exit":
    case "sleep":
    case "type":
      return [];
    case "set":
      // `set -euo pipefail`: a script stops where something fails.
      return args.length > 0 && args.every((arg, i) => /^[-+][euxo]+$/.test(arg) || (arg === "pipefail" && /^[-+][eux]*o$/.test(args[i - 1] ?? ""))) ? [] : undefined;
    case "printf":
      // `-v` sets a variable.
      return options[0]?.startsWith("-v") ? undefined : [];
    case "cd":
      return args.length === 1 && options.length === 0 && args[0] !== "-" ? args : undefined;
    case "which":
      return [];
    case "command":
      return args[0] === "-v" || args[0] === "-V" ? [] : undefined;
    case "tr":
      return [];
    case "cut":
      // `-d/` or `-d /`: what it cuts at.
      return dashes < 0 && options.every((option) => /^-(?:[bcf][\d,-]*|d.?|[snz]+)$/s.test(option)) ? args.filter((arg, i) => !/^-d/.test(arg) && args[i - 1] !== "-d") : undefined;
    case "diff":
      // Folder by folder it follows links (without this option it still does for one folder: `whyBashAsks` looks).
      return options.every((option) => /^-(?:[abBciNqstuwy]+|[UC]?\d*)$/.test(option) || /^--(?:brief|side-by-side|unified(?:=\d+)?|color(?:=\w+)?|ignore-all-space|ignore-space-change|ignore-blank-lines|strip-trailing-cr)$/.test(option)) ? args : undefined;
    case "grep":
    case "egrep":
    case "fgrep": {
      // `-R` follows links, `-r` doesn't.
      if (options.some((option) => /^-[A-Za-z]*R/.test(option) || option.startsWith("--d"))) return undefined;
      // Its first operand is what it looks for, unless an option says that (a long one by any start of its name).
      const given = options.some((option) => /^-[A-Za-z0-9]*[ef]/.test(option) || /^--(?:re|f|exclude-f)/.test(option));
      const wanted = given ? -1 : args.findIndex((arg, i) => i !== dashes && !isOption(arg, i));
      return args.filter((_, i) => i !== wanted);
    }
    case "sort":
      return options.every((option) => /^-(?:[bcCdfghiMnrRsuVz]+|k[\d.,bdfghiMnrR]*|t.?)$/.test(option)) ? args.filter((arg, i) => args[i - 1] !== "-t") : undefined;
    case "uniq":
      // A second file is one it writes.
      return operands.length <= 1 && options.every((option) => /^-[cdDiuz]+$/.test(option)) ? args : undefined;
    case "sed":
      // Only `sed -n 1,20p file`: a script can write files and run commands, and `-e` after it brings another.
      return args[0] === "-n" && /^(?:\d+|\$)(?:,(?:\d+|\$))?p$/.test(args[1] ?? "") && options.length === 1 && dashes < 0 ? args.slice(2) : undefined;
    case "find": {
      const first = args.findIndex((arg) => /^[-!(]/.test(arg));
      const places = first < 0 ? args.length : first;
      for (let i = places; i < args.length; i++) {
        if (FIND_WITH_VALUE.has(args[i]!)) i++;
        else if (!FIND_ALONE.has(args[i]!)) return undefined;
      }
      return args.slice(0, places);
    }
    default:
      return undefined;
  }
}

const INSTALL_FLAGS = String.raw`(?: --(?:no-audit|no-fund|prefer-offline|ignore-scripts|silent|no-progress|loglevel(?:=\w+)?))*`;
/** Tests, builds, installs from the lockfile and git's commands for a commit, with the arguments one blank apart. */
const TOOLS: readonly RegExp[] = [
  /^git (?:--no-pager )?(?:status|diff|log|show|add|commit|restore|mv|rm|ls-files|rev-parse|grep|blame)(?: |$)/,
  /^git (?:--no-pager )?branch(?: --show-current| --list)?$/,
  /^npm (?:test|t)(?: |$)/,
  /^npm run(?:-script)? [\w:.-]+(?: |$)/,
  // D18: dependencies from the lockfile only, no package names.
  new RegExp(`^npm (?:ci|install|i)${INSTALL_FLAGS}$`),
  /^pnpm (?:test|run [\w:.-]+)(?: |$)/,
  /^pnpm (?:install|i) --frozen-lockfile$/,
  /^yarn (?:test|run [\w:.-]+)(?: |$)/,
  /^yarn(?: install)? --frozen-lockfile$/,
  /^dotnet (?:build|test|restore)(?: |$)/,
  /^cargo (?:build|test|check)(?: |$)/,
  /^go (?:build|test|vet)(?: |$)/,
  /^python3? -m pytest(?: |$)/,
  /^pytest(?: |$)/,
];

function isTool(program: string, args: readonly string[]): boolean {
  // An argument with a blank in it can't pass for two words of these.
  const line = [program, ...args.map((arg) => (arg === "" || /\s/.test(arg) ? "\u0000" : arg))].join(" ");
  // `git grep -O<program>` opens what it finds in that program.
  if (program === "git" && args.includes("grep") && args.some((arg) => /^-[A-Za-z]*O/.test(arg) || arg.startsWith("--op"))) return false;
  return TOOLS.some((tool) => tool.test(line));
}

/** The arguments of `git commit` that are its message: text, whatever it looks like. (`-am` too, but not `-Fam`: that one names a file.) */
function withoutMessage(parsed: ParsedCommand): readonly string[] {
  if (parsed.program !== "git" || parsed.words[0] !== "commit") return parsed.args;
  return parsed.args.filter((arg, i) => {
    // `--author -m --file=x`: here `-m` is a name, and what follows is an option.
    const before = /^-\S/.test(arg) ? "" : (parsed.args[i - 1] ?? "");
    return !(/^-[apsvqneioz]*m$/.test(before) || before === "--message" || /^--message=/.test(arg) || /^-[apsvqneioz]*m./.test(arg));
  });
}

/** Why this command line doesn't run on its own, if it doesn't. */
export function whyBashAsks(
  ask: ShellAsk,
  commands: readonly ReadCommand[],
  { worktree, extraAllow }: { worktree: string; extraAllow?: ((segment: string, parsed?: ParsedCommand) => boolean) | undefined },
): string | undefined {
  const cwd = ask.cwd ?? worktree;
  const p = pathsOf(worktree);
  if (commands.length === 0) return "ARIA couldn't tell what it runs";
  if (!insideWorktree(cwd, worktree) || leadsOut(cwd, worktree)) return "it would run outside the worktree";
  if (!ask.possiblePaths.every((file) => NOWHERE.has(file) || insideWorktree(p.resolve(cwd, file), worktree))) return "it refers to files outside the worktree";

  /** Where the commands can be: the folder they start in, and each one a `cd` goes to. (Whether it got there isn't known here.) */
  const folders = [cwd];
  for (const { parsed } of commands) {
    if (parsed?.program !== "cd") continue;
    if (parsed.bash?.again) return "it changes folders in a loop or a function, where ARIA can't follow it";
    // Without a plain folder `cd` asks anyway.
    if (parsed.args.length === 1) folders.push(...folders.map((folder) => p.resolve(folder, parsed.args[0]!)));
    if (folders.length > 16) return "it changes folders too often for ARIA to follow";
  }
  /** Why a file by this name isn't one of the worktree's, if it isn't. */
  const outside = (value: string, options: { url?: boolean; gh?: boolean } = {}): string | undefined => {
    if (NOWHERE.has(value)) return undefined;
    if (URL_LIKE.test(value)) return options.url ? undefined : "it contacts a URL";
    if (value.split("/").includes("..")) return "it refers to a parent folder";
    if (options.gh && GH_API_PATH.test(value)) return undefined;
    for (const folder of folders) {
      const target = p.resolve(folder, value);
      if (!insideWorktree(target, worktree)) return "it refers to files outside the worktree, or to its .git link";
      const real = leadsOut(target, worktree);
      if (real !== undefined) return `\`${value}\` is a link that leads to ${real}, outside the worktree`;
    }
    return undefined;
  };
  /** The files a pattern finds are only known when it runs: none of them may be a link that leads out. */
  const pattern = (value: string): string | undefined => {
    const start = value.slice(0, value.lastIndexOf("/", value.search(/[*?[]/)) + 1);
    const why = value.split("/").includes("..") ? "it refers to a parent folder" : outside(start || ".");
    if (why) return why;
    for (const folder of folders) {
      const out = patternLeadsOut(value, folder, worktree);
      if (out !== undefined) return `\`${value}\` can find ${out}, a link that leads outside the worktree`;
    }
    return undefined;
  };
  /** Files made earlier in the line, which nobody can look at yet. */
  let made = false;
  /** `*` finds a file called `-x` as well, and the program takes it for an option. */
  const findsOption = (value: string): boolean =>
    /^[*?[]/.test(value) &&
    (made ||
      (isHere(worktree) &&
        folders.some((folder) => {
          try {
            return readdirSync(folder).some((name) => name.startsWith("-"));
          } catch {
            return false;
          }
        })));
  const isFolder = (value: string): boolean =>
    isHere(worktree) &&
    folders.some((folder) => {
      try {
        return statSync(path.resolve(folder, value)).isDirectory();
      } catch {
        return false;
      }
    });

  let urls = false;
  for (const { text, parsed } of commands) {
    const facts = parsed?.bash;
    if (!parsed || !facts || facts.opaque) return `ARIA can't tell what \`${text}\` does${parsed?.unreadable ? `: ${parsed.unreadable}` : ""}`;
    const { program, args } = parsed;
    // An exit code is a number, and printing it is no risk: `npm test; echo $?`.
    if (parsed.unreadable && !(facts.onlyStatus && PRINTS.has(program))) return `ARIA can't tell what \`${text}\` does: ${parsed.unreadable}`;
    const set = facts.sets.find((variable) => !harmlessVariable(variable));
    if (set) return `it sets the variable ${set.name}`;
    for (const file of [...facts.writes, ...facts.reads]) {
      if (file === undefined) return `ARIA can't tell which file \`${text}\` is redirected to`;
      const why = outside(file);
      if (why) return why;
    }
    // Only a redirection, or a variable.
    if (parsed.programToken === "") continue;
    // By another letter case, or by its folder, it can be another program.
    const plain = parsed.programToken === "rm" || parsed.programToken === "rmdir" || parsed.programToken === program;
    const ruled = plain && (extraAllow?.(text, parsed) ?? false);
    const local = plain && !ruled ? localFiles(program, args) : undefined;
    if (!ruled && !local && !(plain && isTool(program, args))) {
      return `only tests, builds, lockfile installs, git status/diff/add/commit and read-only commands run without asking (not \`${text}\`)`;
    }
    const url = ruled && (program === "git" || program === "gh");
    urls ||= url;
    if (program === "diff" && args.some((arg) => !arg.startsWith("-") && isFolder(arg))) return "it compares folders, and would follow the links in them";
    if (facts.patterns.length > 0 && NO_PATTERNS.has(program)) return `ARIA can't tell which files \`${text}\` finds`;
    const patterns = new Set(facts.patterns.map((place) => args[place]!));
    const dashes = args.indexOf("--");
    for (const place of facts.patterns) {
      const arg = args[place]!;
      if ((dashes < 0 || place < dashes) && findsOption(arg)) return `\`${arg}\` can find a file with a name like an option: put \`--\` or \`./\` in front of it`;
      // Also for a command that takes no files: `echo /home/*` says what's there.
      const why = pattern(arg);
      if (why) return why;
    }
    made ||= facts.writes.some((file) => file !== undefined && !NOWHERE.has(file)) || program === "touch" || program === "mkdir" || (program === "git" && ["restore", "mv"].includes(parsed.words[0] ?? ""));
    for (const arg of local ?? withoutMessage(parsed)) {
      if (!local && arg.startsWith("-") && isTargetOption(arg, false)) return "options that change where a tool works aren't allowed";
      for (const value of [...argValues(arg, program === "dotnet" && /^\/[A-Za-z][\w-]*(?=[:=]|$)/.test(arg)), ...clusterTails(arg)]) {
        const why = patterns.has(arg) ? pattern(value) : outside(value, { url, gh: url && program === "gh" });
        if (why) return why;
      }
    }
  }
  if (ask.possibleUrls.length > 0 && !urls) return "it contacts a URL";
  return undefined;
}
