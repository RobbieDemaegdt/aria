/**
 * OpenAI's models for ARIA's own runtime (D92), through the official SDK (`openai`) and its Responses API. It signs in
 * with the key ARIA Preview keeps in the OS keychain (Customize › Models & budget), else with `OPENAI_API_KEY`; with
 * neither, its models aren't offered (`ready`). Answers stream.
 *
 * Stateless: nothing is kept at OpenAI (`store: false`). ARIA keeps the conversation, and an answer goes back exactly as
 * it came, its encrypted reasoning included, as OpenAI asks for a conversation it doesn't store.
 *
 * The system prompt goes first, as a developer message (`instructions` would come after the conversation on newer
 * models, and never be cached), then the environment (the date), then the conversation. A request that asks for it
 * (`ModelRequest.cache`) is cached with a breakpoint after the system prompt and OpenAI's implicit one after the
 * conversation's last message. One that doesn't is sent with explicit breakpoints only, and none: OpenAI then writes
 * nothing to its cache, which would cost more than the prompt.
 */
import OpenAI from "openai";
import type {
  FunctionTool,
  Response,
  ResponseCreateParamsStreaming,
  ResponseFunctionCallOutputItem,
  ResponseInputContent,
  ResponseInputItem,
  ResponseStreamEvent,
  ResponseUsage,
} from "openai/resources/responses/responses";
import { compactAt, type TokenPrice } from "./anthropic.ts";
import type { ApiKeyStore, CacheTime, ModelAnswer, ModelImage, ModelMessage, ModelPart, ModelProvider, ModelRequest, ModelStop, ModelToolCall, ProviderModel } from "./model.ts";

interface OpenAIModel extends ProviderModel {
  price: TokenPrice;
  /** The model's context window, in tokens. */
  contextTokens: number;
}

/** Above this many prompt tokens a request is priced at the long-context rates, the whole of it. */
const LONG_PROMPT = 272_000;

/** A model's prices, with its long-context ones: input and cache rates double, output costs half as much again. */
const priced = (input: number, cacheRead: number, output: number): TokenPrice => ({
  input,
  output,
  cacheRead,
  longPrompt: { over: LONG_PROMPT, input: input * 2, output: output * 1.5, cacheRead: cacheRead * 2 },
});

/** GPT-6.2 Astra and Sol take no `none`; the others reason not at all with it. */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const EFFORTS_OR_NONE = ["none", ...EFFORTS];

/**
 * ARIA's price table for OpenAI's flagship models (OpenAI's list prices, Standard tier, 2026-12-07), with their context
 * windows. Cache writes cost 1.25 times the input price kept 30 minutes, 2.5 times kept 12 hours.
 */
export const OPENAI_MODELS: readonly OpenAIModel[] = [
  { id: "gpt-6-luna", name: "GPT-6 Luna (OpenAI)", category: "lightweight", efforts: EFFORTS_OR_NONE, contextTokens: 1_050_000, price: priced(0.1, 0.01, 0.5) },
  { id: "gpt-6.1-terra", name: "GPT-6.1 Terra (OpenAI)", category: "versatile", efforts: EFFORTS_OR_NONE, contextTokens: 1_050_000, price: priced(1, 0.05, 5) },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol (OpenAI)", category: "versatile", efforts: EFFORTS, contextTokens: 1_050_000, price: priced(2, 0.1, 10) },
  { id: "gpt-6.2-astra", name: "GPT-6.2 Astra (OpenAI)", category: "powerful", efforts: EFFORTS, contextTokens: 1_050_000, price: priced(8, 0.4, 40) },
].map((model) => ({ ...model, inputUsd: model.price.input, outputUsd: model.price.output, compactAt: compactAt(model.contextTokens, model.price) }));

/**
 * How long OpenAI keeps a cached prompt: at least 30 minutes for calls seconds apart (its default), 12 hours across
 * pauses (the Conductor's, whose next message may come an hour later).
 */
const CACHE_TTL: Record<CacheTime, "30m" | "12h"> = { "5m": "30m", "1h": "12h" };
/** What writing a token to the cache costs, as a share of its input price, by how long it's kept. */
const CACHE_WRITE = { "30m": 1.25, "12h": 2.5 };
/** Room for an answer and the reasoning before it (an answer that needs more stops with `max_tokens`). */
const MAX_OUTPUT_TOKENS = 64_000;

/** What these tokens cost on this model, in US dollars (0 for a model ARIA has no price for, or no usage). */
export function openaiCost(model: string, usage: ResponseUsage | null | undefined): number {
  const price = OPENAI_MODELS.find((m) => m.id === model)?.price;
  if (!price || !usage) return 0;
  const details = usage.input_tokens_details;
  const read = details?.cached_tokens ?? 0;
  const written = details?.cache_write_tokens ?? 0;
  const rate = price.longPrompt && usage.input_tokens > price.longPrompt.over ? price.longPrompt : price;
  // Kept 12 hours at 2.5 times the input price; the rest for 30 minutes.
  const twelveHours = Math.min(written, details?.cache_write_tokens_details?.ttl_12h_tokens ?? 0);
  const writes = (written - twelveHours) * CACHE_WRITE["30m"] + twelveHours * CACHE_WRITE["12h"];
  const plain = Math.max(0, usage.input_tokens - read - written);
  return (plain * rate.input + writes * rate.input + read * rate.cacheRead + usage.output_tokens * rate.output) / 1_000_000;
}

/** A picture or a PDF as a data URL, the way the API takes one without uploading it. */
const dataUrl = (mimeType: string, data: string): string => `data:${mimeType};base64,${data}`;

const imagePart = (image: ModelImage): ResponseInputContent => ({ type: "input_image", image_url: dataUrl(image.mimeType, image.data), detail: "auto" });

/** A tool's result: its text, or its text and the pictures it shows (`view` of one). A failed one says so first. */
function toolOutput(part: Extract<ModelPart, { type: "tool_result" }>): string | ResponseFunctionCallOutputItem[] {
  const text = part.isError ? `Error: ${part.content}` : part.content;
  if (!part.images?.length) return text;
  return [
    ...(text ? [{ type: "input_text" as const, text }] : []),
    ...part.images.map((image) => ({ type: "input_image" as const, image_url: dataUrl(image.mimeType, image.data), detail: "auto" as const })),
  ];
}

/** A message for the API, as the items it's made of: an answer OpenAI gave goes back exactly as it came. */
function toInput(message: ModelMessage): ResponseInputItem[] {
  if (message.role === "assistant") {
    if (message.raw?.provider === "openai") return message.raw.content as ResponseInputItem[];
    // Another provider's answer (the conversation changed model): its text and its tool calls.
    const items: ResponseInputItem[] = [];
    const text = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
    if (text) items.push({ role: "assistant", content: text });
    for (const part of message.parts) {
      if (part.type === "tool_call") items.push({ type: "function_call", call_id: part.call.id, name: part.call.name, arguments: JSON.stringify(part.call.input ?? {}) });
    }
    return items;
  }
  // Your message: the results it carries come first, as they answer the calls of the answer before it.
  const items: ResponseInputItem[] = message.parts.flatMap((part): ResponseInputItem[] =>
    part.type === "tool_result" ? [{ type: "function_call_output", call_id: part.callId, output: toolOutput(part) }] : [],
  );
  const content = message.parts.flatMap((part): ResponseInputContent[] => {
    switch (part.type) {
      case "text":
        return [{ type: "input_text", text: part.text }];
      case "image":
        return [imagePart(part)];
      case "document":
        return [{ type: "input_file", file_data: dataUrl(part.mimeType, part.data), filename: part.name ?? "document.pdf" }];
      default:
        return [];
    }
  });
  if (content.length > 0) items.push({ role: "user", content });
  return items;
}

/** The system prompt and the environment, before the conversation: a cache breakpoint after the first when it's cached. */
function instructions(request: ModelRequest): ResponseInputItem[] {
  return [
    ...(request.system
      ? [{ role: "developer" as const, content: [{ type: "input_text" as const, text: request.system, ...(request.cache ? { prompt_cache_breakpoint: { mode: "explicit" as const } } : {}) }] }]
      : []),
    ...(request.environment ? [{ role: "developer" as const, content: request.environment }] : []),
  ];
}

/** A tool call's input: its arguments as JSON, or the text as it came when it isn't (the loop then says it doesn't fit). */
function parseArguments(text: string): unknown {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return text;
  }
}

function fromAnswer(response: Response): { text: string; refusal: string; toolCalls: ModelToolCall[] } {
  let text = "";
  let refusal = "";
  const toolCalls: ModelToolCall[] = [];
  for (const item of response.output) {
    if (item.type === "message") {
      for (const part of item.content) {
        if (part.type === "output_text") text += part.text;
        else if (part.type === "refusal") refusal += part.refusal;
      }
    } else if (item.type === "function_call") {
      toolCalls.push({ id: item.call_id, name: item.name, input: parseArguments(item.arguments) });
    }
  }
  return { text, refusal, toolCalls };
}

function stopOf(response: Response, refused: boolean, toolCalls: number): ModelStop {
  if (refused) return "refusal";
  if (response.status === "incomplete") {
    const reason = response.incomplete_details?.reason;
    return reason === "max_output_tokens" ? "max_tokens" : reason === "content_filter" ? "refusal" : "other";
  }
  if (response.status === "completed") return toolCalls > 0 ? "tool_calls" : "end";
  return "other";
}

/**
 * The model that answered, in ARIA's words: OpenAI names the snapshot that served the request
 * (`gpt-6.2-sol-2026-10-14`), which is still the model asked for.
 */
const servedModel = (requested: string, served: string | undefined): string => (!served || served.startsWith(requested) ? requested : served);

/** The parts of the SDK client the provider uses; tests pass a stand-in. */
export interface OpenAIClientLike {
  responses: {
    create(body: ResponseCreateParamsStreaming, options?: { signal?: AbortSignal; timeout?: number }): PromiseLike<AsyncIterable<ResponseStreamEvent>>;
  };
}

/** Makes the SDK client: with this key, or with none, one that reads `OPENAI_API_KEY` (and throws when it isn't set). */
export type MakeOpenAIClient = (apiKey: string | undefined) => OpenAIClientLike;

const sdkClient: MakeOpenAIClient = (apiKey) => (apiKey ? new OpenAI({ apiKey }) : new OpenAI()) as unknown as OpenAIClientLike;

/** Where ARIA keeps the OpenAI API key you saved for its own runtime (the desktop app: the OS keychain). */
export type OpenAIKeyStore = ApiKeyStore;

export class OpenAIProvider implements ModelProvider {
  readonly name = "openai";
  private client: { key: string | undefined; client: OpenAIClientLike } | undefined;

  /**
   * `makeClient`: makes the SDK client (tests pass a stand-in). `saved`: the key you saved in Customize, read before
   * each request; a key saved, changed or removed since the last one takes a new client. Without it (stable ARIA has no
   * such field), or with no key saved, the client reads `OPENAI_API_KEY`.
   */
  constructor(
    private readonly makeClient: MakeOpenAIClient = sdkClient,
    private readonly saved?: Pick<ApiKeyStore, "hasKey" | "getKey">,
  ) {}

  /** Whether it has a key to sign in with: one saved in Customize, or `OPENAI_API_KEY`. Its models are offered only then. */
  ready(): boolean {
    if (process.env.OPENAI_API_KEY?.trim()) return true;
    try {
      return this.saved?.hasKey() === true;
    } catch {
      return false;
    }
  }

  models(): ProviderModel[] {
    return OPENAI_MODELS.map(({ id, name, category, efforts, inputUsd, outputUsd, compactAt: limit }) => ({
      id,
      name,
      ...(category ? { category } : {}),
      efforts,
      ...(inputUsd !== undefined ? { inputUsd } : {}),
      ...(outputUsd !== undefined ? { outputUsd } : {}),
      ...(limit !== undefined ? { compactAt: limit } : {}),
    }));
  }

  async answer(request: ModelRequest): Promise<ModelAnswer> {
    const tools: FunctionTool[] = request.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: { ...tool.inputSchema, type: "object" },
      // ARIA's schemas have optional fields, which strict mode doesn't take; the loop checks every input itself.
      strict: false,
    }));
    const body: ResponseCreateParamsStreaming = {
      model: request.model,
      input: [...instructions(request), ...request.messages.flatMap(toInput)],
      stream: true,
      store: false,
      include: ["reasoning.encrypted_content"],
      max_output_tokens: MAX_OUTPUT_TOKENS,
      ...(tools.length > 0 ? { tools } : {}),
      ...(request.effort ? { reasoning: { effort: request.effort as "none" | "low" | "medium" | "high" | "xhigh" | "max" } } : {}),
      prompt_cache_options: request.cache ? { ttl: CACHE_TTL[request.cache] } : { mode: "explicit" },
    };
    // Read outside the `try`: a keychain that can't be read says so in its own words.
    const key = this.saved?.getKey() || undefined;
    let response: Response;
    try {
      response = await this.stream(body, request, key);
    } catch (error) {
      throw new Error(openaiError(error, { keyField: this.saved !== undefined, savedKey: key !== undefined }), { cause: error });
    }
    const { text, refusal, toolCalls } = fromAnswer(response);
    const said = text || refusal;
    return {
      message: {
        role: "assistant",
        parts: [...(said ? [{ type: "text" as const, text: said }] : []), ...toolCalls.map((call) => ({ type: "tool_call" as const, call }))],
        raw: { provider: "openai", content: response.output },
      },
      text: said,
      toolCalls,
      stop: stopOf(response, refusal !== "", toolCalls.length),
      model: servedModel(request.model, response.model),
      costUsd: openaiCost(request.model, response.usage),
      ...(response.usage ? { tokens: response.usage.input_tokens + response.usage.output_tokens } : {}),
    };
  }

  /** Streams one request to the response it ends with, each piece of text as it comes. */
  private async stream(body: ResponseCreateParamsStreaming, request: ModelRequest, key: string | undefined): Promise<Response> {
    if (!this.client || this.client.key !== key) this.client = { key, client: this.makeClient(key) };
    const events = await this.client.client.responses.create(body, {
      ...(request.signal ? { signal: request.signal } : {}),
      ...(request.timeoutMs ? { timeout: request.timeoutMs } : {}),
    });
    let final: Response | undefined;
    for await (const event of events) {
      if (event.type === "response.output_text.delta") request.onText?.(event.delta);
      else if (event.type === "response.completed" || event.type === "response.incomplete") final = event.response;
      else if (event.type === "response.failed") throw new Error(`OpenAI: ${event.response.error?.message ?? "the response failed."}`);
      else if (event.type === "error") throw new Error(`OpenAI: ${event.message}`);
    }
    if (!final) throw new Error("OpenAI's answer ended before it was complete.");
    return final;
  }
}

/**
 * What to tell you about a failed request, in words (the SDK's typed errors say which kind it was). `keyField`: this
 * build has a field for the key (ARIA Preview); `savedKey`: the request used the key saved there.
 */
export function openaiError(error: unknown, key: { keyField?: boolean; savedKey?: boolean } = {}): string {
  const howTo = key.keyField ? "Save a key under ARIA's own runtime in Customize › Models & budget, or set OPENAI_API_KEY." : "Set OPENAI_API_KEY.";
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
    return key.savedKey ? "OpenAI didn't accept the key saved for ARIA's own runtime. Check it in Customize › Models & budget." : `OpenAI didn't accept ARIA's key. ${howTo}`;
  }
  if (error instanceof OpenAI.RateLimitError) {
    return error.code === "insufficient_quota"
      ? "OpenAI's account for this key has no credit left. Check its billing on platform.openai.com."
      : "OpenAI's rate limit was reached. Try again in a minute.";
  }
  if (error instanceof OpenAI.NotFoundError) return `OpenAI doesn't offer this model to this key: ${error.message}`;
  if (error instanceof OpenAI.APIConnectionTimeoutError) return "OpenAI didn't answer in time.";
  if (error instanceof OpenAI.APIConnectionError) return "ARIA couldn't reach OpenAI.";
  if (error instanceof OpenAI.APIError) return `OpenAI: ${error.message}`;
  if (error instanceof OpenAI.OpenAIError && /credentials|OPENAI_API_KEY|apiKey/i.test(error.message)) return `ARIA has no OpenAI key. ${howTo}`;
  return error instanceof Error ? error.message : String(error);
}
