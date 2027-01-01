import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem, ChatItem } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { commitFile, makeRepo, waitMs } from "./helpers.ts";

/** A `!profile` in your message (docs/chat-profile-choice-plan.md, D132): what ARIA is told, and what its sessions run on. */
const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function setup() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-profile-refs-"));
  temps.push(base);
  const root = path.join(base, "GitHub");
  commitFile(makeRepo(root, "billing"), "README.md", "# billing\n", "Initial commit");
  const runtime = new FakeRuntime();
  const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime, projectRoots: [root], resumeSettleMs: 10, worktreeRoot: path.join(base, "wt"), taskSettleMs: 20, autopilotGraceMs: 150 });
  engines.push(engine);
  await engine.start();
  return { engine, runtime };
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const start = (...profiles: Array<string | undefined>) => ({
  toolCalls: profiles.map((profile, i) => ({ name: "start_task", args: { repo: "billing", title: `Session ${i + 1}`, brief: "Do it.", ...(profile ? { profile } : {}) } })),
  text: (_: string, results: unknown[]) => results.map((r) => (r as { error?: string }).error ?? "started").join("\n"),
});
const answers = (engine: AriaEngine) => engine.getState().timeline.filter((i): i is ChatItem => i.kind === "chat" && i.role === "assistant").map((i) => i.content);
const sessions = (engine: AriaEngine) => engine.getState().tasks.map((t) => [t.title, t.profileName, t.profileNote] as const).sort();
const prompts = (runtime: FakeRuntime) => [...runtime.sessions.values()].flatMap((s) => s.prompts);

async function say(engine: AriaEngine, text: string): Promise<string> {
  const before = answers(engine).length;
  await engine.sendMessage(text);
  await until(() => answers(engine).length > before && engine.getState().status.state === "ready");
  return answers(engine).at(-1)!;
}

describe("a !profile in your message", () => {
  it("tells ARIA which profile it is, and starts the session on it", async () => {
    const { engine, runtime } = await setup();
    runtime.replies.push(start(undefined));
    expect(await say(engine, "!deep Fix the date picker")).toBe("started");
    expect(sessions(engine)).toEqual([["Session 1", "Deep", "You asked for Deep."]]);
    const prompt = prompts(runtime).at(-1)!;
    expect(prompt).toContain('<profile>\n- The user chose the worker profile "Deep" (!Deep) with !: pass it as profile to start_task for a session for this message.\n</profile>');
    // Your message in the chat is your words alone.
    expect(engine.getState().timeline.find((i) => i.kind === "chat" && i.role === "user")).toMatchObject({ content: "!deep Fix the date picker" });
  });

  it("holds ARIA to it, whatever it passes", async () => {
    const { engine, runtime } = await setup();
    await engine.setProfilePolicy("aria");
    runtime.replies.push(start("Quick", "Default"));
    await say(engine, "Fix the date picker !deep");
    expect(sessions(engine).map(([, profile]) => profile)).toEqual(["Deep", "Deep"]);
  });

  it("allows each of the two you name, and no other", async () => {
    const { engine, runtime } = await setup();
    runtime.replies.push(start("Quick", "Deep", "CI fix", undefined));
    const said = (await say(engine, "!quick the docs and !deep the refactor")).split("\n");
    expect(said.slice(0, 2)).toEqual(["started", "started"]);
    expect(said.slice(2)).toEqual(Array(2).fill("The user chose Quick or Deep for this message: pass one of them as profile."));
    expect(sessions(engine).map(([title, profile]) => [title, profile])).toEqual([["Session 1", "Quick"], ["Session 2", "Deep"]]);
  });

  it("fills in a proposal with it", async () => {
    const { engine, runtime } = await setup();
    await engine.setProfilePolicy("ask");
    runtime.replies.push(start("Quick"));
    await say(engine, "!deep fix the date picker");
    const card = engine.getState().timeline.find((i): i is Extract<CardItem, { cardType: "profile_proposal" }> => i.kind === "card" && i.cardType === "profile_proposal")!;
    expect(card.payload.profileName).toBe("Deep");
  });

  it("is over with your next message", async () => {
    const { engine, runtime } = await setup();
    runtime.replies.push({ text: "It is a date picker." }, start("Deep"));
    await say(engine, "!deep what is in this project?");
    await say(engine, "Now fix it");
    expect(sessions(engine).map(([, profile, note]) => [profile, note])).toEqual([["Default", "Default: you didn't name a profile, so ARIA didn't use Deep."]]);
    expect(prompts(runtime).at(-1)).not.toContain("<profile>");
  });

  it("stays the choice of the message ARIA is answering when you send another one meanwhile", async () => {
    const { engine, runtime } = await setup();
    const conductor = [...runtime.sessions.values()][0]!;
    const tool = conductor.config.tools.find((t) => t.name === "start_task")!;
    runtime.replies.push({ text: "One, somewhat longer than one piece.", chunkMs: 60 }, { text: "Two, somewhat longer than one piece.", chunkMs: 60 });
    await engine.sendMessage("!deep fix the picker");
    await until(() => engine.getState().status.state === "busy");
    // The second one waits for the first answer to end, as it does in the real session.
    await engine.sendMessage("!quick and the typo");
    await tool.handler(tool.parameters.parse({ repo: "billing", title: "First", brief: "Do it." }));
    expect(sessions(engine).map(([, profile]) => profile)).toEqual(["Deep"]);
    await until(() => engine.getState().status.state === "ready");
  });

  it("isn't taken from a word in the message before it", async () => {
    const { engine, runtime } = await setup();
    runtime.replies.push(start("Deep"));
    await say(engine, "the deep copy loses the dates, fix it");
    expect(sessions(engine)).toEqual([["Session 1", "Default", "Default: you didn't name a profile, so ARIA didn't use Deep."]]);
    expect(prompts(runtime).at(-1)).not.toContain("<profile>");
  });
});
