/**
 * Anthropic's models for ARIA's own runtime, through the official SDK (`@anthropic-ai/sdk`). It signs in with the key
 * ARIA Preview keeps in the OS keychain (Customize › Models & budget); with none, the client finds its own credentials
 * (ANTHROPIC_API_KEY, or the profile `ant auth login` saved) on its first request. Answers stream; a tool's input
 * streams as it's written (`eager_input_streaming`), so the loop checks every input against the tool's schema before
 * running it. Where a model offers it, a request the model declines is retried server-side on its default fallback
 * model (`fallbacks: "default"`).
 *
 * A request that asks for it (`ModelRequest.cache`) is cached: one cache point after the system prompt, so the tools and
 * the system prompt are read back even when the conversation changes, and the top-level `cache_control`, which puts the
 * other after the conversation's last block and moves it on as the conversation grows.
 *
 * Earlier thinking is bound to everything sent before it (preserved thinking), so a conversation keeps its system prompt
 * and environment and says what's new in system messages (prefix.ts). What still changes drops thinking (`drop_block`).
 */
import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaCacheControlEphemeral,
  BetaContentBlock,
  BetaContentBlockParam,
  BetaImageBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaToolUnion,
  BetaUsage,
  BetaMessageStreamParams,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { CacheTime, ModelAnswer, ModelImage, ModelMessage, ModelProvider, ModelRequest, ModelStop, ModelToolCall, ProviderModel } from "./model.ts";

/** US dollars per million tokens. Above `longPrompt.over` prompt tokens a call is priced at `longPrompt`. */
export interface TokenPrice {
  input: number;
  output: number;
  cacheRead: number;
  longPrompt?: { over: number; input: number; output: number; cacheRead: number };
}

interface AnthropicModel extends ProviderModel {
  price: TokenPrice;
  /** Whether a request this model declines can fall back server-side to another model. */
  fallbacks: boolean;
  /** The model's context window, in tokens. */
  contextTokens: number;
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/**
 * Where a conversation is summarized at the latest (Phase 3): the trigger of Anthropic's own server-side compaction. A
 * request with a whole 1M window costs many times one with this, so the conversation is summarized long before.
 */
const COMPACT_TOKENS = 150_000;

/** Tokens a conversation may fill before it's summarized: the cap above, inside the window, under a long prompt's price. */
const compactAt = (contextTokens: number, price: TokenPrice): number =>
  Math.min(COMPACT_TOKENS, Math.floor(contextTokens * 0.75), price.longPrompt ? Math.floor(price.longPrompt.over * 0.8) : Infinity);

/**
 * ARIA's price table for Anthropic's current models (Anthropic's list prices, 2026-11-03), with their context windows.
 * Cache writes cost 1.25 times the input price (5-minute entries, the default).
 */
export const ANTHROPIC_MODELS: readonly AnthropicModel[] = [
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5 (Anthropic)", category: "lightweight", efforts: EFFORTS, fallbacks: false, contextTokens: 1_000_000, price: { input: 0.1, output: 0.5, cacheRead: 0.01, longPrompt: { over: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05 } } },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5 (Anthropic)", category: "versatile", efforts: EFFORTS, fallbacks: true, contextTokens: 1_000_000, price: { input: 2, output: 10, cacheRead: 0.1 } },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5 (Anthropic)", category: "powerful", efforts: EFFORTS, fallbacks: true, contextTokens: 1_000_000, price: { input: 4, output: 20, cacheRead: 0.2 } },
  { id: "claude-fable-5-2", name: "Claude Fable 5.2 (Anthropic)", category: "powerful", efforts: EFFORTS, fallbacks: true, contextTokens: 1_000_000, price: { input: 8, output: 40, cacheRead: 0.2 } },
].map((model) => ({ ...model, inputUsd: model.price.input, outputUsd: model.price.output, compactAt: compactAt(model.contextTokens, model.price) }));

/** What writing a token to the cache costs, as a share of its input price: more for the longer time. */
const CACHE_WRITE: Record<CacheTime, number> = { "5m": 1.25, "1h": 2 };
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/**
 * Lets a request say what happens to earlier thinking when something before it changed (preserved thinking): dropped,
 * and the model answers without it, instead of a 400. A conversation keeps its system prompt (prefix.ts), so this is for
 * what can change all the same: its tools (a server that didn't connect, a new profile) and what left the prompt.
 */
const BINDING_BETA = "thinking-binding-controls-2026-08-01";
/** Room for an answer and the thinking before it (an answer that needs more stops with `max_tokens`). */
const MAX_TOKENS = 64_000;

interface Tokens {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  /** The tokens written to the cache, by how long they're kept. */
  cache_creation?: { ephemeral_1h_input_tokens?: number | null; ephemeral_5m_input_tokens?: number | null } | null;
}

/** What these tokens cost on this model, in US dollars (0 for a model ARIA has no price for). */
export function tokenCost(model: string, tokens: Tokens): number {
  const price = ANTHROPIC_MODELS.find((m) => m.id === model)?.price;
  if (!price) return 0;
  const written = tokens.cache_creation_input_tokens ?? 0;
  const read = tokens.cache_read_input_tokens ?? 0;
  const prompt = tokens.input_tokens + written + read;
  const rate = price.longPrompt && prompt > price.longPrompt.over ? price.longPrompt : price;
  // Written for an hour at twice the input price; the rest for five minutes.
  const hour = Math.min(written, tokens.cache_creation?.ephemeral_1h_input_tokens ?? 0);
  const writes = (written - hour) * CACHE_WRITE["5m"] + hour * CACHE_WRITE["1h"];
  return (tokens.input_tokens * rate.input + writes * rate.input + read * rate.cacheRead + tokens.output_tokens * rate.output) / 1_000_000;
}

/**
 * What an answer cost: each attempt at its own model's price when the usage lists them (a declined attempt and the
 * fallback that answered both bill), else the whole usage at the price of the model that answered.
 */
export function answerCost(requested: string, served: string, usage: BetaUsage): number {
  if (usage.iterations && usage.iterations.length > 0) {
    return usage.iterations.reduce((sum, attempt) => sum + tokenCost(("model" in attempt && attempt.model) || requested, attempt), 0);
  }
  return tokenCost(served, usage);
}

/**
 * How many tokens the conversation fills after an answer: the prompt and the answer of its last model call (Anthropic's
 * usage says to read the window from the last `message` entry; a server-side fallback's is one too).
 */
export function conversationTokens(usage: BetaUsage): number {
  const last = usage.iterations?.filter((entry) => entry.type === "message" || entry.type === "fallback_message").at(-1);
  const tokens = last ?? usage;
  return (tokens.input_tokens ?? 0) + (tokens.cache_creation_input_tokens ?? 0) + (tokens.cache_read_input_tokens ?? 0) + tokens.output_tokens;
}

/** Thinking dropped for something that changed before it (a switch of models drops some too, which is expected). */
function droppedThinking(message: BetaMessage): { droppedThinking?: number } {
  const dropped = message.input_transformations?.filter((entry) => entry.type === "thinking_dropped" && entry.reason === "prefix_binding_mismatch").length;
  return dropped ? { droppedThinking: dropped } : {};
}

function stopOf(reason: BetaMessage["stop_reason"]): ModelStop {
  switch (reason) {
    case "end_turn":
    case "stop_sequence":
      return "end";
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "max_tokens";
    case "refusal":
      return "refusal";
    default:
      return "other";
  }
}

const cacheControl = (time: CacheTime): BetaCacheControlEphemeral => ({ type: "ephemeral", ttl: time });

/**
 * The system prompt: a string, or blocks when it's cached (its cache point) or has an environment after it. Undefined
 * when there's none (the API refuses an empty block).
 */
function systemOf(request: ModelRequest): BetaMessageStreamParams["system"] | undefined {
  if (!request.cache && !request.environment) return request.system;
  const blocks = [
    ...(request.system ? [{ type: "text" as const, text: request.system, ...(request.cache ? { cache_control: cacheControl(request.cache) } : {}) }] : []),
    ...(request.environment ? [{ type: "text" as const, text: request.environment }] : []),
  ];
  return blocks.length > 0 ? blocks : undefined;
}

/** A picture for the API: one of the four types it takes (native/attachments.ts makes only those). */
const imageBlock = (image: ModelImage): BetaImageBlockParam => ({
  type: "image",
  source: { type: "base64", media_type: image.mimeType as "image/png" | "image/jpeg" | "image/gif" | "image/webp", data: image.data },
});

/**
 * A message for the API, with what it says is new after it, as a system message: an answer Anthropic gave goes back
 * exactly as it came (its thinking included).
 */
function toParams(message: ModelMessage): BetaMessageParam[] {
  const param = toParam(message);
  return message.update ? [param, { role: "system", content: message.update }] : [param];
}

function toParam(message: ModelMessage): BetaMessageParam {
  if (message.role === "assistant" && message.raw?.provider === "anthropic") {
    return { role: "assistant", content: message.raw.content as BetaContentBlockParam[] };
  }
  const content = message.parts.map((part): BetaContentBlockParam => {
    switch (part.type) {
      case "text":
        return { type: "text", text: part.text };
      case "image":
        return imageBlock(part);
      case "document":
        return { type: "document", source: { type: "base64", media_type: "application/pdf", data: part.data }, ...(part.name ? { title: part.name } : {}) };
      case "tool_call":
        return { type: "tool_use", id: part.call.id, name: part.call.name, input: part.call.input };
      case "tool_result":
        return {
          type: "tool_result",
          tool_use_id: part.callId,
          // The pictures a tool shows (`view` of one) go with its text.
          content: part.images?.length ? [...(part.content ? [{ type: "text" as const, text: part.content }] : []), ...part.images.map(imageBlock)] : part.content,
          ...(part.isError ? { is_error: true } : {}),
        };
    }
  });
  return { role: message.role, content };
}

function fromAnswer(content: BetaContentBlock[]): { text: string; toolCalls: ModelToolCall[] } {
  let text = "";
  const toolCalls: ModelToolCall[] = [];
  for (const block of content) {
    if (block.type === "text") text += block.text;
    else if (block.type === "tool_use") toolCalls.push({ id: block.id, name: block.name, input: block.input });
  }
  return { text, toolCalls };
}

/** The parts of the SDK client the provider uses; tests pass a stand-in. */
export interface AnthropicClientLike {
  beta: {
    messages: {
      stream(
        body: BetaMessageStreamParams,
        options?: { signal?: AbortSignal; timeout?: number },
      ): { on(event: "text", listener: (delta: string) => void): unknown; finalMessage(): Promise<BetaMessage> };
    };
  };
}

/** Makes the SDK client: with this key, or with none, one that finds its own credentials. */
export type MakeAnthropicClient = (apiKey: string | undefined) => AnthropicClientLike;

const sdkClient: MakeAnthropicClient = (apiKey) => (apiKey ? new Anthropic({ apiKey }) : new Anthropic()) as unknown as AnthropicClientLike;

/** Where ARIA keeps the Anthropic API key you saved for its own runtime (the desktop app: the OS keychain). */
export interface AnthropicKeyStore {
  hasKey(): boolean;
  /** The key, or nothing when none is saved or it can't be read today. */
  getKey(): string | undefined;
  setKey(key: string | null): void;
}

export class AnthropicProvider implements ModelProvider {
  readonly name = "anthropic";
  private client: { key: string | undefined; client: AnthropicClientLike } | undefined;

  /**
   * `makeClient`: makes the SDK client (tests pass a stand-in). `savedKey`: the key you saved in Customize, read before
   * each request; a key saved, changed or removed since the last one takes a new client. Without it (stable ARIA has no
   * such field), or with no key saved, the client finds its own credentials.
   */
  constructor(
    private readonly makeClient: MakeAnthropicClient = sdkClient,
    private readonly savedKey?: () => string | undefined,
  ) {}

  models(): ProviderModel[] {
    return ANTHROPIC_MODELS.map(({ id, name, category, efforts, inputUsd, outputUsd, compactAt }) => ({
      id,
      name,
      ...(category ? { category } : {}),
      efforts,
      ...(inputUsd !== undefined ? { inputUsd } : {}),
      ...(outputUsd !== undefined ? { outputUsd } : {}),
      ...(compactAt !== undefined ? { compactAt } : {}),
    }));
  }

  async answer(request: ModelRequest): Promise<ModelAnswer> {
    const known = ANTHROPIC_MODELS.find((m) => m.id === request.model);
    const tools: BetaToolUnion[] = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: { ...tool.inputSchema, type: "object" },
      eager_input_streaming: true,
    }));
    const system = systemOf(request);
    const body: BetaMessageStreamParams = {
      model: request.model,
      max_tokens: MAX_TOKENS,
      ...(system !== undefined ? { system } : {}),
      messages: request.messages.flatMap(toParams),
      ...(request.cache ? { cache_control: cacheControl(request.cache) } : {}),
      ...(tools.length > 0 ? { tools } : {}),
      ...(request.effort ? { output_config: { effort: request.effort as "low" | "medium" | "high" | "xhigh" | "max" } } : {}),
      ...(known?.fallbacks ? { fallbacks: "default" as const } : {}),
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      betas: [...(known?.fallbacks ? [FALLBACK_BETA] : []), BINDING_BETA],
    };
    // Read outside the `try`: a keychain that can't be read says so in its own words.
    const key = this.savedKey?.() || undefined;
    let message: BetaMessage;
    try {
      message = await this.stream(body, request, key);
    } catch (error) {
      throw new Error(anthropicError(error, { keyField: this.savedKey !== undefined, savedKey: key !== undefined }), { cause: error });
    }
    const { text, toolCalls } = fromAnswer(message.content);
    return {
      message: {
        role: "assistant",
        parts: [...(text ? [{ type: "text" as const, text }] : []), ...toolCalls.map((call) => ({ type: "tool_call" as const, call }))],
        raw: { provider: "anthropic", content: message.content },
      },
      text,
      toolCalls,
      stop: stopOf(message.stop_reason),
      model: message.model,
      costUsd: answerCost(request.model, message.model, message.usage),
      tokens: conversationTokens(message.usage),
      ...droppedThinking(message),
    };
  }

  /** Streams one request to its final message; a tool input the SDK couldn't parse is asked for again, twice at most. */
  private async stream(body: BetaMessageStreamParams, request: ModelRequest, key: string | undefined): Promise<BetaMessage> {
    for (let attempt = 1; ; attempt++) {
      try {
        if (!this.client || this.client.key !== key) this.client = { key, client: this.makeClient(key) };
        const stream = this.client.client.beta.messages.stream(body, {
          ...(request.signal ? { signal: request.signal } : {}),
          ...(request.timeoutMs ? { timeout: request.timeoutMs } : {}),
        });
        if (request.onText) stream.on("text", request.onText);
        return await stream.finalMessage();
      } catch (error) {
        if (attempt >= 3 || !isUnparsedToolInput(error)) throw error;
      }
    }
  }
}

/**
 * The SDK couldn't parse a tool's streamed input at all (it says so with a plain AnthropicError, not an API error).
 * With `eager_input_streaming` that's the model's malformed JSON; the request is sent again.
 */
const isUnparsedToolInput = (error: unknown): boolean =>
  error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError) && /Unable to parse tool parameter JSON/.test(error.message);

/**
 * What to tell you about a failed request, in words (the SDK's typed errors say which kind it was). `keyField`: this
 * build has a field for the key (ARIA Preview); `savedKey`: the request used the key saved there.
 */
export function anthropicError(error: unknown, key: { keyField?: boolean; savedKey?: boolean } = {}): string {
  const howTo = key.keyField
    ? "Save a key under ARIA's own runtime in Customize › Models & budget, set ANTHROPIC_API_KEY, or sign in with `ant auth login`."
    : "Set ANTHROPIC_API_KEY, or sign in with `ant auth login`.";
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return key.savedKey
      ? "Anthropic didn't accept the key saved for ARIA's own runtime. Check it in Customize › Models & budget."
      : `Anthropic didn't accept ARIA's credentials. ${howTo}`;
  }
  if (error instanceof Anthropic.RateLimitError) return "Anthropic's rate limit was reached. Try again in a minute.";
  if (error instanceof Anthropic.NotFoundError) return `Anthropic doesn't know this model: ${error.message}`;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "Anthropic didn't answer in time.";
  if (error instanceof Anthropic.APIConnectionError) return "ARIA couldn't reach Anthropic.";
  if (error instanceof Anthropic.APIError) return `Anthropic: ${error.message}`;
  if (error instanceof Error && /credential|api key|apiKey|authToken/i.test(error.message)) {
    return `ARIA found no Anthropic credentials. ${howTo}`;
  }
  return error instanceof Error ? error.message : String(error);
}
