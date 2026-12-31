import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { canMoveTask, type ChatItem, type EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { FakeWorkerScript } from "../src/runtime/fake-worker.ts";
import { commitFile, git, makeRepo, waitMs } from "./helpers.ts";

/** Which project a session went to (docs/chat-project-target-plan.md, solution A, D129): the line under your message, and moving it. */
const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function setup() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-where-"));
  temps.push(base);
  const root = path.join(base, "GitHub");
  for (const name of ["billing", "web"]) commitFile(makeRepo(root, name), "README.md", `# ${name}\n`, "Initial commit");
  const runtime = new FakeRuntime();
  const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime, projectRoots: [root], resumeSettleMs: 10, worktreeRoot: path.join(base, "wt"), taskSettleMs: 20, autopilotGraceMs: 150 });
  engines.push(engine);
  await engine.start();
  const id = (name: string) => engine.getState().projects.find((p) => p.name === name)!.id;
  return { engine, runtime, root, id };
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const start = (...repos: string[]) => ({ toolCalls: repos.map((repo) => ({ name: "start_task", args: { repo, title: `Fix ${repo}`, brief: "Read C:\\other\\notes.txt and fix it." } })), text: "Done." });
const yours = (engine: AriaEngine) => engine.getState().timeline.filter((i): i is ChatItem => i.kind === "chat" && i.role === "user");
const lines = (engine: AriaEngine) => yours(engine).map((m) => (m.started ?? []).map((s) => `${s.title} in ${s.repoName}`));
const task = (engine: AriaEngine, title: string, repo: string) => engine.getState().tasks.find((t) => t.title === title && t.repoName === repo)!;

async function say(engine: AriaEngine, text: string): Promise<void> {
  const answers = () => engine.getState().timeline.filter((i) => i.kind === "chat" && i.role === "assistant").length;
  const before = answers();
  await engine.sendMessage(text);
  await until(() => answers() > before && engine.getState().status.state === "ready");
}
/** A worker that stays at work until it's stopped. */
const waits: FakeWorkerScript = { steps: [{ question: "Which one?", choices: ["A", "B"] }] };

describe("the line under your message", () => {
  it("names each session ARIA started for it, and only for that message", async () => {
    const { engine, runtime, id } = await setup();
    runtime.replies.push(start("billing", "web"), { text: "Nothing to start." }, start("Chats"));
    await say(engine, "Fix both");
    await say(engine, "Thanks");
    await say(engine, "Think about it");
    expect(lines(engine)).toEqual([["Fix billing in billing", "Fix web in web"], [], ["Fix Chats in Chats"]]);
    expect(yours(engine)[0]!.started![0]).toEqual({ taskId: task(engine, "Fix billing", "billing").id, repoId: id("billing"), repoName: "billing", title: "Fix billing" });
    // Only the engine needs to know which message it was.
    expect(task(engine, "Fix billing", "billing")).not.toHaveProperty("messageId");
  });

  it("comes with Start when ARIA proposed it, under the message it proposed it for", async () => {
    const { engine, runtime } = await setup();
    await engine.setProfilePolicy("ask");
    runtime.replies.push(start("billing"), { text: "Sure." });
    await say(engine, "Fix billing");
    await say(engine, "What else?");
    expect(lines(engine)).toEqual([[], []]);
    const card = engine.getState().timeline.find((i) => i.kind === "card" && i.cardType === "profile_proposal")!;
    await engine.startProposal(card.id);
    expect(lines(engine)).toEqual([["Fix billing in billing"], []]);
  });

  it("says which project while the session starts", async () => {
    const { engine, runtime } = await setup();
    const activity: Array<string | null> = [];
    engine.onEvent((e: EngineEvent) => void (e.type === "activity" && activity.push(e.label)));
    runtime.replies.push(start("web"));
    await say(engine, "Fix web");
    expect(activity).toEqual(["Starting a session", "Starting a session in web", null, null]);
  });
});

describe("moving a session to another project", () => {
  it("starts the same brief there, then stops the one here and keeps its branch", async () => {
    const { engine, runtime, root, id } = await setup();
    runtime.workerScripts.push(waits, waits);
    runtime.replies.push(start("billing"));
    await say(engine, "Fix the header");
    const from = task(engine, "Fix billing", "billing");
    await until(() => Boolean(engine.getState().tasks[0]?.branch));
    const moved = await engine.moveTask(from.id, id("web"));
    expect(moved).toMatchObject({ repoName: "web", title: "Fix billing", brief: from.brief, profileName: from.profileName, model: from.model, baseBranch: "main", startedBy: "aria", profileNote: "You moved it here from billing." });
    // The brief is ARIA's words: a path in it isn't one you named.
    expect(moved.allowedPaths).toBeUndefined();
    const old = task(engine, "Fix billing", "billing");
    expect(old).toMatchObject({ state: "cancelled", movedTo: { taskId: moved.id, repoName: "web" } });
    expect(git(path.join(root, "billing"), "branch", "--list", old.branch!)).toContain(old.branch!);
    // The line under your message says where it is now.
    expect(lines(engine)).toEqual([["Fix billing in web"]]);
    expect(canMoveTask(old)).toBe(false);
    await expect(engine.moveTask(from.id, id("web"))).rejects.toThrow(/already moved to web/);
    // ARIA hears of it with your next message.
    runtime.replies.push({ text: "OK." });
    await say(engine, "Thanks");
    expect([...runtime.sessions.values()][0]!.prompts.at(-1)).toContain('You moved "Fix billing" from billing to web');
  });

  it("leaves the session alone when it can't start there", async () => {
    const { engine, runtime, id } = await setup();
    runtime.workerScripts.push(waits);
    runtime.replies.push(start("billing"));
    await say(engine, "Fix the header");
    const from = task(engine, "Fix billing", "billing");
    await expect(engine.moveTask(from.id, id("billing"))).rejects.toThrow(/already in billing/);
    await expect(engine.moveTask(from.id, 999)).rejects.toThrow(/doesn't exist anymore/);
    const tasks = (engine as unknown as { tasks: { start: (options: unknown) => Promise<unknown> } }).tasks;
    const real = tasks.start;
    tasks.start = () => Promise.reject(new Error("Couldn't tell which branch to start from in web."));
    await expect(engine.moveTask(from.id, id("web"))).rejects.toThrow(/which branch/);
    expect(engine.getState().tasks).toHaveLength(1);
    const still = task(engine, "Fix billing", "billing");
    expect(still.movedTo).toBeUndefined();
    expect(still.state).not.toBe("cancelled");
    expect(lines(engine)).toEqual([["Fix billing in billing"]]);
    // And it can be tried again.
    tasks.start = real;
    expect((await engine.moveTask(from.id, id("web"))).repoName).toBe("web");
  });

  it("moves it once when you click twice", async () => {
    const { engine, runtime, id } = await setup();
    runtime.workerScripts.push(waits, waits);
    runtime.replies.push(start("billing"));
    await say(engine, "Fix the header");
    const from = task(engine, "Fix billing", "billing");
    const results = await Promise.allSettled([engine.moveTask(from.id, id("web")), engine.moveTask(from.id, id("web"))]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(engine.getState().tasks).toHaveLength(2);
  });

  it("isn't for a session you started, or one that belongs to its repository", async () => {
    const { engine, runtime, id } = await setup();
    runtime.workerScripts.push(waits);
    const own = await engine.startTask({ repoId: id("billing"), brief: "Mine" });
    await expect(engine.moveTask(own.id, id("web"))).rejects.toThrow(/belongs to its project/);
    expect(canMoveTask({ startedBy: "aria" })).toBe(true);
    for (const more of [{ fixing: { kind: "ci" as const, cardId: "c", label: "CI", at: 1 } }, { adoptedFrom: "t" }, { adoptedBy: "t" }, { movedTo: { taskId: "t", repoName: "web" } }]) expect(canMoveTask({ startedBy: "aria", ...more })).toBe(false);
  });
});
