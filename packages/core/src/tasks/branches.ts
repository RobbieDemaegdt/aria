/**
 * The branches a session can start from, for the New session page (docs/branch-picker-plan.md): the ones git has here, and
 * what origin and upstream have now. It only reads: `for-each-ref`, and `ls-remote` with the same locked-down git, account
 * and remotes as a fetch (refs.ts, D88). Nothing is fetched until a session starts.
 */
import { BranchNameInput, type BranchList, type BranchOption } from "@aria/protocol";
import { git, gitOnRemote, listRemotes, networkRemote, remoteTrouble, type RefFetchOptions, type Remote } from "./refs.ts";

/** The most the list has, the newest first: a page on a phone gets it too. Any other name can still be typed. */
const MAX_BRANCHES = 5_000;
/** How long a remote's answer counts, and how long it may take. */
const FRESH_MS = 60_000;
const ASK_TIMEOUT_MS = 10_000;

const SHA = /^[0-9a-f]{40,64}$/;
const FORMAT = ["refname", "objectname", "committerdate:unix", "symref", "upstream", "upstream:track,nobracket"].map((field) => `%(${field})`).join("%00");

/** A remote's branches (name → commit), as it answered. */
type Heads = ReadonlyMap<string, string>;

/** What the remotes answered in the last minute, so opening the list again doesn't ask again. A failure isn't kept. */
export class RemoteBranches {
  private readonly answers = new Map<string, { at: number; heads: Promise<Heads> }>();

  constructor(private readonly now: () => number = Date.now) {}

  heads(repoPath: string, remote: Remote, options: RefFetchOptions): Promise<Heads> {
    const key = [repoPath, remote.name, remote.url].join("\0");
    const last = this.answers.get(key);
    if (last && this.now() - last.at < FRESH_MS) return last.heads;
    const heads = askHeads(repoPath, remote, options);
    const answer = { at: this.now(), heads };
    this.answers.set(key, answer);
    heads.catch(() => {
      if (this.answers.get(key) === answer) this.answers.delete(key);
    });
    return heads;
  }
}

async function askHeads(repoPath: string, remote: Remote, options: RefFetchOptions): Promise<Heads> {
  const answer = await gitOnRemote(repoPath, remote, ["ls-remote", "--heads", remote.name], { ...options, timeoutMs: ASK_TIMEOUT_MS });
  const heads = new Map<string, string>();
  for (const line of answer.split(/\r?\n/)) {
    const [sha, ref] = line.split("\t");
    if (sha && SHA.test(sha) && ref?.startsWith("refs/heads/")) heads.set(ref.slice("refs/heads/".length), sha);
  }
  return heads;
}

interface LocalBranch {
  sha: string;
  /** The ref it follows, and git's words for how they differ: `ahead 1, behind 3`, `gone`. */
  follows: string;
  track: string;
}

/** What git has here: your branches, each remote's as of the last fetch, and when each commit was made. */
async function branchesHere(repoPath: string, remotes: readonly Remote[]) {
  const local = new Map<string, LocalBranch>();
  const tracked = new Map<string, Map<string, string>>(remotes.map((r) => [r.name, new Map<string, string>()]));
  const dates = new Map<string, number>();
  for (const line of (await git(repoPath, ["for-each-ref", `--format=${FORMAT}`, "refs/heads", "refs/remotes"])).split(/\r?\n/)) {
    const [ref = "", sha = "", date, symref, follows = "", track = ""] = line.split("\0");
    // A symbolic one is another's name: origin/HEAD.
    if (!SHA.test(sha) || symref) continue;
    if (Number(date) > 0) dates.set(sha, Number(date) * 1000);
    if (ref.startsWith("refs/heads/")) {
      local.set(ref.slice("refs/heads/".length), { sha, follows, track });
      continue;
    }
    const [remote = "", ...name] = ref.slice("refs/remotes/".length).split("/");
    tracked.get(remote)?.set(name.join("/"), sha);
  }
  return { local, tracked, dates };
}

/** The remotes worth asking: origin and a fork's upstream, or the only one there is. */
const asked = (remotes: readonly Remote[]) => {
  const known = remotes.filter((r) => r.name === "origin" || r.name === "upstream");
  return known.length > 0 ? known : remotes.length === 1 ? remotes : [];
};

const PROBLEM = {
  timeout: (remote: string) => `${remote} took too long to answer`,
  "sign-in": (remote: string) => `git couldn't sign in to ${remote}`,
  other: (remote: string) => `ARIA couldn't reach ${remote}`,
};

export interface ListBranchesOptions {
  repoPath: string;
  /** How ARIA fetches here; nothing while it doesn't (Phase D's switch for B3), and then a session starts only from what's here. */
  fetch?: RefFetchOptions;
  /** Also ask the remotes. */
  remotes?: RemoteBranches;
  log?: (line: string) => void;
}

/**
 * The branches of a project, the newest first. Each says what Start sends for it (`base`): the plain name for a branch of
 * yours, `<remote>/<branch>` for a remote's, which ARIA fetches when the session starts. From a remote ARIA doesn't fetch
 * from, only a branch of origin's that has no local one is offered, by its plain name: that starts from what's here.
 */
export async function listBranches({ repoPath, fetch, remotes: cache, log }: ListBranchesOptions): Promise<BranchList> {
  const remotes = await listRemotes(repoPath);
  const names = new Set(remotes.map((r) => r.name));
  const { local, tracked, dates } = await branchesHere(repoPath, remotes);
  const fetches = (remote: Remote) => fetch !== undefined && (fetch.allowLocalRemotes === true || networkRemote(remote.url));

  const now = new Map<string, Heads>();
  const problems: string[] = [];
  if (cache && fetch) {
    await Promise.all(
      asked(remotes)
        .filter(fetches)
        .map(async (remote) => {
          try {
            now.set(remote.name, await cache.heads(repoPath, remote, fetch));
          } catch (error) {
            problems.push(PROBLEM[remoteTrouble(error) ?? "other"](remote.name));
            log?.(`asking ${remote.name} of ${repoPath} for its branches failed: ${error instanceof Error ? error.message : String(error)}`);
          }
        }),
    );
  }

  const option = (name: string, sha: string, base: string, more: Partial<BranchOption> = {}): BranchOption => {
    const date = dates.get(sha);
    return { name, base, ...(date !== undefined ? { committedAt: date } : {}), ...(BranchNameInput.safeParse(base).success ? {} : { unusable: true as const }), ...more };
  };

  const mine = [...local].map(([name, { sha, follows, track }]) => {
    const followed = follows.startsWith("refs/remotes/") ? follows.slice("refs/remotes/".length) : "";
    const slash = followed.indexOf("/");
    const [remote, branch] = [followed.slice(0, slash), followed.slice(slash + 1)];
    // The remote's own answer counts over what was fetched last.
    const moved = now.get(remote)?.get(branch);
    const changed = moved !== undefined && moved !== tracked.get(remote)?.get(branch) && moved !== sha;
    const behind = Number(/behind (\d+)/.exec(track)?.[1] ?? 0);
    // A name that starts as a remote's does would be read as that remote's branch.
    const base = fetch && names.has(name.split("/")[0]!) && name.includes("/") ? `refs/heads/${name}` : name;
    return option(name, sha, base, changed ? { follows: followed, changed: true } : behind > 0 ? { follows: followed, behind } : {});
  });

  const theirs = remotes.flatMap((remote) =>
    [...(now.get(remote.name) ?? tracked.get(remote.name) ?? new Map<string, string>())].flatMap(([name, sha]) => {
      const same = local.get(name)?.sha === sha;
      if (fetches(remote)) return [option(name, sha, `${remote.name}/${name}`, { remote: remote.name, ...(same ? { sameHere: true } : {}) })];
      return remote.name === "origin" && (same || !local.has(name)) ? [option(name, sha, name, { remote: remote.name, ...(same ? { sameHere: true } : {}) })] : [];
    }),
  );

  // A commit that isn't here has no date yet: it was pushed since the last fetch, so it goes first.
  const age = (branch: BranchOption) => -(branch.committedAt ?? Number.MAX_SAFE_INTEGER);
  const newestFirst = (list: BranchOption[]) => list.sort((a, b) => age(a) - age(b) || a.name.localeCompare(b.name));
  const all = [...newestFirst(mine), ...newestFirst(theirs)];
  return {
    branches: all.slice(0, MAX_BRANCHES),
    ...(all.length > MAX_BRANCHES ? { omitted: all.length - MAX_BRANCHES } : {}),
    ...(problems.length > 0 ? { problem: problems.sort().join(", and ") } : {}),
  };
}
