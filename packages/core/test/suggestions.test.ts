/** The queue of what ARIA prepares by itself (docs/proactive-plan.md, Part 2; D101), on a real database. */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ManualClock, Store, Suggestions, withinHours, type SuggestionsDeps } from "../src/index.ts";
import type { SuggestionRow } from "../src/store/store.ts";
import "./no-network.ts";

const NOW = new Date(2026, 9, 23, 10, 0).getTime(); // a Friday, 10:00 here
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

type Work = Parameters<SuggestionsDeps["prepare"]>[0];
function rig(over: Partial<SuggestionsDeps> = {}, shared?: { store: Store; clock: ManualClock }) {
  let store = shared?.store;
  if (!store) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "aria-suggestions-"));
    store = new Store(path.join(dir, "aria.db"));
    cleanups.push(() => (store!.close(), rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));
  }
  const clock = shared?.clock ?? new ManualClock(NOW);
  const limits = { creditsPerDay: 10 };
  const works: Work[] = [];
  const answers: Array<{ resolve: (state?: "ready" | "needs_project") => void; reject: (error: Error) => void }> = [];
  const states: string[] = [];
  const queue = new Suggestions({
    db: () => store!,
    clock,
    today: () => new Date(clock.now()).toLocaleDateString("sv"),
    enabled: () => true,
    limits: () => limits,
    dailyLimit: () => 3,
    budgetReached: () => false,
    ready: () => true,
    tasksWaiting: () => false,
    spent: () => undefined,
    prepare: (work) => {
      works.push(work);
      return new Promise((resolve, reject) => {
        // Like a session: it ends when it's told to.
        work.signal.addEventListener("abort", () => reject(new Error("Cancelled.")));
        answers.push({ resolve: (state = "ready") => (work.begin(), resolve({ state, data: { made: works.length } })), reject });
      });
    },
    changed: (row) => states.push(`${row.sourceKey}:${row.state}`),
    log: () => undefined,
    ...over,
  });
  cleanups.push(() => queue.stop());
  const add = (sourceKey: string, by: "aria" | "you" = "aria", fingerprint = "v1") => queue.add({ kind: "task_plan", sourceKey, fingerprint, by, data: { title: sourceKey } });
  const state = (row: SuggestionRow | undefined) => store!.getSuggestion(row!.id)!.state;
  return { store, clock, queue, add, works, answers, states, limits, state };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the queue", () => {
  it("prepares one at a time, yours first, then the oldest", async () => {
    const { queue, add, works, answers, state } = rig();
    queue.start();
    const [a, b] = [add("a"), add("b")];
    const mine = add("mine", "you");
    expect(works.map((w) => w.row.sourceKey)).toEqual(["a"]);
    answers[0]!.resolve();
    await tick();
    expect(works.map((w) => w.row.sourceKey)).toEqual(["a", "mine"]);
    answers[1]!.resolve();
    await tick();
    expect(works.map((w) => w.row.sourceKey)).toEqual(["a", "mine", "b"]);
    expect([state(a), state(mine), state(b)]).toEqual(["ready", "ready", "working"]);
  });

  it("never prepares the same version twice by itself, also after you dismissed it; your click does", async () => {
    const { queue, add, works, answers, state } = rig();
    queue.start();
    const first = add("a")!;
    answers[0]!.resolve();
    await tick();
    queue.dismiss(first.id);
    expect(add("a")).toBeUndefined();
    expect(add("a", "you")).toBeDefined();
    // The same click twice is one.
    expect(add("a", "you")!.id).toBe(add("a", "you")!.id);
    expect(works).toHaveLength(2);
    expect(state(first)).toBe("dismissed");
  });

  it("keeps the old one, marked as out of date, until the new one is ready", async () => {
    const { queue, add, answers, store, state } = rig();
    queue.start();
    const old = add("a")!;
    answers[0]!.resolve();
    await tick();
    const next = add("a", "aria", "v2");
    expect(store.getSuggestion(old.id)).toMatchObject({ state: "ready", data: { stale: true } });
    answers[1]!.resolve();
    await tick();
    expect([state(old), state(next)]).toEqual(["outdated", "ready"]);
  });

  it("stops and keeps nothing of one you dismiss, or whose source goes away, while it's being made", async () => {
    const { queue, add, works, answers, store, state } = rig();
    queue.start();
    const a = add("a")!;
    queue.dismiss(a.id);
    expect(works[0]!.signal.aborted).toBe(true);
    answers[0]!.resolve();
    await tick();
    expect(store.getSuggestion(a.id)).toMatchObject({ state: "dismissed", data: { title: "a" } });
    expect(store.getSuggestion(a.id)!.data).not.toHaveProperty("made");
    const b = add("b")!;
    queue.outdate("task_plan", "b");
    answers[1]!.reject(new Error("Cancelled."));
    await tick();
    expect(state(b)).toBe("outdated");
  });

  it("says why one failed, goes on with the next, and tries again on your click", async () => {
    const { queue, add, works, answers, store } = rig();
    queue.start();
    const a = add("a")!;
    add("b");
    answers[0]!.reject(new Error("The model is <b>overloaded</b>."));
    await tick();
    expect(store.getSuggestion(a.id)).toMatchObject({ state: "failed", data: { error: "The model is overloaded ." } });
    expect(works).toHaveLength(2);
    queue.requeue(a.id);
    expect(store.getSuggestion(a.id)).toMatchObject({ state: "queued", by: "you" });
    expect(store.getSuggestion(a.id)!.data).not.toHaveProperty("error");
  });
});

describe("limits", () => {
  it("holds back what ARIA wants, never what you asked for, and goes on the next day, also after a restart", async () => {
    const one = rig();
    one.queue.start();
    for (const key of ["a", "b", "c"]) one.add(key);
    for (let i = 0; i < 3; i++) {
      one.answers[i]!.resolve();
      await tick();
    }
    const fourth = one.add("d")!;
    expect(one.queue.waitingFor(fourth)).toContain("today's limit");
    one.add("mine", "you");
    expect(one.works.at(-1)!.row.sourceKey).toBe("mine");
    one.answers.at(-1)!.resolve();
    await tick();
    await one.queue.stop();
    // Another start on the same day: the count holds.
    const two = rig({}, one);
    two.queue.start();
    expect(two.works).toHaveLength(0);
    one.clock.advance(24 * 60 * 60_000);
    expect(two.works.map((w) => w.row.sourceKey)).toEqual(["d"]);
  });

  it("counts what it costs, and stops at the credits for a day", async () => {
    const spent: number[] = [];
    const { queue, add, works, answers, store } = rig({ spent: (nano) => spent.push(nano) });
    queue.start();
    const a = add("a")!;
    works[0]!.onUsage(6e9);
    works[0]!.onUsage(5e9);
    answers[0]!.resolve();
    await tick();
    expect(store.getSuggestion(a.id)!.data.credits).toBe(11);
    expect(queue.creditsToday).toBe(11);
    expect(spent).toEqual([6e9, 5e9]);
    expect(queue.waitingFor(add("b")!)).toContain("spent what it may");
    expect(works).toHaveLength(1);
  });

  it("doesn't count one that never asked a model", async () => {
    const { queue, add } = rig({ prepare: async () => ({ state: "needs_project", data: {} }) });
    queue.start();
    for (const key of ["a", "b", "c", "d"]) add(key);
    await tick();
    await tick();
    expect(queue.usage().made).toEqual({});
  });

  it.each<[string, Partial<SuggestionsDeps>, string]>([
    ["the runtime isn't up", { ready: () => false }, "Copilot"],
    ["the daily budget is used up", { budgetReached: () => true }, "budget"],
    ["it's outside your hours", { limits: () => ({ creditsPerDay: 10, hours: { from: "12:00", to: "13:00", workdaysOnly: false } }) }, "working hours"],
    ["your own tasks wait", { tasksWaiting: () => true }, "your own tasks"],
  ])("waits while %s", (_when, over, why) => {
    const { queue, add, works } = rig(over);
    queue.start();
    expect(queue.waitingFor(add("a")!)).toContain(why);
    expect(works).toHaveLength(0);
  });

  it("takes on nothing by itself when it's off, and no more than a day's worth", () => {
    let enabled = false;
    const { queue, add, store } = rig({ enabled: () => enabled, ready: () => false });
    queue.start();
    expect(add("a")).toBeUndefined();
    enabled = true;
    for (let i = 0; i < 30; i++) add(`k${i}`);
    expect(store.listSuggestions(["queued"])).toHaveLength(20);
  });

  it("knows your hours", () => {
    const hours = { from: "07:00", to: "19:00", workdaysOnly: true };
    const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m);
    expect(withinHours(hours, at(23, 7))).toBe(true);
    expect(withinHours(hours, at(23, 6, 59))).toBe(false);
    expect(withinHours(hours, at(23, 19))).toBe(false);
    expect(withinHours(hours, at(24, 10))).toBe(false); // Saturday
    expect(withinHours({ ...hours, workdaysOnly: false }, at(24, 10))).toBe(true);
    expect(withinHours(undefined, at(24, 3))).toBe(true);
  });
});

describe("a restart in the middle", () => {
  it("puts it back in the queue once, then gives up", async () => {
    const one = rig();
    one.queue.start();
    const a = one.add("a")!;
    await one.queue.stop();
    expect(one.state(a)).toBe("working");
    const two = rig({}, one);
    two.queue.start();
    expect(two.works.map((w) => w.row.sourceKey)).toEqual(["a"]);
    // This run is lost too.
    await two.queue.stop();
    const three = rig({}, one);
    three.queue.start();
    expect(three.works).toHaveLength(0);
    expect(one.store.getSuggestion(a.id)).toMatchObject({ state: "failed", data: { error: expect.stringContaining("twice") } });
  });
});
