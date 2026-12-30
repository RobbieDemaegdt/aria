/**
 * Local models for ARIA's own runtime (D92) through Ollama, with the official SDK (`ollama`) and Ollama's own chat API.
 * They run on this PC and cost nothing. ARIA Preview's runtime section turns them on (D96); off, ARIA doesn't connect to
 * Ollama and offers none of them.
 *
 * Its models are the ones pulled into Ollama, as `ollama/<name>` (`ollama/qwen3:8b`), found each time the runtime lists
 * its models (`refresh`): Ollama's list, then what each model can do. A model that can't call tools runs only the
 * sessions that call none (the Utility summaries); one that only embeds text isn't offered.
 *
 * Ollama's own context window may be as small as 4,096 tokens, and it drops a conversation's oldest messages to fit it,
 * so ARIA asks for a window of its own (`num_ctx`): the model's, up to 32,768 tokens. It summarizes a conversation well
 * before that fills, and keeps a quarter of it for the answer.
 *
 * Ollama's tool calls have no ids: ARIA gives each one its own, and a tool's result goes back with the tool's name, as
 * Ollama asks. An answer goes back as it came, its thinking included.
 */
import { randomUUID } from "node:crypto";
import { Ollama, type ChatRequest, type ChatResponse, type Message, type Tool, type ToolCall } from "ollama";
import type { LocalModelSource, ModelAnswer, ModelImage, ModelMessage, ModelPart, ModelProvider, ModelRequest, ModelStop, ModelToolCall, ProviderModel } from "./model.ts";

/** Ollama's address on this PC, where it listens unless `OLLAMA_HOST` says otherwise. */
export const OLLAMA_DEFAULT_HOST = "http://127.0.0.1:11434";
/** The largest context window ARIA asks a local model for: a longer one takes more memory than most PCs have to spare. */
export const MAX_CONTEXT_TOKENS = 32_768;
/** The window ARIA asks for when Ollama doesn't say the model's. */
const DEFAULT_CONTEXT_TOKENS = 8_192;
/** How long ARIA waits for Ollama to say which models it has. */
const LIST_TIMEOUT_MS = 5_000;

/**
 * Where Ollama is, from `OLLAMA_HOST` as Ollama reads it (`0.0.0.0`, `:11434`, `host:port` or a URL), else its own
 * address on this PC. An address it listens on everywhere (`0.0.0.0`) is reached on this PC.
 */
export function ollamaHost(value: string | undefined = process.env.OLLAMA_HOST): string {
  const raw = value?.trim();
  if (!raw) return OLLAMA_DEFAULT_HOST;
  const explicit = raw.includes("://");
  let url: URL;
  try {
    url = new URL(explicit ? raw : `http://${raw.startsWith(":") ? `127.0.0.1${raw}` : raw}`);
  } catch {
    return OLLAMA_DEFAULT_HOST;
  }
  if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "127.0.0.1";
  if (!url.port && !explicit) url.port = "11434";
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

/** What Ollama says about a model (`/api/show`): what it can do, its context window, and its thinking levels. */
export interface OllamaShow {
  capabilities?: string[];
  model_info?: Record<string, unknown>;
  /** Newer Ollama: the values `think` takes for this model (`["low", "medium", "high"]`, or `[false, true]`). */
  thinking?: { values?: unknown[] };
}

/** The parts of the SDK client the provider uses; tests pass a stand-in. */
export interface OllamaClientLike {
  list(): Promise<{ models: { name: string }[] }>;
  show(request: { model: string }): Promise<OllamaShow>;
  chat(request: ChatRequest & { stream: true }): Promise<AsyncIterable<ChatResponse>>;
}

/** Makes the SDK client for Ollama at `host`, whose requests stop when `signal` does. */
export type MakeOllamaClient = (host: string, signal: AbortSignal) => OllamaClientLike;

const sdkClient: MakeOllamaClient = (host, signal) =>
  new Ollama({
    host,
    // The SDK takes no signal for a request; its fetch does.
    fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal }),
  }) as unknown as OllamaClientLike;

/** A model Ollama has, as ARIA offers it, with what it needs to ask it. */
export interface LocalModel {
  model: ProviderModel;
  /** The context window ARIA asks for (`num_ctx`). */
  contextTokens: number;
  /** It sees pictures. */
  vision: boolean;
  /** The thinking levels `think` takes for it, which are its efforts; none when it takes only on or off. */
  levels: string[];
}

/** The model's context window, from Ollama's `<architecture>.context_length`. */
function contextLength(info: OllamaShow["model_info"]): number | undefined {
  for (const [key, value] of Object.entries(info ?? {})) {
    if (key.endsWith(".context_length") && typeof value === "number" && value > 0) return value;
  }
  return undefined;
}

/** A model Ollama has, as ARIA offers it; none for one that can't chat (an embedding model). */
export function localModel(name: string, show: OllamaShow): LocalModel[] {
  // An Ollama too old to say what a model can do: it chats, and isn't asked to call tools.
  const can = new Set(show.capabilities ?? ["completion"]);
  if (!can.has("completion")) return [];
  const contextTokens = Math.min(contextLength(show.model_info) ?? DEFAULT_CONTEXT_TOKENS, MAX_CONTEXT_TOKENS);
  const levels = (show.thinking?.values ?? []).filter((value): value is string => typeof value === "string");
  return [
    {
      model: {
        id: name,
        name: `${name} (Ollama)`,
        efforts: levels,
        inputUsd: 0,
        outputUsd: 0,
        compactAt: Math.floor(contextTokens * 0.6),
        ...(can.has("tools") ? {} : { tools: false as const }),
      },
      contextTokens,
      vision: can.has("vision"),
      levels,
    },
  ];
}

const pictures = (count: number) => (count === 1 ? "A picture" : `${count} pictures`);

/** Says a picture isn't shown, for a model that can't see one. */
const unseen = (count: number, model: string) => `[${pictures(count)} not shown: ${model} can't see pictures.]`;

/** A tool's result: its text (a failed one says so first), with the pictures it shows when the model sees them. */
function toolMessage(part: Extract<ModelPart, { type: "tool_result" }>, names: Map<string, string>, model: LocalModel): Message {
  const text = part.isError ? `Error: ${part.content}` : part.content;
  const images = part.images ?? [];
  const name = names.get(part.callId);
  const shown = model.vision && images.length > 0;
  return {
    role: "tool",
    content: images.length > 0 && !model.vision ? `${text}\n${unseen(images.length, model.model.id)}` : text,
    ...(name ? { tool_name: name } : {}),
    ...(shown ? { images: images.map((image: ModelImage) => image.data) } : {}),
  };
}

/** Its arguments as Ollama takes them: an object. */
const argumentsOf = (input: unknown): Record<string, unknown> => (input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {});

/** A message for Ollama: an answer Ollama gave goes back exactly as it came. */
function toMessages(message: ModelMessage, names: Map<string, string>, model: LocalModel): Message[] {
  if (message.role === "assistant") {
    if (message.raw?.provider === "ollama") return [message.raw.content as Message];
    // Another provider's answer (the conversation changed model): its text and its tool calls.
    const calls: ToolCall[] = message.parts.flatMap((part) => (part.type === "tool_call" ? [{ function: { name: part.call.name, arguments: argumentsOf(part.call.input) } }] : []));
    const text = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
    return [{ role: "assistant", content: text, ...(calls.length > 0 ? { tool_calls: calls } : {}) }];
  }
  // Your message: the results it carries come first, as they answer the calls of the answer before it.
  const messages = message.parts.flatMap((part) => (part.type === "tool_result" ? [toolMessage(part, names, model)] : []));
  const texts: string[] = [];
  const images: string[] = [];
  let unshown = 0;
  for (const part of message.parts) {
    if (part.type === "text") texts.push(part.text);
    else if (part.type === "image") {
      if (model.vision) images.push(part.data);
      else unshown++;
    } else if (part.type === "document") texts.push(`[A PDF${part.name ? `, ${part.name},` : ""} not shown: Ollama's models can't read PDFs.]`);
  }
  if (unshown > 0) texts.push(unseen(unshown, model.model.id));
  if (texts.length > 0 || images.length > 0) messages.push({ role: "user", content: texts.join("\n\n"), ...(images.length > 0 ? { images } : {}) });
  return messages;
}

/**
 * The whole conversation for Ollama: the system prompt and the environment as one system message (its cache reads back
 * the start of the prompt), then the messages.
 */
function conversation(request: ModelRequest, model: LocalModel): Message[] {
  const names = new Map<string, string>();
  for (const message of request.messages) {
    for (const part of message.parts) if (part.type === "tool_call") names.set(part.call.id, part.call.name);
  }
  const system = [request.system, request.environment].filter(Boolean).join("\n\n");
  return [...(system ? [{ role: "system", content: system }] : []), ...request.messages.flatMap((message) => toMessages(message, names, model))];
}

/** A tool call's input: its arguments, or, when a model sent them as text, that text as JSON or as it came. */
function inputOf(args: unknown): unknown {
  if (typeof args !== "string") return args ?? {};
  try {
    return JSON.parse(args || "{}");
  } catch {
    return args;
  }
}

function stopOf(reason: string | undefined, toolCalls: number): ModelStop {
  if (reason === "length") return "max_tokens";
  if (reason === undefined || reason === "stop") return toolCalls > 0 ? "tool_calls" : "end";
  return "other";
}

/** The answer as it streamed in: its text, thinking and tool calls, and the last chunk, which has the counts. */
interface Streamed {
  content: string;
  thinking: string;
  calls: ToolCall[];
  final: ChatResponse;
}

export class OllamaProvider implements ModelProvider, LocalModelSource {
  readonly name = "ollama";
  private on = false;
  private local: LocalModel[] = [];
  private status: { models: number; problem?: string } | undefined;

  /** `makeClient`: makes the SDK client (tests pass a stand-in). `host`: where Ollama is. */
  constructor(
    private readonly makeClient: MakeOllamaClient = sdkClient,
    readonly host: string = ollamaHost(),
  ) {}

  isOn(): boolean {
    return this.on;
  }

  /** Off, it forgets the models it found, and offers none until it's on and looks again. */
  setOn(on: boolean): void {
    this.on = on;
    if (!on) {
      this.local = [];
      this.status = undefined;
    }
  }

  found(): { models: number; problem?: string } | undefined {
    return this.status;
  }

  models(): ProviderModel[] {
    return this.local.map((m) => m.model);
  }

  /** Asks Ollama which models it has, and what each can do. Off, it asks nothing; a model it can't read is left out. */
  async refresh(): Promise<void> {
    if (!this.on) return;
    const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
    try {
      const client = this.makeClient(this.host, signal);
      const { models } = await client.list();
      const found = await Promise.all(
        models.map(async ({ name }) => {
          try {
            return localModel(name, await client.show({ model: name }));
          } catch (error) {
            if (signal.aborted) throw error;
            return [];
          }
        }),
      );
      this.local = found.flat().sort((a, b) => a.model.id.localeCompare(b.model.id));
      this.status = { models: this.local.length };
    } catch (error) {
      this.local = [];
      this.status = {
        models: 0,
        problem: signal.aborted ? `Ollama at ${this.host} didn't say which models it has within ${LIST_TIMEOUT_MS / 1000} seconds.` : ollamaError(error, { host: this.host }),
      };
    }
  }

  async answer(request: ModelRequest): Promise<ModelAnswer> {
    const local = this.local.find((m) => m.model.id === request.model);
    if (!local) throw new Error(`Ollama has no ${request.model} that ARIA found. Pull it with "ollama pull ${request.model}", or pick another model.`);
    if (request.tools.length > 0 && local.model.tools === false) {
      throw new Error(`${request.model} can't call tools, so it runs only the Utility summaries. Pick another model for this.`);
    }
    const tools = request.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: { ...tool.inputSchema, type: "object" } } }) as Tool);
    const body: ChatRequest & { stream: true } = {
      model: request.model,
      messages: conversation(request, local),
      stream: true,
      ...(tools.length > 0 ? { tools } : {}),
      ...(request.effort && local.levels.includes(request.effort) ? { think: request.effort as ChatRequest["think"] } : {}),
      options: { num_ctx: local.contextTokens, num_predict: Math.floor(local.contextTokens / 4) },
    };
    const timeout = request.timeoutMs ? AbortSignal.timeout(request.timeoutMs) : undefined;
    const signals = [request.signal, timeout].filter((signal): signal is AbortSignal => signal !== undefined);
    let streamed: Streamed;
    try {
      streamed = await this.stream(body, request, signals.length > 0 ? AbortSignal.any(signals) : new AbortController().signal);
    } catch (error) {
      if (request.signal?.aborted) throw error;
      throw new Error(ollamaError(error, { host: this.host, model: request.model, timedOut: timeout?.aborted === true }), { cause: error });
    }
    const { content, thinking, calls, final } = streamed;
    const toolCalls: ModelToolCall[] = calls.map((call) => ({ id: `call_${randomUUID()}`, name: call.function.name, input: inputOf(call.function.arguments) }));
    const raw: Message = { role: "assistant", content, ...(thinking ? { thinking } : {}), ...(calls.length > 0 ? { tool_calls: calls } : {}) };
    return {
      message: {
        role: "assistant",
        parts: [...(content ? [{ type: "text" as const, text: content }] : []), ...toolCalls.map((call) => ({ type: "tool_call" as const, call }))],
        raw: { provider: "ollama", content: raw },
      },
      text: content,
      toolCalls,
      stop: stopOf(final.done_reason || undefined, toolCalls.length),
      model: request.model,
      costUsd: 0,
      // The whole prompt, the part Ollama read back from its cache included, and the answer.
      ...(final.prompt_eval_count !== undefined || final.eval_count !== undefined ? { tokens: (final.prompt_eval_count ?? 0) + (final.eval_count ?? 0) } : {}),
    };
  }

  /** Streams one request to the answer it ends with, each piece of text as it comes. */
  private async stream(body: ChatRequest & { stream: true }, request: ModelRequest, signal: AbortSignal): Promise<Streamed> {
    const chunks = await this.makeClient(this.host, signal).chat(body);
    let content = "";
    let thinking = "";
    const calls: ToolCall[] = [];
    let final: ChatResponse | undefined;
    for await (const chunk of chunks) {
      const message = chunk.message;
      if (message?.content) {
        content += message.content;
        request.onText?.(message.content);
      }
      if (message?.thinking) thinking += message.thinking;
      if (message?.tool_calls?.length) calls.push(...message.tool_calls);
      if (chunk.done) final = chunk;
    }
    if (!final) throw new Error("Ollama's answer ended before it was complete.");
    return { content, thinking, calls, final };
  }
}

/** A failed connection: nothing listens there, or the address is wrong. */
function unreachable(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  if (typeof code === "string" && /^(ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN|EADDRNOTAVAIL)$/.test(code)) return true;
  return error instanceof TypeError && /fetch failed/i.test(error.message);
}

/** What to tell you about a failed request to Ollama, in words. */
export function ollamaError(error: unknown, where: { host: string; model?: string; timedOut?: boolean }): string {
  if (where.timedOut) return "Ollama didn't answer in time. A model that's still loading, or too big for this computer, can take long.";
  if (unreachable(error)) return `ARIA couldn't reach Ollama at ${where.host}. Start Ollama, or set OLLAMA_HOST to where it runs.`;
  const text = error instanceof Error ? error.message : String(error);
  const status = (error as { status_code?: unknown } | undefined)?.status_code;
  if (where.model && /does not support tools/i.test(text)) return `${where.model} can't call tools in Ollama, so it runs only the Utility summaries. Pick another model for this.`;
  if (where.model && (status === 404 || /not found/i.test(text))) return `Ollama doesn't have ${where.model}. Pull it with "ollama pull ${where.model}", or pick another model.`;
  if (/did not receive done/i.test(text)) return "Ollama's answer ended before it was complete.";
  return typeof status === "number" ? `Ollama: ${text}` : text;
}
