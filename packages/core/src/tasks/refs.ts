/**
 * Branches and pull request heads ARIA fetches for a task (docs/sandbox-access-plan.md, B2 and B3). A sandboxed task
 * can't fetch: git has no sign-in there, and `refs/remotes` is read-only to it. ARIA fetches in the project's repository,
 * outside the sandbox, with your git sign-in, from the project's own remotes only, into refs a task can read but not
 * move: `refs/remotes/<remote>/<branch>` and `refs/aria/pull/<remote>/<n>`. Never `refs/heads`, never a config change,
 * and nothing in the repository runs while it fetches (no hooks, no fsmonitor, no local or `ext::` transports).
 */
import { execa } from "execa";
import { ghCredentialArgs, ghEnvironment } from "../github/access.ts";
import { asFirstAllowed } from "../github/accounts.ts";
import { parseRemote } from "../memory/repos.ts";
import { oneAtATime } from "./worktrees.ts";

/** What to fetch, as a task or a start names it. */
export type RefTarget =
  | { kind: "branch"; branch: string; remote?: string; owner?: string; repo?: string }
  | { kind: "pr"; number: number; remote?: string; owner?: string; repo?: string };

/** A fetched branch or pull request head. */
export interface FetchedRef {
  remote: string;
  /** Where it is now: `refs/remotes/<remote>/<branch>` or `refs/aria/pull/<remote>/<n>`. */
  ref: string;
  /** How to name it to git: `upstream/main`, `refs/aria/pull/upstream/318`. */
  name: string;
  sha: string;
  branch?: string;
  pr?: number;
}

export interface RefFetchOptions {
  /** An empty folder of ARIA's for `core.hooksPath`: no hook in the repository runs while ARIA fetches. */
  hooksPath: string;
  /** Tests only: a remote that is a local folder (refused otherwise, as `protocol.file.allow=never`). */
  allowLocalRemotes?: boolean;
  /** Resolved GitHub account + `gh` path when fetching from an `https://github.com/...` remote. */
  githubAccount?: string;
  /** Signed-in accounts to try next when that one can't see the repository: only while no account is set for the project. */
  otherAccounts?: readonly string[];
  ghPath?: string;
  timeoutMs?: number;
}

export interface Remote {
  name: string;
  url: string;
}

const REMOTE_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
/** A branch name ARIA passes to git: no option, no `..`, `@{`, `\`, spaces or glob characters (git checks the rest). */
const BRANCH = /^(?![-/.])(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\.lock(?:\/|$))[\w./@+-]{1,200}(?<![./])$/;

const isGitHubHttps = (url: string | undefined) => Boolean(url && /^https:\/\/(?:www\.)?github\.com\//i.test(url));

/** ARIA's own git here runs nothing of the repository's: no hooks, no fsmonitor, no local or `ext::` transports. */
export function refFetchConfigArgs(options: RefFetchOptions, remoteUrl?: string): string[] {
  const useGhAccount =
    !options.allowLocalRemotes &&
    isGitHubHttps(remoteUrl) &&
    Boolean(options.ghPath) &&
    Boolean(options.githubAccount && OWNER.test(options.githubAccount));
  return [
    "-c", "core.longpaths=true",
    "-c", "core.fsmonitor=false",
    "-c", `core.hooksPath=${options.hooksPath}`,
    "-c", `protocol.file.allow=${options.allowLocalRemotes ? "always" : "never"}`,
    "-c", "protocol.ext.allow=never",
    "-c", "gc.auto=0",
    "-c", "maintenance.auto=false",
    "-c", "fetch.recurseSubmodules=false",
    ...(useGhAccount ? ghCredentialArgs(options.ghPath!, options.githubAccount) : []),
  ];
}

/** git in the project's repository; with `options`, the locked-down git that may talk to `remoteUrl`. */
export async function git(repoPath: string, args: string[], options?: RefFetchOptions, remoteUrl?: string): Promise<string> {
  const useGhEnv = Boolean(options && !options.allowLocalRemotes && isGitHubHttps(remoteUrl) && options.ghPath && options.githubAccount);
  const baseEnv = useGhEnv ? ghEnvironment(process.env).env : process.env;
  const { stdout } = await execa("git", [...(options ? refFetchConfigArgs(options, remoteUrl) : ["-c", "core.fsmonitor=false"]), "-C", repoPath, ...args], {
    timeout: options?.timeoutMs ?? 120_000,
    windowsHide: true,
    // No prompt for a sign-in: git, and Git Credential Manager's window, fail instead of waiting for you.
    env: { ...baseEnv, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
  });
  return stdout;
}

/** The repository's remotes, with the URL each fetches from. */
export async function listRemotes(repoPath: string): Promise<Remote[]> {
  const names = (await git(repoPath, ["remote"]).catch(() => "")).split(/\r?\n/).map((n) => n.trim()).filter((n) => REMOTE_NAME.test(n));
  const remotes: Remote[] = [];
  for (const name of names) {
    const url = (await git(repoPath, ["remote", "get-url", name]).catch(() => "")).trim();
    if (url) remotes.push({ name, url });
  }
  return remotes;
}

/** `github.com/<owner>/<repo>` for a remote on github.com, else its URL. */
const describeRemote = (remote: Remote) => {
  const parsed = parseRemote(remote.url);
  return parsed.host === "github.com" && parsed.owner && parsed.repo ? `github.com/${parsed.owner}/${parsed.repo}` : remote.url;
};

/** A remote reached over the network (https, ssh, git), not a folder, `file://` or `ext::`. */
export const networkRemote = (url: string) => /^(?:https?|ssh|git):\/\//i.test(url) || /^[^@/\\\s]+@[^:/\\\s]+:(?!\/\/)/.test(url);

/**
 * What a task or a start means by `text`: a github.com link to a branch (`/tree/<branch>`, `/blob/<branch>/…`,
 * `/commits/<branch>`) or a pull request (`/pull/<n>`), `pr:<n>` or `pr:<remote>/<n>`, `<remote>/<branch>` (when
 * `<remote>` is one of `remotes`), `refs/heads/<branch>`, or a branch name.
 */
export function parseRefTarget(text: string, remotes: readonly string[]): RefTarget | { error: string } {
  const value = text.trim();
  const link = /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+)(\/[^\s?#]*)?(?:[?#]\S*)?$/i.exec(value);
  if (link) {
    const owner = link[1]!;
    const repo = link[2]!.replace(/\.git$/i, "");
    if (!OWNER.test(owner) || !REPO.test(repo)) return { error: `${value} isn't a link to a repository on github.com.` };
    const [page, ...rest] = (link[3] ?? "").split("/").filter(Boolean);
    if (page === "pull" && /^\d{1,9}$/.test(rest[0] ?? "")) return { kind: "pr", number: Number(rest[0]), owner, repo };
    if ((page === "tree" || page === "commits") && rest.length > 0) return branchTarget(rest.join("/"), { owner, repo });
    // A ref with a slash in it can't be told from the file's path: its first part.
    if (page === "blob" && rest.length > 0) return branchTarget(rest[0]!, { owner, repo });
    return { error: `${value} isn't a branch or a pull request: link one (…/tree/<branch> or …/pull/<number>).` };
  }
  const pr = /^pr:(?:([A-Za-z0-9._-]+)\/)?#?(\d{1,9})$/i.exec(value);
  if (pr) {
    if (pr[1] && !remotes.includes(pr[1])) return { error: `This project has no remote ${pr[1]}${remotesNote(remotes)}.` };
    return { kind: "pr", number: Number(pr[2]), ...(pr[1] ? { remote: pr[1] } : {}) };
  }
  const plain = value.replace(/^refs\/heads\//, "");
  const slash = plain.indexOf("/");
  if (slash > 0 && remotes.includes(plain.slice(0, slash)) && !value.startsWith("refs/heads/")) {
    return branchTarget(plain.slice(slash + 1), { remote: plain.slice(0, slash) });
  }
  return branchTarget(plain, {});
}

const remotesNote = (remotes: readonly string[]) => (remotes.length ? ` (its remotes: ${remotes.join(", ")})` : "");

function branchTarget(branch: string, where: { remote?: string; owner?: string; repo?: string }): RefTarget | { error: string } {
  const name = branch.replace(/\/+$/, "");
  // HEAD would land on `refs/remotes/<remote>/HEAD`, which says which branch is the remote's default.
  if (!BRANCH.test(name) || name === "HEAD") return { error: `${name || "(empty)"} isn't a branch name ARIA can fetch.` };
  return { kind: "branch", branch: name, ...where };
}

/** The remote a target is fetched from: the one it names, the one whose URL is its repository, else origin. */
export function remoteFor(target: RefTarget, remotes: readonly Remote[]): Remote | { error: string } {
  const list = remotes.map((r) => `${r.name} is ${describeRemote(r)}`).join(", ");
  if (target.owner && target.repo) {
    const wanted = `${target.owner}/${target.repo}`.toLowerCase();
    const match = remotes.find((r) => {
      const parsed = parseRemote(r.url);
      return parsed.host === "github.com" && `${parsed.owner}/${parsed.repo}`.toLowerCase() === wanted;
    });
    if (match) return match;
    return {
      error: `github.com/${target.owner}/${target.repo} isn't a remote of this project${list ? ` (${list})` : ""}. ARIA fetches only from the project's own remotes: for another repository, the user adds it as a project (or as a remote of this one) first.`,
    };
  }
  if (target.remote) return remotes.find((r) => r.name === target.remote) ?? { error: `This project has no remote ${target.remote}${list ? ` (${list})` : ""}.` };
  const fallback = remotes.find((r) => r.name === "origin") ?? (remotes.length === 1 ? remotes[0] : undefined);
  return fallback ?? { error: remotes.length ? `Name the remote to fetch from (${list}).` : "This project has no remote to fetch from." };
}

/** The first lines of git's complaint, without its hints. */
const gitError = (error: unknown) => {
  const text = (error as { stderr?: string }).stderr || (error instanceof Error ? error.message : String(error));
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^hint:/i.test(l))
    .slice(0, 3)
    .join(" ");
};

/** Runs a git command that asks `remote`, as the project's account, then as the others that may see it. Throws git's own error. */
export function gitOnRemote(repoPath: string, remote: Remote, args: string[], options: RefFetchOptions): Promise<string> {
  const others = isGitHubHttps(remote.url) && options.ghPath ? (options.otherAccounts ?? []) : [];
  return asFirstAllowed([options.githubAccount, ...others], (githubAccount) =>
    git(repoPath, args, { ...options, ...(githubAccount ? { githubAccount } : {}) }, remote.url),
  );
}

/** Why a remote gave no answer, when it's one of the two you can do something about. */
export function remoteTrouble(error: unknown): "timeout" | "sign-in" | undefined {
  const why = gitError(error);
  if (/timed out/i.test(why) || (error as { timedOut?: boolean }).timedOut) return "timeout";
  return /authentication|could not read username|permission denied|403|401|terminal prompts disabled/i.test(why) ? "sign-in" : undefined;
}

/** Fetches a branch or a pull request head from one of the project's remotes (B2). Throws a message for the task. */
export async function fetchRef(repoPath: string, wanted: string | RefTarget, options: RefFetchOptions): Promise<FetchedRef> {
  const remotes = await listRemotes(repoPath);
  const target = typeof wanted === "string" ? parseRefTarget(wanted, remotes.map((r) => r.name)) : wanted;
  if ("error" in target) throw new Error(target.error);
  const remote = remoteFor(target, remotes);
  if ("error" in remote) throw new Error(remote.error);
  if (!options.allowLocalRemotes && !networkRemote(remote.url)) {
    throw new Error(`The remote ${remote.name} is ${remote.url}, not a server: ARIA fetches only over https or ssh.`);
  }
  const source = target.kind === "branch" ? `refs/heads/${target.branch}` : `refs/pull/${target.number}/head`;
  const ref = target.kind === "branch" ? `refs/remotes/${remote.name}/${target.branch}` : `refs/aria/pull/${remote.name}/${target.number}`;
  // git's own check of the names, besides ARIA's: what it refuses here, a fetch would read some other way.
  for (const name of [source, ref]) {
    await git(repoPath, ["check-ref-format", name]).catch(() => {
      throw new Error(`${name} isn't a name git accepts.`);
    });
  }
  const what = target.kind === "branch" ? `the branch ${target.branch}` : `pull request #${target.number}`;
  const missing = target.kind === "branch" ? `branch ${target.branch}` : `pull request #${target.number}`;
  return oneAtATime(repoPath, async () => {
    try {
      await gitOnRemote(repoPath, remote, ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--no-prune", remote.name, `+${source}:${ref}`], options);
    } catch (error) {
      const why = gitError(error);
      if (/couldn't find remote ref|no such ref|not our ref/i.test(why)) throw new Error(`${remote.name} (${describeRemote(remote)}) has no ${missing}.`, { cause: error });
      const trouble = remoteTrouble(error);
      if (trouble === "timeout") throw new Error(`Fetching ${what} from ${remote.name} took too long, so ARIA stopped it.`, { cause: error });
      if (trouble === "sign-in") {
        throw new Error(`git couldn't sign in to ${remote.name} (${describeRemote(remote)}): ${why}. The user can fetch it once in a terminal so git keeps the sign-in.`, { cause: error });
      }
      throw new Error(`Couldn't fetch ${what} from ${remote.name}: ${why}`, { cause: error });
    }
    const sha = (await git(repoPath, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).catch(() => "")).trim();
    if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new Error(`git fetched ${what}, but ${ref} isn't a commit.`);
    return {
      remote: remote.name,
      ref,
      name: target.kind === "branch" ? `${remote.name}/${target.branch}` : ref,
      sha,
      ...(target.kind === "branch" ? { branch: target.branch } : { pr: target.number }),
    };
  });
}

/** What a task is told about a fetch: where it is and how to read it. */
export function describeFetched(fetched: FetchedRef): string {
  const what = fetched.pr !== undefined ? `pull request #${fetched.pr} of ${fetched.remote}` : `the branch ${fetched.branch} of ${fetched.remote}`;
  return [
    `Fetched ${what}: ${fetched.name} is at ${fetched.sha.slice(0, 12)}.`,
    `Read it with git: \`git log --oneline -20 ${fetched.name}\`, \`git diff HEAD...${fetched.name}\`, \`git show ${fetched.name}:<path>\`.`,
    "Your own branch and files didn't change.",
  ].join(" ");
}

/** Where a new task's worktree starts (B3). */
export interface StartPoint {
  baseBranch: string;
  /** The commit to start from, when it isn't the tip of `baseBranch` here or on origin. */
  startFrom?: string;
  /** What it started from, for the brief, when that isn't `baseBranch`: `upstream/BDK_Init`, `pull request #318 of upstream`. */
  startRef?: string;
}

const resolveCommit = (repoPath: string, ref: string) =>
  git(repoPath, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).then((sha) => sha.trim(), () => "");

/**
 * Where a task with this `base` starts, fetching it first when it isn't here (B3). A branch name that is here (or
 * origin's) starts as it always did, without a fetch. One that isn't is fetched from origin, else from upstream. A
 * link, `<remote>/<branch>` or a pull request is fetched from the remote it names and starts from what was fetched, also
 * when a local branch has that name; a pull request's task has the project's default branch as its base.
 */
export async function resolveStart(options: { repoPath: string; base: string; defaultBranch?: string; fetch: RefFetchOptions }): Promise<StartPoint> {
  const { repoPath, base } = options;
  const remotes = await listRemotes(repoPath);
  const target = parseRefTarget(base, remotes.map((r) => r.name));
  if ("error" in target) throw new Error(target.error);
  if (target.kind === "branch" && !target.remote && !target.owner) {
    if ((await resolveCommit(repoPath, `refs/heads/${target.branch}`)) || (await resolveCommit(repoPath, `refs/remotes/origin/${target.branch}`))) {
      return { baseBranch: target.branch };
    }
    const from = ["origin", "upstream"].filter((name) => remotes.some((r) => r.name === name));
    if (from.length === 0) throw new Error(`There's no branch ${target.branch} in ${repoPath}, and no origin or upstream remote to fetch it from.`);
    let first: unknown;
    for (const remote of from) {
      try {
        const fetched = await fetchRef(repoPath, { ...target, remote }, options.fetch);
        return remote === "origin" ? { baseBranch: target.branch } : { baseBranch: target.branch, startFrom: fetched.sha, startRef: fetched.name };
      } catch (error) {
        first ??= error;
      }
    }
    throw first;
  }
  const fetched = await fetchRef(repoPath, target, options.fetch);
  if (target.kind === "pr") {
    if (!options.defaultBranch) throw new Error("ARIA couldn't tell the project's default branch, the base of a task on a pull request.");
    return { baseBranch: options.defaultBranch, startFrom: fetched.sha, startRef: `pull request #${target.number} of ${fetched.remote}` };
  }
  // Also for origin: by its name alone, a local branch called the same would win over the one that was fetched.
  return { baseBranch: target.branch, startFrom: fetched.sha, startRef: fetched.name };
}

/** Whether `base` is more than a branch name: a link, `pr:…`, or `<remote>/<branch>` of one of `remotes`. */
export function isRefLike(base: string): boolean {
  return /^https?:\/\//i.test(base.trim()) || /^pr:/i.test(base.trim());
}
