/**
 * Phase 3 of the standalone harness plan, its first part: ARIA's own runtime keeps its sessions in ARIA's store, so a
 * conversation resumes after ARIA restarts with what the model had (its answers as they came) and what the inspector
 * shows. A tool call ARIA closed in the middle of fails, and the session says so (`interrupted_tools`), as Copilot's
 * runtime does after a crash. Offline: a scripted model.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TranscriptEntry } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AriaEngine, NativeRuntime, RoutingRuntime, ScriptedProvider, Store } from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { NativeSessionStore } from "../src/runtime/native/sessions.ts";
import type { AnyAriaTool, ConductorConfig, RuntimeEvent } from "../src/runtime/types.ts";
import { commitFile, makeRepo } from "./helpers.ts";

const MODEL = "anthropic/fake-light";

const temps: string[] = [];
const stores: Store[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  while (stores.length) stores.pop()!.close();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-native-sessions-"));
  temps.push(dir);
  return dir;
}

function openStore(file = ":memory:"): Store {
  const store = new Store(file);
  stores.push(store);
  return store;
}

/** A native runtime on a scripted model, keeping its sessions in `store`. */
async function runtimeOn(store: NativeSessionStore, log?: (line: string) => void) {
  const provider = new ScriptedProvider();
  const runtime = new NativeRuntime({ providers: [provider], creditsPerUsd: 1, ...(log ? { log } : {}) });
  runtime.useSessionStore(store);
  await runtime.start();
  return { runtime, provider };
}

function conductor(sessionId = "aria-conductor", tools: AnyAriaTool[] = []) {
  const events: RuntimeEvent[] = [];
  const config: ConductorConfig = {
    sessionId,
    name: "ARIA",
    model: MODEL,
    workingDirectory: process.cwd(),
    systemPrompt: "You are ARIA.",
    tools,
    availableTools: [],
    disabledMcpServers: [],
    policy: { decide: () => ({ approve: true }) },
    onEvent: (event) => void events.push(event),
  };
  const idle = async (count = 1) => {
    for (let i = 0; i < 500; i++) {
      if (events.filter((e) => e.type === "idle").length >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("The turn never ended.");
  };
  return { config, events, idle };
}

const texts = (provider: ScriptedProvider, request: number) => JSON.stringify(provider.requests[request]!.messages);

describe("the table in ARIA's store", () => {
  it("keeps each session's events in order, reads past one it can't parse, and deletes a session's alone", () => {
    const store = openStore();
    expect(store.nativeSessionExists("a")).toBe(false);
    store.appendNativeSessionEvents("a", [{ type: "created" }, { n: 1 }]);
    store.appendNativeSessionEvents("b", [{ type: "created" }]);
    store.appendNativeSessionEvents("a", [{ n: 2 }]);
    store.appendNativeSessionEvents("a", []);
    expect(store.nativeSessionEvents("a")).toEqual([{ type: "created" }, { n: 1 }, { n: 2 }]);
    store.deleteNativeSession("a");
    expect(store.nativeSessionExists("a")).toBe(false);
    expect(store.nativeSessionEvents("b")).toEqual([{ type: "created" }]);
  });

  it("is there in a database an earlier ARIA made, with nothing else changed (no numbered step)", () => {
    const file = path.join(tempDir(), "aria.db");
    const first = openStore(file);
    first.close();
    stores.pop();
    const raw = new DatabaseSync(file);
    raw.exec("DROP TABLE native_session_events");
    const version = (raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    raw.close();
    const again = openStore(file);
    again.appendNativeSessionEvents("s", [{ type: "created" }]);
    expect(again.nativeSessionExists("s")).toBe(true);
    const check = new DatabaseSync(file, { readOnly: true });
    expect((check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(version);
    check.close();
  });

  it("can't be read past a broken row only: the rest of the session is still there", () => {
    const file = path.join(tempDir(), "aria.db");
    const store = openStore(file);
    store.appendNativeSessionEvents("s", [{ type: "created" }, { type: "entry" }]);
    const raw = new DatabaseSync(file);
    raw.prepare("UPDATE native_session_events SET event_json = '{broken' WHERE seq = 2").run();
    raw.close();
    expect(store.nativeSessionEvents("s")).toEqual([{ type: "created" }]);
  });
});

describe("a native session kept in ARIA's store", () => {
  it("exists once it's opened, before its first message, as one of Copilot's does", async () => {
    const store = openStore();
    const { runtime } = await runtimeOn(store);
    const handle = await runtime.openConductor(conductor().config);
    expect(handle.resumed).toBe(false);
    expect(store.nativeSessionExists("aria-conductor")).toBe(true);
  });

  it("resumes after a restart with the conversation the model had and the transcript the inspector reads", async () => {
    const store = openStore();
    const first = await runtimeOn(store);
    first.provider.script({ text: "Hello, Sam." });
    const one = conductor();
    const handle = await first.runtime.openConductor(one.config);
    await handle.send("Hi, I'm Sam.");
    await one.idle();
    const transcript = await handle.getTranscript();
    expect(transcript.map((e) => e.kind)).toEqual(["user", "assistant"]);
    await first.runtime.stop();
    await expect(handle.send("Still there?")).rejects.toThrow("ARIA's own runtime stopped");

    // ARIA starts again: a new runtime, the same store.
    const second = await runtimeOn(store);
    expect(await second.runtime.sessionExists("aria-conductor")).toBe(true);
    second.provider.script({ text: "You're Sam." });
    const two = conductor();
    const resumed = await second.runtime.openConductor(two.config);
    expect(resumed.resumed).toBe(true);
    expect(await resumed.getTranscript()).toEqual(transcript);
    await resumed.send("Who am I?");
    await two.idle();
    // The model gets the whole conversation: your first message, its answer, then the new one.
    const messages = second.provider.requests[0]!.messages;
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(texts(second.provider, 0)).toContain("Hi, I'm Sam.");
    expect(texts(second.provider, 0)).toContain("Hello, Sam.");
    // New ids go on after the kept ones, so no message of the window's is written over.
    const ids = (await resumed.getTranscript()).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(2)).toEqual(["user-aria-conductor-3", "message-aria-conductor-4"]);
    expect(two.events.some((e) => e.type === "warning")).toBe(false);
  });

  it("keeps an answer exactly as the provider gave it, so it's sent back unchanged", async () => {
    const store = openStore();
    const first = await runtimeOn(store);
    const raw = [{ type: "thinking", thinking: "Sam said hi.", signature: "sig" }, { type: "text", text: "Hello." }];
    // The scripted model has no `raw`: give its answer one, as Anthropic's has.
    const answer = first.provider.answer.bind(first.provider);
    first.provider.answer = async (request) => {
      const result = await answer(request);
      return { ...result, message: { ...result.message, raw: { provider: "anthropic", content: raw } } };
    };
    first.provider.script({ text: "Hello." });
    const one = conductor();
    await (await first.runtime.openConductor(one.config)).send("Hi.");
    await one.idle();
    await first.runtime.stop();

    const second = await runtimeOn(store);
    const two = conductor();
    await (await second.runtime.openConductor(two.config)).send("Again.");
    await two.idle();
    expect(second.provider.requests[0]!.messages[1]!.raw).toEqual({ provider: "anthropic", content: raw });
  });

  it("fails a tool call ARIA closed in the middle of, says so, and the conversation goes on from there", async () => {
    const store = openStore();
    const first = await runtimeOn(store);
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    // A tool that never finishes: ARIA closes while it runs.
    const hang: AnyAriaTool = { name: "slow_scan", description: "Scans slowly.", parameters: z.object({}), readOnly: true, handler: () => (started(), new Promise(() => undefined)) };
    first.provider.script({ toolCalls: [{ name: "slow_scan", input: {} }] });
    const one = conductor("aria-conductor", [hang]);
    await (await first.runtime.openConductor(one.config)).send("Scan my projects.");
    await running;
    await first.runtime.stop();

    const second = await runtimeOn(store);
    second.provider.script({ text: "The scan didn't finish; shall I try again?" });
    const two = conductor("aria-conductor", [hang]);
    const resumed = await second.runtime.openConductor(two.config);
    expect(two.events).toContainEqual(expect.objectContaining({ type: "warning", warningType: "interrupted_tools" }));
    const step = (await resumed.getTranscript()).find((e): e is Extract<TranscriptEntry, { kind: "tool" }> => e.kind === "tool")!;
    expect(step).toMatchObject({ name: "slow_scan", success: false, error: "Interrupted: ARIA closed before this finished." });
    expect(two.events).toContainEqual({ type: "transcript", entries: [step] });

    await resumed.send("What happened?");
    await two.idle();
    // The call has its result before your next message, in one user message: the conversation is one the provider takes.
    const messages = second.provider.requests[0]!.messages;
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[2]!.parts).toEqual([
      { type: "tool_result", callId: "call-1", content: "Interrupted: ARIA closed before this finished.", isError: true },
      { type: "text", text: "What happened?" },
    ]);

    // Said once: a third start finds nothing interrupted.
    await second.runtime.stop();
    const third = await runtimeOn(store);
    const three = conductor("aria-conductor", [hang]);
    await third.runtime.openConductor(three.config);
    expect(three.events.some((e) => e.type === "warning")).toBe(false);
  });

  it("is gone from the store once deleted", async () => {
    const store = openStore();
    const { runtime, provider } = await runtimeOn(store);
    provider.script({ text: "Hi." });
    const one = conductor();
    const handle = await runtime.openConductor(one.config);
    await handle.send("Hello.");
    await one.idle();
    await runtime.deleteSession("aria-conductor");
    expect(await runtime.sessionExists("aria-conductor")).toBe(false);
    expect(store.nativeSessionEvents("aria-conductor")).toEqual([]);
    await expect(handle.send("Still there?")).rejects.toThrow("This session was deleted.");
  });

  it("goes on in memory when the store can't keep it, and says so once in the log", async () => {
    const lines: string[] = [];
    const broken: NativeSessionStore = {
      nativeSessionExists: () => false,
      nativeSessionEvents: () => [],
      appendNativeSessionEvents: () => {
        throw new Error("database or disk is full");
      },
      replaceNativeSessionEvents: () => {
        throw new Error("database or disk is full");
      },
      deleteNativeSession: () => undefined,
    };
    const { runtime, provider } = await runtimeOn(broken, (line) => lines.push(line));
    provider.script({ text: "One." }, { text: "Two." });
    const one = conductor();
    const handle = await runtime.openConductor(one.config);
    await handle.send("First.");
    await one.idle();
    await handle.send("Second.");
    await one.idle(2);
    expect((await handle.getTranscript()).map((e) => e.kind)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(lines).toEqual(["ARIA's own runtime couldn't keep its session in ARIA's store, so it won't resume after a restart: database or disk is full"]);
  });
});

describe("the Conductor on ARIA's own runtime, in the engine", () => {
  function engineOn(base: string, projects: string) {
    const copilot = new FakeRuntime();
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
    const engine = new AriaEngine({
      dataDir: path.join(base, "data"),
      runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["conductor"] }),
      projectRoots: [projects],
      worktreeRoot: path.join(base, "wt"),
      resumeSettleMs: 10,
    });
    engines.push(engine);
    return { engine, provider, copilot };
  }

  async function answered(engine: AriaEngine, text: string): Promise<void> {
    for (let i = 0; i < 500; i++) {
      if (engine.getState().timeline.some((item) => item.kind === "chat" && item.role === "assistant" && item.content === text) && engine.getState().status.state === "ready") return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`ARIA never answered "${text}".`);
  }

  it("keeps the conversation in ARIA's database, so it's resumed when ARIA starts again", async () => {
    const base = tempDir();
    const projects = path.join(base, "GitHub");
    commitFile(makeRepo(projects, "Moonrise"), "README.md", "# Moonrise\n", "Initial commit");

    const first = engineOn(base, projects);
    await first.engine.start();
    expect(first.engine.conductorSettings().model).toBe(MODEL);
    first.provider.script({ text: "Noted: Moonrise ships Friday." });
    await first.engine.sendMessage("Remember that Moonrise ships Friday.");
    await answered(first.engine, "Noted: Moonrise ships Friday.");
    expect(first.copilot.conductorOpens).toBe(0);
    await first.engine.stop();
    engines.splice(engines.indexOf(first.engine), 1);

    const second = engineOn(base, projects);
    await second.engine.start();
    second.provider.script({ text: "Friday." });
    await second.engine.sendMessage("When does Moonrise ship?");
    await answered(second.engine, "Friday.");
    // The model had the conversation from before the restart.
    expect(texts(second.provider, 0)).toContain("Remember that Moonrise ships Friday.");
    expect(texts(second.provider, 0)).toContain("Noted: Moonrise ships Friday.");
    expect(second.engine.getState().timeline.filter((item) => item.kind === "notice" && /couldn't resume/.test(item.message))).toEqual([]);
  });
});
