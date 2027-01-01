/** The brief a worker gets (PLAN.md §9.5): the brief template (Customize › Prompts) filled in from its task and profile. */
import type { EncodingDamage } from "@aria/protocol";
import type { NameTrouble } from "../policy/sandbox-names.ts";
import { DEFAULT_BRIEF_TEMPLATE, renderTemplate } from "../prompts/templates.ts";
import type { TaskRecord } from "../store/store.ts";
import { hostShell, type HostShell } from "../util/host.ts";

/** A short title from the first line of a brief. */
export function titleFrom(brief: string): string {
  const first = (brief.trim().split(/\r?\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  if (!first) return "Task";
  return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first;
}

/**
 * How a sandboxed task changes files (R1). On Linux that's its edit tool, and nothing more to say. Windows PowerShell 5.1 writes
 * Windows-1252 with `Set-Content`, UTF-16 with `Out-File` and `>`, and adds a byte-order mark with their `UTF8`. .NET resolves a relative
 * path against its own current folder, which `cd` doesn't move, so the recipe uses full paths.
 */
export const sandboxFileRule = (shell: HostShell = hostShell()): string =>
  "- Files are UTF-8: keep a byte-order mark only where a file already has one, and leave a file that isn't UTF-8 in its own encoding. Change files with your edit tool." +
  (shell === "bash"
    ? ""
    : " A script that must rewrite a UTF-8 file uses its full path, reads it with `[IO.File]::ReadAllText($path)` and writes it with `[IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false))` (`$true` where it had a byte-order mark), never with `Set-Content`, `Out-File` or `>`.");
export const SANDBOX_FILE_RULE = sandboxFileRule();

const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);

/**
 * R1: what "Ask it to repair" sends a task, in ARIA's words: what was found, where, and how to repair it without
 * doing it again. The paths are the task's own file names, cleaned when they were counted (worktrees.ts).
 */
export function encodingRepairMessage(damage: EncodingDamage): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const more = damage.files > damage.paths.length ? ` and ${damage.files - damage.paths.length} more` : "";
  return [
    `ARIA found ${plural(damage.lines, "line")} in ${plural(damage.files, "file")} that look like damaged text: UTF-8 read as Windows-1252 and written back (\`→\` became \`â†’\`, \`é\` became \`Ã©\`), characters turned into \`?\` or into bytes that aren't UTF-8, a replacement character (\`${REPLACEMENT_CHARACTER}\`), a file turned into UTF-16, or a byte-order mark the file didn't have.`,
    `Files: ${damage.paths.map((p) => `\`${p}\``).join(", ")}${more}.`,
    `Repair them: compare each file with the commit you started from (\`git diff ${damage.base} -- <file>\`) and put the original text back with your edit tool, not a script, changing nothing else. A file git now shows as binary (turned into UTF-16), or one that wasn't UTF-8 there, can't be repaired that way: restore it with \`git checkout ${damage.base} -- <file>\` and make your change to it again. Then commit the repair.`,
  ].join("\n");
}

/** GitHub's readers a brief names first, when the task has them: the ones a link to a pull request, comment or file needs. */
const GITHUB_TOOLS_FIRST = ["pull_request_read", "issue_read", "get_file_contents", "get_commit"];
/** How many of the task's GitHub tools the brief names; the rest are "and N more". */
const GITHUB_TOOLS_NAMED = 4;

/** The GitHub tools a brief names (wire names, as the worker sees them): the usual readers first, then the rest. */
function namedGithubTools(tools: readonly string[]): string {
  const rank = (wire: string) => {
    const at = GITHUB_TOOLS_FIRST.findIndex((tool) => wire === tool || wire.endsWith(`-${tool}`));
    return at === -1 ? GITHUB_TOOLS_FIRST.length : at;
  };
  const sorted = [...new Set(tools)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const named = sorted.slice(0, GITHUB_TOOLS_NAMED).map((t) => `\`${t}\``).join(", ");
  const more = sorted.length - GITHUB_TOOLS_NAMED;
  return more > 0 ? `${named} and ${more} more` : named;
}

/** What a task knows of where it runs, beyond the sandbox: what it may read, and which GitHub tools it has. */
export interface EnvironmentFacts {
  allowedPaths?: readonly string[] | undefined;
  /**
   * The wire names of the GitHub read tools the task's session gets (Customize › Integrations; D35). Undefined when
   * that isn't known: the brief then says nothing about them either way.
   */
  githubTools?: readonly string[] | undefined;
  /** A Chats or folder task: it works in a folder, not in a worktree of a repository. */
  nonGit?: boolean | undefined;
  /** The task has `fetch_ref`: ARIA fetches a branch or a pull request for it (docs/sandbox-access-plan.md, B2). */
  fetchRef?: boolean | undefined;
  /** The task has `request_access`: it asks ARIA for what it can't reach (B4). */
  requestAccess?: boolean | undefined;
  /**
   * False when a sandboxed task doesn't get the `glob` and `grep` tools, because ARIA didn't find the runtime's search
   * program to grant (`AgentRuntime.sandboxToolPaths`; C3 in docs/sandbox-access-plan.md). The brief then names the
   * shell's search commands instead.
   */
  searchTools?: boolean | undefined;
  /** Workspace sandbox mode (default): loopback, intra-sandbox servers (`dotnet test`) and outbound network are open. */
  workspaceSandbox?: boolean | undefined;
  /** Why it can't look up names in that sandbox, and what solves it (policy/sandbox-names.ts). */
  nameTrouble?: NameTrouble | undefined;
  /** The shell its commands run in; unset: this system's. */
  shell?: HostShell | undefined;
}

/** What a sandboxed task without `glob` and `grep` is told to search with (C3). */
export const shellSearchRule = (shell: HostShell = hostShell()): string =>
  `- The \`glob\` and \`grep\` tools aren't available in this sandbox: ${shell === "bash" ? "find files with `find . -name` and search their text with `grep -rn`" : "find files with `Get-ChildItem -Recurse -File -Filter` and search their text with `Select-String`"}.`;
export const SHELL_SEARCH_RULE = shellSearchRule();

/** Each command of the runtime's bash starts a shell of its own, in the task's folder. */
const BASH_RULE = "- Shell commands run in bash, each in a new shell in this folder: a `cd`, a variable or a function is gone in the next command.";

/**
 * What the worker should know about where it runs (D20): the sandbox, or which commands wait for the user, and how it
 * reads GitHub. A sandboxed brief must not say there's no GitHub at all: the GitHub tools run outside the sandbox, and a
 * worker told otherwise asks the user to paste what it could read itself (docs/sandbox-access-plan.md, A1 and A4).
 */
const WORKSPACE_SANDBOX_RULE =
  "- Local builds, test runners (including `dotnet test`), loopback dev servers on 127.0.0.1/localhost and outbound network work directly in this workspace sandbox; commands that need access outside the sandbox wait for the user's approval.";

/** A task that doesn't know tries a download again and again, and each try costs. */
const namesRule = ({ fix }: NameTrouble): string =>
  `- Except that this sandbox can't look up host names on this PC: a download fails with "Could not resolve host", EAI_AGAIN or the like, however often it's tried. Work with what's here. If the task can't be done without a download, ask the user to do this first, and say that it's for the sandbox: ${fix}`;

export function environmentRules(sandboxed: boolean, facts: EnvironmentFacts = {}): string {
  const { allowedPaths, githubTools, nonGit, fetchRef, requestAccess, searchTools, workspaceSandbox, nameTrouble, shell = hostShell() } = facts;
  const place = nonGit ? "folder" : "worktree";
  const pathsNote = allowedPaths && allowedPaths.length > 0
    ? `\n- You may also read files from these allowed external paths: ${allowedPaths.map((p) => `\`${p}\``).join(", ")}.`
    : "";
  const github = githubTools === undefined
    ? undefined
    : githubTools.length > 0
      ? `- GitHub: read pull requests with their comments and reviews, issues, commits and files of any repository the user can see with the GitHub tools (${namedGithubTools(githubTools)}). Use them for every github.com link in this task.${sandboxed ? " They aren't a way around the sandbox: ARIA gives them to you for this." : ""}`
      : `- GitHub: this task has no GitHub tools (the user turned them off for tasks, or GitHub's MCP server isn't set up)${sandboxed ? ", so you can't read github.com" : ""}.`;
  const fetchLine = "For a branch or a pull request that isn't here, use `fetch_ref`: ARIA fetches it into this repository for you to read with git.";
  if (!sandboxed) {
    return [
      `- Commands other than tests, builds, lockfile installs, git basics and read-only ones, and anything outside this ${place} or on the network, wait for the user's approval.${pathsNote}`,
      ...(github ? [github] : []),
      ...(fetchRef ? [`- ${fetchLine}`] : []),
      ...(shell === "bash" ? [BASH_RULE] : []),
    ].join("\n");
  }
  return [
    workspaceSandbox
      ? `- You work in a workspace sandbox: only this ${place} can be changed, and you can't push.${pathsNote}`
      : `- You work in a sandbox: only this ${place} can be changed, and the shell's network only reaches package registries, so you can't push.${pathsNote}`,
    ...(workspaceSandbox ? [WORKSPACE_SANDBOX_RULE] : []),
    ...(workspaceSandbox && nameTrouble ? [namesRule(nameTrouble)] : []),
    ...(github ? [github] : []),
    `- In the shell, \`gh\` isn't signed in and \`git fetch\` can't reach GitHub.${fetchRef ? ` ${fetchLine}` : ""} Credential folders (gh, git, SSH) never open to a task, so don't ask the user to change the sandbox for them.`,
    requestAccess
      ? `- If you need something you can't reach (a file outside this ${place}, a branch that isn't here, another host), ask for it with \`request_access\`: ARIA fetches a branch itself, and the user decides on a path or a host. Don't ask the user to paste it or make a checkout for you. If you still can't get it, finish what you can, and say in your summary what you couldn't reach and why it mattered.`
      : `- If you need something you can't reach (a file outside this ${place}, a branch that isn't here, another host), don't ask the user to paste it or make a checkout for you: finish what you can, and say in your summary what you couldn't reach and why it mattered.`,
    shell === "bash" ? BASH_RULE : "- Shell commands may run in Windows PowerShell 5.1: avoid PowerShell 7-only syntax such as `&&`, `||`, `? :` and `??`.",
    ...(searchTools === false ? [shellSearchRule(shell)] : []),
    sandboxFileRule(shell),
  ].join("\n");
}

/**
 * The brief's {{workspace}}: where the task works. A Chats task gets a scratch folder of its own and a folder project
 * its folder; neither is a repository, and a brief that says "a worktree on branch (new)" sends the worker looking for one.
 */
export function workspaceLine(task: Pick<TaskRecord, "kind" | "branch" | "baseBranch" | "startRef">): string {
  if (task.kind === "chat") return "working in a scratch folder of its own: it isn't a git repository, and no repository is checked out here";
  if (task.kind === "folder") return "working directly in the project's folder, which isn't a git repository";
  // B3: a task can start from what ARIA fetched for it (a fork's upstream branch, a pull request's head).
  const from = task.startRef ? `; it starts from ${task.startRef}, which ARIA fetched` : "";
  return `working in a dedicated worktree on branch ${task.branch ?? "(new)"} (base: ${task.baseBranch ?? "default"}${from})`;
}

/**
 * `memory`: the {{memory}} block of your notes for the task's project (memory/memories.ts), empty without any.
 * `githubTools`: the GitHub read tools the task's session gets. `tools`: which of ARIA's own tools it gets (Phase B),
 * and whether a sandboxed one gets `glob` and `grep` (C3); see `EnvironmentFacts`.
 */
export function renderBrief(
  task: TaskRecord,
  profileInstructions?: string,
  template: string = DEFAULT_BRIEF_TEMPLATE,
  memory = "",
  githubTools?: readonly string[],
  tools: Pick<EnvironmentFacts, "fetchRef" | "requestAccess" | "searchTools" | "workspaceSandbox"> = {},
): string {
  const extraContextText = task.extraContext?.trim() ?? "";
  const filesText = task.files && task.files.length > 0 ? task.files.map((f) => `- ${f}`).join("\n") : "";
  const nonGit = task.kind === "chat" || task.kind === "folder";

  let rendered = renderTemplate(template, {
    title: task.title,
    repo: task.repoName,
    workspace: workspaceLine(task),
    // A template of your own may still say "on branch {{branch}}": a folder task has none.
    branch: nonGit ? "(none: not a git repository)" : (task.branch ?? "(new)"),
    base: nonGit ? "(none)" : (task.baseBranch ?? "default"),
    brief: task.brief.trim(),
    extraContext: extraContextText ? `Extra context\n${extraContextText}` : "",
    files: filesText ? `Provided files\n${filesText}` : "",
    memory,
    profileInstructions: profileInstructions?.trim() ?? "",
    environment: environmentRules(task.sandboxed === true, { allowedPaths: task.allowedPaths, githubTools, nonGit, ...tools }),
  });

  const additions: string[] = [];
  if (extraContextText && !template.includes("{{extraContext}}")) {
    additions.push(`Extra context\n${extraContextText}`);
  }
  if (filesText && !template.includes("{{files}}")) {
    additions.push(`Provided files\n${filesText}`);
  }
  if (additions.length > 0) {
    rendered = `${rendered}\n\n${additions.join("\n\n")}`;
  }
  return rendered;
}
