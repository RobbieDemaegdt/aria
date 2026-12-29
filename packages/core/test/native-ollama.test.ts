/**
 * Local models from Ollama on ARIA's own runtime (D92, docs/standalone-harness-plan.md): finding the models pulled into
 * Ollama and what each can do, what its chat API gets (one system message, a window of ARIA's own, tool results by the
 * tool's name), an answer sent back as it came, and the SDK's own client against a stand-in for Ollama on this PC.
 * Offline.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ChatRequest, ChatResponse, ToolCall } from "ollama";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { ModelRequest } from "../src/runtime/native/model.ts";
import { OllamaProvider, ollamaError, ollamaHost, type MakeOllamaClient, type OllamaClientLike, type OllamaShow } from "../src/runtime/native/ollama.ts";
import { NativeRuntime } from "../src/runtime/native/runtime.ts";
import { toolSpec } from "../src/runtime/native/tools.ts";
import type { AnyAriaTool } from "../src/runtime/types.ts";

const QWEN: OllamaShow = { capabilities: ["completion", "tools", "thinking"], model_info: { "general.architecture": "qwen3", "qwen3.context_length": 40_960 } };
const GEMMA: OllamaShow = { capabilities: ["completion", "vision"], model_info: { "gemma3.context_length": 131_072 } };
const GPT_OSS: OllamaShow = { capabilities: ["completion", "tools", "thinking"], model_info: { "gptoss.context_length": 131_072 }, thinking: { values: ["low", "medium", "high"] } };
const EMBED: OllamaShow = { capabilities: ["embedding"], model_info: { "nomic-bert.context_length": 2_048 } };
const SMALL: OllamaShow = { capabilities: ["completion", "tools", "vision"], model_info: { "llama.context_length": 16_384 } };

/** A streamed answer: its text in two pieces, its thinking and tool calls, then the last chunk with the counts. */
function chunks(text: string, more: { thinking?: string; calls?: ToolCall[]; reason?: string; prompt?: number; output?: number; done?: boolean } = {}): ChatResponse[] {
  const chunk = (message: Partial<ChatResponse["message"]>, last?: Partial<ChatResponse>) =>
    ({ model: "qwen3:8b", created_at: new Date(0), message: { role: "assistant", content: "", ...message }, done: false, ...last }) as ChatResponse;
  const half = Math.ceil(text.length / 2);
  return [
    ...(more.thinking ? [chunk({ thinking: more.thinking })] : []),
    ...[text.slice(0, half), text.slice(half)].filter(Boolean).map((content) => chunk({ content })),
    ...(more.calls ? [chunk({ tool_calls: more.calls })] : []),
    ...(more.done === false ? [] : [chunk({}, { done: true, done_reason: more.reason ?? "stop", prompt_eval_count: more.prompt ?? 1_000, eval_count: more.output ?? 200 })]),
  ];
}

/** A stand-in for the SDK client: Ollama with these models, keeping each chat request and streaming the answers in order. */
function standIn(models: Record<string, OllamaShow>, answers: Array<ChatResponse[] | Error> = []) {
  const bodies: ChatRequest[] = [];
  const hosts: string[] = [];
  const client: OllamaClientLike = {
    list: async () => ({ models: Object.keys(models).map((name) => ({ name })) }),
    show: async ({ model }) => {
      const show = models[model];
      if (!show) throw new Error(`model '${model}' not found`);
      return show;
    },
    chat: async (body) => {
      bodies.push(structuredClone(body));
      const next = answers.shift();
      if (!next) throw new Error("stand-in: no answer left");
      if (next instanceof Error) throw next;
      return (async function* () {
        yield* next;
      })();
    },
  };
  const make: MakeOllamaClient = (host) => {
    hosts.push(host);
    return client;
  };
  return { make, bodies, hosts };
}

/** An Ollama provider, on, that has found these models. */
async function found(models: Record<string, OllamaShow>, answers: Array<ChatResponse[] | Error> = []) {
  const stand = standIn(models, answers);
  const provider = new OllamaProvider(stand.make);
  provider.setOn(true);
  await provider.refresh();
  return { provider, ...stand };
}

const addNote: AnyAriaTool = {
  name: "add_note",
  description: "Adds a note.",
  parameters: z.object({ text: z.string().min(1), pinned: z.boolean().optional() }),
  readOnly: false,
  handler: () => ({}),
};

const ask = (provider: OllamaProvider, over: Partial<ModelRequest> = {}) =>
  provider.answer({ model: "qwen3:8b", system: "You are ARIA.", messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }], tools: [], ...over });

describe("finding Ollama's models", () => {
  it("connects to nothing while off, and offers each model pulled into Ollama once on, with what it can do", async () => {
    const stand = standIn({ "qwen3:8b": QWEN, "gemma3:4b": GEMMA, "nomic-embed-text:latest": EMBED, "gpt-oss:20b": GPT_OSS, "old:1b": {} });
    const provider = new OllamaProvider(stand.make);
    await provider.refresh();
    expect(stand.hosts).toEqual([]);
    expect(provider.models()).toEqual([]);
    expect(provider.found()).toBeUndefined();

    provider.setOn(true);
    await provider.refresh();
    expect(stand.hosts).toEqual(["http://127.0.0.1:11434"]);
    // Sorted by name; the embedding model isn't offered. Each costs nothing, has no category (so ARIA never picks one by
    // default), and is summarized well inside the window ARIA asks for: the model's, up to 32,768 tokens.
    expect(provider.models()).toEqual([
      { id: "gemma3:4b", name: "gemma3:4b (Ollama)", efforts: [], inputUsd: 0, outputUsd: 0, compactAt: 19_660, tools: false },
      { id: "gpt-oss:20b", name: "gpt-oss:20b (Ollama)", efforts: ["low", "medium", "high"], inputUsd: 0, outputUsd: 0, compactAt: 19_660 },
      // An Ollama too old to say what a model can do: it chats, with no tools, in a window of 8,192 tokens.
      { id: "old:1b", name: "old:1b (Ollama)", efforts: [], inputUsd: 0, outputUsd: 0, compactAt: 4_915, tools: false },
      { id: "qwen3:8b", name: "qwen3:8b (Ollama)", efforts: [], inputUsd: 0, outputUsd: 0, compactAt: 19_660 },
    ]);
    expect(provider.found()).toEqual({ models: 4 });

    provider.setOn(false);
    expect(provider.models()).toEqual([]);
    expect(provider.found()).toBeUndefined();
  });

  it("says why it found none when Ollama isn't running there, and leaves out only a model it can't read", async () => {
    const refused = new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:11434"), { code: "ECONNREFUSED" }) });
    const down = new OllamaProvider(() => ({ list: () => Promise.reject(refused), show: () => Promise.reject(refused), chat: () => Promise.reject(refused) }));
    down.setOn(true);
    await down.refresh();
    expect(down.models()).toEqual([]);
    expect(down.found()).toEqual({ models: 0, problem: "ARIA couldn't reach Ollama at http://127.0.0.1:11434. Start Ollama, or set OLLAMA_HOST to where it runs." });

    const stand = standIn({ "qwen3:8b": QWEN });
    const client = stand.make("", new AbortController().signal);
    const partly = new OllamaProvider(() => ({ ...client, list: async () => ({ models: [{ name: "qwen3:8b" }, { name: "broken:1b" }] }) }));
    partly.setOn(true);
    await partly.refresh();
    expect(partly.models().map((m) => m.id)).toEqual(["qwen3:8b"]);
  });

  it("finds Ollama where OLLAMA_HOST says, as Ollama reads it", () => {
    expect(ollamaHost(undefined)).toBe("http://127.0.0.1:11434");
    expect(ollamaHost("  ")).toBe("http://127.0.0.1:11434");
    // Listening everywhere: reached on this PC.
    expect(ollamaHost("0.0.0.0")).toBe("http://127.0.0.1:11434");
    expect(ollamaHost("0.0.0.0:11500")).toBe("http://127.0.0.1:11500");
    expect(ollamaHost(":12345")).toBe("http://127.0.0.1:12345");
    expect(ollamaHost("gpu-box:8080")).toBe("http://gpu-box:8080");
    expect(ollamaHost("gpu-box")).toBe("http://gpu-box:11434");
    expect(ollamaHost("https://ollama.example.com/")).toBe("https://ollama.example.com");
    expect(ollamaHost("http://[::]:11434")).toBe("http://127.0.0.1:11434");
  });
});

describe("the Ollama client", () => {
  it("asks for the model by its name, with the system prompt and the environment as one message, a window of ARIA's own, and each tool", async () => {
    const { provider, bodies } = await found({ "qwen3:8b": QWEN, "gpt-oss:20b": GPT_OSS }, [chunks("Two reviews wait.", { prompt: 1_500, output: 40 }), chunks("Done.")]);
    const deltas: string[] = [];
    const answer = await ask(provider, {
      system: "Summarize.",
      environment: "Today is Monday, 7 December 2026.",
      messages: [{ role: "user", parts: [{ type: "text", text: "2 review requests." }] }],
      tools: [toolSpec(addNote)],
      cache: "1h",
      onText: (delta) => deltas.push(delta),
    });
    expect(answer).toMatchObject({ text: "Two reviews wait.", stop: "end", model: "qwen3:8b", toolCalls: [], costUsd: 0, tokens: 1_540 });
    expect(deltas).toEqual(["Two revie", "ws wait."]);
    const body = bodies[0]!;
    expect(body).toMatchObject({ model: "qwen3:8b", stream: true, options: { num_ctx: 32_768, num_predict: 8_192 } });
    // Its thinking is left to the model; Ollama keeps a prompt it reads back as long as the model stays loaded.
    expect(body).not.toHaveProperty("think");
    expect(body).not.toHaveProperty("keep_alive");
    expect(body.messages).toEqual([
      { role: "system", content: "Summarize.\n\nToday is Monday, 7 December 2026." },
      { role: "user", content: "2 review requests." },
    ]);
    expect(body.tools).toEqual([
      {
        type: "function",
        function: {
          name: "add_note",
          description: "Adds a note.",
          parameters: expect.objectContaining({ type: "object", properties: expect.objectContaining({ text: expect.objectContaining({ type: "string" }) }), required: ["text"] }),
        },
      },
    ]);
    // A model with thinking levels takes the effort as its level.
    await ask(provider, { model: "gpt-oss:20b", effort: "high" });
    expect(bodies[1]).toMatchObject({ model: "gpt-oss:20b", think: "high", options: { num_ctx: 32_768 } });
  });

  it("gives each tool call an id, and sends its answer back as it came, with each result named for its tool", async () => {
    const calls: ToolCall[] = [
      { function: { name: "add_note", arguments: { text: "milk" } } },
      // A model that writes its arguments as text: read as JSON, or kept as it came when it isn't.
      { function: { name: "add_note", arguments: '{"text":"eggs"}' as unknown as ToolCall["function"]["arguments"] } },
      { function: { name: "view", arguments: "not json" as unknown as ToolCall["function"]["arguments"] } },
    ];
    const { provider, bodies } = await found({ "qwen3:8b": QWEN }, [chunks("", { thinking: "Two notes, one view.", calls }), chunks("Done.")]);
    const first = await ask(provider, { tools: [toolSpec(addNote)] });
    expect(first.stop).toBe("tool_calls");
    expect(first.toolCalls.map((call) => [call.name, call.input])).toEqual([
      ["add_note", { text: "milk" }],
      ["add_note", { text: "eggs" }],
      ["view", "not json"],
    ]);
    const ids = first.toolCalls.map((call) => call.id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^call_[0-9a-f-]{36}$/);
    expect(first.message.raw).toEqual({ provider: "ollama", content: { role: "assistant", content: "", thinking: "Two notes, one view.", tool_calls: calls } });

    await ask(provider, {
      tools: [toolSpec(addNote)],
      messages: [
        { role: "user", parts: [{ type: "text", text: "Note milk and eggs." }] },
        first.message,
        {
          role: "user",
          parts: [
            { type: "tool_result", callId: ids[0]!, content: "Added." },
            { type: "tool_result", callId: ids[1]!, content: "Already there.", isError: true },
            { type: "tool_result", callId: ids[2]!, content: "Arguments don't fit." },
            { type: "text", text: "Thanks." },
          ],
        },
      ],
    });
    expect(bodies[1]!.messages).toEqual([
      { role: "system", content: "You are ARIA." },
      { role: "user", content: "Note milk and eggs." },
      { role: "assistant", content: "", thinking: "Two notes, one view.", tool_calls: calls },
      { role: "tool", content: "Added.", tool_name: "add_note" },
      { role: "tool", content: "Error: Already there.", tool_name: "add_note" },
      { role: "tool", content: "Arguments don't fit.", tool_name: "view" },
      { role: "user", content: "Thanks." },
    ]);
  });

  it("shows pictures to a model that sees them, says so to one that doesn't, and gives another provider's answer as its text and calls", async () => {
    const picture = { mimeType: "image/png", data: "iVBORw0KGgo=", name: "chart.png" };
    const { provider, bodies } = await found({ "qwen3:8b": QWEN, "small:3b": SMALL }, [chunks("A."), chunks("B.")]);
    const messages: ModelRequest["messages"] = [
      { role: "user", parts: [{ type: "text", text: "What's in these?" }, { type: "image", ...picture }, { type: "document", mimeType: "application/pdf", data: "JVBERi0=", name: "plan.pdf" }] },
      {
        role: "assistant",
        parts: [
          { type: "text", text: "Let me look." },
          { type: "tool_call", call: { id: "toolu_1", name: "view", input: { path: "C:\\b.png" } } },
        ],
        raw: { provider: "anthropic", content: [{ type: "text", text: "Let me look." }] },
      },
      { role: "user", parts: [{ type: "tool_result", callId: "toolu_1", content: "b.png", images: [picture] }] },
    ];
    await ask(provider, { model: "small:3b", messages });
    expect(bodies[0]!.messages!.slice(1)).toEqual([
      { role: "user", content: "What's in these?\n\n[A PDF, plan.pdf, not shown: Ollama's models can't read PDFs.]", images: ["iVBORw0KGgo="] },
      { role: "assistant", content: "Let me look.", tool_calls: [{ function: { name: "view", arguments: { path: "C:\\b.png" } } }] },
      { role: "tool", content: "b.png", tool_name: "view", images: ["iVBORw0KGgo="] },
    ]);
    await ask(provider, { model: "qwen3:8b", messages });
    expect(bodies[1]!.messages!.slice(1)).toEqual([
      { role: "user", content: "What's in these?\n\n[A PDF, plan.pdf, not shown: Ollama's models can't read PDFs.]\n\n[A picture not shown: qwen3:8b can't see pictures.]" },
      { role: "assistant", content: "Let me look.", tool_calls: [{ function: { name: "view", arguments: { path: "C:\\b.png" } } }] },
      { role: "tool", content: "b.png\n[A picture not shown: qwen3:8b can't see pictures.]", tool_name: "view" },
    ]);
  });

  it("says why it stopped: out of room, or for another reason", async () => {
    const { provider } = await found({ "qwen3:8b": QWEN }, [chunks("Partly", { reason: "length" }), chunks("", { reason: "unload" })]);
    expect((await ask(provider)).stop).toBe("max_tokens");
    expect((await ask(provider)).stop).toBe("other");
  });

  it("keeps a model that can't call tools to sessions that call none, and asks only for a model it found", async () => {
    const { provider, bodies } = await found({ "gemma3:4b": GEMMA });
    await expect(ask(provider, { model: "gemma3:4b", tools: [toolSpec(addNote)] })).rejects.toThrow("gemma3:4b can't call tools, so it runs only the Utility summaries.");
    await expect(ask(provider, { model: "qwen3:8b" })).rejects.toThrow('Ollama has no qwen3:8b that ARIA found. Pull it with "ollama pull qwen3:8b", or pick another model.');
    expect(bodies).toEqual([]);
  });

  it("says what went wrong in words, and lets a stop you asked for through as it is", async () => {
    const refused = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    const missing = Object.assign(new Error("model 'qwen3:8b' not found"), { name: "ResponseError", status_code: 404 });
    const noTools = Object.assign(new Error("registry.ollama.ai/library/qwen3:8b does not support tools"), { status_code: 400 });
    const { provider } = await found({ "qwen3:8b": QWEN }, [refused, missing, noTools, chunks("Cut", { done: false })]);
    await expect(ask(provider)).rejects.toThrow("ARIA couldn't reach Ollama at http://127.0.0.1:11434. Start Ollama, or set OLLAMA_HOST to where it runs.");
    await expect(ask(provider)).rejects.toThrow('Ollama doesn\'t have qwen3:8b. Pull it with "ollama pull qwen3:8b", or pick another model.');
    await expect(ask(provider)).rejects.toThrow("qwen3:8b can't call tools in Ollama, so it runs only the Utility summaries.");
    await expect(ask(provider)).rejects.toThrow("Ollama's answer ended before it was complete.");
    expect(ollamaError(new Error("Did not receive done or success response in stream."), { host: "x" })).toBe("Ollama's answer ended before it was complete.");
    expect(ollamaError(Object.assign(new Error("out of memory"), { status_code: 500 }), { host: "x", model: "qwen3:8b" })).toBe("Ollama: out of memory");
    expect(ollamaError(new Error("anything"), { host: "x", timedOut: true })).toMatch(/^Ollama didn't answer in time\./);

    const stop = new AbortController();
    const aborted = new DOMException("This operation was aborted", "AbortError");
    const { provider: second } = await found({ "qwen3:8b": QWEN }, [aborted]);
    stop.abort();
    await expect(ask(second, { signal: stop.signal })).rejects.toBe(aborted);
  });
});

describe("Ollama's SDK against a stand-in for Ollama on this PC", () => {
  it("lists the models, streams an answer, says a missing model in words, and gives up on one that takes too long", async () => {
    const chats: Array<Record<string, unknown>> = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
      req.on("end", () => {
        const json = (status: number, body: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(body));
        };
        if (req.url === "/api/tags") return json(200, { models: [{ name: "qwen3:8b" }, { name: "gone:1b" }, { name: "slow:1b" }] });
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        if (req.url === "/api/show") return json(200, QWEN);
        if (req.url !== "/api/chat") return json(404, { error: "no such route" });
        chats.push(body);
        if (body.model === "gone:1b") return json(404, { error: "model 'gone:1b' not found" });
        if (body.model === "slow:1b") return void setTimeout(() => json(200, {}), 2_000).unref();
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        for (const chunk of chunks("Hello there.", { prompt: 120, output: 5 })) res.write(`${JSON.stringify(chunk)}\n`);
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const provider = new OllamaProvider(undefined, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      provider.setOn(true);
      await provider.refresh();
      expect(provider.models().map((m) => m.id)).toEqual(["gone:1b", "qwen3:8b", "slow:1b"]);
      const deltas: string[] = [];
      const answer = await ask(provider, { onText: (delta) => deltas.push(delta) });
      expect(answer).toMatchObject({ text: "Hello there.", stop: "end", model: "qwen3:8b", tokens: 125, costUsd: 0 });
      expect(deltas).toEqual(["Hello ", "there."]);
      expect(chats[0]).toMatchObject({ model: "qwen3:8b", stream: true, options: { num_ctx: 32_768, num_predict: 8_192 }, messages: [{ role: "system", content: "You are ARIA." }, { role: "user", content: "Hi" }] });
      await expect(ask(provider, { model: "gone:1b" })).rejects.toThrow('Ollama doesn\'t have gone:1b. Pull it with "ollama pull gone:1b", or pick another model.');
      await expect(ask(provider, { model: "slow:1b", timeoutMs: 200 })).rejects.toThrow("Ollama didn't answer in time.");
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("Ollama's models on ARIA's own runtime", () => {
  it("are listed only while on, looked for again each time, free at any rate, and say which can't call tools", async () => {
    const models: Record<string, OllamaShow> = { "qwen3:8b": QWEN };
    const stand = standIn(models);
    const ollama = new OllamaProvider(stand.make);
    const runtime = new NativeRuntime({ providers: [ollama], creditsPerUsd: 100 });
    expect(await runtime.listModels()).toEqual([]);
    ollama.setOn(true);
    expect(await runtime.listModels()).toEqual([{ id: "ollama/qwen3:8b", name: "qwen3:8b (Ollama)", inputPrice: 0, outputPrice: 0, efforts: [], enabled: true }]);
    // Pulled since: there the next time it lists them.
    models["gemma3:4b"] = GEMMA;
    expect(await runtime.listModels()).toEqual([
      { id: "ollama/gemma3:4b", name: "gemma3:4b (Ollama)", inputPrice: 0, outputPrice: 0, efforts: [], enabled: true, tools: false },
      { id: "ollama/qwen3:8b", name: "qwen3:8b (Ollama)", inputPrice: 0, outputPrice: 0, efforts: [], enabled: true },
    ]);
    expect(stand.hosts).toHaveLength(2);
  });
});
