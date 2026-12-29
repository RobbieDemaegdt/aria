/**
 * ARIA's own runtime (docs/standalone-harness-plan.md, Phase 1): the Anthropic client on a stand-in for the SDK, the
 * price table and the AI-credit rate, the loop's edge cases, and the Utility summary with its cost. Offline: the
 * stand-in and the scripted model never reach a network.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { TranscriptEntry } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AnthropicProvider, answerCost, tokenCost, type AnthropicClientLike } from "../src/runtime/native/anthropic.ts";
import { creditsPerUsd, parseCreditsPerUsd, usdToNano } from "../src/runtime/native/credits.ts";
import { runTurn, type TurnOptions } from "../src/runtime/native/loop.ts";
import type { ModelMessage } from "../src/runtime/native/model.ts";
import { NativeRuntime } from "../src/runtime/native/runtime.ts";
import { ScriptedProvider } from "../src/runtime/native/scripted.ts";
import { toolSpec } from "../src/runtime/native/tools.ts";
import type { AnyAriaTool, PermissionAsk, RuntimeEvent, RuntimeModel } from "../src/runtime/types.ts";

/** An answer as the API gives one (only what the provider reads). */
function apiMessage(fields: { content: unknown[]; model?: string; stop_reason?: string; usage?: Record<string, unknown> }): BetaMessage {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: fields.model ?? "claude-haiku-5-5",
    content: fields.content,
    stop_reason: fields.stop_reason ?? "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1_000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, iterations: null, ...fields.usage },
  } as unknown as BetaMessage;
}

/** A stand-in for the SDK client: it keeps each request body and plays the answers in order. */
function standIn(answers: Array<BetaMessage | Error>) {
  const bodies: BetaMessageStreamParams[] = [];
  const client: AnthropicClientLike = {
    beta: {
      messages: {
        stream: (body) => {
          bodies.push(structuredClone(body));
          const next = answers.shift();
          let onText: ((delta: string) => void) | undefined;
          return {
            on: (_event, listener) => {
              onText = listener;
              return undefined;
            },
            finalMessage: async () => {
              if (!next) throw new Error("stand-in: no answer left");
              if (next instanceof Error) throw next;
              for (const block of next.content) if (block.type === "text") onText?.(block.text);
              return next;
            },
          };
        },
      },
    },
  };
  return { client, bodies };
}

const notes = () => {
  const added: string[] = [];
  const tools: AnyAriaTool[] = [
    { name: "list_notes", description: "Lists the notes.", parameters: z.object({}), readOnly: true, handler: () => ({ notes: added }) },
    {
      name: "add_note",
      description: "Adds a note.",
      parameters: z.object({ text: z.string().min(1) }),
      readOnly: false,
      handler: (args: { text: string }) => {
        if (args.text === "boom") throw new Error("The notes file is locked.");
        added.push(args.text);
        return { added: args.text };
      },
    },
  ];
  return { added, tools };
};

/** A turn's options on a scripted model, and what it reported. */
function turn(provider: ScriptedProvider, over: Partial<TurnOptions> = {}) {
  const events: RuntimeEvent[] = [];
  const entries: TranscriptEntry[] = [];
  const asks: PermissionAsk[] = [];
  const costs: number[] = [];
  let n = 0;
  const options: TurnOptions = {
    provider,
    model: "fake-light",
    system: "You are ARIA.",
    history: [],
    tools: [],
    policy: {
      decide: (ask) => {
        asks.push(ask);
        return { approve: true };
      },
    },
    newId: (prefix) => `${prefix}-${++n}`,
    emit: (event) => void events.push(event),
    record: (entry) => void entries.push(entry),
    onCost: (usd) => void costs.push(usd),
    ...over,
  };
  return { options, events, entries, asks, costs };
}

describe("the Anthropic client", () => {
  it("asks for the model by its own id, streams, and offers each tool with its input streamed as it's written", async () => {
    const { client, bodies } = standIn([apiMessage({ content: [{ type: "text", text: "Two reviews wait." }] })]);
    const provider = new AnthropicProvider(() => client);
    const deltas: string[] = [];
    const answer = await provider.answer({
      model: "claude-haiku-5-5",
      effort: "low",
      system: "Summarize.",
      messages: [{ role: "user", parts: [{ type: "text", text: "2 review requests." }] }],
      tools: [toolSpec(notes().tools[1]!)],
      onText: (delta) => deltas.push(delta),
    });
    expect(answer).toMatchObject({ text: "Two reviews wait.", stop: "end", model: "claude-haiku-5-5", toolCalls: [] });
    expect(deltas.join("")).toBe("Two reviews wait.");
    const body = bodies[0]!;
    expect(body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 64_000, system: "Summarize.", output_config: { effort: "low" } });
    // Thinking stays adaptive (the model's default); earlier thinking that no longer checks out is dropped, not refused.
    expect(body).toMatchObject({ thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } }, betas: ["thinking-binding-controls-2026-08-01"] });
    // Haiku has no server-side fallback, so none is asked for.
    expect(body).not.toHaveProperty("fallbacks");
    expect(body.tools).toEqual([
      { name: "add_note", description: "Adds a note.", input_schema: expect.objectContaining({ type: "object", properties: { text: expect.objectContaining({ type: "string" }) }, required: ["text"] }), eager_input_streaming: true },
    ]);
  });

  it("asks for the server-side fallback on a model that has one", async () => {
    const { client, bodies } = standIn([apiMessage({ model: "claude-sonnet-5-5", content: [{ type: "text", text: "Done." }] })]);
    await new AnthropicProvider(() => client).answer({ model: "claude-sonnet-5-5", system: "", messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }], tools: [] });
    expect(bodies[0]).toMatchObject({ fallbacks: "default", betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"] });
  });

  it("returns tool calls, and sends its answer back exactly as it came, thinking included", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-1" };
    const toolUse = { type: "tool_use", id: "toolu_1", name: "list_notes", input: {} };
    const { client, bodies } = standIn([
      apiMessage({ content: [thinking, toolUse], stop_reason: "tool_use" }),
      apiMessage({ content: [{ type: "text", text: "No notes." }] }),
    ]);
    const provider = new AnthropicProvider(() => client);
    const first = await provider.answer({ model: "claude-haiku-5-5", system: "", messages: [{ role: "user", parts: [{ type: "text", text: "Notes?" }] }], tools: [] });
    expect(first).toMatchObject({ stop: "tool_calls", toolCalls: [{ id: "toolu_1", name: "list_notes", input: {} }] });
    const history: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Notes?" }] },
      first.message,
      { role: "user", parts: [{ type: "tool_result", callId: "toolu_1", content: "[]" }] },
    ];
    await provider.answer({ model: "claude-haiku-5-5", system: "", messages: history, tools: [] });
    expect(bodies[1]!.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Notes?" }] },
      { role: "assistant", content: [thinking, toolUse] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "[]" }] },
    ]);
  });

  it("says in words why a request failed, and asks again when a tool's streamed input couldn't be parsed", async () => {
    const auth = new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, "invalid x-api-key", new Headers());
    const { client } = standIn([auth]);
    await expect(new AnthropicProvider(() => client).answer({ model: "claude-haiku-5-5", system: "", messages: [], tools: [] })).rejects.toThrow(/ANTHROPIC_API_KEY.*ant auth login/);

    const unparsed = new Anthropic.AnthropicError("Unable to parse tool parameter JSON from model. JSON: {\"text\": \"a");
    const retried = standIn([unparsed, apiMessage({ content: [{ type: "text", text: "Fine." }] })]);
    const answer = await new AnthropicProvider(() => retried.client).answer({ model: "claude-haiku-5-5", system: "", messages: [], tools: [] });
    expect(answer.text).toBe("Fine.");
    expect(retried.bodies).toHaveLength(2);
  });
});

describe("the Anthropic API key saved in Customize (ARIA Preview, D96)", () => {
  const ask = (provider: AnthropicProvider) => provider.answer({ model: "claude-haiku-5-5", system: "", messages: [], tools: [] });
  const refused = () => new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, "invalid x-api-key", new Headers());

  it("signs in with the saved key, takes a new client when it changes, and lets the client find its own with none", async () => {
    const made: Array<string | undefined> = [];
    const { client } = standIn(Array.from({ length: 4 }, () => apiMessage({ content: [{ type: "text", text: "Hi." }] })));
    let saved: string | undefined = "sk-ant-first";
    const provider = new AnthropicProvider((apiKey) => {
      made.push(apiKey);
      return client;
    }, () => saved);
    await ask(provider);
    await ask(provider);
    expect(made).toEqual(["sk-ant-first"]);
    saved = "sk-ant-second";
    await ask(provider);
    saved = undefined;
    await ask(provider);
    expect(made).toEqual(["sk-ant-first", "sk-ant-second", undefined]);
  });

  it("says which credentials Anthropic refused, and where to save a key in a build that has the field", async () => {
    await expect(ask(new AnthropicProvider(() => standIn([refused()]).client, () => "sk-ant-bad"))).rejects.toThrow(
      "Anthropic didn't accept the key saved for ARIA's own runtime. Check it in Customize › Models & budget.",
    );
    await expect(ask(new AnthropicProvider(() => standIn([refused()]).client, () => undefined))).rejects.toThrow(
      "Anthropic didn't accept ARIA's credentials. Save a key under ARIA's own runtime in Customize › Models & budget, set ANTHROPIC_API_KEY, or sign in with `ant auth login`.",
    );
    // Stable ARIA has no field to point at.
    await expect(ask(new AnthropicProvider(() => standIn([refused()]).client))).rejects.toThrow(
      "Anthropic didn't accept ARIA's credentials. Set ANTHROPIC_API_KEY, or sign in with `ant auth login`.",
    );
    // A keychain that can't be read says so itself, and nothing is sent.
    const unread = standIn([]);
    const locked = new AnthropicProvider(() => unread.client, () => {
      throw new Error("OS keychain encryption (safeStorage) isn't available to read the Anthropic API key.");
    });
    await expect(ask(locked)).rejects.toThrow("OS keychain encryption (safeStorage) isn't available to read the Anthropic API key.");
    expect(unread.bodies).toHaveLength(0);
  });

  it("goes to Anthropic in the SDK's own client, the saved key winning over ANTHROPIC_API_KEY", async () => {
    // A stand-in for Anthropic's API on this PC, refusing every key: the SDK sends what it would send to Anthropic.
    const keys: Array<string | undefined> = [];
    const server = http.createServer((req, res) => {
      keys.push(req.headers.authorization);
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const before = { key: process.env.ANTHROPIC_API_KEY, url: process.env.ANTHROPIC_BASE_URL, token: process.env.ANTHROPIC_AUTH_TOKEN };
    try {
      process.env.ANTHROPIC_API_KEY = "sk-ant-from-environment";
      process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      delete process.env.ANTHROPIC_AUTH_TOKEN;
      let saved: string | undefined = "sk-ant-saved";
      const provider = new AnthropicProvider(undefined, () => saved);
      await expect(ask(provider)).rejects.toThrow("Anthropic didn't accept the key saved for ARIA's own runtime.");
      saved = undefined;
      await expect(ask(provider)).rejects.toThrow("Anthropic didn't accept ARIA's credentials.");
      expect(keys).toEqual(["Bearer sk-ant-saved", "Bearer sk-ant-from-environment"]);
    } finally {
      for (const [name, value] of [["ANTHROPIC_API_KEY", before.key], ["ANTHROPIC_BASE_URL", before.url], ["ANTHROPIC_AUTH_TOKEN", before.token]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("what a model call costs", () => {
  it("prices tokens from ARIA's table, a long Haiku prompt at its higher price, cache reads and writes included", () => {
    expect(tokenCost("claude-sonnet-5-5", { input_tokens: 1_000_000, output_tokens: 100_000 })).toBeCloseTo(2 + 1);
    expect(tokenCost("claude-haiku-5-5", { input_tokens: 50_000, output_tokens: 1_000 })).toBeCloseTo(0.005 + 0.0005);
    expect(tokenCost("claude-haiku-5-5", { input_tokens: 150_000, output_tokens: 1_000 })).toBeCloseTo(0.075 + 0.0025);
    expect(tokenCost("claude-opus-5-5", { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000 })).toBeCloseTo(5 + 0.2);
    expect(tokenCost("claude-unknown", { input_tokens: 1_000_000, output_tokens: 0 })).toBe(0);
  });

  it("bills each attempt at its own model when the requested one declined and another answered", () => {
    const usage = {
      input_tokens: 1_000_000,
      output_tokens: 0,
      iterations: [
        { type: "message", model: null, input_tokens: 1_000_000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        { type: "fallback_message", model: "claude-opus-5-5", input_tokens: 1_000_000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      ],
    } as unknown as BetaMessage["usage"];
    expect(answerCost("claude-sonnet-5-5", "claude-opus-5-5", usage)).toBeCloseTo(2 + 4);
  });
});

describe("the AI-credit rate (D92)", () => {
  const copilot: RuntimeModel[] = [
    { id: "claude-haiku-5.5", name: "Claude Haiku 5.5", inputPrice: 10, outputPrice: 50, efforts: [], enabled: true },
    { id: "claude-sonnet-5.5", name: "Claude Sonnet 5.5", inputPrice: 220, outputPrice: 1100, efforts: [], enabled: true },
    { id: "claude-opus-5.5", name: "Claude Opus 5.5", inputPrice: 400, outputPrice: 2000, efforts: [], enabled: true },
  ];
  const anthropic = new AnthropicProvider(() => standIn([]).client).models();

  it("comes from the models both runtimes price, the middle one when several match", () => {
    // Haiku 60/0.6 = 100, Sonnet 1320/12 = 110, Opus 2400/24 = 100.
    expect(creditsPerUsd(copilot, anthropic)).toBeCloseTo(100);
    expect(creditsPerUsd(copilot.slice(0, 2), anthropic)).toBeCloseTo(105);
    expect(creditsPerUsd([], anthropic)).toBeUndefined();
  });

  it("can be set by hand, and turns dollars into nano AI credits", () => {
    expect(parseCreditsPerUsd("100")).toBe(100);
    expect(parseCreditsPerUsd("-1")).toBeUndefined();
    expect(parseCreditsPerUsd("lots")).toBeUndefined();
    expect(parseCreditsPerUsd(undefined)).toBeUndefined();
    expect(usdToNano(0.05, 100)).toBe(5e9);
    expect(usdToNano(0.05, undefined)).toBe(0);
  });
});

describe("the loop", () => {
  it("doesn't run a tool whose input doesn't fit its schema, and tells the model why", async () => {
    const provider = new ScriptedProvider();
    provider.script({ toolCalls: [{ name: "add_note", input: { text: "" } }] }, { text: "That note was empty." });
    const { added, tools } = notes();
    const { options, events } = turn(provider, { tools });
    expect(await runTurn("Add a note.", options)).toMatchObject({ ok: true, text: "That note was empty." });
    expect(added).toEqual([]);
    expect(events.filter((e) => e.type === "tool_end")).toEqual([expect.objectContaining({ success: false })]);
    const result = provider.requests[1]!.messages.at(-1)!.parts[0];
    expect(result).toMatchObject({ type: "tool_result", isError: true, content: expect.stringContaining("INVALID_JSON") });
  });

  it("gives a tool's error to the model, and the turn goes on", async () => {
    const provider = new ScriptedProvider();
    provider.script({ toolCalls: [{ name: "add_note", input: { text: "boom" } }, { name: "list_notes", input: {} }] }, { text: "The notes are locked." });
    const { tools } = notes();
    const { options, entries, asks } = turn(provider, { tools });
    expect(await runTurn("Add boom.", options)).toMatchObject({ ok: true });
    expect(asks).toEqual([{ kind: "custom-tool", tool: "add_note" }]);
    const steps = entries.filter((e) => e.kind === "tool" && e.success !== undefined);
    expect(steps).toEqual([expect.objectContaining({ name: "add_note", success: false, error: "The notes file is locked." }), expect.objectContaining({ name: "list_notes", success: true })]);
    expect(entries).toContainEqual(expect.objectContaining({ kind: "permission", detail: "Use add_note", approved: true }));
  });

  it("runs no tool from an answer that was declined or cut off, and keeps the history one the provider accepts", async () => {
    const provider = new ScriptedProvider();
    provider.script({ toolCalls: [{ name: "add_note", input: { text: "Call Ann" } }], stop: "refusal" }, { text: "Hello again." });
    const { added, tools } = notes();
    const { options, events } = turn(provider, { tools });
    expect(await runTurn("Add a note.", options)).toEqual({ ok: false, error: "The model declined to answer." });
    expect(added).toEqual([]);
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["turn_start", "error", "idle"]));
    // The next message joins the unanswered call's result in one user message.
    await runTurn("Hello?", options);
    const last = provider.requests[1]!.messages.at(-1)!;
    expect(last.role).toBe("user");
    expect(last.parts.map((p) => p.type)).toEqual(["tool_result", "text"]);
  });

  it("stops after its limit on model calls, and when it's aborted or out of time", async () => {
    const looping = new ScriptedProvider();
    looping.script(...Array.from({ length: 5 }, () => ({ toolCalls: [{ name: "list_notes", input: {} }] })));
    const { tools } = notes();
    expect(await runTurn("Loop.", turn(looping, { tools, maxModelCalls: 3 }).options)).toEqual({ ok: false, error: "The turn stopped after 3 model calls." });

    const aborted = new AbortController();
    aborted.abort();
    const stopped = turn(new ScriptedProvider(), { signal: aborted.signal });
    expect(await runTurn("Hi", stopped.options)).toEqual({ ok: false, error: "Cancelled.", cancelled: true });
    expect(stopped.events.at(-1)).toEqual({ type: "idle" });

    const slow = new ScriptedProvider();
    slow.answer = (request) =>
      new Promise((_resolve, reject) => request.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
    expect(await runTurn("Hi", turn(slow, { timeoutMs: 20 }).options)).toEqual({ ok: false, error: "The model didn't finish in time.", timedOut: true });
  });

  it("says when another model answered than the one asked", async () => {
    const provider = new ScriptedProvider();
    provider.script({ text: "Here.", model: "fake-strong" });
    const { options, events } = turn(provider);
    expect(await runTurn("Hi", options)).toEqual({ ok: true, text: "Here.", model: "anthropic/fake-strong" });
    expect(events).toContainEqual(expect.objectContaining({ type: "warning", warningType: "fallback" }));
    expect(events).toContainEqual(expect.objectContaining({ type: "message", model: "anthropic/fake-strong" }));
  });
});

describe("NativeRuntime", () => {
  const copilotModels = async (): Promise<RuntimeModel[]> => [{ id: "fake-light", name: "Fake Light", inputPrice: 10, outputPrice: 50, efforts: [], enabled: true }];

  it("lists its providers' models with their prices in AI credits at the rate from Copilot's prices", async () => {
    const runtime = new NativeRuntime({ providers: [new ScriptedProvider()], copilotModels });
    expect(await runtime.listModels()).toEqual([
      { id: "anthropic/fake-light", name: "Fake Light (native)", category: "lightweight", inputPrice: 10, outputPrice: 50, efforts: ["low", "high"], enabled: true },
    ]);
  });

  it("writes a summary and counts what it cost, in no session of its own", async () => {
    const provider = new ScriptedProvider();
    provider.script({ text: " A quiet morning. ", costUsd: 0.05 });
    const runtime = new NativeRuntime({ providers: [provider], copilotModels });
    const usage: number[] = [];
    const result = await runtime.runUtilitySummary({
      sessionId: "aria-summary",
      model: "anthropic/fake-light",
      reasoningEffort: "low",
      systemPrompt: "Summarize.",
      prompt: "Nothing much.",
      disabledMcpServers: [],
      onUsage: (nano) => usage.push(nano),
    });
    expect(result).toEqual({ ok: true, text: "A quiet morning." });
    // $0.05 at 10 AI credits per dollar.
    expect(usage).toEqual([0.5e9]);
    expect(provider.requests[0]).toMatchObject({ model: "fake-light", effort: "low", system: "Summarize.", tools: [] });
    expect(await runtime.sessionExists("aria-summary")).toBe(false);
  });

  it("says so once when it has no rate to count costs at, and refuses a model it doesn't run", async () => {
    const provider = new ScriptedProvider();
    provider.script({ text: "One.", costUsd: 0.01 }, { text: "Two.", costUsd: 0.01 });
    const lines: string[] = [];
    const runtime = new NativeRuntime({ providers: [provider], log: (line) => lines.push(line) });
    const usage: number[] = [];
    const request = { sessionId: "s", model: "anthropic/fake-light", systemPrompt: "", prompt: "", disabledMcpServers: [], onUsage: (nano: number) => usage.push(nano) };
    await runtime.runUtilitySummary(request);
    await runtime.runUtilitySummary(request);
    expect(usage).toEqual([]);
    expect(lines).toEqual([expect.stringContaining("no AI-credit rate")]);
    expect(await runtime.runUtilitySummary({ ...request, model: "anthropic/claude-nope" })).toEqual({ ok: false, error: expect.stringContaining("isn't one of the models") });
    expect(await runtime.runUtilitySummary({ ...request, model: "anthropic/fake-light" })).toEqual({ ok: false, error: "The utility model returned an empty summary." });
  });

  it("counts at a rate set while it runs from its next cost on, and a rate fixed by hand wins over it (D96)", async () => {
    const provider = new ScriptedProvider();
    provider.script({ text: "One.", costUsd: 0.05 }, { text: "Two.", costUsd: 0.05 }, { text: "Three.", costUsd: 0.05 });
    const runtime = new NativeRuntime({ providers: [provider], copilotModels });
    const usage: number[] = [];
    const request = { sessionId: "s", model: "anthropic/fake-light", systemPrompt: "", prompt: "", disabledMcpServers: [], onUsage: (nano: number) => usage.push(nano) };
    expect(await runtime.creditRate()).toEqual({ perUsd: 10, source: "copilot", copilot: 10 });
    await runtime.runUtilitySummary(request);

    runtime.setCreditsPerUsd(40);
    expect(await runtime.creditRate()).toEqual({ perUsd: 40, source: "setting", copilot: 10 });
    // Its models' prices follow: $1 and $5 per million tokens.
    expect(await runtime.listModels()).toEqual([expect.objectContaining({ id: "anthropic/fake-light", inputPrice: 40, outputPrice: 200 })]);
    await runtime.runUtilitySummary(request);

    runtime.setCreditsPerUsd(undefined);
    expect(await runtime.creditRate()).toEqual({ perUsd: 10, source: "copilot", copilot: 10 });
    await runtime.runUtilitySummary(request);
    // $0.05 at 10 AI credits per dollar, then at 40, then at 10 again.
    expect(usage).toEqual([0.5e9, 2e9, 0.5e9]);
    expect(() => runtime.setCreditsPerUsd(0)).toThrow("0 isn't an AI-credit rate");
    expect(() => runtime.setCreditsPerUsd(Number.POSITIVE_INFINITY)).toThrow("isn't an AI-credit rate");

    // ARIA_NATIVE_CREDITS_PER_USD, in a development build.
    const fixed = new NativeRuntime({ providers: [new ScriptedProvider()], copilotModels, creditsPerUsd: 7 });
    fixed.setCreditsPerUsd(40);
    expect(await fixed.creditRate()).toEqual({ perUsd: 7, source: "environment", copilot: 10 });
    // No rate at all: neither set nor from Copilot's prices.
    expect(await new NativeRuntime({ providers: [new ScriptedProvider()] }).creditRate()).toEqual({});
  });
});
