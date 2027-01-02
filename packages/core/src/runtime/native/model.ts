/**
 * The model interface of ARIA's own runtime (docs/standalone-harness-plan.md, Phase 1): one shape for every provider, so
 * the loop doesn't care whose model answers. Messages go in; streamed text, tool calls, what it cost and why it stopped
 * come out. Anthropic (`anthropic.ts`), OpenAI (`openai.ts`), and local models through Ollama (`ollama.ts`).
 */

/** A tool as the model sees it: its name, what it's for, and its arguments as JSON schema (`tools.ts`). */
export interface ModelToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ModelToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** A picture, in base64, of a type the provider takes (attachments.ts: `IMAGE_TYPES`). */
export interface ModelImage {
  mimeType: string;
  data: string;
  name?: string;
}

export type ModelPart =
  | { type: "text"; text: string }
  /** A picture you attached (Phase 3). */
  | ({ type: "image" } & ModelImage)
  /** A PDF you attached, in base64 (Phase 3). */
  | { type: "document"; mimeType: string; data: string; name?: string }
  | { type: "tool_call"; call: ModelToolCall }
  /** A tool's result: its text, and the pictures it shows (`view` of a picture). */
  | { type: "tool_result"; callId: string; content: string; images?: ModelImage[]; isError?: boolean };

export interface ModelMessage {
  role: "user" | "assistant";
  parts: ModelPart[];
  /**
   * An answer as its provider gave it (its thinking included), sent back unchanged when the same provider is asked
   * again: a provider may refuse a conversation whose earlier answers were changed.
   */
  raw?: { provider: string; content: unknown };
  /**
   * On a user message: what's new in the system prompt or the environment since the conversation started (prefix.ts),
   * for the model to get after this message with the system prompt's authority.
   */
  update?: string;
}

/** Why the model stopped: it answered, it wants tools run, it ran out of room, or it declined. */
export type ModelStop = "end" | "tool_calls" | "max_tokens" | "refusal" | "other";

/** How long the provider keeps a prompt to read back (prompt caching): `5m` for calls minutes apart, `1h` across pauses. */
export type CacheTime = "5m" | "1h";

export interface ModelRequest {
  /** The provider's own id for the model (`claude-haiku-5-5`, without `anthropic/`). */
  model: string;
  effort?: string;
  /** The system prompt: what stays the same from call to call (cached with the tools). */
  system: string;
  /**
   * The date and the folder: sent after the system prompt, past its cache point. A conversation sends the ones it started
   * with; later ones are in a message's `update`.
   */
  environment?: string;
  /**
   * Keep the prompt in the provider's cache this long, so the next call reads it back for a fraction of the price: the
   * tools, the system prompt and the conversation so far. None for a call made once (a summary): writing the cache
   * costs more than sending the prompt, and nothing would read it.
   */
  cache?: CacheTime;
  messages: readonly ModelMessage[];
  tools: readonly ModelToolSpec[];
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Each piece of the answer's text as it arrives. */
  onText?: (delta: string) => void;
}

export interface ModelAnswer {
  message: ModelMessage;
  text: string;
  toolCalls: ModelToolCall[];
  stop: ModelStop;
  /** The model that answered: another one when the requested model declined and the provider fell back. */
  model: string;
  /** What the answer cost in US dollars, every attempt included (0 for a local model or one without a price). */
  costUsd: number;
  /**
   * How many tokens the conversation fills after this answer: the prompt it answered and the answer itself. It says when
   * to summarize the conversation (`ProviderModel.compactAt`); none when the provider doesn't say.
   */
  tokens?: number;
  /** Earlier thinking the provider left out because something sent before it changed (the model answered without it). */
  droppedThinking?: number;
}

/** A model a provider offers: its own id, and its prices in US dollars per million tokens (none: it costs nothing). */
export interface ProviderModel {
  id: string;
  name: string;
  /** The picker category ARIA's picks look for (lightweight, versatile, powerful), as Copilot's models have. */
  category?: string;
  efforts: string[];
  inputUsd?: number;
  outputUsd?: number;
  /**
   * How many tokens a conversation may fill before ARIA's own runtime summarizes it, at the start of the next turn
   * (docs/standalone-harness-plan.md, Phase 3): well inside the model's window, and below the step where a long prompt
   * costs more. None: it's never summarized.
   */
  compactAt?: number;
  /** False when it can't call tools: it runs only the sessions that call none (the Utility summaries). */
  tools?: false;
}

export interface ModelProvider {
  /** The prefix of its models' ids in ARIA (`anthropic` for `anthropic/claude-haiku-5-5`). */
  readonly name: string;
  models(): ProviderModel[];
  /**
   * Whether it has what it needs to answer (a key): its models are offered only then, so ARIA never picks one that
   * can't run. Without it, they always are (Anthropic's SDK finds its own credentials, which ARIA can't see).
   */
  ready?(): boolean;
  /** Looks again for the models it offers, before the runtime lists them (Ollama's: those pulled on this PC). It doesn't throw. */
  refresh?(): Promise<void>;
  answer(request: ModelRequest): Promise<ModelAnswer>;
}

/** Where ARIA keeps a provider's API key you saved for its own runtime (the desktop app: the OS keychain). */
export interface ApiKeyStore {
  hasKey(): boolean;
  /** The key, or nothing when none is saved or it can't be read today. */
  getKey(): string | undefined;
  setKey(key: string | null): void;
}

/**
 * Local models from Ollama, which ARIA Preview's runtime section turns on (D96). Off, ARIA doesn't connect to Ollama and
 * offers none of its models.
 */
export interface LocalModelSource {
  /** Where it looks: `OLLAMA_HOST`, else Ollama's own address on this PC. */
  readonly host: string;
  isOn(): boolean;
  setOn(on: boolean): void;
  /** What it found the last time it looked: how many models it offers, or why none. Nothing before it looked. */
  found(): { models: number; problem?: string } | undefined;
}

/** The text of a message's text parts. */
export const textOf = (message: ModelMessage): string =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
