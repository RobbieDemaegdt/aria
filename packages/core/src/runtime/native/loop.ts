/**
 * The loop of ARIA's own runtime (docs/standalone-harness-plan.md, Phase 1). One turn: your message goes to the model;
 * each tool call it makes goes through the policy and then the tool, and the results go back; that repeats until the
 * model answers, a limit on model calls or the time is reached, or the turn is stopped. It reports what happens as the
 * Copilot adapter does, in `RuntimeEvent`s and `TranscriptEntry`s, so the window and the inspector don't change.
 *
 * The conversation only grows: an answer goes back to the model as it came (`ModelMessage.raw`), and a tool call that
 * didn't run still gets a result, so the history stays one the provider accepts.
 */
import type { TranscriptAttachment, TranscriptEntry } from "@aria/protocol";
import type { AnyAriaTool, PermissionAsk, PermissionVerdict, PolicyDecider, RuntimeEvent } from "../types.ts";
import type { McpTool } from "./mcp.ts";
import type { CacheTime, ModelAnswer, ModelImage, ModelMessage, ModelPart, ModelProvider, ModelToolCall, ModelToolSpec } from "./model.ts";
import { parseInput, resultText, toolSpec, type AnyBuiltinTool } from "./tools.ts";

/** Where a tool's arguments, result and error are cut in the transcript (as the Copilot adapter cuts them). */
const MAX_TOOL_TEXT = 4_000;
/** Model calls one turn may make (each round of tool calls is one more). */
const MAX_MODEL_CALLS = 25;

/** How a turn changes the conversation: a message added, or parts joined to the last one (both user messages). */
export type HistoryChange = { type: "message"; message: ModelMessage } | { type: "parts"; parts: ModelPart[] } | { type: "update"; text: string };

export interface TurnOptions {
  provider: ModelProvider;
  /** The provider's own id for the model. */
  model: string;
  effort?: string;
  system: string;
  /** What changes from day to day (`ModelRequest.environment`). */
  environment?: string;
  /** What's new since the conversation started, said after this turn's message (`ModelMessage.update`). */
  update?: string;
  /** How long the provider keeps the prompt to read back between this turn's calls and the next turn's (`ModelRequest.cache`). */
  cache?: CacheTime;
  /** What you attached, as the model gets it (attachments.ts): it goes in your message, before its text. */
  attachmentParts?: readonly ModelPart[];
  /** What you attached, as the transcript shows it on your message. */
  attachments?: TranscriptAttachment[];
  /** The conversation so far; the turn's messages are added to it. */
  history: ModelMessage[];
  /** Each change to `history` as it's made, for a session that's kept (the native runtime's store). */
  onHistory?: (change: HistoryChange) => void;
  /** How many tokens the conversation fills after each answer, when the provider says (`ModelAnswer.tokens`). */
  onTokens?: (tokens: number) => void;
  tools: readonly AnyAriaTool[];
  /**
   * The runtime's own tools (`view`, `glob`, `grep`, `skill`: builtins.ts). Each asks the policy for every path it reads
   * (`{ kind: "read", path }`); the transcript shows only a refusal, as Copilot's runtime asks only outside its folder.
   */
  builtins?: readonly AnyBuiltinTool[];
  /** The MCP servers' tools in the session's scope; an ARIA tool or a built-in one of the same name wins. */
  mcpTools?: readonly McpTool[];
  /**
   * Asked before a tool that changes something runs (a read-only one runs without asking), and before every MCP call,
   * as Copilot's runtime asks: `{ kind: "mcp", server, tool: <wire name>, args }`.
   */
  policy?: PolicyDecider;
  /** Each MCP call that succeeded: the tool's wire name and the server's whole answer (the model's copy may be cut). */
  onMcpResult?: (wireName: string, result: unknown) => void;
  /**
   * Told each MCP call's end, with the answer's whole texts (`failed`: there is none). What it returns is what the model
   * gets in place of an answer (undefined: the answer as it is). The tracker drafter's `shapeResult` (D98).
   */
  shapeMcpResult?: (answer: { tool: string; texts: readonly string[]; failed?: boolean }) => string | undefined;
  maxModelCalls?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** A new id, unique in the session. */
  newId: (prefix: string) => string;
  emit: (event: RuntimeEvent) => void;
  record: (entry: TranscriptEntry) => void;
  /** How much earlier thinking a model call went without (`ModelAnswer.droppedThinking`). */
  onDroppedThinking?: (blocks: number) => void;
  /** What each model call cost, in US dollars. */
  onCost: (usd: number) => void;
}

export type TurnResult = { ok: true; text: string; model: string } | { ok: false; error: string; cancelled?: boolean; timedOut?: boolean };

function cut(field: "args" | "result" | "error", value: string): Record<string, string | number> {
  return value.length > MAX_TOOL_TEXT ? { [field]: value.slice(0, MAX_TOOL_TEXT), [`${field}Cut`]: value.length - MAX_TOOL_TEXT } : { [field]: value };
}

/**
 * Adds a user message, or joins it to the last one when that's a user message too (tool results the model hasn't seen),
 * and says which to `onHistory`.
 */
function addUser(options: Pick<TurnOptions, "history" | "onHistory">, parts: ModelPart[]): void {
  const { history } = options;
  const last = history.at(-1);
  if (last?.role === "user") {
    last.parts.push(...parts);
    options.onHistory?.({ type: "parts", parts });
  } else {
    const message: ModelMessage = { role: "user", parts };
    history.push(message);
    options.onHistory?.({ type: "message", message });
  }
}

/** Says what's new after the message just added (a user message): joined to what it already says. */
export function addUpdate(message: ModelMessage, text: string): void {
  message.update = message.update ? `${message.update}\n\n${text}` : text;
}

/** Runs one turn for this message. Emits `turn_start` first and `idle` last, whatever happens in between. */
export async function runTurn(prompt: string, options: TurnOptions): Promise<TurnResult> {
  const { provider, history, emit, record, newId } = options;
  const fullModel = `${provider.name}/${options.model}`;
  const deadline = new AbortController();
  const timer = options.timeoutMs ? setTimeout(() => deadline.abort(), options.timeoutMs) : undefined;
  const onAbort = () => deadline.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) deadline.abort();
  const ariaNames = new Set(options.tools.map((t) => t.name));
  const builtins = (options.builtins ?? []).filter((t) => !ariaNames.has(t.name));
  const ownNames = new Set([...ariaNames, ...builtins.map((t) => t.name)]);
  const mcpTools = (options.mcpTools ?? []).filter((t) => !ownNames.has(t.name));
  const specs: ModelToolSpec[] = [
    ...options.tools.map(toolSpec),
    ...builtins.map(toolSpec),
    ...mcpTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
  ];

  const fail = (error: string, timedOut?: boolean): TurnResult => {
    record({ kind: "info", id: newId("error"), at: Date.now(), level: "error", text: error });
    emit({ type: "error", message: error });
    return { ok: false, error, ...(timedOut ? { timedOut } : {}) };
  };

  addUser(options, [...(options.attachmentParts ?? []), { type: "text", text: prompt }]);
  if (options.update) {
    addUpdate(history.at(-1)!, options.update);
    options.onHistory?.({ type: "update", text: options.update });
  }
  record({ kind: "user", id: newId("user"), at: Date.now(), text: prompt, ...(options.attachments?.length ? { attachments: options.attachments } : {}) });
  emit({ type: "turn_start" });
  try {
    for (let call = 1; call <= (options.maxModelCalls ?? MAX_MODEL_CALLS); call++) {
      // Stopped or out of time while the tools ran: the model isn't asked again.
      if (options.signal?.aborted) return { ok: false, error: "Cancelled.", cancelled: true };
      if (deadline.signal.aborted) return fail("The model didn't finish in time.", true);
      const messageId = newId("message");
      let answer: ModelAnswer;
      try {
        answer = await provider.answer({
          model: options.model,
          ...(options.effort ? { effort: options.effort } : {}),
          system: options.system,
          ...(options.environment ? { environment: options.environment } : {}),
          ...(options.cache ? { cache: options.cache } : {}),
          messages: history,
          tools: specs,
          signal: deadline.signal,
          onText: (text) => emit({ type: "delta", messageId, text }),
        });
      } catch (error) {
        if (options.signal?.aborted) return { ok: false, error: "Cancelled.", cancelled: true };
        if (deadline.signal.aborted) return fail("The model didn't finish in time.", true);
        return fail(error instanceof Error ? error.message : String(error));
      }
      history.push(answer.message);
      options.onHistory?.({ type: "message", message: answer.message });
      options.onCost(answer.costUsd);
      if (answer.tokens !== undefined) options.onTokens?.(answer.tokens);
      if (answer.droppedThinking) options.onDroppedThinking?.(answer.droppedThinking);
      const served = `${provider.name}/${answer.model}`;
      if (answer.model !== options.model) {
        emit({ type: "warning", warningType: "fallback", message: `${fullModel} declined this request; ${served} answered it.` });
      }

      if (answer.text.trim()) record({ kind: "assistant", id: messageId, at: Date.now(), text: answer.text });
      if (answer.stop === "refusal" || answer.stop === "max_tokens") {
        // A refusal or a cut-off answer can end inside a tool call: none of them runs.
        if (answer.toolCalls.length > 0) addUser(options, answer.toolCalls.map((c) => ({ type: "tool_result", callId: c.id, content: "Not run: the answer stopped early.", isError: true })));
        if (answer.text.trim()) emit({ type: "message", messageId, text: answer.text, model: served });
        return fail(answer.stop === "refusal" ? "The model declined to answer." : "The answer ran out of room before it ended.");
      }
      if (answer.toolCalls.length === 0) {
        emit({ type: "message", messageId, text: answer.text, model: served });
        return { ok: true, text: answer.text, model: served };
      }
      if (answer.text.trim()) emit({ type: "message", messageId, text: answer.text, model: served });

      const results: ModelPart[] = [];
      for (const toolCall of answer.toolCalls) {
        results.push(await runTool(toolCall, options, builtins, mcpTools, deadline.signal));
      }
      addUser(options, results);
    }
    return fail(`The turn stopped after ${options.maxModelCalls ?? MAX_MODEL_CALLS} model calls.`);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
    emit({ type: "idle" });
  }
}

/**
 * One tool call: the schema check, the policy (for a tool that changes something, for every MCP call, and for each path
 * a built-in tool reads), then the tool. An MCP tool shows as `<server>/<tool>` in the transcript, as on Copilot's runtime.
 */
async function runTool(call: ModelToolCall, options: TurnOptions, builtins: readonly AnyBuiltinTool[], mcpTools: readonly McpTool[], signal: AbortSignal): Promise<ModelPart> {
  const { emit, record } = options;
  const tool = options.tools.find((t) => t.name === call.name);
  const builtin = tool ? undefined : builtins.find((t) => t.name === call.name);
  const mcp = tool || builtin ? undefined : mcpTools.find((t) => t.name === call.name);
  const at = Date.now();
  const step: TranscriptEntry = { kind: "tool", id: call.id, at, name: mcp ? `${mcp.server}/${mcp.tool}` : call.name, ...cut("args", JSON.stringify(call.input ?? null, null, 1)) };
  record(step);
  emit({ type: "tool_start", toolCallId: call.id, toolName: mcp?.wireName ?? call.name });

  const finish = (success: boolean, text: string, images?: ModelImage[]): ModelPart => {
    record({ ...step, success, ms: Date.now() - at, ...cut(success ? "result" : "error", text) } as TranscriptEntry);
    emit({ type: "tool_end", toolCallId: call.id, success });
    return { type: "tool_result", callId: call.id, content: text, ...(images?.length ? { images } : {}), ...(success ? {} : { isError: true }) };
  };
  /** Asks the policy, and says in the transcript what it said: undefined when it may run, else why not. */
  const refusal = async (ask: PermissionAsk, detail: string): Promise<string | undefined> => {
    const verdict: PermissionVerdict = options.policy ? await options.policy.decide(ask) : { approve: false, reason: "Nothing can approve it here." };
    record({ kind: "permission", id: `permission-${call.id}`, at: Date.now(), detail, approved: verdict.approve, ...(verdict.approve ? {} : { reason: verdict.reason }), toolCallId: call.id });
    if (verdict.approve) return undefined;
    return verdict.unavailable ? "The user isn't available to approve it." : `Not allowed: ${verdict.reason}`;
  };

  if (mcp) {
    const problem = mcp.check(call.input);
    if (problem) return finish(false, problem);
    const args = call.input as Record<string, unknown>;
    const refused = await refusal({ kind: "mcp", server: mcp.server, tool: mcp.wireName, args }, `Use ${mcp.wireName}`);
    if (refused) return finish(false, refused);
    const result = await mcp.call(args, signal);
    if (!result.isError) {
      try {
        options.onMcpResult?.(mcp.wireName, result.result ?? result.text);
      } catch {
        // What the caller makes of a result is its own business: the model still gets it, and the turn goes on.
      }
    }
    let text = result.text;
    try {
      const answer = result.isError ? { texts: [], failed: true } : { texts: result.texts ?? [result.text] };
      const shorter = options.shapeMcpResult?.({ tool: mcp.wireName, ...answer });
      if (!result.isError) text = shorter ?? text;
    } catch {
      // As above: the model still gets the answer.
    }
    return finish(!result.isError, text);
  }

  if (builtin) {
    const input = parseInput(builtin, call.input);
    if (!input.ok) return finish(false, input.error);
    const mayRead = async (target: string): Promise<string | undefined> => {
      const verdict: PermissionVerdict = options.policy ? await options.policy.decide({ kind: "read", path: target }) : { approve: false, reason: "Nothing can approve it here." };
      if (verdict.approve) return undefined;
      record({ kind: "permission", id: `permission-${call.id}`, at: Date.now(), detail: `Read ${target}`, approved: false, reason: verdict.reason, toolCallId: call.id });
      return verdict.unavailable ? "The user isn't available to approve it." : `Not allowed: ${verdict.reason}`;
    };
    try {
      const result = await builtin.run(input.args, { mayRead, signal });
      return typeof result === "string" ? finish(true, result) : finish(true, result.text, result.images);
    } catch (error) {
      if (signal.aborted) return finish(false, "Cancelled.");
      return finish(false, error instanceof Error ? error.message : String(error));
    }
  }

  if (!tool) return finish(false, `There's no tool named ${call.name}.`);
  const input = parseInput(tool, call.input);
  if (!input.ok) return finish(false, input.error);
  if (!tool.readOnly) {
    const refused = await refusal({ kind: "custom-tool", tool: tool.name }, `Use ${tool.name}`);
    if (refused) return finish(false, refused);
  }
  try {
    return finish(true, resultText(await tool.handler(input.args)));
  } catch (error) {
    return finish(false, error instanceof Error ? error.message : String(error));
  }
}
