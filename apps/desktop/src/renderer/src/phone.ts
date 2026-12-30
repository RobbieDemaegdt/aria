/**
 * The phone layout (docs/lan-access-plan.md, "On a phone"): when it's on, what it shows, and the phone's back gesture.
 *
 * It goes by the size of the page, not by the device: under 700 px wide, or a phone on its side. ARIA's own window can't be
 * made that narrow (unless you zoom in far enough). `PHONE_QUERY` is also the `phone:` variant of styles.css, and phone.test.ts
 * holds the two together.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { UiState } from "@aria/protocol";

/** The second half is a phone on its side. Its width keeps a tablet out, whose keyboard leaves as little height. */
export const PHONE_QUERY = "(max-width: 699.98px), (max-width: 960px) and (max-height: 499.98px) and (hover: none) and (pointer: coarse)";

const query = (): MediaQueryList | undefined => (typeof window === "undefined" ? undefined : window.matchMedia?.(PHONE_QUERY));

export const isPhone = (): boolean => query()?.matches === true;

export function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = query();
      media?.addEventListener("change", changed);
      return () => media?.removeEventListener("change", changed);
    },
    isPhone,
    () => false,
  );
}

/** What the phone shows in place of the window's view: the session list, My work, or the list of what's under More. */
export type PhoneTab = "tasks" | "work" | "more";

/** The one screen the phone shows; a session or the inspector goes over it. */
export type PhoneScreen = UiState["view"] | PhoneTab;

export const phoneScreen = (view: UiState["view"], tab: PhoneTab | null): PhoneScreen => tab ?? view;

/** The screens under More: back goes to its list. */
export const isUnderMore = (screen: PhoneScreen): boolean => screen === "customize" || screen === "automations" || screen === "search";

// ── the back gesture ────────────────────────────────────────────────────────────────────────────────────────────────

/** The part of the browser's history this needs (the tests hand in their own). */
export interface BackHistory {
  /** How many entries of ours are behind the current one. */
  depth(): number;
  push(depth: number): void;
  go(delta: number): void;
}

/** How long the browser may take to answer, or to know of a new entry. */
const BROWSER_MS = 1_000;

/**
 * Each thing open on top of the chat (a screen, a session, a form) has one entry in the browser's history, so back closes the
 * topmost and leaves ARIA only from the chat. An entry is added when a tap opens something, never while going back: Chrome
 * skips entries that no tap led to.
 */
export class BackLayers {
  private readonly layers: Array<{ close: () => void }> = [];
  /** Entries of ours in the history, as far as we know. */
  private entries: number;
  /** A `go` of ours is on its way: the history changes only when its popstate comes. */
  private going: { to: number } | undefined;
  /** Where a `go` leads that the browser hasn't answered for a second. It can still come. */
  private overdue: number | undefined;
  /** The newest entry is so new that a step back may have left from the one before it. */
  private fresh: object | undefined;
  private planned = false;

  constructor(
    private readonly history: BackHistory,
    private readonly later: (fn: () => void, ms: number) => void = (fn, ms) => void setTimeout(fn, ms),
  ) {
    this.entries = history.depth();
  }

  /** Something opened; the returned call says it closed. */
  open(close: () => void): () => void {
    const layer = { close };
    this.layers.push(layer);
    this.plan();
    return () => {
      const at = this.layers.indexOf(layer);
      if (at >= 0) this.layers.splice(at, 1);
      this.plan();
    };
  }

  /** The browser moved in its history (popstate). */
  moved(): void {
    const was = this.entries;
    const fresh = this.fresh !== undefined;
    this.fresh = undefined;
    this.entries = this.history.depth();
    if (this.going || this.overdue === this.entries) {
      this.going = this.overdue = undefined;
      this.plan();
      return;
    }
    // Went back in the moment between a tap and its entry, the browser is one further than you meant: that's one step all the same.
    const steps = Math.min(was - this.entries, fresh ? 1 : Infinity);
    // Closed from the top. One that stays open anyway gets its entry again, and so does nothing after a "forward".
    for (const layer of this.layers.slice().reverse().slice(0, Math.max(0, steps))) layer.close();
    this.plan();
  }

  /** Once per round of changes: one thing closing as another opens keeps its entry. */
  private plan(): void {
    if (this.planned) return;
    this.planned = true;
    this.later(() => {
      this.planned = false;
      this.sync();
    }, 0);
  }

  private sync(): void {
    if (this.going) return;
    if (this.entries < this.layers.length) {
      while (this.entries < this.layers.length) this.history.push(++this.entries);
      const mark = (this.fresh = {});
      this.later(() => {
        if (this.fresh === mark) this.fresh = undefined;
      }, BROWSER_MS);
    }
    if (this.entries > this.layers.length && this.overdue === undefined) {
      const step = { to: this.layers.length };
      this.going = step;
      this.history.go(step.to - this.entries);
      // A browser that doesn't answer (the entry is gone) mustn't stop this for good. Only this step's own second counts, and
      // it isn't asked again: a late answer to both would close what you have open.
      this.later(() => {
        if (this.going !== step) return;
        this.going = undefined;
        this.overdue = step.to;
        this.plan();
      }, BROWSER_MS);
    }
  }
}

const DEPTH = "ariaDepth";

let layers: BackLayers | undefined;
function backLayers(): BackLayers {
  if (!layers) {
    layers = new BackLayers({
      depth: () => ((history.state as Record<string, unknown> | null)?.[DEPTH] as number | undefined) ?? 0,
      push: (depth) => history.pushState({ [DEPTH]: depth }, ""),
      go: (delta) => history.go(delta),
    });
    const made = layers;
    window.addEventListener("popstate", () => made.moved());
  }
  return layers;
}

/** On a phone, back closes this while it's open. */
export function useBackLayer(open: boolean, close: () => void): void {
  const phone = usePhone();
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!phone || !open) return;
    return backLayers().open(() => latest.current());
  }, [phone, open]);
}

// ── the phone's keyboard ────────────────────────────────────────────────────────────────────────────────────────────

/** Whether the phone's keyboard is up: the page got a good deal shorter, at the same width, than it has been. */
export function useKeyboardUp(): boolean {
  return useSyncExternalStore(subscribeResize, keyboardUp, () => false);
}

const tallest = new Map<number, number>();
function keyboardUp(): boolean {
  const { innerWidth: width, innerHeight: height } = window;
  const full = Math.max(tallest.get(width) ?? 0, height);
  tallest.set(width, full);
  return height < full * 0.75;
}
function subscribeResize(changed: () => void): () => void {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
}
