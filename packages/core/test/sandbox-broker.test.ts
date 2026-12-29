/**
 * Phase B of docs/sandbox-access-plan.md: ARIA fetches a branch or a pull request head for a task (fetch_ref, B2), and
 * before a task starts when its base isn't here (B3); a task asks for a path or a host through request_access (B4); and
 * GitHub's hosts leave the sandbox's defaults (B5). Every remote here is a local repository: nothing leaves this PC.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Task } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { DEFAULT_ALLOWED_HOSTS } from "../src/policy/defaults.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { FakeWorkerStep } from "../src/runtime/fake-worker.ts";
import { environmentRules, workspaceLine } from "../src/tasks/brief.ts";
import { fetchRef, parseRefTarget, remoteFor, resolveStart } from "../src/tasks/refs.ts";
import { hostName, refusedHost } from "../src/tasks/worker-tools.ts";
import { createWorktree } from "../src/tasks/worktrees.ts";
import { commitFile, git, makeRepo, waitMs } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-broker-"));
  temps.push(dir);
  return dir;
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/**
 * A fork and its upstream, as on GitHub but on this PC. Upstream has main, BDK_Init and pull request 318's head
 * (`refs/pull/318/head`, where GitHub keeps it). The fork (origin) has main only, and a branch `late` pushed after the
 * project was cloned, so the project hasn't fetched it. The project is a clone of the fork with upstream as a remote.
 */
function forkSetup() {
  const base = tempDir();
  const up = makeRepo(base, "upstream");
  commitFile(up, "README.md", "# Moonrise\n", "Initial commit");
  git(up, "checkout", "-q", "-b", "BDK_Init");
  commitFile(up, "bdk.txt", "init\n", "Add BDK init");
  const bdk = git(up, "rev-parse", "HEAD");
  git(up, "checkout", "-q", "-b", "fix", "main");
  commitFile(up, "fix.txt", "fix\n", "Fix it");
  const prHead = git(up, "rev-parse", "HEAD");
  git(up, "update-ref", "refs/pull/318/head", prHead);
  git(up, "checkout", "-q", "main");
  const origin = path.join(base, "origin.git");
  git(base, "clone", "-q", "--bare", up, origin);
  git(origin, "branch", "-D", "BDK_Init", "fix");
  const projects = path.join(base, "GitHub");
  mkdirSync(projects);
  git(projects, "clone", "-q", origin, "Moonrise");
  const repo = path.join(projects, "Moonrise");
  git(repo, "remote", "add", "upstream", up);
  git(up, "push", "-q", origin, "BDK_Init:refs/heads/late");
  const hooks = path.join(base, "no-hooks");
  mkdirSync(hooks);
  return { base, up, origin, repo, projects, bdk, prHead, late: bdk, fetch: { hooksPath: hooks, allowLocalRemotes: true } };
}

describe("what a task or a start names (B2, B3)", () => {
  const remotes = ["origin", "upstream"];

  it("reads links, pr:, <remote>/<branch> and branch names", () => {
    expect(parseRefTarget("https://github.com/Acme/Moonrise/tree/feature/login", remotes)).toEqual({ kind: "branch", branch: "feature/login", owner: "Acme", repo: "Moonrise" });
    expect(parseRefTarget("https://github.com/acme/moonrise/blob/v2/src/a.ts#L3", remotes)).toEqual({ kind: "branch", branch: "v2", owner: "acme", repo: "moonrise" });
    expect(parseRefTarget("https://github.com/acme/moonrise/pull/318#issuecomment-7261136950", remotes)).toEqual({ kind: "pr", number: 318, owner: "acme", repo: "moonrise" });
    expect(parseRefTarget("https://github.com/acme/moonrise/pull/318/files", remotes)).toMatchObject({ kind: "pr", number: 318 });
    expect(parseRefTarget("pr:318", remotes)).toEqual({ kind: "pr", number: 318 });
    expect(parseRefTarget("pr:upstream/318", remotes)).toEqual({ kind: "pr", number: 318, remote: "upstream" });
    expect(parseRefTarget("upstream/BDK_Init", remotes)).toEqual({ kind: "branch", branch: "BDK_Init", remote: "upstream" });
    // A branch with a slash whose first part isn't a remote is a branch of origin's.
    expect(parseRefTarget("feature/login", remotes)).toEqual({ kind: "branch", branch: "feature/login" });
    expect(parseRefTarget("refs/heads/upstream/x", remotes)).toEqual({ kind: "branch", branch: "upstream/x" });
  });

  it("refuses what isn't a branch or a pull request, or could be read as an option", () => {
    for (const text of ["https://github.com/acme/moonrise/issues/4", "https://github.com/acme/moonrise", "--upload-pack=calc", "a..b", "x@{1}", "main.lock", "pr:nope/3", "-x", "", "HEAD", "origin/HEAD"]) {
      expect(parseRefTarget(text, remotes), text).toHaveProperty("error");
    }
  });

  it("fetches a link's repository only from the remote that is it", () => {
    const list = [
      { name: "origin", url: "https://github.com/me/moonrise.git" },
      { name: "upstream", url: "git@github.com:Acme/Moonrise.git" },
    ];
    expect(remoteFor({ kind: "pr", number: 1, owner: "acme", repo: "moonrise" }, list)).toEqual(list[1]);
    expect(remoteFor({ kind: "branch", branch: "x" }, list)).toEqual(list[0]);
    const other = remoteFor({ kind: "branch", branch: "x", owner: "acme", repo: "rocket" }, list);
    expect(other).toEqual({ error: expect.stringMatching(/github\.com\/acme\/rocket isn't a remote of this project \(origin is github\.com\/me\/moonrise, upstream is github\.com\/Acme\/Moonrise\)/) });
  });
});

describe("fetch_ref (B2)", () => {
  it("fetches upstream's branch and a pull request head into refs a task can read but not move", async () => {
    const { repo, bdk, prHead, fetch } = forkSetup();
    const branch = await fetchRef(repo, "upstream/BDK_Init", fetch);
    expect(branch).toEqual({ remote: "upstream", ref: "refs/remotes/upstream/BDK_Init", name: "upstream/BDK_Init", sha: bdk, branch: "BDK_Init" });
    expect(git(repo, "rev-parse", "upstream/BDK_Init")).toBe(bdk);
    const pr = await fetchRef(repo, "pr:upstream/318", fetch);
    expect(pr).toMatchObject({ ref: "refs/aria/pull/upstream/318", name: "refs/aria/pull/upstream/318", sha: prHead, pr: 318 });
    // Nothing of the project's own changed: no local branch, no tags, the checkout as it was.
    expect(git(repo, "branch", "--list")).toBe("* main");
    expect(git(repo, "tag", "--list")).toBe("");
  });

  it("says what isn't there, and refuses a remote that isn't a server outside tests", async () => {
    const { repo, fetch } = forkSetup();
    await expect(fetchRef(repo, "upstream/nope", fetch)).rejects.toThrow(/^upstream \(.*\) has no branch nope\.$/);
    await expect(fetchRef(repo, "pr:upstream/999", fetch)).rejects.toThrow(/^upstream \(.*\) has no pull request #999\.$/);
    // Not a remote's name: a branch of origin's with a slash in it.
    await expect(fetchRef(repo, "elsewhere/main", fetch)).rejects.toThrow(/^origin \(.*\) has no branch elsewhere\/main\.$/);
    await expect(fetchRef(repo, "pr:elsewhere/1", fetch)).rejects.toThrow("This project has no remote elsewhere (its remotes: origin, upstream).");
    await expect(fetchRef(repo, "upstream/BDK_Init", { hooksPath: fetch.hooksPath })).rejects.toThrow(/The remote upstream is .*, not a server: ARIA fetches only over https or ssh\./);
  });

  it("runs none of the repository's hooks while it fetches", async (ctx) => {
    const { repo, fetch } = forkSetup();
    const marker = path.join(repo, "hook-ran");
    const hook = path.join(repo, ".git", "hooks", "reference-transaction");
    writeFileSync(hook, `#!/bin/sh\necho ran > "${marker.replace(/\\/g, "/")}"\n`);
    chmodSync(hook, 0o755);
    // A plain fetch runs it, where git can run hooks at all (it needs sh): otherwise the check below shows nothing.
    git(repo, "fetch", "-q", "upstream", "+refs/heads/main:refs/remotes/upstream/main");
    if (!existsSync(marker)) ctx.skip();
    rmSync(marker);
    await fetchRef(repo, "upstream/BDK_Init", fetch);
    expect(existsSync(marker)).toBe(false);
  });
});

describe("where a task starts (B3)", () => {
  it("starts as before on a branch that's here, and fetches one that's only on origin or upstream", async () => {
    const { repo, bdk, fetch } = forkSetup();
    expect(await resolveStart({ repoPath: repo, base: "main", defaultBranch: "main", fetch })).toEqual({ baseBranch: "main" });
    expect(await resolveStart({ repoPath: repo, base: "late", defaultBranch: "main", fetch })).toEqual({ baseBranch: "late" });
    expect(git(repo, "rev-parse", "origin/late")).toBe(bdk);
    expect(await resolveStart({ repoPath: repo, base: "BDK_Init", defaultBranch: "main", fetch })).toEqual({ baseBranch: "BDK_Init", startFrom: bdk, startRef: "upstream/BDK_Init" });
    await expect(resolveStart({ repoPath: repo, base: "nowhere", defaultBranch: "main", fetch })).rejects.toThrow(/^origin \(.*\) has no branch nowhere\.$/);
  });

  it("starts origin/<branch> from origin's commit, also when an older local branch has that name; the name alone from the local one", async () => {
    const { repo, origin, fetch } = forkSetup();
    const local = git(repo, "rev-parse", "main");
    // main moves on origin after the project's last fetch.
    const elsewhere = path.join(path.dirname(repo), "elsewhere");
    git(path.dirname(repo), "clone", "-q", origin, elsewhere);
    commitFile(elsewhere, "newer.txt", "newer\n", "Newer on origin");
    git(elsewhere, "push", "-q", "origin", "main");
    const newer = git(elsewhere, "rev-parse", "main");
    const start = await resolveStart({ repoPath: repo, base: "origin/main", defaultBranch: "main", fetch });
    expect(start).toEqual({ baseBranch: "main", startFrom: newer, startRef: "origin/main" });
    const worktree = await createWorktree({ repoPath: repo, root: path.join(repo, "..", "..", "wt"), repoName: "r", slug: "from-origin", base: start.baseBranch, baseCommit: start.startFrom! });
    expect(worktree.baseCommit).toBe(newer);
    expect(git(repo, "rev-parse", "main")).toBe(local);
    expect(await resolveStart({ repoPath: repo, base: "main", defaultBranch: "main", fetch })).toEqual({ baseBranch: "main" });
  });

  it("starts a task on a pull request from its head, with the default branch as its base", async () => {
    const { repo, prHead, fetch } = forkSetup();
    expect(await resolveStart({ repoPath: repo, base: "pr:upstream/318", defaultBranch: "main", fetch })).toEqual({
      baseBranch: "main",
      startFrom: prHead,
      startRef: "pull request #318 of upstream",
    });
  });

  it("says so in the brief", () => {
    expect(workspaceLine({ branch: "aria/x", baseBranch: "main", startRef: "pull request #318 of upstream" })).toBe(
      "working in a dedicated worktree on branch aria/x (base: main; it starts from pull request #318 of upstream, which ARIA fetched)",
    );
  });
});

describe("a task with ARIA's tools (B2, B4)", () => {
  function engineSetup() {
    const setup = forkSetup();
    const runtime = new FakeRuntime();
    const engine = new AriaEngine({
      dataDir: path.join(setup.base, "data"),
      runtime,
      projectRoots: [setup.projects],
      worktreeRoot: path.join(setup.base, "wt"),
      resumeSettleMs: 10,
      taskSettleMs: 20,
      fetchFromLocalRemotes: true,
    });
    engines.push(engine);
    const task = (id: string) => engine.getState().tasks.find((t) => t.id === id);
    const worker = (t: Task) => runtime.workers.get(`aria-task-${t.id}`)!;
    const project = () => engine.getState().projects.find((p) => p.name === "Moonrise")!;
    return { ...setup, runtime, engine, task, worker, project };
  }

  const custom = (name: string, args: Record<string, unknown>): FakeWorkerStep => ({ custom: name, args });

  it("starts a task on upstream's branch, which ARIA fetched, and tells it so", async () => {
    const { engine, runtime, worker, task, project, bdk } = engineSetup();
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    await engine.start();
    const started = await engine.startTask({ repoId: project().id, brief: "Review the BDK init.", baseBranch: "upstream/BDK_Init" });
    await until(() => (worker(started)?.prompts.length ?? 0) > 0);
    expect(worker(started).prompts[0]).toContain("(base: BDK_Init; it starts from upstream/BDK_Init, which ARIA fetched)");
    const worktree = task(started.id)!.worktreePath!;
    expect(git(worktree, "rev-parse", "HEAD")).toBe(bdk);
  });

  it("gives a local task fetch_ref, and its answer says where the ref is", async () => {
    const { engine, runtime, worker, task, project, prHead } = engineSetup();
    runtime.workerScripts.push({ steps: [custom("fetch_ref", { ref: "pr:upstream/318" }), { complete: "ok" }] });
    await engine.start();
    const started = await engine.startTask({ repoId: project().id, brief: "Review pull request 318." });
    await until(() => task(started.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.availableTools).toEqual(expect.arrayContaining(["custom:fetch_ref", "custom:request_access"]));
    expect(worker(started).customResults).toEqual([{ tool: "fetch_ref", result: expect.stringContaining(`Fetched pull request #318 of upstream: refs/aria/pull/upstream/318 is at ${prHead.slice(0, 12)}.`) }]);
    expect(worker(started).prompts[0]).toContain("use `fetch_ref`: ARIA fetches it into this repository");
    expect(worker(started).prompts[0]).toContain("ask for it with `request_access`");
  });

  it("gives a Chats task request_access, but no fetch_ref", async () => {
    const { engine, runtime, task } = engineSetup();
    runtime.workerScripts.push({ steps: [custom("request_access", { kind: "ref", target: "main", why: "Read it" }), { complete: "ok" }] });
    await engine.start();
    const started = await engine.startTask({ repoId: 0, brief: "Explain ValueTask." });
    await until(() => task(started.id)?.state === "done");
    expect((runtime.lastWorkerConfig?.tools ?? []).map((t) => t.name)).toEqual(["request_access"]);
    expect(runtime.workers.get(`aria-task-${started.id}`)!.customResults[0]!.result).toMatch(/^This task has no repository to fetch into/);
  });

  it("asks you ahead for a path, for this task and not once, and opens it in the running session", async () => {
    const { engine, runtime, worker, task, project, base } = engineSetup();
    const schemas = path.join(base, "schemas");
    mkdirSync(schemas);
    writeFileSync(path.join(schemas, "a.json"), "{}");
    runtime.workerScripts.push({ steps: [custom("request_access", { kind: "path", target: schemas, why: "Read the schemas" }), { complete: "ok" }] });
    await engine.start();
    const started = await engine.startTask({ repoId: project().id, brief: "Check the schemas." });
    await until(() => (task(started.id)?.permissions?.length ?? 0) > 0);
    const pending = task(started.id)!.permissions![0]!;
    expect(pending).toMatchObject({ kind: "read", why: "Read the schemas", standing: true });
    expect(() => engine.decidePermission(started.id, pending.id, "once")).toThrow(/asks ahead for access, so there's nothing to approve once/);
    engine.decidePermission(started.id, pending.id, "task");
    await until(() => task(started.id)?.state === "done");
    expect(worker(started).customResults[0]!.result).toMatch(/^You can read .*schemas now, for the rest of this task\.$/);
    expect(worker(started).sandboxUpdates.at(-1)!.readonly.some((p) => p.toLowerCase().endsWith(`${path.sep}schemas`))).toBe(true);
  });

  it("asks you ahead for a host, and refuses loopback, GitHub and ARIA's own data without a card", async () => {
    const { engine, runtime, worker, task, project, base } = engineSetup();
    runtime.workerScripts.push({
      steps: [
        custom("request_access", { kind: "host", target: "localhost", why: "Run the tests" }),
        custom("request_access", { kind: "host", target: "https://api.github.com/repos", why: "Read the PR" }),
        custom("request_access", { kind: "path", target: path.join(base, "data"), why: "Look" }),
        custom("request_access", { kind: "host", target: "https://pkgs.example.com/v3/index.json", why: "Restore the private feed" }),
        { complete: "ok" },
      ],
    });
    await engine.start();
    const started = await engine.startTask({ repoId: project().id, brief: "Restore." });
    await until(() => (task(started.id)?.permissions?.length ?? 0) > 0);
    const results = worker(started).customResults.map((r) => r.result);
    expect(results[0]).toMatch(/^Not allowed: Local connections and loopback are already open for this project/);
    expect(results[1]).toMatch(/^Not allowed: Opening GitHub to the sandbox wouldn't help/);
    expect(results[2]).toMatch(/^Not allowed: ARIA never opens/);
    const pending = task(started.id)!.permissions![0]!;
    expect(pending).toMatchObject({ kind: "url", standing: true, why: "Restore the private feed" });
    engine.decidePermission(started.id, pending.id, "task");
    await until(() => task(started.id)?.state === "done");
    expect(worker(started).customResults[3]!.result).toBe("pkgs.example.com is open to this task now, for the rest of it.");
    expect(worker(started).sandboxUpdates.at(-1)!.allowedHosts).toContain("pkgs.example.com");
  });

  it("gives an unsandboxed task fetch_ref only", async () => {
    const { engine, runtime, task, project } = engineSetup();
    runtime.sandboxSupported = false;
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    await engine.start();
    const started = await engine.startTask({ repoId: project().id, brief: "Nothing." });
    await until(() => task(started.id)?.state === "done");
    expect((runtime.lastWorkerConfig?.tools ?? []).map((t) => t.name)).toEqual(["fetch_ref"]);
  });
});

describe("hosts (B4, B5)", () => {
  it("reads a host from a name or a URL, and refuses loopback and GitHub's", () => {
    expect(hostName("https://Pkgs.Example.com:8443/v3/index.json")).toBe("pkgs.example.com");
    expect(hostName("pkgs.example.com")).toBe("pkgs.example.com");
    expect(hostName("not a host")).toBeUndefined();
    expect(refusedHost("localhost")).toMatch(/Local connections/);
    expect(refusedHost("127.0.0.1")).toMatch(/Local connections/);
    expect(refusedHost("github.com")).toMatch(/GitHub tools/);
    expect(refusedHost("nuget.pkg.github.com")).toBeUndefined();
  });

  it("leaves GitHub out of the defaults, and a list still one of the shipped ones follows them; a changed one stays", async () => {
    expect(DEFAULT_ALLOWED_HOSTS).not.toContain("github.com");
    expect(DEFAULT_ALLOWED_HOSTS).not.toContain("api.github.com");
    const base = tempDir();
    const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime: new FakeRuntime(), projectRoots: [], worktreeRoot: path.join(base, "wt") });
    engines.push(engine);
    await engine.start();
    const shippedBefore = [...DEFAULT_ALLOWED_HOSTS, "api.github.com", "github.com"].reverse();
    expect(engine.setSandbox({ allowedHosts: shippedBefore }).sandbox.allowedHosts).toEqual([...DEFAULT_ALLOWED_HOSTS]);
    const changed = [...DEFAULT_ALLOWED_HOSTS, "api.github.com", "github.com", "pkgs.example.com"];
    expect(engine.setSandbox({ allowedHosts: changed }).sandbox.allowedHosts).toEqual(changed);
  });
});

describe("the brief (B2, B4)", () => {
  it("names fetch_ref and request_access only when the task has them", () => {
    const both = environmentRules(true, { fetchRef: true, requestAccess: true });
    expect(both).toContain("For a branch or a pull request that isn't here, use `fetch_ref`");
    expect(both).toContain("ask for it with `request_access`: ARIA fetches a branch itself, and the user decides on a path or a host.");
    const none = environmentRules(true);
    expect(none).not.toMatch(/fetch_ref|request_access/);
    expect(none).toContain("don't ask the user to paste it or make a checkout for you");
    expect(environmentRules(false, { fetchRef: true })).toContain("- For a branch or a pull request that isn't here, use `fetch_ref`");
  });
});
