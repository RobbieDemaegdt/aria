/**
 * A task from start to end on Linux: ARIA's whole engine, the real runtime and sandbox, and a scripted model on this machine
 * (docs/linux-plan.md, Phase B). What the model "does" is written in each test.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Task, TranscriptEntry } from "@aria/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { scriptedModel, type ScriptedModel, type Step } from "./scripted-model.ts";
import { git, KEY, place, RealRuntime, type Place } from "./setup.ts";

const bash = (command: string, extra: Record<string, unknown> = {}): Step => ({ tool: "bash", args: { command, description: "A step of the script", ...extra } });

let model: ScriptedModel;
let runtime: RealRuntime;
let engine: AriaEngine;
let p: Place;
/** What each brief's model does, turn by turn. */
const scripts = new Map<string, (turn: number, last: string) => Step | undefined>();
const started: string[] = [];

beforeAll(async () => {
  model = await scriptedModel((request, turn) => {
    // Only a task has a shell. ARIA's own sessions get a word back.
    if (!request.tools.includes("bash")) return { say: "ok" };
    const asked = JSON.stringify(request.messages.filter((m) => m.role === "user"));
    const script = [...scripts].find(([brief]) => asked.includes(brief))?.[1];
    const last = request.messages.at(-1);
    return script?.(turn, typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "")) ?? { tool: "task_complete", args: { summary: "Done." } };
  });
  runtime = new RealRuntime(model.url);
  p = place(runtime);
  process.env.ACME_DEPLOY = KEY;
  engine = new AriaEngine({
    dataDir: path.join(p.base, "data"), runtime, projectRoots: [path.join(p.base, "projects")], worktreeRoot: path.join(p.base, "wt"), resumeSettleMs: 10, taskSettleMs: 20, autopilotGraceMs: 300,
  });
  await engine.start();
});
afterAll(async () => {
  await engine.stop();
  model.close();
  p.remove();
});

const task = (id: string): Task => engine.getState().tasks.find((t) => t.id === id)!;
async function until(what: string, done: () => boolean, ms = 40_000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error(`It took too long: ${what}. ${JSON.stringify(engine.getState().tasks.map((t) => [t.title, t.state, t.error, t.permissions]))}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
async function start(brief: string, script: (turn: number, last: string) => Step | undefined): Promise<string> {
  scripts.set(brief, script);
  const { id } = await engine.startTask({ repoId: engine.getState().projects.find((r) => r.name === "moonrise")!.id, brief });
  started.push(id);
  return id;
}
const steps = async (id: string) => (await engine.getTranscript(id)).filter((e): e is Extract<TranscriptEntry, { kind: "tool" }> => e.kind === "tool");
const outputs = async (id: string) => (await steps(id)).map((e) => JSON.stringify(e)).join("\n");

it("starts with a sandbox that was tried", () => {
  expect(engine.getState().policy.sandbox).toMatchObject({ supported: true, enabled: true });
});

describe("in the sandbox", () => {
  it("writes, tests and commits a change without asking, in ARIA's caches and a shell it was told about", async () => {
    const id = await start("Add a multiply function", (turn, last) => {
      switch (turn) {
        case 0:
          return bash(`cat <<'EOF' > mul.js\nexports.mul = (a, b) => a * b;\nEOF\ncat <<'EOF' > mul.test.js\nconst { test } = require("node:test");\nrequire("node:assert");\ntest("multiplies", () => require("node:assert").equal(require("./mul.js").mul(2, 3), 6));\nEOF`);
        case 1:
          return bash('npm test 2>&1 | tail -20; echo "cache=$npm_config_cache store=$CARGO_HOME gh=$GH_PROMPT_DISABLED"');
        case 2:
          expect(last).toContain("pass 2");
          return bash("git add -A && git commit -q -m \"$(cat <<'EOF'\nAdd multiply\n\nIt's tested.\nEOF\n)\" && git log --oneline | head -1");
        default:
          return { tool: "task_complete", args: { summary: "Added multiply, with a test." } };
      }
    });
    await until("the task", () => ["done", "failed", "waiting_permission", "waiting_input"].includes(task(id).state));
    expect(task(id)).toMatchObject({ state: "done", sandboxed: true });
    expect(git(p.repo, "log", "-1", "--format=%B", task(id).branch!)).toMatch(/^Add multiply\n\nIt's tested\./);
    const all = await outputs(id);
    expect(all).toContain(`cache=${path.join(p.dirs.cache, "npm")} store=${path.join(p.dirs.cache, "cargo")} gh=1`);
    expect((await steps(id))[0]).toMatchObject({ name: "bash" });
    // The shell's tools, but not the one that types into a running command.
    const offered = model.requests.find((r) => JSON.stringify(r.messages).includes("Add a multiply function"))!;
    expect(offered.tools).toEqual(expect.arrayContaining(["bash", "read_bash", "stop_bash", "list_bash", "view", "edit"]));
    expect(offered.tools.filter((name) => /powershell|write_bash/.test(name))).toEqual([]);
    const told = JSON.stringify(offered.messages);
    expect(told).toContain("Shell commands run in bash");
    expect(told).not.toMatch(/PowerShell|Set-Content/);
  });

  it("can't get at a secret, or push, and finds files with the runtime's search", async () => {
    const id = await start("Look around", (turn) =>
      [
        bash(`cat ${path.join(p.outside, "notes.txt")}; env | grep -c ACME; ls ~`),
        bash("git push origin HEAD:main"),
        { tool: "grep", args: { pattern: "Moonrise", path: "." } } satisfies Step,
        { tool: "view", args: { path: path.join(p.outside, "notes.txt") } } satisfies Step,
        { tool: "request_access", args: { kind: "path", target: path.join(p.outside, "notes.txt"), why: "Read notes" } } satisfies Step,
      ][turn],
    );
    // A file outside is a card, in the sandbox too: you can open it for this once.
    await until("the card", () => ["done", "failed", "waiting_permission"].includes(task(id).state));
    expect(task(id).permissions).toMatchObject([{ kind: "read", what: path.join(p.outside, "notes.txt") }]);
    engine.decidePermission(id, task(id).permissions![0]!.id, "reject");
    await until("the end", () => task(id).state === "done");
    const all = await outputs(id);
    expect(all).not.toContain("someone else's");
    expect(all).toMatch(/Not allowed|isn't allowed|can't push/);
    expect(all).toContain("README.md");
  });
});

describe("without the sandbox", () => {
  beforeAll(() => {
    engine.setSandbox({ enabled: false });
  });

  it("asks before it reads outside, whatever the way it's written, and refuses a push to main", async () => {
    const key = path.join(p.base, "projects", "key");
    writeFileSync(key, KEY);
    const id = await start("Read a key", (turn) => [bash("git status --short && npm test > /dev/null; echo ran; npm run environment"), bash("git push origin ma\\in"), bash(`cat \\${key}`)][turn]);
    await until("the card", () => task(id).state === "waiting_permission" || task(id).state === "failed" || task(id).state === "done");
    expect(task(id)).toMatchObject({ state: "waiting_permission", sandboxed: false });
    expect(task(id).permissions).toMatchObject([{ kind: "shell", what: `cat \\${key}` }]);
    expect(await outputs(id)).toMatch(/pushing to main, the default branch/);
    engine.decidePermission(id, task(id).permissions![0]!.id, "reject");
    await until("the end", () => task(id).state === "done");
    const all = await outputs(id);
    expect(all).toContain("ran");
    // Nor in the environment, which is the same short list here.
    expect(all).not.toContain("MADE-UP KEY");
  });

  it("ends what a task left running when you cancel it", async () => {
    const mark = `aria-left-${process.pid}`;
    const id = await start("Leave a server running", (turn) => [bash(`npm run serve -- ${mark}`, { mode: "async" }), bash("sleep 300", { mode: "sync", initial_wait: 200 })][turn]);
    const running = () => execFileSync("bash", ["-c", `ps -eo pid,args | grep -F ${mark} | grep -vc grep || true`], { encoding: "utf8" }).trim();
    // The background server (node) stays alive until the task is cancelled.
    await until("the server", () => Number(running()) >= 1);
    await engine.cancelTask(id);
    await until("its end", () => running() === "0", 15_000);
  });
});
