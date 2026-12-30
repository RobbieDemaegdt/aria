/**
 * ARIA on another device (docs/lan-access-plan.md, D109): the connection to the PC, in place of the window's IPC. It gives the
 * same promises as IPC: an answer comes after the events that came before it, nothing is done twice, and nothing is missed,
 * also when the phone was asleep. No React and no DOM beyond what it's given, so it's tested against the real server.
 */
import type { ActionName } from "@aria/protocol/channels";
import type { EngineEvent, LanAnswer, LanStreamMessage } from "@aria/protocol";
import { say } from "../pc";

/** `offline`: it keeps trying. `unpaired`: this device was removed, or never added. */
export type LinkState = "connecting" | "online" | "offline" | "unpaired";

export interface PcConnectionOptions {
  token: string;
  fetch: typeof fetch;
  onLink: (state: LinkState) => void;
  /** Events were missed: everything has to be read again. */
  onReset: () => void;
  /** Asks you for the PIN and gives it to the PC. False: you didn't. */
  askPin: () => Promise<boolean>;
  visible: () => boolean;
  /** Whether the browser trusts ARIA's certificate, once that's known: the PC shows it. */
  trusts?: () => boolean | undefined;
  /** ARIA's app shows this page, and can show toasts. */
  toasts?: boolean;
  /** For tests. */
  waitMs?: number;
}

/** No word from the PC for this long (it says something every 20 s), and the connection counts as gone. */
const SILENT_MS = 45_000;
const RETRY_MS = [250, 500, 1_000, 2_000, 5_000];
/** A tap waits this long for a connection that's just gone. After that it says so, rather than acting much later. */
export const WAIT_MS = 8_000;

/** Also without `crypto.randomUUID`, which a page behind a certificate warning may not have. */
export function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class PcConnection {
  /** This page: another tab of the same device is another one. */
  private readonly page = newId();
  private readonly listeners = new Set<(event: EngineEvent) => void>();
  private state: LinkState = "connecting";
  private run: string | undefined;
  /** The last event that's here. */
  private seen = 0;
  /** Sessions whose steps this page wants, the last ones opened; and ARIA's own while the inspector is open. */
  private readonly tasks = new Set<string>();
  private inspecting = false;
  private readonly waiting = new Set<() => void>();
  private abort: AbortController | undefined;
  /** Ends the pause before the next try. */
  private hurry: (() => void) | undefined;
  private heardAt = 0;
  private stopped = false;

  constructor(private readonly options: PcConnectionOptions) {}

  start(): void {
    void this.keepConnected();
  }

  stop(): void {
    this.stopped = true;
    this.abort?.abort();
    this.hurry?.();
    this.wake();
  }

  onEvent(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The page came back to the front, or the network did: a connection that died meanwhile is replaced now. */
  look(): void {
    if (this.state === "online" && Date.now() - this.heardAt > SILENT_MS / 2) this.abort?.abort();
    this.hurry?.();
  }

  /** Whether you're looking at ARIA here: then the PC doesn't send you messages about it. It also says whether the browser trusts the PC. */
  shown(visible: boolean): void {
    if (this.state !== "online") return;
    void this.post("presence", { visible, trusts: this.options.trusts?.() }, { keepalive: true }).catch(() => {
      // The next connection says it.
    });
  }

  /** Asks ARIA for an action. */
  async call<Answer>(action: ActionName, input?: unknown): Promise<Answer> {
    // The same id each time it's asked: the PC does it once, however often the answer gets lost.
    const id = newId();
    this.note(action, input);
    // What you wrote waits for the connection, as long as it takes.
    const patient = action === "sendMessage";
    const until = Date.now() + (this.options.waitMs ?? WAIT_MS);
    for (;;) {
      if (this.state === "unpaired" || this.stopped) throw new Error("This device isn't connected to ARIA anymore.");
      let answer: LanAnswer;
      try {
        answer = (await (await this.post(`call/${action}`, input === undefined ? {} : { input }, { headers: { "x-aria-call": id } })).json()) as LanAnswer;
      } catch {
        if (!patient && Date.now() >= until) throw new Error(say("No connection to your PC. Try again when it's back."));
        await Promise.race([this.once(), sleep(500)]);
        continue;
      }
      if (answer.ok) {
        await this.upTo(answer.seq);
        return answer.value as Answer;
      }
      if (!("refused" in answer)) {
        await this.upTo(answer.seq);
        throw new Error(answer.error);
      }
      if (answer.refused === "unpaired") {
        this.to("unpaired");
        this.abort?.abort();
      }
      if (answer.refused !== "pin") throw new Error(answer.error);
      if (!(await this.options.askPin())) throw new Error("Nothing changed: this needs your PIN.");
    }
  }

  async givePin(pin: string): Promise<"right" | "wrong" | "locked" | "none"> {
    return ((await (await this.post("pin", { pin })).json()) as { answer: "right" | "wrong" | "locked" | "none" }).answer;
  }

  private post(route: string, body: unknown, more: RequestInit = {}): Promise<Response> {
    return this.options.fetch(`/api/${route}`, {
      method: "POST",
      body: JSON.stringify(body),
      cache: "no-store",
      ...more,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.options.token}`, "x-aria-page": this.page, ...more.headers },
    });
  }

  /** What the stream has to bring again after the connection was gone. */
  private note(action: ActionName, input: unknown): void {
    if (action === "getConductorTranscript") this.inspecting = true;
    if (action === "releaseConductorTranscript") this.inspecting = false;
    if (action !== "getTranscript") return;
    const { taskId } = input as { taskId: string };
    this.tasks.delete(taskId);
    this.tasks.add(taskId);
    for (const old of this.tasks) {
      if (this.tasks.size <= 10) break;
      this.tasks.delete(old);
    }
  }

  // ── the stream ───────────────────────────────────────────────────────────────────────────────────────────────────

  private async keepConnected(): Promise<void> {
    for (let tries = 0; !this.stopped; ) {
      const began = Date.now();
      const paired = await this.listen();
      if (this.stopped) return;
      if (!paired) {
        this.to("unpaired");
        return;
      }
      this.to("offline");
      // One that held for a while starts over with short pauses.
      tries = Date.now() - began > 10_000 ? 0 : tries + 1;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
        this.hurry = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.hurry = undefined;
    }
  }

  /** One connection, until it ends. False: the PC doesn't know this device. */
  private async listen(): Promise<boolean> {
    const abort = new AbortController();
    this.abort = abort;
    this.heardAt = Date.now();
    // Timers stand still while a phone sleeps: the first one after it notices.
    const watch = setInterval(() => {
      if (Date.now() - this.heardAt > SILENT_MS) abort.abort();
    }, 5_000);
    try {
      const query = new URLSearchParams({ visible: this.options.visible() ? "1" : "0", tasks: [...this.tasks].join(","), inspecting: this.inspecting ? "1" : "0" });
      const trusts = this.options.trusts?.();
      if (trusts !== undefined) query.set("trusts", trusts ? "1" : "0");
      if (this.options.toasts) query.set("toasts", "1");
      if (this.run !== undefined) {
        query.set("run", this.run);
        query.set("after", String(this.seen));
      }
      const response = await this.options.fetch(`/api/events?${query.toString()}`, { headers: { authorization: `Bearer ${this.options.token}`, "x-aria-page": this.page }, signal: abort.signal, cache: "no-store" });
      if (response.status === 401) return false;
      if (!response.ok || !response.body) return true;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let rest = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return true;
        this.heardAt = Date.now();
        const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
        rest = lines.pop()!;
        for (const line of lines) if (line) this.heard(JSON.parse(line) as LanStreamMessage);
      }
    } catch {
      return true;
    } finally {
      clearInterval(watch);
      abort.abort();
    }
  }

  private heard(message: LanStreamMessage): void {
    if (message.kind === "hello") {
      this.run = message.run;
      this.seen = message.seq;
      this.to("online");
      if (message.reset) this.options.onReset();
    } else {
      this.seen = message.seq;
      if (message.kind === "event") for (const listener of this.listeners) listener(message.event as EngineEvent);
    }
    this.wake();
  }

  private to(state: LinkState): void {
    if (this.state === state) return;
    this.state = state;
    this.options.onLink(state);
    this.wake();
  }

  /** Until something changed about the connection or the events. */
  private once(): Promise<void> {
    return new Promise((resolve) => this.waiting.add(resolve));
  }

  private wake(): void {
    const waiting = [...this.waiting];
    this.waiting.clear();
    for (const resolve of waiting) resolve();
  }

  /**
   * Holds an answer until the events before it are here. Without a connection it goes on: the events that come after it will
   * bring everything up to date.
   */
  private async upTo(seq: number): Promise<void> {
    while (this.seen < seq && this.state === "online") await this.once();
  }
}
