import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { BackLayers, isUnderMore, PHONE_QUERY, phoneScreen, type BackHistory } from "../src/renderer/src/phone";

const styles = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/renderer/src/styles.css"), "utf8");

describe("the phone layout's size", () => {
  it("is the same in the styles as in the code", () => {
    expect(/@custom-variant phone \{\s*@media ([^{]+) \{/.exec(styles)?.[1]).toBe(PHONE_QUERY);
  });

  it("starts below the narrowest ARIA window", () => {
    const main = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/main/index.ts"), "utf8");
    const narrowest = Number(/minWidth: (\d+)/.exec(main)?.[1]);
    expect(narrowest).toBeGreaterThan(Number(/max-width: ([\d.]+)px/.exec(PHONE_QUERY)?.[1]));
  });
});

describe("the phone's screens", () => {
  it("shows a tab of the bar in place of the window's view", () => {
    expect(phoneScreen("chat", null)).toBe("chat");
    expect(phoneScreen("customize", null)).toBe("customize");
    expect(phoneScreen("customize", "more")).toBe("more");
    expect(phoneScreen("time", "work")).toBe("work");
  });

  it("knows what's under More", () => {
    expect((["chat", "tasks", "work", "time", "more", "customize", "automations", "search"] as const).filter(isUnderMore)).toEqual(["customize", "automations", "search"]);
  });
});

/** A browser's history as BackLayers sees it: entries, a place in them, and `go` that arrives later as a popstate. */
function browser(start = 0) {
  let entries = Array.from({ length: start + 1 }, (_, i) => i);
  let at = start;
  let moved = (): void => {};
  const log: string[] = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const history: BackHistory = {
    depth: () => entries[at]!,
    push: (depth) => {
      entries = [...entries.slice(0, at + 1), depth];
      at++;
      log.push(`push ${depth}`);
    },
    go: (delta) => {
      log.push(`go ${delta}`);
      timers.push({ fn: () => ((at += delta), moved()), ms: 1 });
    },
  };
  /** Runs what's due, the soonest first; the 1 s fallbacks only with `all`. */
  const settle = (all = false) => {
    for (;;) {
      timers.sort((a, b) => a.ms - b.ms);
      const next = timers[0];
      if (!next || (!all && next.ms >= 1_000)) return;
      timers.shift();
      next.fn();
    }
  };
  const layers = new BackLayers(history, (fn, ms) => void timers.push({ fn, ms }));
  moved = () => layers.moved();
  return {
    layers,
    log,
    settle,
    /** Your back gesture. False: it would leave ARIA. */
    back: () => {
      if (at === 0) return false;
      at--;
      layers.moved();
      settle();
      return true;
    },
    forward: () => {
      at++;
      layers.moved();
      settle();
    },
    entries: () => at,
  };
}

describe("the back gesture", () => {
  it("closes what's on top, one at a time, and then leaves", () => {
    const b = browser();
    const closed: string[] = [];
    const open = (name: string) => {
      const done = b.layers.open(() => {
        closed.push(name);
        done();
      });
      b.settle();
      return done;
    };
    open("tasks");
    open("session");
    expect(b.entries()).toBe(2);
    expect(b.back()).toBe(true);
    expect(closed).toEqual(["session"]);
    expect(b.back()).toBe(true);
    expect(closed).toEqual(["session", "tasks"]);
    expect(b.back()).toBe(false);
    // Nothing was added while going back: Chrome would skip it.
    expect(b.log).toEqual(["push 1", "push 2"]);
  });

  it("takes the entry away when something closes by itself (its own button)", () => {
    const b = browser();
    const close = b.layers.open(() => {});
    b.settle();
    close();
    b.settle();
    expect(b.log).toEqual(["push 1", "go -1"]);
    expect(b.back()).toBe(false);
  });

  it("keeps the entry when one thing closes as another opens", () => {
    const b = browser();
    const session = b.layers.open(() => {});
    b.settle();
    session();
    const dialog = vi.fn();
    b.layers.open(dialog);
    b.settle();
    expect(b.log).toEqual(["push 1"]);
    b.back();
    expect(dialog).toHaveBeenCalledOnce();
  });

  it("waits for a step back of its own before it adds an entry", () => {
    const b = browser();
    const first = b.layers.open(() => {});
    b.settle();
    first();
    // Its round runs, and the browser hasn't moved yet when the next one opens.
    const second = vi.fn();
    b.settle();
    b.layers.open(second);
    b.settle();
    expect(b.entries()).toBe(1);
    b.back();
    expect(second).toHaveBeenCalledOnce();
  });

  /** A browser that takes `slow` ms for each step back, and a clock that a test moves on. */
  function slowly(slow: number[]) {
    let at = 0;
    let now = 0;
    let due: Array<{ at: number; fn: () => void }> = [];
    const later = (fn: () => void, ms: number) => void due.push({ at: now + ms, fn });
    const layers: BackLayers = new BackLayers({ depth: () => at, push: (depth) => (at = depth), go: (delta) => later(() => ((at += delta), layers.moved()), slow.shift() ?? 5) }, later);
    const wait = (ms: number) => {
      for (const end = now + ms; ; ) {
        const next = due.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) {
          now = end;
          return;
        }
        due = due.filter((t) => t !== next);
        now = next.at;
        next.fn();
      }
    };
    /** You go back one step from the entry the browser thinks it's at. */
    const back = ({ from }: { from: number }) => {
      at = from - 1;
      layers.moved();
    };
    return { layers, wait, back, depth: () => at };
  }

  it("goes back once for each thing that closes, also when the next closes a second later", () => {
    const b = slowly([5, 30]);
    const screen = vi.fn();
    b.layers.open(screen);
    const first = b.layers.open(() => {});
    b.wait(10);
    first();
    // Just before the second is over since that step back, another thing opens and closes.
    b.wait(900);
    const second = b.layers.open(() => {});
    b.wait(80);
    second();
    b.wait(3_000);
    expect(screen).not.toHaveBeenCalled();
    expect(b.depth()).toBe(1);
  });

  it("isn't confused by a step back that takes the browser very long", () => {
    const b = slowly([1_500]);
    const screen = vi.fn();
    b.layers.open(screen);
    const form = b.layers.open(() => {});
    b.wait(10);
    form();
    b.wait(5_000);
    expect(screen).not.toHaveBeenCalled();
    expect(b.depth()).toBe(1);
  });

  it("closes one screen for one step back, also when the browser took it before it knew of the newest entry", () => {
    const b = slowly([]);
    const tasks = vi.fn();
    const closed: string[] = [];
    const open = (name: string) => {
      const done = b.layers.open(() => {
        closed.push(name);
        done();
      });
    };
    b.layers.open(tasks);
    open("session");
    b.wait(5_000);
    // The file is on the screen, you go back at once, and only then its entry is made: the browser left from the session's.
    open("file");
    b.wait(10);
    b.back({ from: 2 });
    b.wait(10);
    expect(closed).toEqual(["file"]);
    expect(b.depth()).toBe(2);
    // The next one counts from there, and later two at once are two again (a long press shows a list to pick from).
    b.back({ from: 2 });
    b.wait(10);
    expect(closed).toEqual(["file", "session"]);
    open("another session");
    open("another file");
    b.wait(5_000);
    b.back({ from: 2 });
    b.wait(10);
    expect(closed).toEqual(["file", "session", "another file", "another session"]);
    expect(tasks).not.toHaveBeenCalled();
    expect(b.depth()).toBe(1);
  });

  it("starts clean on a page loaded again with entries left over, and ignores a forward", () => {
    const b = browser(2);
    b.layers.open(() => {})();
    b.settle();
    expect(b.entries()).toBe(0);
    b.forward();
    expect(b.entries()).toBe(0);
  });

  it("gives something that stays open its entry again", () => {
    const b = browser();
    const refuse = vi.fn();
    b.layers.open(refuse);
    b.settle();
    b.back();
    b.back();
    expect(refuse).toHaveBeenCalledTimes(2);
    expect(b.entries()).toBe(1);
  });
});
