/**
 * Phase D of docs/sandbox-access-plan.md: a switch for each new behaviour while it rolls out. Off brings back how ARIA
 * worked before (Chats starts anything, no fetching or asking for tasks, every project follows the switch), without
 * changing your rules or sandbox settings; the fixes that came with them stay on.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Task } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { decideWorker } from "../src/policy/worker.ts";
import { PolicyStore } from "../src/policy/settings.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { Store } from "../src/store/store.ts";
import { chatsRefusal } from "../src/tasks/repo-links.ts";
import { commitFile, makeRepo, waitMs } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
const stores: Store[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const db of stores.splice(0)) db.close();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-rollout-"));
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

describe("the stored switches", () => {
  it("are on until you turn one off, and keep only what you set", () => {
    const db = new Store(path.join(tempDir(), "aria.db"));
    stores.push(db);
    const policy = new PolicyStore({ db: () => db });
    expect(policy.rollout()).toEqual({ codeLinks: true, fetchForTasks: true, projectSandbox: true });
    expect(policy.setRollout({ fetchForTasks: false })).toEqual({ codeLinks: true, fetchForTasks: false, projectSandbox: true });
    // A value ARIA doesn't know counts as on.
    db.setSetting("sandbox.rollout", { codeLinks: "no", projectSandbox: false });
    expect(policy.rollout()).toEqual({ codeLinks: true, fetchForTasks: true, projectSandbox: false });
  });

  it("make a project's own setting and exceptions wait, without changing them", () => {
    const db = new Store(path.join(tempDir(), "aria.db"));
    stores.push(db);
    const policy = new PolicyStore({ db: () => db });
    policy.setProjectSandbox(7, { profile: "off", allowedHosts: ["pkgs.example.com"] });
    expect(policy.taskProfile(7)).toBe("off");
    expect(policy.activeProjectSandbox(7)?.allowedHosts).toEqual(["pkgs.example.com"]);
    policy.setRollout({ projectSandbox: false });
    expect(policy.taskProfile(7)).toBe("workspace");
    expect(policy.activeProjectSandbox(7)).toBeUndefined();
    expect(policy.projectSandbox(7)).toEqual({ repoId: 7, profile: "off", allowedHosts: ["pkgs.example.com"], allowedPaths: [] });
    policy.setRollout({ projectSandbox: true });
    expect(policy.taskProfile(7)).toBe("off");
  });
});

describe("what a task gets with each switch", () => {
  function engineSetup() {
    const base = tempDir();
    const projects = path.join(base, "GitHub");
    const repo = makeRepo(projects, "Moonrise", "https://github.com/acme/moonrise.git");
    commitFile(repo, "README.md", "# Moonrise\n", "Initial commit");
    const runtime = new FakeRuntime();
    const engine = new AriaEngine({
      dataDir: path.join(base, "data"),
      runtime,
      projectRoots: [projects],
      worktreeRoot: path.join(base, "wt"),
      resumeSettleMs: 10,
      taskSettleMs: 20,
    });
    engines.push(engine);
    const task = (id: string) => engine.getState().tasks.find((t) => t.id === id);
    const worker = (t: Task) => runtime.workers.get(`aria-task-${t.id}`)!;
    const project = () => engine.getState().projects.find((p) => p.name === "Moonrise")!;
    return { base, runtime, engine, task, worker, project };
  }

  it("starts a Chats task that links a project's code in Chats again, with code links off", async () => {
    const { engine, runtime, task } = engineSetup();
    await engine.start();
    await expect(engine.startTask({ repoId: 0, brief: "Summarize https://github.com/acme/moonrise/tree/BDK_Init" })).rejects.toThrow(/your project Moonrise/);
    expect(engine.setSandboxRollout({ codeLinks: false }).sandbox.rollout).toEqual({ codeLinks: false, fetchForTasks: true, projectSandbox: true });
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    const started = await engine.startTask({ repoId: 0, brief: "Summarize https://github.com/acme/moonrise/tree/BDK_Init" });
    await until(() => task(started.id)?.state === "done");
    expect(task(started.id)?.kind).toBe("chat");
  });

  it("suggests no base for a code link while ARIA doesn't fetch for tasks", () => {
    const projects = [{ id: 1, name: "Moonrise", path: "C:\\GitHub\\Moonrise", owner: "acme", repo: "moonrise", addedVia: "scan" as const, pinned: false, hidden: false }];
    expect(chatsRefusal("Review https://github.com/acme/moonrise/tree/BDK_Init", projects, "aria")).toMatch(/with base: "BDK_Init"\.$/);
    expect(chatsRefusal("Review https://github.com/acme/moonrise/tree/BDK_Init", projects, "aria", { fetches: false })).toMatch(/\(repo: "Moonrise"\)\.$/);
  });

  it("gives tasks neither fetch_ref nor request_access with fetching off, and doesn't fetch a base", async () => {
    const { engine, runtime, worker, task, project } = engineSetup();
    await engine.start();
    engine.setSandboxRollout({ fetchForTasks: false });
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    const started = await engine.startTask({ repoId: project().id, brief: "Look around." });
    await until(() => task(started.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.tools ?? []).toEqual([]);
    expect(runtime.lastWorkerConfig?.availableTools).not.toEqual(expect.arrayContaining(["custom:fetch_ref"]));
    expect(worker(started).prompts[0]).not.toMatch(/fetch_ref|request_access/);
    // A sandboxed task still has its sandbox: the switch takes nothing of it away, and adds nothing.
    expect(task(started.id)).toMatchObject({ sandboxed: true });
    // A base that isn't here isn't fetched: the task says to fetch it first.
    const missing = await engine.startTask({ repoId: project().id, brief: "Review it.", baseBranch: "BDK_Init" });
    await until(() => task(missing.id)?.state === "failed");
    expect(task(missing.id)?.error).toMatch(/There's no branch BDK_Init .* Fetch it there first \(git fetch origin BDK_Init\)/);
  });

  it("doesn't point a refusal at request_access when the task hasn't got it", () => {
    const ctx = { worktree: "C:\\wt\\moonrise\\x", sandboxed: true, readTools: new Set<string>(), rules: [], grants: [] };
    const outside = { kind: "read" as const, path: "C:\\elsewhere\\spec.md" };
    expect(decideWorker(outside, ctx)).toMatchObject({ effect: "never", reason: expect.stringContaining("ask for it with request_access") });
    const without = decideWorker(outside, { ...ctx, requestAccess: false });
    expect(without).toMatchObject({ effect: "never" });
    expect((without as { reason: string }).reason).not.toContain("request_access");
  });

  it("makes every project follow the switch with per-project off, and keeps what you set", async () => {
    const { engine, runtime, task, project } = engineSetup();
    await engine.start();
    engine.setProjectSandbox({ repoId: project().id, profile: "off", allowedHosts: ["pkgs.example.com"], confirm: true });
    engine.setSandboxRollout({ projectSandbox: false });
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    const started = await engine.startTask({ repoId: project().id, brief: "Restore." });
    await until(() => task(started.id)?.state === "done");
    expect(task(started.id)).toMatchObject({ sandboxed: true, sandboxProfile: "workspace" });
    expect(runtime.lastWorkerConfig?.sandbox?.allowedHosts).not.toContain("pkgs.example.com");
    expect(engine.policySettings().sandbox.projects).toEqual([{ repoId: project().id, profile: "off", allowedHosts: ["pkgs.example.com"], allowedPaths: [] }]);
  });

  it("refuses an exception for Chats' own project, which can't keep one", async () => {
    const { engine, runtime, task, base } = engineSetup();
    const reference = path.join(base, "reference.txt");
    writeFileSync(reference, "reference\n");
    runtime.workerScripts.push({ steps: [{ tool: "view", args: { path: reference }, ask: { kind: "read", path: reference, sandboxBlock: true } }, { complete: "Read it." }] });
    await engine.start();
    const started = await engine.startTask({ repoId: 0, brief: "Read the reference" });
    await until(() => task(started.id)?.state === "waiting_permission");
    const pending = task(started.id)!.permissions![0]!;
    expect(() => engine.decidePermission(started.id, pending.id, "always", undefined, { project: true })).toThrow(/can't have exceptions of its own/);
    expect(engine.policySettings().sandbox.projects).toEqual([]);
  });
});
