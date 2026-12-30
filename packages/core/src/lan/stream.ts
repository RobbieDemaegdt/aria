/**
 * ARIA's events, for devices that come and go (D109). Each event has a number. A device that was away for a moment asks from
 * where it was and gets what it missed; one that was away for longer is told to read everything again. In the window events
 * and answers arrive in order, and the window counts on that: with the number in each answer, a device can wait for the
 * events that came before it.
 */
import { randomUUID } from "node:crypto";
import type { EngineEvent, LanStreamMessage } from "@aria/protocol";

/** Where a device's stream is written to: a response, or a test's list. */
export interface StreamSink {
  /** False once what's waiting to be sent is more than it takes. */
  write(text: string): boolean;
  end(): void;
}

/** Kept for a device that comes back: a few minutes of a busy ARIA. */
const KEPT_EVENTS = 5_000;
const KEPT_CHARS = 8_000_000;
/** Pieces of a reply are put together for this long: the text still flows, in a tenth of the messages. */
const DELTA_MS = 100;

interface Kept {
  seq: number;
  line: string;
  /** Steps of a session: only for the ones that have it open. */
  taskId?: string;
  /** Steps of ARIA's own session: only while the inspector is open there. */
  inspector?: true;
  /** Only for ARIA's app on another computer, which can show it (docs/linux-plan.md, Phase I). */
  toast?: true;
}

interface Listener {
  sink: StreamSink;
  tasks: Set<string>;
  inspecting: boolean;
  toasts: boolean;
  sent: number;
}

const line = (message: LanStreamMessage): string => `${JSON.stringify(message)}\n`;

export class EventStream {
  /** Another run of ARIA counts from the start again. */
  readonly run = randomUUID();
  private seq = 0;
  private kept: Kept[] = [];
  private chars = 0;
  /** What was dropped from the front, up to this number. */
  private dropped = 0;
  private readonly listeners = new Map<string, Listener>();
  private readonly deltas = new Map<string, string>();
  private deltaTimer: NodeJS.Timeout | undefined;

  /** The number of the last event, for an answer that goes out now. */
  get last(): number {
    this.flushDeltas();
    return this.seq;
  }

  publish(event: EngineEvent): void {
    if (event.type === "delta") {
      this.deltas.set(event.itemId, (this.deltas.get(event.itemId) ?? "") + event.text);
      this.deltaTimer ??= setTimeout(() => this.flushDeltas(), DELTA_MS);
      return;
    }
    this.flushDeltas();
    this.add(event);
  }

  /** A device's page connects: `after` is the last event it has, of `run`. `id` is the page's own. */
  connect(id: string, sink: StreamSink, from: { run?: string | undefined; after?: number | undefined; tasks?: readonly string[]; inspecting?: boolean; toasts?: boolean }): () => void {
    this.flushDeltas();
    this.listeners.get(id)?.sink.end();
    const known = from.run === this.run && from.after !== undefined && from.after <= this.seq && from.after >= this.dropped;
    const listener: Listener = { sink, tasks: new Set(from.tasks), inspecting: from.inspecting === true, toasts: from.toasts === true, sent: this.seq };
    this.listeners.set(id, listener);
    const start = known ? from.after! : this.seq;
    listener.sent = start;
    sink.write(line({ kind: "hello", run: this.run, seq: start, reset: from.run !== undefined && !known }));
    if (known) for (const event of this.kept) if (event.seq > start) this.send(id, listener, event);
    this.mark(id);
    return () => {
      if (this.listeners.get(id) === listener) this.listeners.delete(id);
    };
  }

  /** From now on this page gets the steps of a session it opened. */
  follow(id: string, what: { taskId: string } | "inspector" | "no inspector"): void {
    const listener = this.listeners.get(id);
    if (!listener) return;
    if (typeof what === "object") listener.tasks.add(what.taskId);
    else listener.inspecting = what === "inspector";
  }

  /** Tells a page how far the events are, when the last ones weren't for it. */
  mark(id: string): void {
    const listener = this.listeners.get(id);
    if (!listener || listener.sent >= this.seq) return;
    listener.sent = this.seq;
    this.write(id, listener, line({ kind: "seq", seq: this.seq }));
  }

  /** Something small now and then, so both sides notice a connection that's gone. */
  beat(): void {
    this.flushDeltas();
    for (const [id, listener] of this.listeners) {
      listener.sent = this.seq;
      this.write(id, listener, line({ kind: "seq", seq: this.seq }));
    }
  }

  close(): void {
    clearTimeout(this.deltaTimer);
    this.deltaTimer = undefined;
    for (const { sink } of this.listeners.values()) sink.end();
    this.listeners.clear();
  }

  private flushDeltas(): void {
    clearTimeout(this.deltaTimer);
    this.deltaTimer = undefined;
    const deltas = [...this.deltas];
    this.deltas.clear();
    for (const [itemId, text] of deltas) this.add({ type: "delta", itemId, text });
  }

  private add(event: EngineEvent): void {
    const seq = ++this.seq;
    const kept: Kept = {
      seq,
      line: line({ kind: "event", seq, event }),
      ...(event.type === "transcript" ? { taskId: event.taskId } : {}),
      ...(event.type === "conductor_transcript" ? { inspector: true as const } : {}),
      ...(event.type === "toast" ? { toast: true as const } : {}),
    };
    this.kept.push(kept);
    this.chars += kept.line.length;
    while (this.kept.length > KEPT_EVENTS || this.chars > KEPT_CHARS) {
      const gone = this.kept.shift()!;
      this.chars -= gone.line.length;
      this.dropped = gone.seq;
    }
    for (const [id, listener] of this.listeners) this.send(id, listener, kept);
  }

  private send(id: string, listener: Listener, event: Kept): void {
    if ((event.taskId !== undefined && !listener.tasks.has(event.taskId)) || (event.inspector && !listener.inspecting) || (event.toast && !listener.toasts)) return;
    listener.sent = event.seq;
    this.write(id, listener, event.line);
  }

  /** A page that doesn't keep up is let go: it connects again and gets what it missed, or reads everything again. */
  private write(id: string, listener: Listener, text: string): void {
    if (listener.sink.write(text)) return;
    if (this.listeners.get(id) === listener) this.listeners.delete(id);
    listener.sink.end();
  }
}
