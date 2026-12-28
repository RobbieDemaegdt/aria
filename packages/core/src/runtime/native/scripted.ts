/**
 * A scripted model for ARIA's own runtime: tests (and offline runs) give it the answers, and it plays them as a
 * provider would, streaming the text and calling tools. No network.
 */
import type { ModelAnswer, ModelProvider, ModelRequest, ModelStop, ModelToolCall, ProviderModel } from "./model.ts";

export interface ScriptedAnswer {
  text?: string;
  toolCalls?: Array<{ name: string; input: unknown }>;
  /** Default: `tool_calls` when it calls tools, else `end`. */
  stop?: ModelStop;
  /** The model that answers (default: the one asked), as when a provider falls back. */
  model?: string;
  costUsd?: number;
  /** How many tokens the conversation fills after this answer (`ModelAnswer.tokens`). */
  tokens?: number;
  /** The request fails with this message instead. */
  error?: string;
}

export class ScriptedProvider implements ModelProvider {
  /** Every request it got, with the conversation as it was then. */
  readonly requests: ModelRequest[] = [];
  private readonly answers: ScriptedAnswer[] = [];
  private calls = 0;

  constructor(
    readonly name = "anthropic",
    private readonly catalog: ProviderModel[] = [{ id: "fake-light", name: "Fake Light (native)", category: "lightweight", efforts: ["low", "high"], inputUsd: 1, outputUsd: 5 }],
  ) {}

  /** Adds answers to play, in order. Without one left, it answers with an empty message. */
  script(...answers: ScriptedAnswer[]): void {
    this.answers.push(...answers);
  }

  models(): ProviderModel[] {
    return this.catalog;
  }

  async answer(request: ModelRequest): Promise<ModelAnswer> {
    this.requests.push({ ...request, messages: request.messages.map((m) => ({ ...m, parts: [...m.parts] })) });
    if (request.signal?.aborted) throw new Error("aborted");
    const next = this.answers.shift() ?? {};
    if (next.error) throw new Error(next.error);
    const text = next.text ?? "";
    for (const piece of text.match(/[\s\S]{1,8}/g) ?? []) request.onText?.(piece);
    const toolCalls: ModelToolCall[] = (next.toolCalls ?? []).map((call) => ({ id: `call-${++this.calls}`, name: call.name, input: call.input }));
    return {
      message: {
        role: "assistant",
        parts: [...(text ? [{ type: "text" as const, text }] : []), ...toolCalls.map((call) => ({ type: "tool_call" as const, call }))],
      },
      text,
      toolCalls,
      stop: next.stop ?? (toolCalls.length > 0 ? "tool_calls" : "end"),
      model: next.model ?? request.model,
      costUsd: next.costUsd ?? 0,
      ...(next.tokens !== undefined ? { tokens: next.tokens } : {}),
    };
  }
}
