/**
 * What arrives after ARIA stopped, or goes wrong on the way, is dropped. These run a class alone: through a whole engine,
 * whether such a line ran depended on timing and on the date.
 */
import type { FilterRule, Project } from "@aria/protocol";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubFailure } from "../src/github/client.ts";
import { InboxSorter, type InboxSorterDeps } from "../src/proactive/inbox-sorter.ts";
import { Store } from "../src/store/store.ts";
import { ActivityCollector } from "../src/timekeeper/collectors.ts";
import { MyWork, type MyWorkDeps } from "../src/watchers/mywork.ts";
import { Watchers, type WatchersDeps } from "../src/watchers/watchers.ts";
import { acmeTracker } from "./helpers/acme.ts";
import { commitFile, makeRepo } from "./helpers.ts";
import "./no-network.ts";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A sorter over an inbox of review requests, each named by its account and number. */
function sorter(get: (account: string, number: number) => Promise<unknown>, items: Array<{ account: string; number: number }>) {
  const settings = new Map<string, unknown>();
  const rule: FilterRule = { id: "r", enabled: true, live: true, outcome: "read", conditions: [{ field: "repo", value: "no-such-repo" }] };
  const saved = vi.fn();
  const made = new InboxSorter({
    db: () => ({ getSetting: (key: string) => settings.get(key), setSetting: (key: string, value: unknown) => void settings.set(key, value), listCards: () => [] }) as unknown as Store,
    now: () => 1,
    settings: () => ({ sort: true, rules: [rule], aiRules: [] }) as unknown as ReturnType<InboxSorterDeps["settings"]>,
    ai: () => "off" as ReturnType<InboxSorterDeps["ai"]>,
    utilitySettings: () => ({}) as ReturnType<InboxSorterDeps["utilitySettings"]>,
    github: (account) => ({ get: (_route: unknown, params: { issue_number: number }) => get(account!, params.issue_number), markRead: async () => undefined }) as unknown as ReturnType<InboxSorterDeps["github"]>,
    inbox: () =>
      items.map(
        ({ account, number }) =>
          ({ id: `${account}-${number}`, updatedAt: 1, title: `PR ${number}`, repo: "me/moonrise", number, reason: "review_requested", type: "PullRequest", url: "https://github.com/me/moonrise", account }) as unknown as NonNullable<ReturnType<InboxSorterDeps["inbox"]>>[number],
      ),
    markedRead: () => undefined,
    saveCard: saved,
    removeCard: () => undefined,
    changed: () => undefined,
    log: () => undefined,
  });
  return { sorter: made, saved, known: () => settings.get("proactive.inbox") as Record<string, { facts?: unknown; noFacts?: boolean }> };
}

describe("the inbox sorter, reading what a request is about", () => {
  it("keeps what GitHub won't show this account, and stops asking an account that fails otherwise", async () => {
    const asked: string[] = [];
    const answers: Record<string, () => unknown> = {
      "ann-1": () => {
        throw new GitHubFailure("not_found", "Not Found");
      },
      "ann-2": () => {
        throw new GitHubFailure("forbidden", "Forbidden");
      },
      "ann-3": () => {
        throw new GitHubFailure("sso", "Authorize your organization");
      },
      "bob-4": () => {
        throw new Error("the network is down");
      },
      "bob-5": () => ({ state: "open" }),
      "cy-6": () => ({ state: "open" }),
    };
    const items = Object.keys(answers).map((id) => ({ account: id.split("-")[0]!, number: Number(id.split("-")[1]) }));
    const { sorter: made, known } = sorter(async (account, number) => {
      asked.push(`${account}-${number}`);
      return answers[`${account}-${number}`]!();
    }, items);
    await made.sort();
    expect(asked).toEqual(["ann-1", "ann-2", "ann-3", "bob-4", "cy-6"]);
    for (const id of ["ann-1", "ann-2", "ann-3"]) expect(known()[id]).toMatchObject({ noFacts: true });
    expect(known()["bob-4"]).toBeUndefined();
    expect(known()["cy-6"]).toMatchObject({ facts: { state: "open" } });
  });

  it("saves nothing of an answer that comes after it stopped", async () => {
    let answer!: (data: unknown) => void;
    const { sorter: made, known, saved } = sorter(() => new Promise((resolve) => (answer = resolve)), [{ account: "ann", number: 1 }]);
    const sorting = made.sort();
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    const before = structuredClone(known());
    made.stop();
    answer({ state: "closed" });
    await sorting;
    expect(known()).toEqual(before);
    expect(saved).not.toHaveBeenCalled();
  });
});

describe("GitHub access changing after ARIA stopped", () => {
  it("leaves My work alone", () => {
    const view = vi.fn();
    const mine = new MyWork({ access: { view }, clock: {}, projects: () => new Map(), prWatch: () => undefined, emit: () => undefined } as unknown as MyWorkDeps);
    mine.stop();
    mine.accessChanged();
    expect(view).not.toHaveBeenCalled();
  });

  it("leaves the watches alone, and says nothing", () => {
    const emit = vi.fn();
    const watches = new Watchers({ emit, clock: { clearTimeout: () => undefined } } as unknown as WatchersDeps);
    watches.stop();
    emit.mockClear();
    watches.accessChanged();
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("the scan for your commits", () => {
  it("records none where there are none since the day it looks from", async () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "aria-scan-"));
    temps.push(base);
    const repo = makeRepo(base, "Quiet");
    commitFile(repo, "README.md", "# Quiet\n", "Initial commit");
    const store = new Store(path.join(base, "aria.db"));
    const project = { id: 1, name: "Quiet", path: repo, hidden: false, kind: "repo" } as unknown as Project;
    // A clock years on: the commit above is older than any day a scan looks from.
    const collector = new ActivityCollector({ db: () => store, tracker: () => acmeTracker, projects: () => [project], tasks: () => [], now: () => Date.UTC(2100, 0, 1) });
    await expect(collector.scanLocalGitActivities({ force: true })).resolves.toBe(0);
    store.close();
  });
});
