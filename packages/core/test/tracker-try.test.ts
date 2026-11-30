/**
 * Try it (D82, docs/tracker-setup-plan.md): the inspector that reads an answer with a config's readers and says why
 * each item it left out was left out, the reads Try it makes and the report they give, the watcher's last-read summary,
 * which read tools ARIA may call, and the doctor's Task tracker check. Fictional trackers only: Acme Tracker (the
 * fixture) and variants of it.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { MyWorkTrackerState } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { trackerCheck } from "../src/doctor/doctor.ts";
import { ManualClock, mergeCatalog, Store, TrackerWatcher } from "../src/index.ts";
import type { Catalog, StoredRule } from "../src/integrations/rules.ts";
import { parseTrackerConfig } from "../src/trackers/config/load.ts";
import { createConfigTracker } from "../src/trackers/config/tracker.ts";
import { readToolCandidates } from "../src/trackers/servers.ts";
import { afterUseLine, previousWorkday, readSummary, RECENT_DAYS, tryTrackerReads, type TryReadsDeps } from "../src/trackers/try.ts";
import type { TaskTracker } from "../src/trackers/types.ts";

const ACME_TEXT = readFileSync(fileURLToPath(new URL("./fixtures/trackers/acme.json", import.meta.url)), "utf8");

function build(edit?: (config: Record<string, any>) => void): TaskTracker {
  const raw = JSON.parse(ACME_TEXT) as Record<string, any>;
  edit?.(raw);
  const parsed = parseTrackerConfig(JSON.stringify(raw), "acme");
  if (!parsed.ok) throw new Error(parsed.errors.join("\n"));
  return createConfigTracker(parsed.config);
}

const acme = build();
/** Acme with a project search, as a tracker with projects has. */
const withProjects = build((c) => {
  c.projects = {
    search: { tool: "find_projects", args: { q: "{query}" } },
    lists: ["projects"],
    fields: { id: ["key"], name: ["name"], customerId: ["account.id"], customerName: ["account.name"] },
  };
});
const ZONE = "Europe/Brussels";
/** Monday 30 November 2026, 11:00 in Brussels (+01:00). */
const NOW = Date.parse("2026-11-30T11:00:00+01:00");
const SERVER = "Acme Cloud";

const issue = (key: string, fields: Record<string, unknown> = {}) => ({
  key,
  fields: {
    summary: `Fix ${key}`,
    status: "In progress",
    priority: "High",
    issuetype: "Bug",
    project: { key: "WEB", name: "Website" },
    account: { id: "C1", name: "Globex" },
    updated: "2026-11-27T10:00:00+01:00",
    ...fields,
  },
});
const worklog = (id: number, issueKey: string, started: string, ended: string) => ({ id, issueKey, issueSummary: `Fix ${issueKey}`, started, ended, comment: "Work" });

describe("the inspector: tasks", () => {
  it("reads what parse reads, and says why each item it left out was left out, with the key to look at", () => {
    const answer = {
      issues: [issue("ACME-1"), issue("ACME-2"), { fields: { summary: "No key" } }, { key: "nope", fields: { summary: "Bad key" } }, { key: "ACME-3", fields: {} }, issue("ACME-1"), 5],
    };
    const inspection = acme.inspect!.tasks(answer, ZONE);
    expect(inspection.outcome).toBe("read");
    expect(inspection.items).toBe(7);
    expect(inspection.read.map((t) => t.taskId)).toEqual(acme.tasks.parse(answer).map((t) => t.taskId));
    expect(inspection.dropped).toEqual([
      { count: 1, reason: "have no ID at tasks.fields.id", key: "tasks.fields.id" },
      { count: 1, reason: "have an ID that doesn't fit ids.task", key: "ids.task", example: "nope" },
      { count: 1, reason: "have no title at tasks.fields.title", key: "tasks.fields.title" },
      { count: 1, reason: "repeat the ID of a task before them", key: "tasks.fields.id", example: "ACME-1" },
      { count: 1, reason: "aren't objects", key: "tasks.lists" },
    ]);
  });

  it("counts on how many tasks each field the config names was found: a wrong path shows as found on none", () => {
    const answer = { issues: [issue("ACME-1", { account: undefined }), issue("ACME-2", { account: undefined, duedate: "2026-12-01" })] };
    const fields = Object.fromEntries(acme.inspect!.tasks(answer, ZONE).fields.map((f) => [f.key, [f.found, f.expected]]));
    expect(fields).toMatchObject({
      "tasks.fields.status": [2, true],
      "tasks.fields.projectName": [2, true],
      "tasks.fields.customerId": [0, true],
      "tasks.fields.customerName": [0, true],
      "tasks.fields.modifiedAt": [2, true],
      // Often empty on a real list: none is no warning.
      "tasks.fields.dueDate": [1, false],
      "tasks.comments": [0, false],
    });
  });

  it("tells an empty list from an answer it can't read, and shows the keys of one with none of tasks.lists", () => {
    for (const empty of [{ issues: [] }, JSON.stringify({ issues: [] }), "[]", ""]) expect(acme.inspect!.tasks(empty, ZONE)).toMatchObject({ outcome: "empty", items: 0, read: [] });
    const other = acme.inspect!.tasks({ data: { rows: [issue("ACME-1")] }, total: 1 }, ZONE);
    expect(other).toMatchObject({ outcome: "unreadable", items: 1, read: [], keys: ["data", "total"] });
    expect(other.dropped).toEqual([{ count: 1, reason: "is an object with none of tasks.lists, and isn't one task either", key: "tasks.lists" }]);
  });
});

describe("the inspector: time logs and projects", () => {
  it("reads the logs on the day, and says which it left out and why", () => {
    const answer = {
      worklogs: [
        worklog(11, "ACME-1", "2026-11-30T09:00:00+01:00", "2026-11-30T10:00:00+01:00"),
        worklog(12, "ACME-1", "2026-11-27T09:00:00+01:00", "2026-11-27T10:00:00+01:00"),
        worklog(13, "ACME-2", "yesterday", "2026-11-30T10:00:00+01:00"),
        { id: 14, started: "2026-11-30T09:00:00+01:00", ended: "2026-11-30T10:00:00+01:00" },
      ],
    };
    const inspection = acme.inspect!.timeLogs(answer, "2026-11-30", ZONE);
    expect(inspection.outcome).toBe("read");
    expect(inspection.read).toEqual([{ id: "11", taskId: "ACME-1", start: "09:00", end: "10:00", taskTitle: "Fix ACME-1", comment: "Work" }]);
    expect(inspection.dropped.map((d) => [d.reason, d.key])).toEqual([
      ["aren't on 2026-11-30", "timeLogs.byRange.args"],
      ["have no start time ARIA can read at timeLogs.fields.start", "timeLogs.fields.start"],
      ["have no task at timeLogs.fields.taskId", "timeLogs.fields.taskId"],
    ]);
    // An answer for a range of days: a log on another day is neither an item of the day nor left out.
    const ranged = acme.inspect!.timeLogs(answer, "2026-11-30", ZONE, "skip");
    expect(ranged.read.map((l) => l.id)).toEqual(["11"]);
    expect(ranged.items).toBe(3);
    expect(ranged.dropped.map((d) => d.key)).toEqual(["timeLogs.fields.start", "timeLogs.fields.taskId"]);
    expect(acme.inspect!.timeLogs({ worklogs: [] }, "2026-11-30", ZONE).outcome).toBe("empty");
    expect(acme.inspect!.timeLogs({ entries: [] }, "2026-11-30", ZONE)).toMatchObject({ outcome: "unreadable", keys: ["entries"] });
  });

  it("reads projects with their customer, and leaves out one without a name", () => {
    const inspection = withProjects.inspect!.projects({ projects: [{ key: "WEB", name: "Website", account: { id: "C1", name: "Globex" } }, { key: "OPS" }] });
    expect(inspection.read).toEqual([{ id: "WEB", name: "Website", customerId: "C1", customerName: "Globex" }]);
    expect(inspection.dropped).toEqual([{ count: 1, reason: "have no name at projects.fields.name", key: "projects.fields.name" }]);
  });
});

/** Try it's reads against answers by tool; a tool with no answer fails as a server would. */
function deps(answers: Record<string, unknown>, over: Partial<TryReadsDeps> = {}): TryReadsDeps & { calls: Array<{ tool: string; args: Record<string, unknown> }> } {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  return {
    tracker: acme,
    server: SERVER,
    candidates: (tools) => ({ candidates: tools.map((tool) => ({ tool, wireName: `Acme-Cloud-${tool}` })), skipped: [] }),
    call: async ({ tool, args }) => {
      calls.push({ tool, args });
      const answer = answers[tool];
      if (answer === undefined) return { ok: false, error: `Unknown tool ${tool}` };
      return { ok: true, result: JSON.stringify(typeof answer === "function" ? (answer as (a: Record<string, unknown>) => unknown)(args) : answer) };
    },
    now: NOW,
    zone: ZONE,
    ...over,
    calls,
  };
}

const GOOD = {
  list_my_issues: { issues: [issue("ACME-1"), issue("ACME-2", { status: "Done" })] },
  get_issues: (args: Record<string, unknown>) => ({ issues: (args.keys as string[]).map((key) => issue(key)) }),
  list_worklogs: { worklogs: [worklog(11, "ACME-1", "2026-11-30T09:00:00+01:00", "2026-11-30T10:00:00+01:00")] },
  get_current_user: { name: "Sam" },
};

describe("Try it", () => {
  it("reads My work, the first task, today's time and the connection, fills Submit in without sending it, and says it's all fine", async () => {
    const d = deps(GOOD);
    const report = await tryTrackerReads(d);
    expect(report).toMatchObject({ label: "Acme Tracker", server: SERVER, at: NOW, state: "ok" });
    expect(report.steps.map((s) => [s.part, s.state])).toEqual([
      ["myWork", "ok"],
      ["taskDetails", "ok"],
      ["registered", "ok"],
      ["submit", "ok"],
      ["test", "ok"],
    ]);
    const [myWork, details, registered, submit] = report.steps;
    expect(myWork).toMatchObject({ tool: "list_my_issues", items: 2, read: 2, note: "1 of them closed: My work leaves those out." });
    expect(myWork!.samples![0]).toBe("ACME-1 · Fix ACME-1 · In progress · Website · Globex");
    expect(details).toMatchObject({ tool: "get_issues", args: JSON.stringify({ keys: ["ACME-1"] }), note: "It returned ACME-1, the task asked for." });
    expect(registered).toMatchObject({ tool: "list_worklogs", date: "2026-11-30", read: 1, samples: ['09:00–10:00 · ACME-1 (Fix ACME-1) · "Work"'] });
    expect(submit!.note).toBe("Not sent. This is what Submit would send for 09:00–09:30 on ACME-1 on 2026-11-30.");
    expect(JSON.parse(submit!.args!)).toEqual({ worklogs: [{ issueKey: "ACME-1", started: "2026-11-30T09:00:00+01:00", ended: "2026-11-30T09:30:00+01:00", comment: "Try it (not sent)" }] });
    // Only reads: never the write the Submit step fills in.
    expect(d.calls.map((c) => c.tool)).toEqual(["list_my_issues", "get_issues", "list_worklogs", "get_current_user"]);
  });

  it("reads the workday before when nothing is registered today", async () => {
    const d = deps({ ...GOOD, list_worklogs: (args: Record<string, unknown>) => ({ worklogs: args.from === "2026-11-27" ? [worklog(12, "ACME-1", "2026-11-27T09:00:00+01:00", "2026-11-27T10:00:00+01:00")] : [] }) });
    const report = await tryTrackerReads(d);
    expect(report.steps.find((s) => s.part === "registered")).toMatchObject({ state: "ok", date: "2026-11-27", read: 1 });
    expect(d.calls.filter((c) => c.tool === "list_worklogs").map((c) => c.args.from)).toEqual(["2026-11-30", "2026-11-27"]);
    expect(previousWorkday("2026-11-30")).toBe("2026-11-27");
    expect(previousWorkday("2026-12-01")).toBe("2026-11-30");
  });

  it("reads the last 14 days when today and the workday before have none, and shows the newest day with time logs (D86)", async () => {
    const recent = [
      worklog(21, "ACME-1", "2026-11-18T09:00:00+01:00", "2026-11-18T10:00:00+01:00"),
      worklog(22, "ACME-2", "2026-11-20T13:00:00+01:00", "2026-11-20T15:30:00+01:00"),
      worklog(23, "ACME-1", "2026-11-20T09:00:00+01:00", "2026-11-20T12:00:00+01:00"),
    ];
    const d = deps({ ...GOOD, list_worklogs: (args: Record<string, unknown>) => ({ worklogs: args.from === "2026-11-17" ? recent : [] }) });
    const report = await tryTrackerReads(d);
    expect(RECENT_DAYS).toBe(14);
    expect(d.calls.filter((c) => c.tool === "list_worklogs").map((c) => [c.args.from, c.args.to])).toEqual([
      ["2026-11-30", "2026-12-01"],
      ["2026-11-27", "2026-11-28"],
      ["2026-11-17", "2026-12-01"],
    ]);
    const registered = report.steps.find((s) => s.part === "registered")!;
    expect(registered).toMatchObject({ state: "ok", date: "2026-11-20", items: 2, read: 2 });
    expect(registered).not.toHaveProperty("dropped");
    expect(registered.note).toBe("Nothing is registered on 2026-11-30 or 2026-11-27, so ARIA read the last 14 days: 2026-11-20 is the newest day with time logs.");
    expect(report.state).toBe("ok");
  });

  it("says when nothing is registered in the last 14 days either, or when that read fails, and stays a read that worked", async () => {
    const none = deps({ ...GOOD, list_worklogs: { worklogs: [] } });
    const nothing = (await tryTrackerReads(none)).steps.find((s) => s.part === "registered")!;
    expect(nothing).toMatchObject({ state: "ok", date: "2026-11-30", note: "Nothing is registered from 2026-11-17 to 2026-11-30." });
    expect(none.calls.filter((c) => c.tool === "list_worklogs")).toHaveLength(3);

    const capped = deps(GOOD);
    capped.call = async ({ tool, args }) => {
      capped.calls.push({ tool, args });
      if (tool === "list_worklogs" && args.from === "2026-11-17") return { ok: false, error: "The range may be at most 7 days." };
      const answer = (GOOD as Record<string, unknown>)[tool];
      return { ok: true, result: JSON.stringify(tool === "list_worklogs" ? { worklogs: [] } : typeof answer === "function" ? (answer as (a: Record<string, unknown>) => unknown)(args) : answer) };
    };
    const report = await tryTrackerReads(capped);
    const failedRange = report.steps.find((s) => s.part === "registered")!;
    expect(failedRange).toMatchObject({ state: "ok", date: "2026-11-30" });
    expect(failedRange.note).toMatch(/^Nothing is registered on 2026-11-30 or 2026-11-27, and the read of the last 14 days didn't answer: .*at most 7 days/);
  });

  it("fails when My work can't be read, shows the answer's start and keys, and skips what needs a task", async () => {
    const report = await tryTrackerReads(deps({ ...GOOD, list_my_issues: { data: { rows: [] }, total: 0 } }));
    expect(report.state).toBe("failed");
    const myWork = report.steps[0]!;
    expect(myWork).toMatchObject({ part: "myWork", state: "failed", keys: ["data", "total"] });
    expect(myWork.raw).toContain('"total":0');
    expect(report.steps.find((s) => s.part === "taskDetails")).toMatchObject({ state: "skipped", note: "It needs a task from My work, and there is none." });
    expect(report.steps.find((s) => s.part === "submit")).toMatchObject({ state: "skipped" });
  });

  it("warns when tasks are left out or a field is found on none, and says when a read answered for another task", async () => {
    const report = await tryTrackerReads(
      deps({ ...GOOD, list_my_issues: { issues: [issue("ACME-1", { account: undefined }), { key: "ACME-9", fields: {} }] }, get_issues: { issues: [issue("ACME-7")] } }),
    );
    expect(report.state).toBe("warning");
    const myWork = report.steps[0]!;
    expect(myWork.state).toBe("warning");
    expect(myWork.dropped).toEqual([{ count: 1, reason: "have no title at tasks.fields.title", key: "tasks.fields.title" }]);
    expect(myWork.fields!.filter((f) => f.expected && f.found === 0).map((f) => f.key)).toEqual(["tasks.fields.customerId", "tasks.fields.customerName"]);
    expect(report.steps[1]).toMatchObject({ part: "taskDetails", state: "warning", note: "It didn't return ACME-1, the task asked for." });
  });

  it("says why a read wasn't made: a rule or a filter, a server ARIA can't call itself, or one that needs signing in", async () => {
    const blocked = await tryTrackerReads(deps(GOOD, { candidates: (tools) => ({ candidates: [], skipped: tools.map((tool) => ({ tool, reason: "rule" as const })) }) }));
    expect(blocked.steps[0]).toMatchObject({ state: "failed", tool: "list_my_issues", note: "list_my_issues is set to Ask or Never for ARIA." });
    const unreachable = await tryTrackerReads(deps(GOOD, { call: async () => undefined }));
    expect(unreachable.steps[0]!.note).toMatch(/^ARIA can't call Acme Cloud itself/);
    const auth = await tryTrackerReads(deps(GOOD, { call: async () => ({ ok: false, error: "401 Unauthorized" }) }));
    expect(auth.steps[0]!.note).toBe("Acme Cloud needs signing in (Customize › Integrations).");
  });

  it("searches the first task's project by name, on a tracker with a project search", async () => {
    const d = deps({ ...GOOD, find_projects: { projects: [{ key: "WEB", name: "Website", account: { id: "C1", name: "Globex" } }] } }, { tracker: withProjects });
    const report = await tryTrackerReads(d);
    expect(report.steps.find((s) => s.part === "projects")).toMatchObject({ state: "ok", tool: "find_projects", args: JSON.stringify({ q: "Website" }), samples: ["WEB · Website · Globex"] });
  });
});

describe("the watcher's last read", () => {
  it("counts the tasks read, the items left out and the fields found on none", () => {
    expect(readSummary(acme, { issues: [issue("ACME-1"), issue("ACME-2"), { key: "nope", fields: { summary: "x" } }] }, NOW, ZONE)).toEqual({
      at: NOW,
      items: 3,
      tasks: 2,
      dropped: 1,
      missing: [],
    });
    expect(readSummary(acme, { issues: [issue("ACME-1", { status: undefined })] }, NOW, ZONE)!.missing).toEqual(["tasks.fields.status"]);
    // No tasks: no field is missing on them.
    expect(readSummary(acme, { issues: [] }, NOW, ZONE)).toEqual({ at: NOW, items: 0, tasks: 0, dropped: 0, missing: [] });
  });

  it("is in the watcher's view after a poll, and gone when the tracker changes", async () => {
    const server = "Acme Tasks";
    const db = new Store(":memory:");
    const catalog = mergeCatalog(
      { servers: [], tools: [] },
      { servers: [{ name: server, status: "connected", source: "user" }] as never, tools: [{ name: "Acme-Tasks-list_my_issues", server, tool: "list_my_issues" }] as never },
      NOW,
    );
    const answer = JSON.stringify({ issues: [issue("ACME-1"), { key: "ACME-2", fields: {} }] });
    const watcher = new TrackerWatcher({
      db: () => db,
      tracker: () => acme,
      clock: new ManualClock(NOW),
      mcpClient: () => ({ callTool: async () => ({ ok: true, result: answer }) }) as never,
      catalog: () => catalog,
      toolRules: () => [],
      mcpConfig: () => ({ keepInSync: false, pluginDirectories: [], servers: [{ name: server, transport: "http", url: "https://x.example/mcp", enabled: true, source: "aria" }] }) as never,
      canCallServerTool: () => true,
      addCard: () => {},
      attention: () => {},
      digest: () => {},
      jitter: 0,
    });
    watcher.start();
    try {
      await watcher.poll({ force: true });
      expect(watcher.view()).toMatchObject({ status: "ok", server, read: { at: NOW, items: 2, tasks: 1, dropped: 1, missing: [] } });
      watcher.trackerChanged();
      expect(watcher.view().read).toBeUndefined();
    } finally {
      watcher.stop();
    }
  });
});

describe("the chat's line after Try it ran on its own after Use (D86)", () => {
  const step = (part: "myWork" | "taskDetails" | "registered" | "projects", state: "ok" | "warning" | "failed" | "skipped") => ({ part, state, title: part });
  const report = (state: "ok" | "warning" | "failed", steps: ReturnType<typeof step>[], server = "Acme Cloud") => ({ label: "Acme Tracker", server, at: 0, state, steps }) as never;

  it("says nothing when all is well, names the steps that need a look, and says when Try it couldn't run", () => {
    expect(afterUseLine(report("ok", [step("myWork", "ok")]))).toBeUndefined();
    expect(afterUseLine(report("warning", [step("myWork", "ok"), step("registered", "warning"), step("projects", "skipped")]))).toBe(
      "Try it after Use: ARIA read your tasks with Acme Tracker through Acme Cloud, but some of it needs a look (Registered time). The report is in Customize › Integrations, under Task tracker.",
    );
    expect(afterUseLine(report("failed", [step("myWork", "failed"), step("taskDetails", "skipped")], "Acme Tracker"))).toBe(
      "Try it after Use: ARIA couldn't read your tasks with Acme Tracker (My work). The report is in Customize › Integrations, under Task tracker.",
    );
    expect(afterUseLine({ error: "No tracker server is connected." })).toBe("Try it after Use couldn't run: No tracker server is connected.");
  });
});

describe("the read tools ARIA may call", () => {
  const catalog = (): Catalog => ({ servers: [], tools: [] }) as unknown as Catalog;
  it("skips a tool a rule keeps from Auto and one the server's filter leaves out, in the order to try (a first tool outside the filter goes last)", () => {
    const toolRules: StoredRule[] = [{ server: SERVER, wireName: "Acme-Cloud-list_my_issues", scope: "aria", effect: "ask" } as StoredRule];
    const mcpConfig = { servers: [{ name: SERVER, enabled: true, tools: ["get_issues"] }] } as never;
    const out = readToolCandidates(acme, SERVER, ["list_my_issues", "get_issues", "list_worklogs"], { catalog: catalog(), toolRules, mcpConfig });
    expect(out.candidates).toEqual([{ tool: "get_issues", wireName: "Acme-Cloud-get_issues" }]);
    expect(out.skipped).toEqual([
      { tool: "list_worklogs", reason: "filter" },
      { tool: "list_my_issues", reason: "rule" },
    ]);
  });
});

describe("the doctor's Task tracker check with a tracker in use", () => {
  const view = (over: Partial<MyWorkTrackerState>): MyWorkTrackerState => ({ status: "ok", server: SERVER, tasks: [], ...over });
  const read = { at: NOW, items: 4, tasks: 3, dropped: 0, missing: [] as string[] };
  it("says how the last read went, and points at Try it when it needs a look", () => {
    expect(trackerCheck("Acme Tracker", undefined, view({ read }))).toMatchObject({ id: "task_tracker", title: "Task tracker (Acme Tracker)", status: "ok", summary: "The last read from Acme Cloud got 3 tasks." });
    expect(trackerCheck("Acme Tracker", undefined, view({ read: { ...read, dropped: 1 } }))).toMatchObject({
      status: "warning",
      summary: "The last read from Acme Cloud got 3 tasks and left 1 of 4 items out.",
      remediation: expect.stringContaining("Try it"),
    });
    expect(trackerCheck("Acme Tracker", undefined, view({ read: { ...read, missing: ["tasks.fields.status"] } }))).toMatchObject({
      status: "warning",
      summary: "The last read from Acme Cloud got 3 tasks, but found nothing at tasks.fields.status on any of them.",
    });
  });

  it("warns on a config that went wrong, a sign-in, no server and a failed read; no read yet is information", () => {
    expect(trackerCheck("Acme Tracker", "acme.json: tasks.lists: Required", view({ read }))).toMatchObject({ status: "warning", summary: "acme.json: tasks.lists: Required" });
    expect(trackerCheck("Acme Tracker", undefined, view({ status: "needs_auth", message: "Acme Cloud needs signing in." }))).toMatchObject({ status: "warning", summary: "Acme Cloud needs signing in." });
    expect(trackerCheck("Acme Tracker", undefined, view({ status: "off" })).status).toBe("warning");
    expect(trackerCheck("Acme Tracker", undefined, view({ status: "error", message: "Unrecognized response from Acme Tracker tasks API." }))).toMatchObject({
      status: "warning",
      summary: "ARIA's last read of your tasks failed: Unrecognized response from Acme Tracker tasks API.",
    });
    expect(trackerCheck("Acme Tracker", undefined, view({})).status).toBe("info");
    expect(trackerCheck("Acme Tracker", undefined, undefined).status).toBe("info");
  });
});
