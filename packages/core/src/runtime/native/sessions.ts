/**
 * Where ARIA's own runtime keeps its sessions (docs/standalone-harness-plan.md, Phase 3): each one as a log of events in
 * ARIA's store (`native_session_events`), so a conversation outlives ARIA as Copilot's sessions do. The log holds the
 * conversation as the model gets it (each message as it's added, its answers exactly as they came) and the transcript
 * the inspector reads. A session resumes by playing its log again (`replay`). When the conversation is summarized to make
 * room (`context.ts`), the log is written again, shorter: the steps, and the conversation as it is now.
 */
import type { TranscriptEntry } from "@aria/protocol";
import { addUpdate, type HistoryChange } from "./loop.ts";
import type { ModelMessage, ModelToolCall } from "./model.ts";
import type { SessionPrefix } from "./prefix.ts";

/** One event in a session's log. */
export type SessionEvent =
  /** The session was made (so it exists before its first message, as one of Copilot's does). */
  | { type: "created" }
  /** The conversation grew: a message was added, or parts joined to the last one. */
  | HistoryChange
  /** A step of the transcript, new or changed: the last one with an id is the one that counts. */
  | { type: "entry"; entry: TranscriptEntry }
  /** The system prompt and environment the conversation sends (prefix.ts), new or changed: the last one counts. */
  | { type: "prefix"; prefix: SessionPrefix }
  /** How many tokens the conversation fills after an answer (when to summarize it). */
  | { type: "tokens"; tokens: number }
  /** The whole conversation from here on: what's left after it was summarized. */
  | { type: "history"; messages: ModelMessage[] };

/** The table in ARIA's store that keeps the sessions (`Store` has it). */
export interface NativeSessionStore {
  nativeSessionExists(sessionId: string): boolean;
  /** Its events in the order they came, each as it was given (one that can't be read is left out). */
  nativeSessionEvents(sessionId: string): unknown[];
  /** Adds events after the ones it has, all or none. */
  appendNativeSessionEvents(sessionId: string, events: readonly unknown[]): void;
  /** Writes the session's events again, these instead of the ones it had, all or none. */
  replaceNativeSessionEvents(sessionId: string, events: readonly unknown[]): void;
  deleteNativeSession(sessionId: string): void;
}

/** A store in memory, until ARIA's own is given (`useSessionStore`): tests, and runs without the engine. */
export class MemorySessionStore implements NativeSessionStore {
  private readonly sessions = new Map<string, string[]>();

  nativeSessionExists(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  nativeSessionEvents(sessionId: string): unknown[] {
    return (this.sessions.get(sessionId) ?? []).map((json) => JSON.parse(json) as unknown);
  }

  appendNativeSessionEvents(sessionId: string, events: readonly unknown[]): void {
    // As text, as ARIA's store keeps them: what's kept doesn't change when the session changes its own copy.
    const json = events.map((event) => JSON.stringify(event));
    this.sessions.set(sessionId, [...(this.sessions.get(sessionId) ?? []), ...json]);
  }

  replaceNativeSessionEvents(sessionId: string, events: readonly unknown[]): void {
    this.sessions.set(sessionId, events.map((event) => JSON.stringify(event)));
  }

  deleteNativeSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
}

/** What a session's log plays back to. */
export interface ReplayedSession {
  history: ModelMessage[];
  transcript: Map<string, TranscriptEntry>;
  /** The highest number in the ids the session made (`<prefix>-<session id>-<n>`): new ones go on after it. */
  counter: number;
  /** Tool calls the model's last answer made that never got a result: ARIA closed while they ran, or before. */
  interrupted: ModelToolCall[];
  /** How many tokens the conversation filled after its last answer, when that was said (and nothing reset it since). */
  tokens?: number;
  /** What the conversation sends before it, unless it starts fresh at the next turn (new, or just summarized). */
  prefix?: SessionPrefix;
}

const isEvent = (value: unknown): value is SessionEvent =>
  typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";

/** Plays a session's log back to its conversation and transcript. An event it doesn't know is skipped. */
export function replay(sessionId: string, events: readonly unknown[]): ReplayedSession {
  const history: ModelMessage[] = [];
  const transcript = new Map<string, TranscriptEntry>();
  let tokens: number | undefined;
  let prefix: SessionPrefix | undefined;
  for (const event of events) {
    if (!isEvent(event)) continue;
    switch (event.type) {
      case "message":
        history.push(event.message);
        break;
      case "parts": {
        const last = history.at(-1);
        if (last) last.parts.push(...event.parts);
        else history.push({ role: "user", parts: event.parts });
        break;
      }
      case "update": {
        const last = history.at(-1);
        if (last) addUpdate(last, event.text);
        break;
      }
      case "prefix":
        prefix = event.prefix;
        break;
      case "entry":
        transcript.set(event.entry.id, event.entry);
        break;
      case "tokens":
        tokens = event.tokens;
        break;
      case "history":
        history.splice(0, history.length, ...event.messages);
        tokens = undefined;
        prefix = undefined;
        break;
    }
  }
  const suffix = new RegExp(`-${sessionId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d+)$`);
  let counter = 0;
  for (const id of transcript.keys()) {
    const n = Number(suffix.exec(id)?.[1] ?? 0);
    if (n > counter) counter = n;
  }
  // The model's results come in the message after its answer: an answer that's last, and called tools, never got them.
  const last = history.at(-1);
  const interrupted = last?.role === "assistant" ? last.parts.flatMap((part) => (part.type === "tool_call" ? [part.call] : [])) : [];
  return { history, transcript, counter, interrupted, ...(tokens !== undefined ? { tokens } : {}), ...(prefix ? { prefix } : {}) };
}
