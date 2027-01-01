/**
 * Phase C of docs/sandbox-access-plan.md: a sandbox setting per project (C1: Strict, Strict + local connections, Off),
 * and hosts and paths for one project's tasks only (C2).
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Task } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { ariaDirs, nameServiceDoors, prepareAriaDirs, sandboxSpec } from "../src/policy/sandbox.ts";
import { PolicyStore } from "../src/policy/settings.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { FakeWorkerStep } from "../src/runtime/fake-worker.ts";
import { Store } from "../src/store/store.ts";
import { environmentRules } from "../src/tasks/brief.ts";
import { refusedHost } from "../src/tasks/worker-tools.ts";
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
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-profiles-"));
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

describe("the stored setting (C1, C2)", () => {
  function policyStore() {
    const db = new Store(path.join(tempDir(), "aria.db"));
    stores.push(db);
    return { db, policy: new PolicyStore({ db: () => db }) };
  }

  it("follows the switch until a project has its own, migrates legacy 'local', and goes back to it with null", () => {
    const { db, policy } = policyStore();
    expect(policy.profileFor(7)).toBe("workspace");
    policy.setSandbox({ enabled: false });
    expect(policy.profileFor(7)).toBe("off");
    policy.setProjectSandbox(7, { profile: "workspace" });
    expect(policy.profileFor(7)).toBe("workspace");
    expect(policy.profileFor(8)).toBe("off");
    expect(policy.profileFor(undefined)).toBe("off");
    policy.setProjectSandbox(7, { profile: null });
    expect(policy.profileFor(7)).toBe("off");
    // Nothing of its own left: it isn't listed.
    expect(policy.projectSandboxes()).toEqual([]);
    db.setSetting("sandbox.projects", { "9": { profile: "local" } });
    expect(policy.profileFor(9)).toBe("workspace");
  });

  it("keeps a project's hosts and paths apart from the profile, and cleans them", () => {
    const { policy } = policyStore();
    policy.setProjectSandbox(3, { allowedHosts: [" Pkgs.Example.com ", "pkgs.example.com"], allowedPaths: [" C:\\specs ", ""] });
    policy.setProjectSandbox(3, { profile: "off" });
    expect(policy.projectSandbox(3)).toEqual({ repoId: 3, profile: "off", allowedHosts: ["pkgs.example.com"], allowedPaths: ["C:\\specs"] });
    policy.setProjectSandbox(3, { profile: null });
    expect(policy.projectSandbox(3)).toEqual({ repoId: 3, allowedHosts: ["pkgs.example.com"], allowedPaths: ["C:\\specs"] });
  });

  it("leaves out what it doesn't know in the stored value", () => {
    const { db, policy } = policyStore();
    db.setSetting("sandbox.projects", { "4": { profile: "wide-open" }, nope: { profile: "off" }, "5": { profile: "off", allowedHosts: "x" } });
    expect(policy.projectSandboxes()).toEqual([{ repoId: 5, profile: "off", allowedHosts: [], allowedPaths: [] }]);
    expect(policy.profileFor(4)).toBe("workspace");
  });
});

describe("workspace vs strict in the sandbox's spec (C1)", () => {
  it("opens network, loopback and dev-tool access only in Workspace mode while keeping Strict locked down", async () => {
    const base = tempDir();
    const dirs = ariaDirs(path.join(base, "wt"));
    prepareAriaDirs(dirs);
    const folder = path.join(base, "folder");
    mkdirSync(folder);
    const strict = await sandboxSpec({ repoPath: folder, worktree: folder, dirs, allowedHosts: ["registry.npmjs.org"], nonGit: true });
    expect(strict.blockedHosts).toEqual(["localhost", "127.0.0.1", "::1"]);
    expect(strict.unfilteredNetwork).toBeUndefined();
    expect(strict.allowDevToolAccess).toBeUndefined();
    const workspace = await sandboxSpec({ repoPath: folder, worktree: folder, dirs, allowedHosts: ["registry.npmjs.org"], nonGit: true, workspace: true });
    expect(workspace.blockedHosts).toEqual([]);
    expect(workspace.unfilteredNetwork).toBe(true);
    expect(workspace.allowDevToolAccess).toBe(true);
    // The doors of this machine's name service, where it has them (systemd-resolved): shut without the internet, and left alone with it.
    expect(strict.denied ?? []).toEqual(process.platform === "linux" ? nameServiceDoors() : []);
    expect(workspace).not.toHaveProperty("denied");
  });
});

describe("a project's sandbox for its tasks (C1, C2)", () => {
  function engineSetup() {
    const base = tempDir();
    const projects = path.join(base, "GitHub");
    for (const name of ["Moonrise", "Other"]) {
      const repo = makeRepo(projects, name);
      commitFile(repo, "README.md", `# ${name}\n`, "Initial commit");
    }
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
    const project = (name: string) => engine.getState().projects.find((p) => p.name === name)!;
    return { base, runtime, engine, task, worker, project };
  }

  it("runs a project set to Off without the sandbox, and says so on the task; the others default to Workspace", async () => {
    const { engine, runtime, task, project } = engineSetup();
    await engine.start();
    engine.setProjectSandbox({ repoId: project("Moonrise").id, profile: "off", confirm: true });
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] }, { steps: [{ complete: "ok" }] });
    const off = await engine.startTask({ repoId: project("Moonrise").id, brief: "Run it." });
    await until(() => task(off.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.sandbox).toBeUndefined();
    expect(task(off.id)).toMatchObject({ sandboxed: false, sandboxProfile: "off" });
    const workspaceTask = await engine.startTask({ repoId: project("Other").id, brief: "Run it." });
    await until(() => task(workspaceTask.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.sandbox?.blockedHosts).toEqual([]);
    expect(runtime.lastWorkerConfig?.sandbox?.unfilteredNetwork).toBe(true);
    expect(task(workspaceTask.id)).toMatchObject({ sandboxed: true, sandboxProfile: "workspace" });
  });

  it("sandboxes a project set to Strict while the switch is off", async () => {
    const { engine, runtime, task, project } = engineSetup();
    await engine.start();
    engine.setSandbox({ enabled: false });
    engine.setProjectSandbox({ repoId: project("Moonrise").id, profile: "strict" });
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] });
    const started = await engine.startTask({ repoId: project("Moonrise").id, brief: "Run it." });
    await until(() => task(started.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.sandbox?.blockedHosts).toEqual(["localhost", "127.0.0.1", "::1"]);
    expect(task(started.id)).toMatchObject({ sandboxed: true, sandboxProfile: "strict" });
  });

  it("opens loopback for a Workspace-sandboxed project, and the brief and request_access say what that means", async () => {
    const { engine, runtime, task, worker, project } = engineSetup();
    await engine.start();
    const ask: FakeWorkerStep = { custom: "request_access", args: { kind: "host", target: "localhost:5000", why: "Call the API" } };
    runtime.workerScripts.push({ steps: [ask, { complete: "ok" }] });
    const started = await engine.startTask({ repoId: project("Moonrise").id, brief: "Call the local API." });
    await until(() => task(started.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.sandbox?.blockedHosts).toEqual([]);
    expect(runtime.lastWorkerConfig?.sandbox?.unfilteredNetwork).toBe(true);
    expect(task(started.id)).toMatchObject({ sandboxed: true, sandboxProfile: "workspace" });
    expect(worker(started).prompts[0]).toContain("workspace sandbox");
    expect(worker(started).customResults[0]!.result).toMatch(/^Not allowed: Local connections and loopback are already open for this project/);
  });

  it("asks for your confirmation before a looser setting, with what it opens, and not before a stricter one", async () => {
    const { engine, project } = engineSetup();
    await engine.start();
    const id = project("Moonrise").id;
    expect(() => engine.setProjectSandbox({ repoId: id, profile: "off" })).toThrow(/^Off for Moonrise needs your confirmation: Tasks run without the sandbox/);
    engine.setProjectSandbox({ repoId: id, profile: "strict" });
    expect(() => engine.setProjectSandbox({ repoId: id, profile: "workspace" })).toThrow(/Workspace for Moonrise needs your confirmation:/);
    engine.setProjectSandbox({ repoId: id, profile: "off", confirm: true });
    // Back to Workspace or Strict is stricter: no confirmation.
    expect(engine.setProjectSandbox({ repoId: id, profile: "workspace" }).sandbox.projects).toEqual([{ repoId: id, profile: "workspace", allowedHosts: [], allowedPaths: [] }]);
    expect(engine.setProjectSandbox({ repoId: id, profile: null }).sandbox.projects).toEqual([]);
    // With the switch off, the default is Off: going back to it from Strict is looser.
    engine.setSandbox({ enabled: false });
    engine.setProjectSandbox({ repoId: id, profile: "strict" });
    expect(() => engine.setProjectSandbox({ repoId: id, profile: null })).toThrow(/^Off for Moonrise needs your confirmation/);
    expect(() => engine.setProjectSandbox({ repoId: 9999, profile: "strict" })).toThrow(/isn't in ARIA any more/);
  });

  it("gives a project's own hosts and paths to its tasks only", async () => {
    const { engine, runtime, task, project, base } = engineSetup();
    await engine.start();
    const specs = path.join(base, "specs");
    mkdirSync(specs);
    engine.setProjectSandbox({ repoId: project("Moonrise").id, allowedHosts: ["pkgs.example.com"], allowedPaths: [specs] });
    runtime.workerScripts.push({ steps: [{ complete: "ok" }] }, { steps: [{ complete: "ok" }] });
    const mine = await engine.startTask({ repoId: project("Moonrise").id, brief: "Restore." });
    await until(() => task(mine.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.sandbox?.allowedHosts).toContain("pkgs.example.com");
    expect(runtime.lastWorkerConfig?.sandbox?.readonly.map((p) => p.toLowerCase())).toContain(path.resolve(specs).toLowerCase());
    const other = await engine.startTask({ repoId: project("Other").id, brief: "Restore." });
    await until(() => task(other.id)?.state === "done");
    expect(runtime.lastWorkerConfig?.sandbox?.allowedHosts).not.toContain("pkgs.example.com");
    expect(runtime.lastWorkerConfig?.sandbox?.readonly.map((p) => p.toLowerCase())).not.toContain(path.resolve(specs).toLowerCase());
    // Everyone's list stays as it was.
    expect(engine.policySettings().sandbox.allowedHosts).not.toContain("pkgs.example.com");
  });

  it("saves Always allow this for the task's project only, when you choose that", async () => {
    const { engine, runtime, task, project, base } = engineSetup();
    const reference = path.join(base, "reference.txt");
    writeFileSync(reference, "reference\n");
    const step: FakeWorkerStep = { tool: "view", args: { path: reference }, ask: { kind: "read", path: reference, sandboxBlock: true } };
    runtime.workerScripts.push({ steps: [step, { complete: "Read it." }] });
    await engine.start();
    const started = await engine.startTask({ repoId: project("Moonrise").id, brief: "Read the reference" });
    await until(() => task(started.id)?.state === "waiting_permission");
    const pending = task(started.id)!.permissions![0]!;
    engine.decidePermission(started.id, pending.id, "always", undefined, { project: true });
    await until(() => task(started.id)?.state === "done");
    const settings = engine.policySettings().sandbox;
    expect(settings.allowedPaths).not.toContain(realpathSync.native(reference));
    expect(settings.projects).toEqual([{ repoId: project("Moonrise").id, allowedHosts: [], allowedPaths: [realpathSync.native(reference)] }]);
  });
});

describe("what a task is told (C1)", () => {
  it("names the workspace sandbox in a sandboxed brief only when Workspace mode is active", () => {
    expect(environmentRules(true, { workspaceSandbox: true })).toContain("workspace sandbox");
    expect(environmentRules(true, {})).not.toContain("workspace sandbox");
    expect(environmentRules(false, { workspaceSandbox: true })).not.toContain("workspace sandbox");
  });

  it("answers request_access for loopback by the project's setting", () => {
    expect(refusedHost("localhost")).toMatch(/aren't open to this project's tasks in the Strict sandbox: the user can switch this project to Workspace sandbox in Customize › Permissions/);
    expect(refusedHost("127.0.0.1", true)).toMatch(/already open for this project/);
    expect(refusedHost("pkgs.example.com", true)).toBeUndefined();
  });
});
