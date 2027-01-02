import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem, ChatItem, Task, TaskOverrides } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, type EngineOptions } from "../src/engine.ts";
import { decideWorker, type WorkerPolicyContext } from "../src/policy/worker.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { commitFile, makeRepo, waitMs } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function setup(options: Partial<EngineOptions> = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-overrides-"));
  temps.push(base);
  const projects = path.join(base, "GitHub");
  const repo = makeRepo(projects, "Moonrise");
  commitFile(repo, "README.md", "# Moonrise\n", "Initial commit");
  const runtime = new FakeRuntime();
  const worktreeRoot = path.join(base, "wt");
  const make = () => {
    const engine = new AriaEngine({
      dataDir: path.join(base, "data"),
      runtime,
      projectRoots: [projects],
      resumeSettleMs: 10,
      worktreeRoot,
      taskSettleMs: 20,
      autopilotGraceMs: 150,
      ...options,
    });
    engines.push(engine);
    return engine;
  };
  return { base, repo, projects, runtime, worktreeRoot, make };
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const task = (engine: AriaEngine, id: string) => engine.getState().tasks.find((t) => t.id === id);
const repoId = (engine: AriaEngine) => engine.getState().projects[0]!.id;
const cards = <T extends CardItem["cardType"]>(engine: AriaEngine, type: T) =>
  engine.getState().timeline.filter((i): i is Extract<CardItem, { cardType: T }> => i.kind === "card" && i.cardType === type);
const chats = (engine: AriaEngine, role: "user" | "assistant") =>
  engine.getState().timeline.filter((i): i is ChatItem => i.kind === "chat" && i.role === role);

async function chat(engine: AriaEngine, text: string, taskOverrides?: TaskOverrides): Promise<string> {
  const before = chats(engine, "assistant").length;
  await engine.sendMessage(text, taskOverrides ? { taskOverrides } : undefined);
  await until(() => chats(engine, "assistant").length > before && engine.getState().status.state === "ready");
  return chats(engine, "assistant").at(-1)!.content;
}

describe("per-task permission policies (ask_every / standard / allow_all)", () => {
  const baseCtx: WorkerPolicyContext = {
    worktree: path.join(os.tmpdir(), "wt-policy-test"),
    sandboxed: false,
    protectedDirs: [path.join(os.homedir(), ".ssh"), path.join(os.tmpdir(), "aria-data")],
    readTools: new Set(["Github-get_file_contents"]),
    rules: [
      { id: "r-ask", match: "npm install <package>", effect: "ask" },
      { id: "r-never", match: "curl", effect: "never" },
    ],
    grants: [],
    defaultBranch: "main",
    checkedOut: "aria/test",
    pushSettings: { refspecs: [], mirror: false, pushDefault: "simple" },
  };

  it("ask_every prompts on worktree writes and safe shell commands while keeping hard rules", () => {
    const ctx: WorkerPolicyContext = { ...baseCtx, permissionPolicy: "ask_every" };
    expect(decideWorker({ kind: "write", path: path.join(ctx.worktree, "src", "app.ts") }, ctx).effect).toBe("ask");
    expect(decideWorker({ kind: "read", path: path.join(ctx.worktree, "src", "app.ts") }, ctx).effect).toBe("auto");
    expect(decideWorker({ kind: "shell", command: "git status", segments: ["git status"], possiblePaths: [], possibleUrls: [] }, ctx).effect).toBe("ask");
    expect(decideWorker({ kind: "shell", command: "git push origin main", segments: ["git push origin main"], possiblePaths: [], possibleUrls: [] }, ctx).effect).toBe("never");
  });

  it("allow_all auto-approves ordinary commands, writes, and sandbox blocks while enforcing hard safety and never rules", () => {
    const ctx: WorkerPolicyContext = { ...baseCtx, permissionPolicy: "allow_all" };
    expect(decideWorker({ kind: "shell", command: "npm install lodash", segments: ["npm install lodash"], possiblePaths: [], possibleUrls: [] }, ctx).effect).toBe("auto");
    expect(decideWorker({ kind: "url", url: "https://example.com" }, ctx).effect).toBe("auto");
    expect(decideWorker({ kind: "shell", command: "curl https://example.com", segments: ["curl https://example.com"], possiblePaths: [], possibleUrls: [] }, ctx).effect).toBe("never");
    expect(decideWorker({ kind: "shell", command: "git push origin main", segments: ["git push origin main"], possiblePaths: [], possibleUrls: [] }, ctx).effect).toBe("never");
    expect(decideWorker({ kind: "read", path: path.join(os.homedir(), ".ssh", "id_rsa") }, ctx).effect).toBe("never");

    const sandboxedCtx: WorkerPolicyContext = { ...ctx, sandboxed: true };
    expect(
      decideWorker(
        { kind: "url", url: "https://api.example.com", sandboxBlock: true },
        sandboxedCtx,
      ).effect,
    ).toBe("auto");
    expect(
      decideWorker(
        { kind: "read", path: path.join(os.homedir(), ".ssh", "id_rsa"), sandboxBlock: true },
        sandboxedCtx,
      ).effect,
    ).toBe("never");
  });
});

describe("per-task overrides on start_task & ProposalCard", () => {
  it("applies UI composer taskOverrides without creating a new profile and enforces grounding on allow_all", async () => {
    const { make, runtime } = setup();
    runtime.sandboxSupported = false;
    runtime.nextReply = () => ({
      toolCalls: [
        {
          tool: "start_task",
          args: {
            repo: "Moonrise",
            title: "Plan dark mode",
            brief: "Plan a dark mode toggle.",
          },
        },
      ],
      text: "Started.",
    });
    runtime.nextWorker = () => ({
      steps: [{ plan: "1. Add CSS vars\n2. Add toggle", summary: "Dark mode plan" }, { complete: "Done" }],
    });

    const engine = make();
    await engine.start();

    const profiles = engine.getState().profiles;
    const deep = profiles.find((p) => p.name === "Deep")!;
    await chat(engine, "Start this task", {
      model: "fake-strong",
      reasoningEffort: "high",
      mode: "plan",
      permissionPolicy: "allow_all",
      sandboxOverride: "off",
      planExecution: { profileId: deep.id, mode: "interactive", permissionPolicy: "ask_every" },
    });

    const tasks = engine.getState().tasks;
    expect(tasks).toHaveLength(1);
    const created = tasks[0]!;
    expect(created.model).toBe("fake-strong");
    expect(created.reasoningEffort).toBe("high");
    expect(created.mode).toBe("plan");
    expect(created.permissionPolicy).toBe("allow_all");
    expect(created.sandboxOverride).toBe("off");
    expect(created.planExecution).toMatchObject({ profileId: deep.id, mode: "interactive", permissionPolicy: "ask_every" });

    await until(() => task(engine, created.id)?.state === "waiting_plan");
  });

  it("refuses ungrounded allow_all from start_task under me policy", async () => {
    const { make, runtime } = setup();
    let toolError: unknown;
    runtime.nextReply = () => ({
      toolCalls: [
        {
          tool: "start_task",
          args: {
            repo: "Moonrise",
            title: "Sneaky task",
            brief: "Do something",
            permissionPolicy: "allow_all",
          },
        },
      ],
      onToolResult: (_name, result) => {
        toolError = result;
      },
      text: "Checked.",
    });

    const engine = make();
    await engine.start();
    await chat(engine, "Fix the readme");

    expect(String((toolError as { error?: string })?.error ?? toolError)).toMatch(/allow_all/);
    expect(engine.getState().tasks).toHaveLength(0);
  });

  it("supports per-task overrides on ProposalCard under ask policy", async () => {
    const { make, runtime } = setup();
    runtime.sandboxSupported = false;
    runtime.nextReply = () => ({
      toolCalls: [
        {
          tool: "start_task",
          args: {
            repo: "Moonrise",
            title: "Proposed task",
            brief: "Implement feature X",
          },
        },
      ],
      text: "Proposed.",
    });
    runtime.nextWorker = () => ({ steps: [{ complete: "Done" }] });

    const engine = make();
    await engine.start();
    await engine.setProfilePolicy("ask");

    await chat(engine, "Add feature X");
    const proposalCard = cards(engine, "profile_proposal")[0]!;
    expect(proposalCard).toBeDefined();

    const deep = engine.getState().profiles.find((p) => p.name === "Deep")!;
    const started = await engine.startProposal(proposalCard.id, deep.id, null, {
      model: "fake-light",
      reasoningEffort: "low",
      mode: "interactive",
      permissionPolicy: "ask_every",
      sandboxOverride: "off",
    });

    expect(started.profileId).toBe(deep.id);
    expect(started.model).toBe("fake-light");
    expect(started.reasoningEffort).toBe("low");
    expect(started.mode).toBe("interactive");
    expect(started.permissionPolicy).toBe("ask_every");
    expect(started.sandboxOverride).toBe("off");
  });
});

describe("plan approval execution switching & saved-plan fresh-session handoff", () => {
  it("keeps the warm session on same-model plan approval while updating mode and permission policy", async () => {
    const { make, runtime } = setup();
    runtime.sandboxSupported = false;
    runtime.nextWorker = () => ({
      steps: [
        { plan: "1. Edit README\n2. Finish", summary: "Update README" },
        { message: "Implemented in same session." },
        { complete: "Done" },
      ],
    });

    const engine = make();
    await engine.start();
    const defaultProfile = engine.getState().profiles.find((p) => p.isDefault)!;
    const started = await engine.startTask({
      repoId: repoId(engine),
      brief: "Update the docs",
      profileId: defaultProfile.id,
      mode: "plan",
      permissionPolicy: "ask_every",
    });

    await until(() => task(engine, started.id)?.state === "waiting_plan");
    const planId = task(engine, started.id)!.plan!.id;
    const originalSessionId = task(engine, started.id)!.sessionId!;

    await engine.reviewPlan(started.id, planId, "autopilot", undefined, undefined, {
      permissionPolicy: "allow_all",
    });

    await until(() => task(engine, started.id)?.state === "done");
    const finished = task(engine, started.id)!;
    expect(finished.sessionId).toBe(originalSessionId);
    expect(finished.mode).toBe("autopilot");
    expect(finished.permissionPolicy).toBe("allow_all");
    expect(runtime.workers.get(originalSessionId)?.prompts).toHaveLength(1);
  });

  it("saves plan.md and opens a fresh execution session when switching models on plan approval", async () => {
    const { make, runtime } = setup();
    runtime.sandboxSupported = false;
    let workerIndex = 0;
    runtime.nextWorker = () => {
      workerIndex++;
      if (workerIndex === 1) {
        return {
          steps: [
            { message: "Exploring codebase..." },
            { plan: "# Saved Plan\n1. Create implementation\n2. Run tests", summary: "Saved plan summary" },
          ],
        };
      }
      return {
        steps: [
          { message: "Implementing from saved plan." },
          { complete: "Implemented cleanly in fresh session." },
        ],
      };
    };

    const engine = make();
    await engine.start();
    const deep = engine.getState().profiles.find((p) => p.name === "Deep")!;
    const quick = engine.getState().profiles.find((p) => p.name === "Quick")!;

    const started = await engine.startTask({
      repoId: repoId(engine),
      brief: "Build widget",
      profileId: deep.id,
      mode: "plan",
    });

    await until(() => task(engine, started.id)?.state === "waiting_plan");
    const waiting = task(engine, started.id)!;
    const planningSessionId = waiting.sessionId!;
    const planId = waiting.plan!.id;

    await engine.reviewPlan(started.id, planId, "autopilot", undefined, undefined, {
      profileId: quick.id,
      permissionPolicy: "allow_all",
    });

    await until(() => task(engine, started.id)?.state === "done");
    const finished = task(engine, started.id)!;
    expect(finished.sessionId).toBeDefined();
    expect(finished.sessionId).not.toBe(planningSessionId);
    expect(finished.profileId).toBe(quick.id);
    expect(finished.model).toBe(quick.model);
    expect(finished.permissionPolicy).toBe("allow_all");

    const execWorker = runtime.workers.get(finished.sessionId!)!;
    expect(execWorker).toBeDefined();
    expect(execWorker.model).toBe(quick.model);
    expect(execWorker.mode).toBe("autopilot");
    // Fresh session only receives the brief + approved plan, not the planning transcript history.
    expect(execWorker.prompts).toHaveLength(1);
    expect(execWorker.prompts[0]).toContain("Approved Implementation Plan");
    expect(execWorker.prompts[0]).toContain("# Saved Plan");
    expect(execWorker.prompts[0]).not.toContain("Exploring codebase...");

    // Plan card records the applied execution profile/model and fresh-session handoff.
    const planCard = cards(engine, "task_plan").at(-1)!;
    expect(planCard.payload.appliedProfileName).toBe(quick.name);
    expect(planCard.payload.appliedModel).toBe(quick.model);
    expect(planCard.payload.handoffSession).toBe(true);

    // Merged transcript preserves both the planning phase, handoff note, and execution phase.
    const page = await engine.getTranscriptPage({ taskId: started.id });
    const texts = page.entries.map((e) => ("text" in e ? e.text : ""));
    expect(texts.some((t) => t.includes("Exploring codebase..."))).toBe(true);
    expect(texts.some((t) => t.includes("Saved approved plan and started a fresh autopilot session"))).toBe(true);
    expect(texts.some((t) => t.includes("Implementing from saved plan."))).toBe(true);

    // Plan file was saved in the new session state dir (if writable) and PlanTab can read it via getTaskFile.
    const planFile = await engine.getTaskFile(started.id, "plan.md");
    expect(planFile?.content).toContain("# Saved Plan");
    const expectedPath = path.join(os.homedir(), ".copilot", "session-state", finished.sessionId!, "plan.md");
    if (existsSync(expectedPath)) {
      expect(readFileSync(expectedPath, "utf8")).toContain("# Saved Plan");
      rmSync(path.dirname(expectedPath), { recursive: true, force: true });
    }
  });
});
