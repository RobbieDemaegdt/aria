import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatItem } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { commitFile, git, makeRepo, waitMs } from "./helpers.ts";

/** A `#project` in your message (docs/chat-project-target-plan.md, D128): what ARIA is told, and where its sessions may start. */
const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function setup(names: string[] = ["billing", "web", "ledger"]) {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-refs-"));
  temps.push(base);
  const roots = [path.join(base, "GitHub"), path.join(base, "other")];
  const make = (root: string, name: string) => commitFile(makeRepo(root, name), "README.md", `# ${name}\n`, "Initial commit");
  for (const name of names) make(roots[0]!, name);
  const runtime = new FakeRuntime();
  const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime, projectRoots: roots, resumeSettleMs: 10, worktreeRoot: path.join(base, "wt"), taskSettleMs: 20, autopilotGraceMs: 150 });
  engines.push(engine);
  const folder = (name: string) => path.join(roots[0]!, name);
  return { engine, runtime, folder, make, roots };
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const start = (...repos: string[]) => ({
  toolCalls: repos.map((repo) => ({ name: "start_task", args: { repo, title: `In ${path.basename(repo)}`, brief: "Do it." } })),
  text: (_: string, results: unknown[]) => results.map((r) => (r as { error?: string }).error ?? "started").join("\n"),
});
const answers = (engine: AriaEngine) => engine.getState().timeline.filter((i): i is ChatItem => i.kind === "chat" && i.role === "assistant").map((i) => i.content);
const where = (engine: AriaEngine) => engine.getState().tasks.map((t) => t.repoName).sort();
const prompts = (runtime: FakeRuntime) => [...runtime.sessions.values()].flatMap((s) => s.prompts);

async function say(engine: AriaEngine, text: string): Promise<string> {
  const before = answers(engine).length;
  await engine.sendMessage(text);
  await until(() => answers(engine).length > before && engine.getState().status.state === "ready");
  return answers(engine).at(-1)!;
}

describe("a #project in your message", () => {
  it("tells ARIA which project it is, and starts the session there", async () => {
    const { engine, runtime, folder } = await setup();
    await engine.start();
    runtime.replies.push(start("billing"));
    expect(await say(engine, "Fix the test in #billing")).toBe("started");
    expect(where(engine)).toEqual(["billing"]);
    const prompt = prompts(runtime).at(-1)!;
    expect(prompt).toContain(`<projects>\n- #billing is the user's project "billing" (folder: ${folder("billing")}).\n- A session for this message starts in that project only`);
    expect(prompt.endsWith("</projects>\n\nFix the test in #billing")).toBe(true);
    // Your message in the chat is your words alone.
    expect(engine.getState().timeline.find((i) => i.kind === "chat" && i.role === "user")).toMatchObject({ content: "Fix the test in #billing" });
  });

  it("refuses a session in another project, or in Chats, and says where it belongs", async () => {
    const { engine, runtime, folder } = await setup();
    await engine.start();
    runtime.replies.push(start("web", "Chats", folder("billing")));
    const [web, chats, billing] = (await say(engine, "Fix the test in #billing")).split("\n");
    expect(web).toContain(`"billing" with #, so a session for it doesn't start in "web". Start it there (repo: "${folder("billing")}")`);
    expect(chats).toContain(`doesn't start in "Chats"`);
    expect(billing).toBe("started");
    expect(where(engine)).toEqual(["billing"]);
  });

  it("allows each project you refer to, and no other", async () => {
    const { engine, runtime } = await setup();
    await engine.start();
    runtime.replies.push(start("billing", "web", "ledger"));
    expect((await say(engine, "The same change in #billing and #web")).split("\n").map((l) => l.slice(0, 11))).toEqual(["started", "started", "Not started"]);
    expect(where(engine)).toEqual(["billing", "web"]);
  });

  it("holds a proposal to it too", async () => {
    const { engine, runtime } = await setup();
    await engine.start();
    await engine.setProfilePolicy("ask");
    runtime.replies.push(start("web", "billing"));
    const [web, billing] = (await say(engine, "Fix the test in #billing")).split("\n");
    expect(web).toContain("Not started");
    expect(billing).toBe("started");
    expect(engine.getState().timeline.flatMap((i) => (i.kind === "card" && i.cardType === "profile_proposal" ? [i.payload.repoName] : []))).toEqual(["billing"]);
  });

  it("is over with your next message", async () => {
    const { engine, runtime } = await setup();
    await engine.start();
    runtime.replies.push({ text: "It says hello." }, start("web"));
    await say(engine, "What's in the README of #billing?");
    expect(await say(engine, "Now fix the header")).toBe("started");
    expect(where(engine)).toEqual(["web"]);
  });

  it("keeps the rule of the message ARIA is answering when you send another one meanwhile", async () => {
    const { engine, runtime } = await setup();
    await engine.start();
    // The session answers one message at a time, as the real one does: the second is held until the first is done.
    const conductor = [...runtime.sessions.values()][0]!;
    const tool = conductor.config.tools.find((t) => t.name === "start_task")!;
    const ask = async (repo: string) => {
      try {
        await tool.handler(tool.parameters.parse({ repo, title: `In ${repo}`, brief: "Do it." }));
        return "started";
      } catch (error) {
        return (error as Error).message.slice(0, 11);
      }
    };
    const seen: string[] = [];
    runtime.replies.push({ text: "One, somewhat longer than one piece.", chunkMs: 60 }, { text: "Two, somewhat longer than one piece.", chunkMs: 60 });
    // Recorded only once its turn starts.
    const emit = conductor.config.onEvent;
    const held: Array<Parameters<typeof emit>[0]> = [];
    let hold = false;
    conductor.config.onEvent = (event) => (hold && event.type === "transcript" ? void held.push(event) : emit(event));
    await engine.sendMessage("Fix #billing");
    await until(() => engine.getState().status.state === "busy");
    hold = true;
    await engine.sendMessage("And look at #web");
    seen.push(await ask("web"), await ask("billing"));
    await until(() => held.some((e) => e.type === "transcript" && e.entries.some((x) => x.kind === "user" && x.text.endsWith("And look at #web"))));
    hold = false;
    for (const event of held) emit(event);
    seen.push(await ask("billing"), await ask("web"));
    expect(seen).toEqual(["Not started", "started", "Not started", "started"]);
    await until(() => engine.getState().status.state === "ready");
  });

  it("isn't read from a /command", async () => {
    const { engine, runtime } = await setup();
    await engine.start();
    runtime.replies.push(start("web"));
    expect(await say(engine, "/watch #billing")).toBe("started");
    expect(prompts(runtime).at(-1)).not.toContain("<projects>");
  });
});

describe("a project in plain words", () => {
  it("is a hint: ARIA hears of it, and may still start somewhere else", async () => {
    const { engine, runtime, folder } = await setup();
    await engine.start();
    runtime.replies.push(start("web"));
    expect(await say(engine, "Fix the billing page")).toBe("started");
    expect(prompts(runtime).at(-1)).toContain(`- "billing" may mean the user's project "billing" (folder: ${folder("billing")}).`);
    expect(prompts(runtime).at(-1)).not.toContain("only");
  });

  it("adds nothing to a message that names none", async () => {
    const { engine, runtime } = await setup();
    await engine.start();
    await say(engine, "What did I do yesterday?");
    expect(prompts(runtime).at(-1)).toBe("What did I do yesterday?");
  });

  it("shows in the inspector as sent with your message, not as your words", async () => {
    const { engine } = await setup();
    await engine.start();
    await say(engine, "What's in #billing?");
    const { entries } = await engine.conductorTranscript({ reload: true });
    const yours = entries.find((e) => e.kind === "user");
    expect(yours).toMatchObject({ text: "What's in #billing?", digest: expect.stringContaining("<projects>") });
  });
});

describe("the project of a session", () => {
  it("is found by owner/repo, and never guessed between two of one name", async () => {
    const { engine, runtime, roots, make, folder } = await setup(["billing"]);
    make(roots[1]!, "billing");
    git(folder("billing"), "remote", "add", "origin", "https://github.com/acme/billing.git");
    await engine.start();
    runtime.replies.push(start("billing", "acme/billing", path.join(roots[1]!, "billing")));
    const [name, repo, byFolder] = (await say(engine, "Fix the header")).split("\n");
    expect(name).toContain(`"billing" is more than one project`);
    expect(name).toContain(folder("billing"));
    expect([repo, byFolder]).toEqual(["started", "started"]);
    expect(engine.getState().tasks.map((t) => t.repoId).sort()).toEqual(engine.getState().projects.map((p) => p.id).sort());
  });
});
