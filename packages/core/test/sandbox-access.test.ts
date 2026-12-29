/**
 * Phase A of docs/sandbox-access-plan.md: a task is told the truth about what it can reach, gh in the sandbox says it
 * isn't signed in rather than "Access is denied", and a task about a repository's code doesn't start in Chats' empty folder.
 * C3: the runtime's `glob` and `grep` work in the sandbox, or a sandboxed task doesn't get them.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Project } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { ariaDirs, prepareAriaDirs, sandboxSpec } from "../src/policy/sandbox.ts";
import { runtimeSearchDirs } from "../src/runtime/copilot.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { TaskRecord } from "../src/store/store.ts";
import { environmentRules, renderBrief, SHELL_SEARCH_RULE, workspaceLine } from "../src/tasks/brief.ts";
import { chatsRefusal, codeLinks, projectForLink } from "../src/tasks/repo-links.ts";
import { createWorktree } from "../src/tasks/worktrees.ts";
import { commitFile, git, makeRepo, waitMs } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-access-"));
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

const GITHUB_TOOLS = ["gh-search_code", "gh-get_commit", "gh-issue_read", "gh-list_branches", "gh-pull_request_read", "gh-get_file_contents"];

/** Just what a brief reads of a task. */
const record = (fields: Partial<TaskRecord>): TaskRecord =>
  ({ id: "t1", title: "Read it", brief: "Read the link.", repoName: "Moonrise", ...fields }) as unknown as TaskRecord;

describe("the brief says what a task can reach (A1, A4)", () => {
  it("names the task's GitHub tools, the usual readers first, and says they aren't a way around the sandbox", () => {
    const text = environmentRules(true, { githubTools: GITHUB_TOOLS });
    expect(text).toContain("with the GitHub tools (`gh-pull_request_read`, `gh-issue_read`, `gh-get_file_contents`, `gh-get_commit` and 2 more). Use them for every github.com link in this task.");
    expect(text).toContain("They aren't a way around the sandbox: ARIA gives them to you for this.");
    // What both tasks of 2026-11-30 and 2026-12-01 were told, and acted on.
    expect(text).not.toMatch(/no GitHub access/i);
    expect(text).toContain("In the shell, `gh` isn't signed in and `git fetch` can't reach GitHub.");
    expect(text).toContain("don't ask the user to change the sandbox for them");
    expect(text).toContain("don't ask the user to paste it or make a checkout for you");
  });

  it("says when a task has no GitHub tools, and an unsandboxed brief names the tools without the sandbox's lines", () => {
    expect(environmentRules(true, { githubTools: [] })).toContain("this task has no GitHub tools (the user turned them off for tasks, or GitHub's MCP server isn't set up), so you can't read github.com.");
    const open = environmentRules(false, { githubTools: ["gh-issue_read"] });
    expect(open).toContain("with the GitHub tools (`gh-issue_read`).");
    expect(open).not.toMatch(/sandbox|`gh` isn't signed in/);
    expect(environmentRules(false, { githubTools: [] })).toContain("this task has no GitHub tools (the user turned them off for tasks, or GitHub's MCP server isn't set up).");
  });

  it("says nothing about GitHub either way when it isn't known which tools the task gets", () => {
    expect(environmentRules(true)).not.toMatch(/GitHub tools/);
    expect(environmentRules(false)).not.toMatch(/GitHub/);
  });

  it("says a Chats task works in a scratch folder and a folder project in its folder, not in a worktree", () => {
    expect(workspaceLine({ kind: "chat" })).toBe("working in a scratch folder of its own: it isn't a git repository, and no repository is checked out here");
    expect(workspaceLine({ kind: "folder" })).toBe("working directly in the project's folder, which isn't a git repository");
    expect(workspaceLine({ branch: "aria/x", baseBranch: "main" })).toBe("working in a dedicated worktree on branch aria/x (base: main)");
    const chat = renderBrief(record({ kind: "chat", repoName: "Chats", sandboxed: true }), undefined, undefined, "", GITHUB_TOOLS);
    expect(chat).toContain("Repo: Chats · working in a scratch folder of its own");
    expect(chat).not.toContain("dedicated worktree");
    expect(chat).toContain("only this folder can be changed");
    // A template of your own that still says {{branch}} doesn't get "(new)" for a folder task.
    expect(renderBrief(record({ kind: "folder" }), undefined, "{{brief}} on {{branch}} from {{base}}")).toBe("Read the link. on (none: not a git repository) from (none)");
  });
});

describe("gh in the sandbox (A2)", () => {
  it("disables interactive gh prompts without overriding GH_CONFIG_DIR so unsandboxed gh keeps your sign-in", () => {
    for (const shell of ["powershell", "bash"] as const) {
      const dirs = ariaDirs(tempDir(), shell);
      prepareAriaDirs(dirs);
      expect(path.dirname(dirs.ghConfig)).toBe(dirs.sandbox);
      expect(readdirSync(dirs.ghConfig)).toEqual([]);
      const init = readFileSync(dirs.initScript, "utf8");
      const set = (name: string) => (shell === "bash" ? `export ${name}='1'` : `$env:${name} = '1'`);
      expect(init).not.toContain("GH_CONFIG_DIR");
      expect(init).toContain(set("GH_PROMPT_DISABLED"));
      expect(init).toContain(set("GH_NO_UPDATE_NOTIFIER"));
    }
  });
});

describe("links to a repository's code (A3)", () => {
  it("finds a repository's front page, a branch and a file, and nothing else of github.com", () => {
    expect(codeLinks("Read https://github.com/Acme/Moonrise/tree/feature/login-page and https://github.com/acme/moonrise.")).toEqual([
      { owner: "Acme", repo: "Moonrise", ref: "feature/login-page" },
    ]);
    expect(codeLinks("See https://github.com/acme/moonrise.git, then https://github.com/acme/tools/blob/v2/src/a.ts#L3")).toEqual([
      { owner: "acme", repo: "moonrise" },
      { owner: "acme", repo: "tools", ref: "v2" },
    ]);
    for (const text of [
      "https://github.com/acme/moonrise/pull/318#issuecomment-7261136950",
      "https://github.com/acme/moonrise/issues/4",
      "https://github.com/acme/moonrise/commit/0123abc",
      "https://github.com/orgs/acme/projects/1",
      "https://github.com/settings/tokens",
      "https://www.github.com/acme/moonrise",
      "https://gitlab.com/acme/moonrise",
      "acme/moonrise",
    ]) {
      expect(codeLinks(text), text).toEqual([]);
    }
  });

  it("names the project with that GitHub remote, else the fork whose upstream it is, never a hidden one", () => {
    const base = { path: "C:\\p", addedVia: "scan", pinned: false, hidden: false } as const;
    const own: Project = { ...base, id: 1, name: "Moonrise", host: "github.com", owner: "acme", repo: "moonrise" };
    const fork: Project = { ...base, id: 2, name: "Moonrise-mine", host: "github.com", owner: "me", repo: "moonrise", upstream: "Acme/Moonrise" };
    const link = { owner: "ACME", repo: "moonrise" };
    expect(projectForLink([fork, own], link)).toEqual({ project: own, via: "origin" });
    expect(projectForLink([fork], link)).toEqual({ project: fork, via: "upstream" });
    expect(projectForLink([{ ...own, hidden: true }], link)).toBeUndefined();
    expect(projectForLink([{ ...own, host: "gitlab.com" }], link)).toBeUndefined();
  });

  it("tells ARIA's start_task which project to use, or to clone first, and lets a pull request or comment link through", () => {
    const own: Project = { id: 1, name: "Moonrise", path: "C:\\p", addedVia: "scan", pinned: false, hidden: false, host: "github.com", owner: "acme", repo: "moonrise" };
    expect(chatsRefusal("Review https://github.com/acme/moonrise/tree/BDK_Init", [own], "aria")).toBe(
      'Not started: the brief links github.com/acme/moonrise, which is the project "Moonrise", and a task in Chats starts in an empty folder without its code. Start it in that project (repo: "Moonrise"), with base: "BDK_Init".',
    );
    expect(chatsRefusal("Summarize https://github.com/acme/rocket", [own], "aria")).toMatch(/isn't one of the user's projects.*Clone it with clone_repo/);
    const fork = { ...own, owner: "me", upstream: "acme/moonrise" };
    expect(chatsRefusal("Review https://github.com/acme/moonrise/tree/BDK_Init", [fork], "aria")).toMatch(/upstream of the project "Moonrise" \(a fork\).*with base: "upstream\/BDK_Init" \(ARIA fetches it\)\.$/);
    expect(chatsRefusal("Resolve https://github.com/acme/moonrise/pull/318#issuecomment-7261136950", [own], "aria")).toBeUndefined();
    expect(chatsRefusal("Explain ValueTask vs Task in C#", [own], "you")).toBeUndefined();
  });
});

describe("starting in Chats from New session (A3)", () => {
  function setup(remotes: { origin?: string; upstream?: string } = {}) {
    const base = tempDir();
    const projects = path.join(base, "GitHub");
    const repo = makeRepo(projects, "Moonrise", remotes.origin);
    if (remotes.upstream) git(repo, "remote", "add", "upstream", remotes.upstream);
    commitFile(repo, "README.md", "# Moonrise\n", "Initial commit");
    const runtime = new FakeRuntime();
    const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime, projectRoots: [projects], worktreeRoot: path.join(base, "wt"), resumeSettleMs: 10, taskSettleMs: 20 });
    engines.push(engine);
    return { engine, runtime, repo };
  }

  it("refuses a brief that links one of your projects' code, and names that project and the branch", async () => {
    const { engine } = setup({ origin: "https://github.com/acme/moonrise.git" });
    await engine.start();
    await expect(engine.startTask({ repoId: 0, brief: "Summarize https://github.com/acme/moonrise/tree/BDK_Init" })).rejects.toThrow(
      "This links github.com/acme/moonrise, which is your project Moonrise: start the task there with base BDK_Init. In Chats it would start in an empty folder without the code.",
    );
    expect(engine.getState().tasks).toEqual([]);
  });

  it("refuses one that links a repository that isn't a project, and says how to add it; a fork's upstream counts as the fork", async () => {
    const { engine } = setup({ origin: "https://github.com/me/moonrise.git", upstream: "https://github.com/acme/moonrise.git" });
    await engine.start();
    await expect(engine.startTask({ repoId: 0, brief: "Summarize https://github.com/acme/rocket" })).rejects.toThrow(/isn't one of your projects.*Add project › Repository URL…/);
    await expect(engine.startTask({ repoId: 0, brief: "Summarize https://github.com/acme/moonrise" })).rejects.toThrow(/the upstream of your project Moonrise/);
  });

  it("starts one that links a pull request comment, and its brief says it works in a scratch folder", async () => {
    const { engine, runtime } = setup({ origin: "https://github.com/acme/moonrise.git" });
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    await engine.start();
    const started = await engine.startTask({ repoId: 0, brief: "What does https://github.com/acme/moonrise/pull/318#issuecomment-7261136950 ask for?" });
    expect(started.kind).toBe("chat");
    await until(() => (runtime.workers.get(`aria-task-${started.id}`)?.prompts.length ?? 0) > 0);
    const brief = runtime.workers.get(`aria-task-${started.id}`)!.prompts[0]!;
    expect(brief).toContain("Repo: Chats · working in a scratch folder of its own: it isn't a git repository");
    expect(brief).not.toContain("dedicated worktree");
  });
});

describe("a base branch that isn't here (A3, B3)", () => {
  it("says ARIA fetches it when a task starts, or how to name it", async () => {
    const repo = makeRepo(tempDir(), "Moonrise");
    commitFile(repo, "README.md", "# Moonrise\n", "Initial commit");
    await expect(createWorktree({ repoPath: repo, root: tempDir(), repoName: "Moonrise", slug: "x", base: "BDK_Init" })).rejects.toThrow(
      /There's no branch BDK_Init in .*, nor origin\/BDK_Init\. Start the task again: ARIA fetches a branch that isn't here when a task starts/,
    );
  });
});

describe("the runtime's glob and grep in the sandbox (C3)", () => {
  const platArch = `${process.platform}-${process.arch}`;

  /** A runtime package as the SDK ships it: its program in prebuilds/<platform>, ripgrep beside prebuilds. */
  function runtimePackage(withRipgrep = true): { program: string; ripgrep: string } {
    const root = path.join(tempDir(), "node_modules", "@github", `copilot-sdk-${platArch}`);
    const program = path.join(root, "prebuilds", platArch, process.platform === "win32" ? "copilot-runtime.exe" : "copilot-runtime");
    const ripgrep = path.join(root, "ripgrep");
    mkdirSync(path.dirname(program), { recursive: true });
    writeFileSync(program, "");
    if (withRipgrep) {
      mkdirSync(path.join(ripgrep, "bin", platArch), { recursive: true });
      writeFileSync(path.join(ripgrep, "bin", platArch, "rg.exe"), "");
    }
    return { program, ripgrep };
  }

  it("finds the bundled runtime's ripgrep two folders above its program, and nothing when it isn't there", () => {
    const { program, ripgrep } = runtimePackage();
    expect(runtimeSearchDirs(program, { localAppData: undefined })).toEqual([ripgrep]);
    expect(runtimeSearchDirs(runtimePackage(false).program, { localAppData: undefined })).toEqual([]);
    expect(runtimeSearchDirs(undefined)).toEqual([]);
  });

  it("finds a Copilot CLI install's ripgrep in each version it unpacked, on Windows only", () => {
    const local = String.raw`C:\Users\me\AppData\Local`;
    const unpacked = String.raw`C:\Users\me\AppData\Local\copilot\pkg\win32-x64`;
    const there = [String.raw`${unpacked}\1.0.115\ripgrep`, String.raw`${unpacked}\1.0.116\ripgrep`];
    const options = {
      platform: "win32" as const,
      arch: "x64",
      localAppData: local,
      exists: (p: string) => there.includes(p),
      versions: (dir: string) => (dir === unpacked ? ["1.0.115", "1.0.116", "tmp"] : []),
    };
    expect(runtimeSearchDirs(String.raw`C:\Users\me\AppData\Local\GitHubCopilotCLI\copilot.exe`, options)).toEqual(there);
    expect(runtimeSearchDirs("/usr/local/bin/copilot", { ...options, platform: "linux" })).toEqual([]);
    const unreadable = () => {
      throw new Error("no such folder");
    };
    expect(runtimeSearchDirs(String.raw`C:\tools\copilot.exe`, { ...options, versions: unreadable })).toEqual([]);
  });

  it("grants the runtime's search program read-only, never writable, and drops one that isn't there", async () => {
    const { ripgrep } = runtimePackage();
    const missing = path.join(tempDir(), "missing");
    const dirs = ariaDirs(tempDir());
    prepareAriaDirs(dirs);
    const folder = path.join(tempDir(), "Notes");
    mkdirSync(folder);
    const spec = await sandboxSpec({ repoPath: folder, worktree: folder, dirs, allowedHosts: ["registry.npmjs.org"], nonGit: true, runtimeTools: [ripgrep, missing] });
    expect(spec.readonly).toContain(ripgrep);
    expect(spec.readonly).not.toContain(missing);
    expect(spec.readwrite).not.toContain(ripgrep);

    const repo = makeRepo(tempDir(), "Moonrise");
    commitFile(repo, "README.md", "# Moonrise\n", "Initial commit");
    const worktree = await createWorktree({ repoPath: repo, root: tempDir(), repoName: "Moonrise", slug: "search", base: git(repo, "rev-parse", "--abbrev-ref", "HEAD") });
    const gitSpec = await sandboxSpec({ repoPath: repo, worktree: worktree.path, dirs, allowedHosts: ["registry.npmjs.org"], runtimeTools: [ripgrep] });
    expect(gitSpec.readonly).toContain(ripgrep);
    expect(gitSpec.readwrite).not.toContain(ripgrep);
  });

  function setup() {
    const base = tempDir();
    const projects = path.join(base, "GitHub");
    const repo = makeRepo(projects, "Moonrise");
    commitFile(repo, "README.md", "# Moonrise\n", "Initial commit");
    const runtime = new FakeRuntime();
    const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime, projectRoots: [projects], worktreeRoot: path.join(base, "wt"), resumeSettleMs: 10, taskSettleMs: 20 });
    engines.push(engine);
    return { engine, runtime };
  }

  const projectId = (engine: AriaEngine) => engine.getState().projects.find((p) => p.name === "Moonrise")!.id;
  const briefOf = (runtime: FakeRuntime, id: string) => runtime.workers.get(`aria-task-${id}`)?.prompts[0];

  it("gives a sandboxed task the runtime's ripgrep to read, and glob and grep with it", async () => {
    const { engine, runtime } = setup();
    const { ripgrep } = runtimePackage();
    runtime.sandboxToolDirs = [ripgrep];
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    await engine.start();
    const started = await engine.startTask({ repoId: projectId(engine), brief: "Find the login page." });
    await until(() => briefOf(runtime, started.id) !== undefined);
    const config = runtime.lastWorkerConfig!;
    expect(config.sandbox!.readonly).toContain(ripgrep);
    expect(config.sandbox!.readwrite).not.toContain(ripgrep);
    expect(config.availableTools).toEqual(expect.arrayContaining(["builtin:glob", "builtin:grep"]));
    expect(briefOf(runtime, started.id)).not.toContain(SHELL_SEARCH_RULE);
  });

  it("without the runtime's ripgrep, a sandboxed task gets neither glob nor grep, and its brief names the shell's search", async () => {
    const { engine, runtime } = setup();
    runtime.sandboxToolDirs = [];
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] }, { steps: [{ complete: "ok" }] });
    await engine.start();
    const boxed = await engine.startTask({ repoId: projectId(engine), brief: "Find the login page." });
    await until(() => briefOf(runtime, boxed.id) !== undefined);
    expect(runtime.lastWorkerConfig!.sandbox).toBeDefined();
    expect(runtime.lastWorkerConfig!.availableTools).not.toContain("builtin:glob");
    expect(runtime.lastWorkerConfig!.availableTools).not.toContain("builtin:grep");
    expect(runtime.lastWorkerConfig!.availableTools).toContain("builtin:view");
    expect(briefOf(runtime, boxed.id)).toContain(SHELL_SEARCH_RULE);

    // Without the sandbox they run outside it, where they work.
    engine.setSandbox({ enabled: false });
    const free = await engine.startTask({ repoId: projectId(engine), brief: "Find the sign-up page." });
    await until(() => briefOf(runtime, free.id) !== undefined);
    expect(runtime.lastWorkerConfig!.sandbox).toBeUndefined();
    expect(runtime.lastWorkerConfig!.availableTools).toEqual(expect.arrayContaining(["builtin:glob", "builtin:grep"]));
    expect(briefOf(runtime, free.id)).not.toContain(SHELL_SEARCH_RULE);
  });

  it("the brief names the shell's search only for a sandboxed task without glob and grep", () => {
    expect(environmentRules(true, { searchTools: false })).toContain(SHELL_SEARCH_RULE);
    expect(environmentRules(true, { searchTools: true })).not.toContain(SHELL_SEARCH_RULE);
    expect(environmentRules(true)).not.toContain(SHELL_SEARCH_RULE);
    expect(environmentRules(false, { searchTools: false })).not.toContain(SHELL_SEARCH_RULE);
  });
});
