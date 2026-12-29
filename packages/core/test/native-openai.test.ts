/**
 * OpenAI's models on ARIA's own runtime (D92, docs/standalone-harness-plan.md): the client on a stand-in for the SDK,
 * what the Responses API gets (stateless, the system prompt first, the cache), an answer sent back as it came, the
 * price table, the key, and the SDK's own client against a stand-in for OpenAI's API on this PC. Offline.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import OpenAI from "openai";
import type { Response, ResponseCreateParamsStreaming, ResponseStreamEvent } from "openai/resources/responses/responses";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { creditsPerUsd } from "../src/runtime/native/credits.ts";
import type { ModelMessage, ModelRequest } from "../src/runtime/native/model.ts";
import { OpenAIProvider, openaiCost, openaiError, type OpenAIClientLike } from "../src/runtime/native/openai.ts";
import { NativeRuntime } from "../src/runtime/native/runtime.ts";
import { toolSpec } from "../src/runtime/native/tools.ts";
import { sameModelOn } from "../src/runtime/routing.ts";
import type { AnyAriaTool, RuntimeModel } from "../src/runtime/types.ts";

/** A response as the API ends a stream with one (only what the provider reads). */
function apiResponse(fields: { output: unknown[]; model?: string; status?: string; incomplete?: string; usage?: Record<string, unknown> }): Response {
  return {
    id: "resp_1",
    object: "response",
    model: fields.model ?? "gpt-6-luna-2026-09-01",
    status: fields.status ?? "completed",
    incomplete_details: fields.incomplete ? { reason: fields.incomplete } : null,
    output: fields.output,
    usage: { input_tokens: 1_000, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 200, output_tokens_details: { reasoning_tokens: 50 }, total_tokens: 1_200, ...fields.usage },
  } as unknown as Response;
}

const said = (text: string) => ({ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] });

/** The events a stream of this response carries: its text in two pieces, then how it ended. */
function eventsOf(response: Response): ResponseStreamEvent[] {
  const text = response.output.flatMap((item) => (item.type === "message" ? item.content.flatMap((part) => (part.type === "output_text" ? [part.text] : [])) : [])).join("");
  const pieces = text ? [text.slice(0, Math.ceil(text.length / 2)), text.slice(Math.ceil(text.length / 2))].filter(Boolean) : [];
  const end = response.status === "incomplete" ? "response.incomplete" : "response.completed";
  return [
    ...pieces.map((delta) => ({ type: "response.output_text.delta", delta }) as unknown as ResponseStreamEvent),
    { type: end, response } as unknown as ResponseStreamEvent,
  ];
}

/** A stand-in for the SDK client: it keeps each request body and streams the answers in order. */
function standIn(answers: Array<Response | Error | ResponseStreamEvent[]>) {
  const bodies: ResponseCreateParamsStreaming[] = [];
  const client: OpenAIClientLike = {
    responses: {
      create: async (body) => {
        bodies.push(structuredClone(body));
        const next = answers.shift();
        if (!next) throw new Error("stand-in: no answer left");
        if (next instanceof Error) throw next;
        const events = Array.isArray(next) ? next : eventsOf(next);
        return (async function* () {
          yield* events;
        })();
      },
    },
  };
  return { client, bodies };
}

const addNote: AnyAriaTool = {
  name: "add_note",
  description: "Adds a note.",
  parameters: z.object({ text: z.string().min(1), pinned: z.boolean().optional() }),
  readOnly: false,
  handler: () => ({}),
};

const ask = (provider: OpenAIProvider, over: Partial<ModelRequest> = {}) =>
  provider.answer({ model: "gpt-6-luna", system: "You are ARIA.", messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }], tools: [], ...over });

describe("the OpenAI client", () => {
  it("asks statelessly for the model by its own id, the system prompt first, streams, and offers each tool as it is", async () => {
    const { client, bodies } = standIn([apiResponse({ output: [said("Two reviews wait.")] })]);
    const deltas: string[] = [];
    const answer = await ask(new OpenAIProvider(() => client), {
      effort: "low",
      system: "Summarize.",
      messages: [{ role: "user", parts: [{ type: "text", text: "2 review requests." }] }],
      tools: [toolSpec(addNote)],
      onText: (delta) => deltas.push(delta),
    });
    // The snapshot that served it is still the model asked for: no warning that another model answered.
    expect(answer).toMatchObject({ text: "Two reviews wait.", stop: "end", model: "gpt-6-luna", toolCalls: [] });
    expect(deltas).toEqual(["Two revie", "ws wait."]);
    const body = bodies[0]!;
    expect(body).toMatchObject({ model: "gpt-6-luna", stream: true, store: false, include: ["reasoning.encrypted_content"], max_output_tokens: 64_000, reasoning: { effort: "low" } });
    expect(body).not.toHaveProperty("instructions");
    expect(body.input).toEqual([
      { role: "developer", content: [{ type: "input_text", text: "Summarize." }] },
      { role: "user", content: [{ type: "input_text", text: "2 review requests." }] },
    ]);
    // Not cached: explicit breakpoints only, and none, so OpenAI writes nothing to its cache.
    expect(body.prompt_cache_options).toEqual({ mode: "explicit" });
    expect(body.tools).toEqual([
      {
        type: "function",
        name: "add_note",
        description: "Adds a note.",
        parameters: expect.objectContaining({ type: "object", properties: expect.objectContaining({ text: expect.objectContaining({ type: "string" }) }), required: ["text"] }),
        strict: false,
      },
    ]);
  });

  it("caches when asked: a breakpoint after the system prompt, the environment after it, kept 30 minutes or 12 hours", async () => {
    const { client, bodies } = standIn([apiResponse({ output: [said("A.")] }), apiResponse({ output: [said("B.")] })]);
    const provider = new OpenAIProvider(() => client);
    await ask(provider, { cache: "5m", environment: "Today is Monday, 7 December 2026." });
    await ask(provider, { cache: "1h" });
    expect(bodies[0]!.input).toEqual([
      { role: "developer", content: [{ type: "input_text", text: "You are ARIA.", prompt_cache_breakpoint: { mode: "explicit" } }] },
      { role: "developer", content: "Today is Monday, 7 December 2026." },
      { role: "user", content: [{ type: "input_text", text: "Hi" }] },
    ]);
    expect(bodies[0]!.prompt_cache_options).toEqual({ ttl: "30m" });
    expect(bodies[1]!.prompt_cache_options).toEqual({ ttl: "12h" });
  });

  it("returns tool calls, and sends its answer back exactly as it came, its encrypted reasoning included", async () => {
    const reasoning = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "gAAAA-sealed" };
    const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "add_note", arguments: '{"text":"milk"}', status: "completed" };
    const second = { type: "function_call", id: "fc_2", call_id: "call_2", name: "view", arguments: '{"path":"C:\\\\a.png"}', status: "completed" };
    const { client, bodies } = standIn([apiResponse({ output: [reasoning, call, second] }), apiResponse({ output: [said("Done.")] })]);
    const provider = new OpenAIProvider(() => client);
    const first = await ask(provider);
    expect(first).toMatchObject({
      stop: "tool_calls",
      text: "",
      toolCalls: [
        { id: "call_1", name: "add_note", input: { text: "milk" } },
        { id: "call_2", name: "view", input: { path: "C:\\a.png" } },
      ],
    });
    const history: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Hi" }] },
      first.message,
      {
        role: "user",
        parts: [
          { type: "tool_result", callId: "call_1", content: "The notes file is locked.", isError: true },
          { type: "tool_result", callId: "call_2", content: "A picture.", images: [{ mimeType: "image/png", data: "iVBOR" }] },
          { type: "text", text: "And now?" },
        ],
      },
    ];
    await ask(provider, { messages: history });
    expect(bodies[1]!.input).toEqual([
      { role: "developer", content: [{ type: "input_text", text: "You are ARIA." }] },
      { role: "user", content: [{ type: "input_text", text: "Hi" }] },
      reasoning,
      call,
      second,
      { type: "function_call_output", call_id: "call_1", output: "Error: The notes file is locked." },
      {
        type: "function_call_output",
        call_id: "call_2",
        output: [
          { type: "input_text", text: "A picture." },
          { type: "input_image", image_url: "data:image/png;base64,iVBOR", detail: "auto" },
        ],
      },
      { role: "user", content: [{ type: "input_text", text: "And now?" }] },
    ]);
  });

  it("gives the model your pictures and PDFs, and another provider's answer as its text and its tool calls", async () => {
    const { client, bodies } = standIn([apiResponse({ output: [said("Seen.")] })]);
    await ask(new OpenAIProvider(() => client), {
      messages: [
        {
          role: "user",
          parts: [
            { type: "text", text: "Screenshot: shot.png" },
            { type: "image", mimeType: "image/png", data: "iVBOR", name: "shot.png" },
            { type: "document", mimeType: "application/pdf", data: "JVBER", name: "plan.pdf" },
            { type: "text", text: "What's this?" },
          ],
        },
        {
          role: "assistant",
          parts: [
            { type: "text", text: "Let me look." },
            { type: "tool_call", call: { id: "toolu_1", name: "view", input: { path: "C:\\plan.pdf" } } },
          ],
          raw: { provider: "anthropic", content: [{ type: "thinking", thinking: "", signature: "sig" }] },
        },
        { role: "user", parts: [{ type: "tool_result", callId: "toolu_1", content: "2 pages." }] },
      ],
    });
    expect((bodies[0]!.input as unknown[]).slice(1)).toEqual([
      {
        role: "user",
        content: [
          { type: "input_text", text: "Screenshot: shot.png" },
          { type: "input_image", image_url: "data:image/png;base64,iVBOR", detail: "auto" },
          { type: "input_file", file_data: "data:application/pdf;base64,JVBER", filename: "plan.pdf" },
          { type: "input_text", text: "What's this?" },
        ],
      },
      // Anthropic's thinking can't go to OpenAI: its text and its tool call do.
      { role: "assistant", content: "Let me look." },
      { type: "function_call", call_id: "toolu_1", name: "view", arguments: '{"path":"C:\\\\plan.pdf"}' },
      { type: "function_call_output", call_id: "toolu_1", output: "2 pages." },
    ]);
  });

  it("hands the loop a tool input that isn't JSON as it came, so the model is told it doesn't fit", async () => {
    const broken = { type: "function_call", id: "fc_1", call_id: "call_1", name: "add_note", arguments: '{"text": "mi', status: "completed" };
    const { client } = standIn([apiResponse({ output: [broken] })]);
    const answer = await ask(new OpenAIProvider(() => client));
    expect(answer.toolCalls).toEqual([{ id: "call_1", name: "add_note", input: '{"text": "mi' }]);
  });

  it("says why it stopped: out of room, filtered, declined, or failed", async () => {
    const refused = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "I can't help with that." }] };
    const { client } = standIn([
      apiResponse({ output: [said("The answer is lo")], status: "incomplete", incomplete: "max_output_tokens" }),
      apiResponse({ output: [], status: "incomplete", incomplete: "content_filter" }),
      apiResponse({ output: [refused] }),
      [{ type: "response.failed", response: { error: { code: "server_error", message: "The server had an error." } } } as unknown as ResponseStreamEvent],
      [{ type: "response.output_text.delta", delta: "Hal" } as unknown as ResponseStreamEvent],
    ]);
    const provider = new OpenAIProvider(() => client);
    expect((await ask(provider)).stop).toBe("max_tokens");
    expect((await ask(provider)).stop).toBe("refusal");
    expect(await ask(provider)).toMatchObject({ stop: "refusal", text: "I can't help with that." });
    await expect(ask(provider)).rejects.toThrow("OpenAI: The server had an error.");
    await expect(ask(provider)).rejects.toThrow("OpenAI's answer ended before it was complete.");
  });

  it("says how full the conversation is, and what the answer cost", async () => {
    const usage = { input_tokens: 10_000, input_tokens_details: { cached_tokens: 6_000, cache_write_tokens: 3_000 }, output_tokens: 500 };
    const { client } = standIn([apiResponse({ model: "gpt-6.2-sol", output: [said("Fine.")], usage })]);
    const answer = await ask(new OpenAIProvider(() => client), { model: "gpt-6.2-sol" });
    expect(answer.tokens).toBe(10_500);
    // 1,000 plain at $2, 6,000 read at $0.10, 3,000 written for 30 minutes at 1.25 × $2, 500 out at $10 (per million).
    expect(answer.costUsd).toBeCloseTo((1_000 * 2 + 6_000 * 0.1 + 3_000 * 2.5 + 500 * 10) / 1e6);
  });
});

describe("what an OpenAI call costs", () => {
  const usage = (input: number, output: number, details: Record<string, unknown> = {}) =>
    ({ input_tokens: input, output_tokens: output, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0, ...details }, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: input + output }) as never;

  it("prices tokens from ARIA's table: cache reads, writes by how long they're kept, and a long prompt at its higher price", () => {
    expect(openaiCost("gpt-6.2-astra", usage(200_000, 100_000))).toBeCloseTo(1.6 + 4);
    expect(openaiCost("gpt-6-luna", usage(200_000, 0, { cached_tokens: 200_000 }))).toBeCloseTo(200_000 * 0.01e-6, 8);
    // 400,000 written, a long prompt (input $2 on Terra): 100,000 kept 12 hours at 2.5 times that, the rest 30 minutes at 1.25.
    expect(openaiCost("gpt-6.1-terra", usage(400_000, 0, { cache_write_tokens: 400_000, cache_write_tokens_details: { ttl_12h_tokens: 100_000, ttl_30m_tokens: 300_000 } }))).toBeCloseTo(
      (100_000 * 2.5 * 2 + 300_000 * 1.25 * 2) / 1e6,
    );
    // Over 272,000 prompt tokens, the whole request at the long-context price: input $4, output $15 on Sol.
    expect(openaiCost("gpt-6.2-sol", usage(300_000, 10_000))).toBeCloseTo(300_000 * 4e-6 + 10_000 * 15e-6);
    expect(openaiCost("gpt-unknown", usage(1_000_000, 0))).toBe(0);
    expect(openaiCost("gpt-6-luna", undefined)).toBe(0);
  });

  it("gives the AI-credit rate with Copilot's prices for its models, which Copilot writes with the same dots", () => {
    const copilot: RuntimeModel[] = [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", inputPrice: 200, outputPrice: 1000, efforts: [], enabled: true }];
    expect(creditsPerUsd(copilot, new OpenAIProvider(() => standIn([]).client).models())).toBeCloseTo(100);
  });
});

describe("the OpenAI API key (ARIA Preview, D96)", () => {
  const refused = () => new OpenAI.AuthenticationError(401, { message: "Incorrect API key provided.", type: "invalid_request_error", code: "invalid_api_key" }, "Incorrect API key provided.", new Headers());
  const keychain = (key: string | undefined) => ({ hasKey: () => key !== undefined, getKey: () => key });

  it("signs in with the saved key, takes a new client when it changes, and reads OPENAI_API_KEY with none", async () => {
    const made: Array<string | undefined> = [];
    const { client } = standIn(Array.from({ length: 4 }, () => apiResponse({ output: [said("Hi.")] })));
    let saved: string | undefined = "sk-first";
    const provider = new OpenAIProvider(
      (apiKey) => {
        made.push(apiKey);
        return client;
      },
      { hasKey: () => saved !== undefined, getKey: () => saved },
    );
    await ask(provider);
    await ask(provider);
    saved = "sk-second";
    await ask(provider);
    saved = undefined;
    await ask(provider);
    expect(made).toEqual(["sk-first", "sk-second", undefined]);
  });

  it("is ready with a saved key or OPENAI_API_KEY, and not with neither or a keychain it can't read", () => {
    const before = process.env.OPENAI_API_KEY;
    try {
      delete process.env.OPENAI_API_KEY;
      expect(new OpenAIProvider(undefined, keychain("sk-saved")).ready()).toBe(true);
      expect(new OpenAIProvider(undefined, keychain(undefined)).ready()).toBe(false);
      expect(new OpenAIProvider().ready()).toBe(false);
      const locked = { hasKey: () => { throw new Error("OS keychain encryption isn't available."); }, getKey: () => undefined };
      expect(new OpenAIProvider(undefined, locked).ready()).toBe(false);
      process.env.OPENAI_API_KEY = "sk-from-environment";
      expect(new OpenAIProvider().ready()).toBe(true);
    } finally {
      if (before === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = before;
    }
  });

  it("says which key OpenAI refused, where to save one, and when the account has no credit", async () => {
    await expect(ask(new OpenAIProvider(() => standIn([refused()]).client, keychain("sk-bad")))).rejects.toThrow(
      "OpenAI didn't accept the key saved for ARIA's own runtime. Check it in Customize › Models & budget.",
    );
    await expect(ask(new OpenAIProvider(() => standIn([refused()]).client, keychain(undefined)))).rejects.toThrow(
      "OpenAI didn't accept ARIA's key. Save a key under ARIA's own runtime in Customize › Models & budget, or set OPENAI_API_KEY.",
    );
    // Stable ARIA has no field to point at.
    await expect(ask(new OpenAIProvider(() => standIn([refused()]).client))).rejects.toThrow("OpenAI didn't accept ARIA's key. Set OPENAI_API_KEY.");
    const quota = new OpenAI.RateLimitError(429, { message: "You exceeded your current quota.", type: "insufficient_quota", code: "insufficient_quota" }, "You exceeded your current quota.", new Headers());
    expect(openaiError(quota)).toBe("OpenAI's account for this key has no credit left. Check its billing on platform.openai.com.");
  });

  it("says there's no key when neither is there, and sends nothing", async () => {
    const before = process.env.OPENAI_API_KEY;
    try {
      delete process.env.OPENAI_API_KEY;
      // The SDK's own client: with no key at all, it refuses to be made.
      await expect(ask(new OpenAIProvider(undefined, keychain(undefined)))).rejects.toThrow(
        "ARIA has no OpenAI key. Save a key under ARIA's own runtime in Customize › Models & budget, or set OPENAI_API_KEY.",
      );
    } finally {
      if (before !== undefined) process.env.OPENAI_API_KEY = before;
    }
  });

  it("goes to OpenAI in the SDK's own client, the saved key winning over OPENAI_API_KEY, and reads its stream", async () => {
    // A stand-in for OpenAI's API on this PC: it refuses a key named bad, and streams an answer to any other.
    const seen: Array<{ authorization: string | undefined; body: Record<string, unknown> }> = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
      req.on("end", () => {
        seen.push({ authorization: req.headers.authorization, body: JSON.parse(raw) as Record<string, unknown> });
        if (req.headers.authorization?.includes("bad")) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Incorrect API key provided.", type: "invalid_request_error", code: "invalid_api_key" } }));
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const response = apiResponse({ output: [said("Hello there.")] });
        const events = [
          { type: "response.created", sequence_number: 0, response: { ...response, status: "in_progress", output: [] } },
          { type: "response.output_text.delta", sequence_number: 1, item_id: "msg_1", output_index: 0, content_index: 0, delta: "Hello ", logprobs: [] },
          { type: "response.output_text.delta", sequence_number: 2, item_id: "msg_1", output_index: 0, content_index: 0, delta: "there.", logprobs: [] },
          { type: "response.completed", sequence_number: 3, response },
        ];
        for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const before = { key: process.env.OPENAI_API_KEY, url: process.env.OPENAI_BASE_URL };
    try {
      process.env.OPENAI_API_KEY = "sk-from-environment";
      process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
      let saved: string | undefined = "sk-bad-saved";
      const provider = new OpenAIProvider(undefined, { hasKey: () => saved !== undefined, getKey: () => saved });
      await expect(ask(provider)).rejects.toThrow("OpenAI didn't accept the key saved for ARIA's own runtime.");
      saved = undefined;
      const deltas: string[] = [];
      const answer = await ask(provider, { onText: (delta) => deltas.push(delta) });
      expect(answer).toMatchObject({ text: "Hello there.", stop: "end", model: "gpt-6-luna", tokens: 1_200 });
      expect(deltas).toEqual(["Hello ", "there."]);
      expect(seen.map((s) => s.authorization)).toEqual(["Bearer sk-bad-saved", "Bearer sk-from-environment"]);
      expect(seen[1]!.body).toMatchObject({ model: "gpt-6-luna", stream: true, store: false, prompt_cache_options: { mode: "explicit" } });
    } finally {
      for (const [name, value] of [["OPENAI_API_KEY", before.key], ["OPENAI_BASE_URL", before.url]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("OpenAI's models on ARIA's own runtime", () => {
  it("are offered only with a key, so ARIA never picks one that can't run, and a model moved there isn't one then", async () => {
    let key: string | undefined;
    const before = process.env.OPENAI_API_KEY;
    try {
      delete process.env.OPENAI_API_KEY;
      const runtime = new NativeRuntime({ providers: [new OpenAIProvider(() => standIn([]).client, { hasKey: () => key !== undefined, getKey: () => key })], creditsPerUsd: 100 });
      const without = await runtime.listModels();
      expect(without.map((m) => [m.id, m.enabled])).toEqual([
        ["openai/gpt-6-luna", false],
        ["openai/gpt-6.1-terra", false],
        ["openai/gpt-6.2-sol", false],
        ["openai/gpt-6.2-astra", false],
      ]);
      // Copilot's GPT-6.2 Sol has no usable twin on ARIA's own runtime without a key.
      expect(sameModelOn("gpt-6.2-sol", "native", without)).toBeUndefined();
      key = "sk-saved";
      const withKey = await runtime.listModels();
      expect(withKey.every((m) => m.enabled)).toBe(true);
      expect(withKey.find((m) => m.id === "openai/gpt-6.2-sol")).toMatchObject({ category: "versatile", inputPrice: 200, outputPrice: 1_000, efforts: ["low", "medium", "high", "xhigh", "max"] });
      expect(withKey.find((m) => m.id === "openai/gpt-6-luna")?.efforts).toContain("none");
      expect(sameModelOn("gpt-6.2-sol", "native", withKey)).toBe("openai/gpt-6.2-sol");
      expect(sameModelOn("openai/gpt-6.2-sol", "copilot", [{ id: "gpt-6.2-sol", enabled: true }])).toBe("gpt-6.2-sol");
    } finally {
      if (before !== undefined) process.env.OPENAI_API_KEY = before;
    }
  });
});
