/**
 * The branches a session can start from (docs/branch-picker-plan.md): what git has here, what the remotes have now, and what
 * Start sends for each. Every remote here is a local repository: nothing leaves this PC.
 */
import childProcess from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { StartTaskInput, type BranchList, type BranchOption } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { listBranches, RemoteBranches } from "../src/tasks/branches.ts";
import { resolveStart } from "../src/tasks/refs.ts";
import { commitFile, git, makeRepo } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const at = (minute: number) => `2020-12-01T10:0${minute}:00Z`;
/** A commit made at a set time, so the order of the branches doesn't hang on how fast the test runs. */
const commitAt = (repo: string, name: string, minute: number) =>
  childProcess
    .execFileSync("git", ["-c", "user.name=ARIA Test", "-c", "user.email=test@example.invalid", "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", name], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, GIT_COMMITTER_DATE: at(minute) },
    })
    .trim();

/**
 * origin (bare) and a clone of it. After the last fetch: on both and the same (`same`), on both and moved on origin
 * (`moved`), only here (`mine`), only on origin (`theirs`), new on origin since (`late`), and gone from it since (`gone`).
 */
function setup() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-branches-"));
  temps.push(base);
  const seed = makeRepo(base, "seed");
  commitFile(seed, "README.md", "# Moonrise\n", "Initial commit");
  for (const [i, name] of ["same", "moved", "theirs", "gone"].entries()) git(seed, "branch", name, commitAt(seed, name, i + 1));
  const origin = path.join(base, "origin.git");
  git(base, "clone", "-q", "--bare", seed, origin);
  const projects = path.join(base, "GitHub");
  mkdirSync(projects);
  git(projects, "clone", "-q", origin, "Moonrise");
  const repo = path.join(projects, "Moonrise");
  git(repo, "branch", "-q", "--track", "same", "origin/same");
  git(repo, "branch", "-q", "--track", "moved", "origin/moved");
  git(repo, "branch", "mine", commitAt(repo, "mine", 9));
  // Since then, on origin.
  git(seed, "remote", "add", "origin", origin);
  commitFile(seed, "late.txt", "late\n", "Late");
  git(seed, "push", "-q", "origin", "main:refs/heads/late", "+main:refs/heads/moved", ":refs/heads/gone");
  const hooks = path.join(base, "no-hooks");
  mkdirSync(hooks);
  return { base, seed, origin, projects, repo, fetch: { hooksPath: hooks, allowLocalRemotes: true } };
}

const bases = (list: BranchList) => list.branches.map((b) => b.base);
const find = (list: BranchList, base: string): BranchOption => list.branches.find((b) => b.base === base)!;

describe("the branches a session can start from", () => {
  it("lists what git has here: yours, then origin's as of the last fetch, the newest first", async () => {
    const { repo, fetch } = setup();
    const refs = git(repo, "for-each-ref");
    const list = await listBranches({ repoPath: repo, fetch });
    expect(bases(list)).toEqual(["main", "mine", "moved", "same", "origin/main", "origin/gone", "origin/theirs", "origin/moved", "origin/same"]);
    expect(find(list, "mine")).toEqual({ name: "mine", base: "mine", committedAt: Date.parse(at(9)) });
    expect(find(list, "origin/same")).toMatchObject({ name: "same", remote: "origin", sameHere: true });
    expect(find(list, "origin/theirs")).toEqual({ name: "theirs", base: "origin/theirs", remote: "origin", committedAt: Date.parse(at(3)) });
    // origin/HEAD is another's name, not a branch.
    expect(list.branches.some((b) => b.name === "HEAD")).toBe(false);
    expect(list.problem).toBeUndefined();
    expect(git(repo, "for-each-ref")).toBe(refs);
  });

  it("asks origin what it has now, and changes nothing in the repository", async () => {
    const { repo, fetch } = setup();
    const refs = git(repo, "for-each-ref");
    const list = await listBranches({ repoPath: repo, fetch, remotes: new RemoteBranches() });
    expect(bases(list).filter((b) => b.startsWith("origin/"))).toEqual(["origin/late", "origin/moved", "origin/main", "origin/theirs", "origin/same"]);
    // Its commit isn't here yet, so it has no date.
    expect(find(list, "origin/late")).toEqual({ name: "late", base: "origin/late", remote: "origin" });
    expect(find(list, "moved")).toMatchObject({ follows: "origin/moved", changed: true });
    expect(find(list, "same")).not.toHaveProperty("follows");
    expect(git(repo, "for-each-ref")).toBe(refs);
    expect(existsSync(path.join(repo, ".git", "FETCH_HEAD"))).toBe(false);
  });

  it("says how far a branch here is behind the one it follows, once that's fetched", async () => {
    const { repo, seed, fetch } = setup();
    commitFile(seed, "more.txt", "more\n", "More");
    git(seed, "push", "-q", "origin", "main:refs/heads/main");
    git(repo, "fetch", "-q", "origin");
    for (const remotes of [undefined, new RemoteBranches()]) {
      const list = await listBranches({ repoPath: repo, fetch, ...(remotes ? { remotes } : {}) });
      expect(find(list, "main")).toMatchObject({ follows: "origin/main", behind: 2 });
      expect(find(list, "main")).not.toHaveProperty("changed");
    }
  });

  it("offers bases that Start takes, and that start where the list says", async () => {
    const { repo, origin, seed, fetch } = setup();
    git(repo, "remote", "add", "upstream", seed);
    // A branch here whose name starts as a remote's does.
    git(repo, "branch", "upstream/theirs", "mine");
    const list = await listBranches({ repoPath: repo, fetch, remotes: new RemoteBranches() });
    const startsAt = async (base: string) => {
      const start = await resolveStart({ repoPath: repo, base, defaultBranch: "main", fetch });
      return start.startFrom ?? git(repo, "rev-parse", `refs/heads/${start.baseBranch}`);
    };
    for (const { base } of list.branches) expect(StartTaskInput.safeParse({ repoId: 1, brief: "x", baseBranch: base }).success, base).toBe(true);
    expect(await startsAt("moved")).toBe(git(repo, "rev-parse", "refs/heads/moved"));
    expect(await startsAt("origin/moved")).toBe(git(origin, "rev-parse", "moved"));
    expect(await startsAt("upstream/theirs")).toBe(git(seed, "rev-parse", "theirs"));
    expect(list.branches.filter((b) => b.name === "upstream/theirs").map((b) => b.base)).toEqual(["refs/heads/upstream/theirs"]);
    expect(await startsAt("refs/heads/upstream/theirs")).toBe(git(repo, "rev-parse", "mine"));
  });

  it("keeps the last fetch's list and says which remote didn't answer; the next time it asks again", async () => {
    const { repo, origin, fetch } = setup();
    renameSync(origin, `${origin}-away`);
    const remotes = new RemoteBranches();
    const logged: string[] = [];
    const list = await listBranches({ repoPath: repo, fetch, remotes, log: (line) => logged.push(line) });
    expect(list.problem).toBe("ARIA couldn't reach origin");
    expect(bases(list)).toContain("origin/gone");
    expect(logged).toEqual([expect.stringMatching(/^asking origin of .* for its branches failed: /)]);
    renameSync(`${origin}-away`, origin);
    expect((await listBranches({ repoPath: repo, fetch, remotes })).problem).toBeUndefined();
  });

  it("counts a remote's answer for a minute", async () => {
    const { repo, seed, fetch } = setup();
    let now = 1_000_000;
    const remotes = new RemoteBranches(() => now);
    const has = async (base: string) => bases(await listBranches({ repoPath: repo, fetch, remotes })).includes(base);
    expect(await has("origin/late")).toBe(true);
    git(seed, "push", "-q", "origin", "main:refs/heads/later");
    now += 59_000;
    expect(await has("origin/later")).toBe(false);
    now += 1_000;
    expect(await has("origin/later")).toBe(true);
  });

  it("without fetching (the switch is off, or a remote is a folder), offers only what starts from here, by its plain name", async () => {
    const { repo, fetch } = setup();
    git(repo, "fetch", "-q", "--prune", "origin");
    const expected = ["main", "mine", "moved", "same", "late", "main", "theirs", "same"];
    const off = await listBranches({ repoPath: repo, remotes: new RemoteBranches() });
    expect(bases(off)).toEqual(expected);
    // origin's `moved` isn't what `moved` starts from here, so it isn't offered.
    expect(off.branches.filter((b) => b.name === "moved")).toHaveLength(1);
    const folder = await listBranches({ repoPath: repo, fetch: { hooksPath: fetch.hooksPath }, remotes: new RemoteBranches() });
    expect(bases(folder)).toEqual(expected);
    expect(folder.problem).toBeUndefined();
  });

  it("marks a name Start doesn't take", async () => {
    const { repo, fetch } = setup();
    git(repo, "branch", "fix/#12-login", "mine");
    const list = await listBranches({ repoPath: repo, fetch });
    expect(find(list, "fix/#12-login")).toMatchObject({ unusable: true });
    expect(StartTaskInput.safeParse({ repoId: 1, brief: "x", baseBranch: "fix/#12-login" }).success).toBe(false);
    expect(find(list, "mine")).not.toHaveProperty("unusable");
  });

  it("copes with a repository without a remote or a commit", async () => {
    const { base, fetch } = setup();
    const alone = makeRepo(base, "alone");
    expect(await listBranches({ repoPath: alone, fetch, remotes: new RemoteBranches() })).toEqual({ branches: [] });
    commitFile(alone, "a.txt", "a\n", "First");
    expect(bases(await listBranches({ repoPath: alone, fetch, remotes: new RemoteBranches() }))).toEqual(["main"]);
  });
});

describe("the engine's list", () => {
  it("asks the remotes only when told to and the switch is on, and a folder project has none", async () => {
    const { base, projects } = setup();
    const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime: new FakeRuntime(), projectRoots: [projects], worktreeRoot: path.join(base, "wt"), fetchFromLocalRemotes: true });
    engines.push(engine);
    await engine.start();
    const { id } = engine.getState().projects.find((p) => p.name === "Moonrise")!;
    expect(bases(await engine.listBranches(id))).not.toContain("origin/late");
    expect(bases(await engine.listBranches(id, true))).toContain("origin/late");
    engine.setSandboxRollout({ fetchForTasks: false });
    expect(bases(await engine.listBranches(id, true)).some((b) => b.startsWith("origin/"))).toBe(false);
    const notes = path.join(base, "notes");
    mkdirSync(notes);
    const folder = await engine.addProjectFolder(notes);
    expect(await engine.listBranches(folder.id, true)).toEqual({ branches: [] });
    await expect(engine.listBranches(999)).rejects.toThrow("That project doesn't exist anymore.");
  });
});
