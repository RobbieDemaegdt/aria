/**
 * What ARIA prepares by itself (docs/proactive-plan.md, Part 2; D101): a queue in the database, worked off one at a time, within
 * your limits. What you asked for yourself goes first and through any limit. Nothing here acts: a suggestion is
 * something to use or dismiss.
 */
import { randomUUID } from "node:crypto";
import type { ProactiveLimits } from "@aria/protocol";
import type { Clock } from "../attention/clock.ts";
import type { Store, SuggestionRow } from "../store/store.ts";
import { cleanUntrustedText } from "../util/clean-text.ts";

const USAGE_KEY = "proactive.usage";
/** Looked at again this often while something waits (for tomorrow, for your working hours, for the runtime). */
export const RECHECK_MS = 5 * 60_000;
/** Kept this long once it's over. */
const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
/** Waiting at once, by ARIA's own idea: a busy day isn't a backlog for the week. */
const MAX_QUEUED = 20;

/** What preparing one gave: what to keep, and the state it's in now. */
export interface Prepared {
  /** outdated: there was nothing left to prepare (you answered the email already). */
  state: "ready" | "needs_project" | "outdated";
  data: Record<string, unknown>;
}

export interface SuggestionWork {
  /** The data it works from may change while it works: it's read here. */
  row: SuggestionRow;
  signal: AbortSignal;
  /** A model is asked now: from here it counts toward the day's limit. */
  begin: () => void;
  onUsage: (nanoAiu: number) => void;
}

export interface SuggestionsDeps {
  db: () => Store;
  clock: Clock;
  /** Today, in your time zone (YYYY-MM-DD): the day the limits are of. */
  today: () => string;
  enabled: () => boolean;
  limits: () => ProactiveLimits;
  /** How many of a kind ARIA may prepare by itself in a day. */
  dailyLimit: (kind: string) => number;
  /** Today's AI budget over everything (D75) is used up. */
  budgetReached: () => boolean;
  /** The runtime is up. */
  ready: () => boolean;
  /** Your own tasks wait for a free place: they go first. */
  tasksWaiting: () => boolean;
  /** What it costs, toward the daily budget over everything too. */
  spent: (nanoAiu: number) => void;
  prepare: (work: SuggestionWork) => Promise<Prepared>;
  /** One became ready (or needs you), or left. */
  changed: (row: SuggestionRow) => void;
  log: (line: string) => void;
}

interface Usage {
  date: string;
  nano: number;
  made: Record<string, number>;
}

/** Whether `at` is within the hours ARIA prepares things in. */
export function withinHours(hours: ProactiveLimits["hours"], at: Date): boolean {
  if (!hours) return true;
  if (hours.workdaysOnly && (at.getDay() === 0 || at.getDay() === 6)) return false;
  const now = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return now >= hours.from && now < hours.to;
}

export class Suggestions {
  private working: { id: string; abort: AbortController; done: Promise<void> } | undefined;
  private timer: unknown;
  private stopped = false;
  private started = false;

  constructor(private readonly deps: SuggestionsDeps) {}

  /** What a crash or a quit cut off goes back in the queue, once. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const now = this.deps.clock.now();
    for (const row of this.deps.db().listSuggestions(["working"])) {
      const again = row.data.interrupted !== true;
      this.save({ ...row, state: again ? "queued" : "failed", data: { ...row.data, interrupted: true, ...(again ? {} : { error: "ARIA was closed while preparing it, twice." }) }, updatedAt: now });
    }
    this.deps.db().pruneSuggestions(now - KEEP_DAYS * DAY_MS);
    this.pump();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer);
    const working = this.working;
    working?.abort.abort();
    await working?.done;
  }

  // ── today ───────────────────────────────────────────────────────────────────────────────────────────────────

  usage(): Usage {
    const stored = this.deps.db().getSetting<Usage>(USAGE_KEY);
    const date = this.deps.today();
    return stored?.date === date ? { date, nano: Number(stored.nano) || 0, made: stored.made ?? {} } : { date, nano: 0, made: {} };
  }

  recordUsage(nanoAiu: number): void {
    if (!(nanoAiu > 0) || this.stopped) return;
    const usage = this.usage();
    this.deps.db().setSetting(USAGE_KEY, { ...usage, nano: usage.nano + nanoAiu });
  }

  private countMade(kind: string): void {
    const usage = this.usage();
    this.deps.db().setSetting(USAGE_KEY, { ...usage, made: { ...usage.made, [kind]: (usage.made[kind] ?? 0) + 1 } });
  }

  get creditsToday(): number {
    return Math.round(this.usage().nano / 1e7) / 100;
  }

  /** Whether what ARIA may spend by itself today is spent. */
  limitReached(): boolean {
    return this.usage().nano >= this.deps.limits().creditsPerDay * 1e9;
  }

  // ── the queue ───────────────────────────────────────────────────────────────────────────────────────────────

  private save(row: SuggestionRow): SuggestionRow {
    this.deps.db().saveSuggestion(row);
    this.deps.changed(row);
    return row;
  }

  /**
   * Puts one in the queue. By ARIA: not when this version was prepared, dismissed or failed before. By you: always, in
   * place of what there was. An older one of the same source is outdated by it.
   */
  add(input: { kind: string; sourceKey: string; fingerprint: string; by: "aria" | "you"; data: Record<string, unknown> }): SuggestionRow | undefined {
    if (this.stopped) return undefined;
    const db = this.deps.db();
    const earlier = db.suggestionsFor(input.kind, input.sourceKey);
    const now = this.deps.clock.now();
    if (input.by === "aria") {
      if (!this.deps.enabled() || earlier.some((r) => r.fingerprint === input.fingerprint)) return undefined;
      if (db.listSuggestions(["queued"]).filter((r) => r.by === "aria").length >= MAX_QUEUED) {
        this.deps.log(`Not preparing ${input.kind} for ${input.sourceKey}: ${MAX_QUEUED} wait already.`);
        return undefined;
      }
    } else {
      // Already on its way for you, and for this version: a second click is the same click.
      const same = earlier.find((r) => r.by === "you" && r.fingerprint === input.fingerprint && (r.state === "queued" || r.state === "working"));
      if (same) return same;
    }
    // One that's ready stays until the new one is: it may wait for tomorrow.
    for (const old of earlier) {
      if (old.state === "ready") this.markStale(old);
      else if (["queued", "working", "needs_project", "failed"].includes(old.state)) this.close(old, "outdated");
    }
    const row = this.save({ id: `s-${randomUUID().slice(0, 12)}`, state: "queued", createdAt: now, updatedAt: now, ...input });
    this.pump();
    return row;
  }

  private close(row: SuggestionRow, state: "outdated" | "dismissed" | "used", data: Record<string, unknown> = {}): SuggestionRow {
    const closed = this.save({ ...row, state, data: { ...row.data, ...data }, updatedAt: this.deps.clock.now() });
    // After its state is written: what it was preparing finds it closed, and keeps nothing.
    if (this.working?.id === row.id) this.working.abort.abort();
    return closed;
  }

  private markStale(row: SuggestionRow): void {
    if (row.data.stale !== true) this.save({ ...row, data: { ...row.data, stale: true }, updatedAt: this.deps.clock.now() });
  }

  /** The source changed and nothing new is prepared for it: what's ready says so. */
  stale(kind: string, sourceKey: string): void {
    for (const row of this.deps.db().suggestionsFor(kind, sourceKey)) if (row.state === "ready") this.markStale(row);
  }

  get(id: string): SuggestionRow {
    const row = this.deps.db().getSuggestion(id);
    if (!row) throw new Error("ARIA doesn't have that suggestion any more.");
    return row;
  }

  dismiss(id: string): void {
    const row = this.get(id);
    if (row.state !== "used" && row.state !== "dismissed") this.close(row, "dismissed");
    this.pump();
  }

  used(id: string, data: Record<string, unknown>): void {
    this.close(this.get(id), "used", data);
  }

  /** Notes something on one that's still ready. */
  keep(id: string, data: Record<string, unknown>): void {
    const row = this.deps.db().getSuggestion(id);
    if (row?.state === "ready") this.save({ ...row, data: { ...row.data, ...data }, updatedAt: this.deps.clock.now() });
  }

  fail(id: string, error: string, data: Record<string, unknown> = {}): void {
    const row = this.get(id);
    this.save({ ...row, state: "failed", data: { ...row.data, ...data, error }, updatedAt: this.deps.clock.now() });
  }

  /** What is being prepared was cleared from the database: it stops. */
  dropGone(): void {
    if (this.working && !this.deps.db().getSuggestion(this.working.id)) this.working.abort.abort();
  }

  /** The source changed or went away: what was made from it no longer holds. */
  outdate(kind: string, sourceKey: string, ready = true): void {
    for (const row of this.deps.db().suggestionsFor(kind, sourceKey)) if (["queued", "working", "needs_project", "failed", ...(ready ? ["ready"] : [])].includes(row.state)) this.close(row, "outdated");
  }

  /** Back in the queue on your click (Try again, or you said which project it's about). */
  requeue(id: string, data: Record<string, unknown> = {}): void {
    const row = this.get(id);
    if (row.state !== "failed" && row.state !== "needs_project") return;
    const { error: _error, interrupted: _interrupted, ...rest } = row.data;
    this.save({ ...row, state: "queued", by: "you", data: { ...rest, ...data }, updatedAt: this.deps.clock.now() });
    this.pump();
  }

  /** Made again on your click, from what you give; what's there is kept until then. */
  redo(id: string, data: Record<string, unknown>): void {
    const row = this.get(id);
    if (row.state !== "ready") throw new Error("That one isn't ready any more.");
    this.save({ ...row, state: "queued", by: "you", data: { ...row.data, ...data }, updatedAt: this.deps.clock.now() });
    this.pump();
  }

  /** Why the next one waits, in words for the window; undefined when it can go. */
  waitingFor(row: SuggestionRow): string | undefined {
    if (!this.deps.ready()) return "Waits for Copilot to start.";
    if (this.deps.budgetReached()) return "Waits: today's AI budget is used up.";
    if (row.by === "you") return undefined;
    if (!this.deps.enabled()) return "Waits: preparing things is off.";
    if (this.limitReached()) return "Waits until tomorrow: ARIA spent what it may by itself today.";
    if ((this.usage().made[row.kind] ?? 0) >= this.deps.dailyLimit(row.kind)) return "Waits until tomorrow: today's limit is reached.";
    if (!withinHours(this.deps.limits().hours, new Date(this.deps.clock.now()))) return "Waits for your working hours.";
    if (this.deps.tasksWaiting()) return "Waits: your own tasks go first.";
    return undefined;
  }

  /** Starts the next one that may go: yours first, then the oldest. Safe to call at any time. */
  pump(): void {
    if (!this.started || this.stopped || this.working) return;
    const queued = this.deps.db().listSuggestions(["queued"]);
    const next = [...queued.filter((r) => r.by === "you"), ...queued.filter((r) => r.by !== "you")].find((r) => this.waitingFor(r) === undefined);
    if (next) this.run(next);
    else if (queued.length > 0) this.recheckLater();
  }

  private recheckLater(): void {
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer);
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = undefined;
      this.pump();
    }, RECHECK_MS);
  }

  private run(queued: SuggestionRow): void {
    const abort = new AbortController();
    const row = this.save({ ...queued, state: "working", updatedAt: this.deps.clock.now() });
    let nano = 0;
    const work = async () => {
      let next: { state: SuggestionRow["state"]; data: Record<string, unknown> };
      try {
        next = await this.deps.prepare({
          row,
          signal: abort.signal,
          begin: () => {
            if (row.by === "aria") this.countMade(row.kind);
          },
          onUsage: (used) => {
            nano += used;
            // Your click is your decision: only what ARIA starts by itself counts toward its own limit.
            if (row.by === "aria") this.recordUsage(used);
            this.deps.spent(used);
          },
        });
      } catch (error) {
        const text = cleanUntrustedText(error instanceof Error ? error.message : String(error), 300) || "It didn't work, and nothing says why.";
        this.deps.log(`Preparing ${row.kind} ${row.id} failed: ${text}`);
        next = { state: "failed", data: { error: text } };
      }
      // Stopping: it stays "working", and goes back in the queue at the next start.
      if (this.stopped) return;
      const now = this.deps.db().getSuggestion(row.id);
      // Dismissed or outdated meanwhile: nothing of it is kept.
      if (now?.state !== "working") return;
      const { interrupted: _interrupted, ...data } = now.data;
      if (next.state === "ready") for (const old of this.deps.db().suggestionsFor(row.kind, row.sourceKey)) if (old.id !== row.id && old.state === "ready") this.close(old, "outdated");
      this.save({ ...now, state: next.state, data: { ...data, ...next.data, ...(nano > 0 ? { credits: Math.round(nano / 1e7) / 100 } : {}) }, updatedAt: this.deps.clock.now() });
    };
    const done = work()
      .catch((error: unknown) => this.deps.log(`Keeping suggestion ${row.id} failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        this.working = undefined;
        this.pump();
      });
    this.working = { id: row.id, abort, done };
  }
}
