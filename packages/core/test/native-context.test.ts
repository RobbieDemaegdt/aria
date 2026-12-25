/**
 * Phase 3 of the standalone harness plan, context: when a conversation on ARIA's own runtime fills what its model should
 * take, the next turn starts by summarizing all of it into one message (the Utility model's summary when the engine gives
 * one, else the conversation's own model's), never in the middle of a turn. The session's log is written again, shorter,
 * and resumes from the summary. Offline: a scripted model.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TranscriptEntry } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AriaEngine, NativeRuntime, RoutingRuntime, ScriptedProvider, Store } from "../src/index.ts";
import { ANTHROPIC_MODELS, AnthropicProvider, conversationTokens } from "../src/runtime/native/anthropic.ts";
import { CONTEXT_SUMMARY_PROMPT, renderConversation, SUMMARIZE_ACTIVITY, summaryMessage } from "../src/runtime/native/context.ts";
import type { ModelMessage, ModelRequest } from "../src/runtime/native/model.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { AnyAriaTool, ConductorConfig, RuntimeEvent } from "../src/runtime/types.ts";
import { commitFile, makeRepo } from "./helpers.ts";

const MODEL = "anthropic/fake-light";
/** A model whose conversation is summarized past 1,000 tokens. */
const CATALOG = [{ id: "fake-light", name: "Fake Light (native)", category: "lightweight", efforts: ["low", "high"], inputUsd: 1, outputUsd: 5, compactAt: 1_000 }];

const temps: string[] = [];
const stores: Store[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  while (stores.length) stores.pop()!.close();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function runtimeOn(store: Store = openStore()) {
  const provider = new ScriptedProvider("anthropic", CATALOG);
  const runtime = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
  runtime.useSessionStore(store);
  await runtime.start();
  return { runtime, provider, store };
}

function openStore(): Store {
  const store = new Store(":memory:");
  stores.push(store);
  return store;
}

function conductor(options: { summarize?: ConductorConfig["summarize"]; tools?: AnyAriaTool[] } = {}) {
  const events: RuntimeEvent[] = [];
  const config: ConductorConfig = {
    sessionId: "aria-conductor",
    name: "ARIA",
    model: MODEL,
    workingDirectory: process.cwd(),
    systemPrompt: "You are ARIA.",
    tools: options.tools ?? [],
    availableTools: [],
    disabledMcpServers: [],
    policy: { decide: () => ({ approve: true }) },
    ...(options.summarize ? { summarize: options.summarize } : {}),
    onEvent: (event) => void events.push(event),
  };
  let ended = 0;
  /** Sends a message and waits for its turn to end. */
  const turn = async (handle: { send(text: string): Promise<void> }, text: string) => {
    await handle.send(text);
    ended++;
    for (let i = 0; i < 500; i++) {
      if (events.filter((e) => e.type === "idle").length >= ended) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("The turn never ended.");
  };
  return { config, events, turn };
}

const notes = (entries: TranscriptEntry[]) => entries.filter((e): e is Extract<TranscriptEntry, { kind: "info" }> => e.kind === "info");
const isSummaryRequest = (request: ModelRequest) => request.system === CONTEXT_SUMMARY_PROMPT;

describe("what the summarizer reads, and what the model gets instead", () => {
  it("reads who said what, and each tool call with its result, cut", () => {
    const history: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Check Moonrise." }] },
      { role: "assistant", parts: [{ type: "text", text: "Looking." }, { type: "tool_call", call: { id: "c1", name: "list_tasks", input: { repo: "Moonrise" } } }] },
      { role: "user", parts: [{ type: "tool_result", callId: "c1", content: "x".repeat(2_500) }, { type: "text", text: "And?" }] },
      { role: "assistant", parts: [{ type: "tool_call", call: { id: "c2", name: "get_task", input: {} } }] },
      { role: "user", parts: [{ type: "tool_result", callId: "c2", content: "Not found.", isError: true }] },
    ];
    expect(renderConversation(history)).toBe(
      [
        "[User]\nCheck Moonrise.",
        "[ARIA]\nLooking.",
        '[ARIA used list_tasks]\n{"repo":"Moonrise"}',
        `[list_tasks returned]\n${"x".repeat(2_000)} … (500 more characters)`,
        "[User]\nAnd?",
        "[ARIA used get_task]\n{}",
        "[get_task failed]\nNot found.",
      ].join("\n\n"),
    );
  });

  it("gives the model the summary as one message of yours, said to be a summary", () => {
    const message = summaryMessage("  Sam ships Moonrise on Friday.  ");
    expect(message.role).toBe("user");
    expect(message.parts).toHaveLength(1);
    expect(message.parts[0]).toMatchObject({ type: "text", text: expect.stringMatching(/^<conversation_summary>\nThe conversation before this point was summarized[\s\S]*\n\nSam ships Moonrise on Friday.\n<\/conversation_summary>$/) });
  });
});

describe("when Anthropic's models are summarized", () => {
  it("well inside their window: at 150,000 tokens, and Haiku below the step where a long prompt costs more", () => {
    const at = Object.fromEntries(new AnthropicProvider().models().map((m) => [m.id, m.compactAt]));
    expect(at).toEqual({ "claude-haiku-5-5": 80_000, "claude-sonnet-5-5": 150_000, "claude-opus-5-5": 150_000, "claude-fable-5-2": 150_000 });
    expect(ANTHROPIC_MODELS.every((m) => m.contextTokens === 1_000_000)).toBe(true);
  });

  it("from the size of the last model call: its prompt, cached or not, and its answer", () => {
    const usage = { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 3_000, output_tokens: 400 };
    expect(conversationTokens(usage as never)).toBe(3_520);
    // A declined call and the fallback that answered: the fallback's is the conversation's size; a compaction's is not.
    const iterations = [
      { type: "message", input_tokens: 9_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 10 },
      { type: "fallback_message", input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 8_500, output_tokens: 300 },
      { type: "compaction", input_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 },
    ];
    expect(conversationTokens({ ...usage, iterations } as never)).toBe(9_300);
  });
});

describe("a conversation on ARIA's own runtime that fills its model's share", () => {
  it("isn't summarized below it", async () => {
    const { runtime, provider } = await runtimeOn();
    provider.script({ text: "One.", tokens: 999 }, { text: "Two.", tokens: 1_200 });
    let asked = 0;
    const c = conductor({ summarize: async () => (asked++, "Summary.") });
    const handle = await runtime.openConductor(c.config);
    await c.turn(handle, "First.");
    await c.turn(handle, "Second.");
    expect(asked).toBe(0);
    expect(provider.requests.at(-1)!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("is summarized by the engine's summarizer at the start of the next turn, and the model gets the summary and your message", async () => {
    const { runtime, provider } = await runtimeOn();
    const read: string[] = [];
    const c = conductor({ summarize: async (conversation) => (read.push(conversation), "Sam ships Moonrise on Friday.") });
    const handle = await runtime.openConductor(c.config);
    provider.script({ text: "Noted: Friday.", tokens: 1_500 }, { text: "Friday.", tokens: 300 });
    await c.turn(handle, "Moonrise ships Friday.");
    await c.turn(handle, "When does Moonrise ship?");
    expect(read).toEqual(["[User]\nMoonrise ships Friday.\n\n[ARIA]\nNoted: Friday."]);
    // The turn's request: one message of yours, the summary and then your words.
    const request = provider.requests.at(-1)!;
    expect(request.messages).toHaveLength(1);
    expect(request.messages[0]!.parts).toEqual([...summaryMessage("Sam ships Moonrise on Friday.").parts, { type: "text", text: "When does Moonrise ship?" }]);
    expect(provider.requests.some(isSummaryRequest)).toBe(false);
    // The window shows it working, and the transcript says what happened, with the summary.
    expect(c.events).toContainEqual(expect.objectContaining({ type: "tool_start", toolName: SUMMARIZE_ACTIVITY }));
    expect(c.events).toContainEqual(expect.objectContaining({ type: "tool_end", success: true }));
    const note = notes(await handle.getTranscript())[0]!;
    expect(note).toMatchObject({ level: "info", detail: "Sam ships Moonrise on Friday." });
    expect(note.text).toContain("summarized the conversation to make room (2 earlier messages");
    // The steps from before the summary stay in the transcript.
    expect((await handle.getTranscript()).map((e) => e.kind)).toEqual(["user", "assistant", "info", "user", "assistant"]);
  });

  it("is summarized by its own model when the engine gives no summary, its cost counted", async () => {
    const { runtime, provider } = await runtimeOn();
    const c = conductor({ summarize: async () => undefined });
    const handle = await runtime.openConductor(c.config);
    provider.script({ text: "Noted.", tokens: 1_500 }, { text: "Sam ships Friday.", costUsd: 0.002 }, { text: "Friday." });
    await c.turn(handle, "Moonrise ships Friday.");
    await c.turn(handle, "When?");
    const summary = provider.requests.find(isSummaryRequest)!;
    expect(summary).toMatchObject({ model: "fake-light", tools: [] });
    expect(summary.messages).toEqual([{ role: "user", parts: [{ type: "text", text: "[User]\nMoonrise ships Friday.\n\n[ARIA]\nNoted." }] }]);
    expect(JSON.stringify(provider.requests.at(-1)!.messages)).toContain("Sam ships Friday.");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(c.events).toContainEqual({ type: "usage", nanoAiu: 2_000_000 });
  });

  it("is never summarized in the middle of a turn, between a tool call and its result", async () => {
    const { runtime, provider } = await runtimeOn();
    const tool: AnyAriaTool = { name: "list_tasks", description: "Lists tasks.", parameters: z.object({}), readOnly: true, handler: () => ({ tasks: [] }) };
    let asked = 0;
    const c = conductor({ tools: [tool], summarize: async () => (asked++, "Summary.") });
    const handle = await runtime.openConductor(c.config);
    provider.script({ toolCalls: [{ name: "list_tasks", input: {} }], tokens: 5_000 }, { text: "No tasks.", tokens: 5_100 });
    await c.turn(handle, "Any tasks?");
    expect(asked).toBe(0);
    expect(provider.requests[1]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("goes on whole when no summary comes, and the transcript says why", async () => {
    const { runtime, provider } = await runtimeOn();
    const c = conductor();
    const handle = await runtime.openConductor(c.config);
    provider.script({ text: "Noted.", tokens: 1_500 }, { error: "Anthropic's rate limit was reached. Try again in a minute." }, { text: "Friday." });
    await c.turn(handle, "Moonrise ships Friday.");
    await c.turn(handle, "When?");
    expect(provider.requests.at(-1)!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(notes(await handle.getTranscript())).toEqual([
      expect.objectContaining({ level: "warning", text: "ARIA couldn't summarize the conversation to make room (Anthropic's rate limit was reached. Try again in a minute.), so the model still gets all of it." }),
    ]);
    expect(c.events).toContainEqual(expect.objectContaining({ type: "tool_end", success: false }));
  });

  it("stays as it was when the turn is stopped during the summary", async () => {
    const { runtime, provider } = await runtimeOn();
    let release!: () => void;
    const c = conductor({ summarize: (_conversation, signal) => new Promise((resolve) => (release = () => resolve(undefined), signal.addEventListener("abort", () => resolve(undefined)))) });
    const handle = await runtime.openConductor(c.config);
    provider.script({ text: "Noted.", tokens: 1_500 });
    await c.turn(handle, "Moonrise ships Friday.");
    const second = c.turn(handle, "When?");
    for (let i = 0; i < 100 && !release; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    await handle.abort();
    await second;
    expect(provider.requests).toHaveLength(1);
    expect(notes(await handle.getTranscript())).toEqual([]);
  });

  it("is kept shorter, and a restart resumes from the summary with every step still in the transcript", async () => {
    const store = openStore();
    const first = await runtimeOn(store);
    const c = conductor({ summarize: async () => "Sam ships Moonrise on Friday." });
    const handle = await first.runtime.openConductor(c.config);
    first.provider.script({ text: "Noted.", tokens: 1_500 }, { text: "Friday.", tokens: 200 });
    await c.turn(handle, "Moonrise ships Friday.");
    const before = store.nativeSessionEvents("aria-conductor").length;
    await c.turn(handle, "When?");
    const transcript = await handle.getTranscript();
    // The two messages before the summary aren't kept: the log holds the steps and the conversation as it is now.
    const kept = store.nativeSessionEvents("aria-conductor") as Array<{ type: string }>;
    expect(kept.filter((e) => e.type === "message" || e.type === "parts")).toHaveLength(2);
    expect(kept.some((e) => e.type === "history")).toBe(true);
    expect(before).toBeGreaterThan(0);
    await first.runtime.stop();

    const second = await runtimeOn(store);
    second.provider.script({ text: "Still Friday." });
    const again = conductor();
    const resumed = await second.runtime.openConductor(again.config);
    expect(await resumed.getTranscript()).toEqual(transcript);
    await again.turn(resumed, "Sure?");
    const messages = second.provider.requests[0]!.messages;
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[0]!.parts[0]).toEqual(summaryMessage("Sam ships Moonrise on Friday.").parts[0]);
    // It knew its size before the restart: 200 tokens after the last answer, so no summary now.
    expect(second.provider.requests.some(isSummaryRequest)).toBe(false);
  });
});

describe("the Conductor's conversation in the engine", () => {
  async function engineWith(utility: boolean) {
    const base = mkdtempSync(path.join(os.tmpdir(), "aria-native-context-"));
    temps.push(base);
    const projects = path.join(base, "GitHub");
    commitFile(makeRepo(projects, "Moonrise"), "README.md", "# Moonrise\n", "Initial commit");
    const copilot = new FakeRuntime();
    const provider = new ScriptedProvider("anthropic", CATALOG);
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10 });
    const engine = new AriaEngine({
      dataDir: path.join(base, "data"),
      runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["conductor"] }),
      projectRoots: [projects],
      worktreeRoot: path.join(base, "wt"),
      resumeSettleMs: 10,
    });
    engines.push(engine);
    await engine.start();
    if (utility) engine.setUtilitySettings({ enabled: true });
    return { engine, copilot, provider };
  }

  async function answered(engine: AriaEngine, text: string): Promise<void> {
    for (let i = 0; i < 500; i++) {
      if (engine.getState().timeline.some((item) => item.kind === "chat" && item.role === "assistant" && item.content === text) && engine.getState().status.state === "ready") return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`ARIA never answered "${text}".`);
  }

  it("is summarized by the Utility model when Utility summaries are on, its cost in the daily budget", async () => {
    const { engine, copilot, provider } = await engineWith(true);
    const utility = engine.utilitySettings().model!;
    copilot.utilityHandler = async (request) => ({ ok: true, text: `Summary by ${request.model}: Moonrise ships Friday.` });
    provider.script({ text: "Noted.", tokens: 1_500 }, { text: "Friday." });
    await engine.sendMessage("Moonrise ships Friday.");
    await answered(engine, "Noted.");
    await engine.sendMessage("When does Moonrise ship?");
    await answered(engine, "Friday.");
    expect(copilot.utilityCalls).toHaveLength(1);
    expect(copilot.utilityCalls[0]!.model).toBe(utility);
    expect(copilot.utilityCalls[0]!.prompt).toContain("Moonrise ships Friday.");
    expect(JSON.stringify(provider.requests.at(-1)!.messages)).toContain(`Summary by ${utility}: Moonrise ships Friday.`);
    expect(provider.requests.some(isSummaryRequest)).toBe(false);
  });

  it("is summarized by its own model when Utility summaries are off", async () => {
    const { engine, copilot, provider } = await engineWith(false);
    provider.script({ text: "Noted.", tokens: 1_500 }, { text: "Moonrise ships Friday." }, { text: "Friday." });
    await engine.sendMessage("Moonrise ships Friday.");
    await answered(engine, "Noted.");
    await engine.sendMessage("When does Moonrise ship?");
    await answered(engine, "Friday.");
    expect(copilot.utilityCalls).toHaveLength(0);
    expect(provider.requests.filter(isSummaryRequest)).toHaveLength(1);
  });
});
