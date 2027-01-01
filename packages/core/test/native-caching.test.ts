/**
 * Prompt caching on ARIA's own runtime (docs/standalone-harness-plan.md, Phase 3). A request that asks for it gets a
 * cache point after the system prompt and Anthropic's automatic one after the conversation, so the next call reads its
 * prompt back instead of paying for it again. The Conductor keeps its cache for an hour, the drafter and the Timekeeper
 * for five minutes, and a call made once (a summary) has none. Then: what a write for an hour costs, and a standing
 * check that each request starts exactly as the one before it, so its cache can be read. Offline: a scripted model, and a
 * stand-in for the SDK client.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BetaMessage, BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { afterEach, describe, expect, it } from "vitest";
import { NativeRuntime, ScriptedProvider } from "../src/index.ts";
import { AnthropicProvider, answerCost, tokenCost, type AnthropicClientLike } from "../src/runtime/native/anthropic.ts";
import { CONTEXT_SUMMARY_PROMPT } from "../src/runtime/native/context.ts";
import type { ModelRequest } from "../src/runtime/native/model.ts";
import type { ConductorConfig, RuntimeEvent } from "../src/runtime/types.ts";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-native-caching-"));
  temps.push(dir);
  return dir;
}

/** An answer as the API gives one (only what the provider reads). */
function apiMessage(content: unknown[], stop = "end_turn"): BetaMessage {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1_000, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, iterations: null },
  } as unknown as BetaMessage;
}

/** A stand-in for the SDK client: it keeps each request body and plays the answers in order ("Seen." when none is left). */
function standIn(answers: BetaMessage[] = []) {
  const bodies: BetaMessageStreamParams[] = [];
  const client: AnthropicClientLike = {
    beta: {
      messages: {
        stream: (body) => {
          bodies.push(structuredClone(body));
          const next = answers.shift() ?? apiMessage([{ type: "text", text: "Seen." }]);
          return { on: () => undefined, finalMessage: async () => next };
        },
      },
    },
  };
  return { client, bodies };
}

const ask = (over: Partial<ModelRequest>): ModelRequest => ({
  model: "claude-haiku-5-5",
  system: "You are ARIA.",
  messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
  tools: [],
  ...over,
});

describe("what Anthropic gets", () => {
  it("a cache point after the system prompt, the environment after it, and the automatic one for the conversation", async () => {
    const { client, bodies } = standIn();
    const provider = new AnthropicProvider(() => client);
    await provider.answer(ask({ environment: "<environment>\nToday is Monday.\n</environment>", cache: "1h" }));
    expect(bodies[0]!.system).toEqual([
      { type: "text", text: "You are ARIA.", cache_control: { type: "ephemeral", ttl: "1h" } },
      { type: "text", text: "<environment>\nToday is Monday.\n</environment>" },
    ]);
    expect(bodies[0]!.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
    // The conversation's cache point is Anthropic's to place (the last block): ARIA marks none of it.
    expect(JSON.stringify(bodies[0]!.messages)).not.toContain("cache_control");

    await provider.answer(ask({ cache: "5m" }));
    expect(bodies[1]!.system).toEqual([{ type: "text", text: "You are ARIA.", cache_control: { type: "ephemeral", ttl: "5m" } }]);
    expect(bodies[1]!.cache_control).toEqual({ type: "ephemeral", ttl: "5m" });
  });

  it("no cache for a request that doesn't ask, and no empty system block", async () => {
    const { client, bodies } = standIn();
    const provider = new AnthropicProvider(() => client);
    await provider.answer(ask({}));
    expect(bodies[0]!.system).toBe("You are ARIA.");
    expect(bodies[0]).not.toHaveProperty("cache_control");

    await provider.answer(ask({ environment: "<environment/>" }));
    expect(bodies[1]!.system).toEqual([
      { type: "text", text: "You are ARIA." },
      { type: "text", text: "<environment/>" },
    ]);
    expect(bodies[1]).not.toHaveProperty("cache_control");

    await provider.answer(ask({ system: "", cache: "5m" }));
    expect(bodies[2]).not.toHaveProperty("system");
    expect(bodies[2]!.cache_control).toEqual({ type: "ephemeral", ttl: "5m" });
  });
});

describe("what a cache write costs", () => {
  it("twice the input price for an hour, a quarter more for five minutes, and a tenth or less to read back", () => {
    // Claude Opus 5.5: $4 per million input tokens, $0.20 to read from the cache.
    const tokens = {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 1_000_000,
      cache_creation: { ephemeral_1h_input_tokens: 600_000, ephemeral_5m_input_tokens: 400_000 },
      cache_read_input_tokens: 1_000_000,
    };
    expect(tokenCost("claude-opus-5-5", tokens)).toBeCloseTo(0.6 * 4 * 2 + 0.4 * 4 * 1.25 + 0.2);
    // Without the split (an older answer), every write is priced as five minutes'.
    expect(tokenCost("claude-opus-5-5", { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 })).toBeCloseTo(5);
  });

  it("each attempt at its own split, when the usage lists them", () => {
    const usage = {
      input_tokens: 0,
      output_tokens: 0,
      iterations: [{ type: "message", model: "claude-sonnet-5-5", input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 1_000_000, ephemeral_5m_input_tokens: 0 } }],
    } as unknown as Parameters<typeof answerCost>[2];
    // Claude Sonnet 5.5: $2 per million input tokens, twice that written for an hour.
    expect(answerCost("claude-sonnet-5-5", "claude-sonnet-5-5", usage)).toBeCloseTo(4);
  });
});

function conductorConfig(over: Partial<ConductorConfig> = {}) {
  const events: RuntimeEvent[] = [];
  const config: ConductorConfig = {
    sessionId: "aria-conductor",
    name: "ARIA",
    model: "anthropic/fake-light",
    workingDirectory: process.cwd(),
    systemPrompt: "You are ARIA.",
    tools: [],
    availableTools: [],
    disabledMcpServers: [],
    policy: { decide: () => ({ approve: true }) },
    onEvent: (event) => void events.push(event),
    ...over,
  };
  const idle = async (count: number) => {
    for (let i = 0; i < 500 && events.filter((e) => e.type === "idle").length < count; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    if (events.filter((e) => e.type === "idle").length < count) throw new Error("The turn never ended.");
  };
  return { config, idle };
}

describe("which sessions are cached, and for how long", () => {
  it("the Conductor for an hour; a summary of its conversation not at all", async () => {
    // A model whose conversation is summarized past 1,000 tokens, by the model itself (the engine gives no summarizer).
    const provider = new ScriptedProvider("anthropic", [{ id: "fake-light", name: "Fake Light", efforts: ["low"], inputUsd: 1, outputUsd: 5, compactAt: 1_000 }]);
    const runtime = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
    await runtime.start();
    const { config, idle } = conductorConfig();
    const handle = await runtime.openConductor(config);
    provider.script({ text: "Hi.", tokens: 2_000 }, { text: "We said hi." }, { text: "Still here." });
    await handle.send("Hello");
    await idle(1);
    await handle.send("Still there?");
    await idle(2);
    expect(provider.requests.map((request) => [request.system === CONTEXT_SUMMARY_PROMPT ? "summary" : "turn", request.cache])).toEqual([
      ["turn", "1h"],
      ["summary", undefined],
      ["turn", "1h"],
    ]);
  });

  it("the drafter's (and the Timekeeper's) calls for five minutes; a Utility summary not at all", async () => {
    const provider = new ScriptedProvider();
    const runtime = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
    await runtime.start();
    provider.script({ text: "No tracker found." });
    await runtime.runTrackerDrafter({
      sessionId: "helper-1",
      model: "anthropic/fake-light",
      systemPrompt: "Draft a tracker config.",
      prompt: "Draft one.",
      tools: [],
      availableTools: [],
      disabledMcpServers: [],
      mcpServers: {},
      policy: { decide: () => ({ approve: true }) },
    });
    provider.script({ text: "A quiet morning." });
    await runtime.runUtilitySummary({ sessionId: "aria-summary", model: "anthropic/fake-light", systemPrompt: "Summarize.", prompt: "Nothing much.", disabledMcpServers: [] });
    expect(provider.requests.map((request) => [request.system, request.cache])).toEqual([
      ["Draft a tracker config.", "5m"],
      ["Summarize.", undefined],
    ]);
  });
});

describe("each request starts as the one before it (what makes its cache readable)", () => {
  it("the same tools and system prompt at every call, and the conversation only added to", async () => {
    const cwd = tempDir();
    writeFileSync(path.join(cwd, "README.md"), "# Moonrise\n");
    const { client, bodies } = standIn([
      apiMessage([{ type: "tool_use", id: "toolu_1", name: "view", input: { path: "README.md" } }], "tool_use"),
      apiMessage([{ type: "text", text: "It's Moonrise's readme." }]),
      apiMessage([{ type: "text", text: "Yes." }]),
    ]);
    const runtime = new NativeRuntime({ providers: [new AnthropicProvider(() => client)], creditsPerUsd: 1 });
    await runtime.start();
    const { config, idle } = conductorConfig({ model: "anthropic/claude-haiku-5-5", workingDirectory: cwd, availableTools: ["builtin:view", "builtin:glob", "builtin:grep"] });
    const handle = await runtime.openConductor(config);
    await handle.send("What's in the readme?");
    await idle(1);
    await handle.send("Is that all?");
    await idle(2);

    expect(bodies).toHaveLength(3);
    for (const [before, after] of bodies.slice(0, -1).map((body, i) => [body, bodies[i + 1]!] as const)) {
      expect(JSON.stringify(after.tools)).toBe(JSON.stringify(before.tools));
      expect(JSON.stringify(after.system)).toBe(JSON.stringify(before.system));
      expect(after.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
      // What the call before sent comes back byte for byte: the next call's cache point is past it.
      expect(JSON.stringify(after.messages.slice(0, before.messages.length))).toBe(JSON.stringify(before.messages));
      expect(after.messages.length).toBeGreaterThan(before.messages.length);
    }
    expect(bodies[0]!.system).toEqual([
      { type: "text", text: expect.stringMatching(/^You're running in ARIA's own runtime[\s\S]*\n\nYou are ARIA\.$/), cache_control: { type: "ephemeral", ttl: "1h" } },
      { type: "text", text: expect.stringMatching(/^<environment>\n[\s\S]*<\/environment>$/) },
    ]);
  });
});
