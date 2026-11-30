/**
 * Try it (D82, docs/tracker-setup-plan.md): a tracker's reads, once, on one server, and what ARIA made of each answer.
 * No model and no write: every call is one of the reads ARIA already makes on its own (`trackerReads`), and Submit is
 * shown, not sent: the create template filled with one sample row.
 *
 * The engine gives the calls (`TryReadsDeps.call`, the Timekeeper's direct read) and which tools may be called
 * (`readToolCandidates`); this module decides what to call in which order, and reads the answers with the tracker's
 * inspector (`config/inspect.ts`), the same readers the watcher and the Timekeeper use.
 */
import type { TimesheetEntry, TrackerReadSummary, TrackerTryReport, TrackerTryStep } from "@aria/protocol";
import { isMcpAuthError } from "../integrations/mcp-client.ts";
import type { McpActionOutcome } from "../runtime/types.ts";
import { addDaysIso, epochToLocalWallTime, isoDayOfWeek } from "../timekeeper/checks.ts";
import { cleanUntrustedText } from "../util/clean-text.ts";
import type { ReadCandidates } from "./servers.ts";
import type { InspectedProject, InspectedTimeLog, Inspection, TaskTracker, TrackerTask } from "./types.ts";

/** How much of an answer ARIA can't read is shown, of an argument list, and of an error. */
export const RAW_MAX = 2_000;
const ARGS_MAX = 1_000;
const ERROR_MAX = 300;
const SAMPLES = 3;
/** Try it's steps by name, as the panel names them. */
const STEP_NAMES: Record<TrackerTryStep["part"], string> = {
  myWork: "My work",
  taskDetails: "Task details",
  registered: "Registered time",
  projects: "Project search",
  submit: "Submit",
  test: "Connection test",
};

/**
 * The chat's line after Try it ran on its own after Use (D86): only when something needs a look, or it couldn't run.
 * The whole report is in the Task tracker panel.
 */
export function afterUseLine(result: TrackerTryReport | { error: string }): string | undefined {
  if ("error" in result) return `Try it after Use couldn't run: ${result.error}`;
  if (result.state === "ok") return undefined;
  const on = result.label === result.server ? result.label : `${result.label} through ${result.server}`;
  const parts = result.steps.filter((s) => s.state === "warning" || s.state === "failed").map((s) => STEP_NAMES[s.part]);
  const which = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  const what = result.state === "failed" ? `ARIA couldn't read your tasks with ${on}${which}.` : `ARIA read your tasks with ${on}, but some of it needs a look${which}.`;
  return `Try it after Use: ${what} The report is in Customize › Integrations, under Task tracker.`;
}

/** Registered time's last look (D86): the days read when today and the previous workday have no time logs. */
export const RECENT_DAYS = 14;

export interface TryReadsDeps {
  tracker: TaskTracker;
  server: string;
  /** The tools of a choice ARIA may call on the server, and the ones it may not (`readToolCandidates`). */
  candidates(tools: readonly string[]): ReadCandidates;
  /** One read on the server; undefined when ARIA can't call it itself. */
  call(input: { tool: string; wireName: string; args: Record<string, unknown> }): Promise<McpActionOutcome | undefined>;
  now: number;
  /** The zone times are read in, and "today" is. */
  zone: string;
}

type Read = { ok: true; tool: string; result: string } | { ok: false; tool?: string; note: string };

const argsText = (args: Record<string, unknown>): string => {
  const text = JSON.stringify(args);
  return text.length > ARGS_MAX ? `${text.slice(0, ARGS_MAX)}…` : text;
};

const errorText = (error: unknown): string => cleanUntrustedText(error instanceof Error ? error.message : String(error), ERROR_MAX);

/** The weekday before `date` (Friday for a Monday). */
export function previousWorkday(date: string): string {
  let day = addDaysIso(date, -1);
  while (isoDayOfWeek(day) > 5) day = addDaysIso(day, -1);
  return day;
}

const taskLine = (t: TrackerTask): string => [t.taskId, t.title, t.status, t.projectName ?? t.projectId, t.customerName ?? t.customerId].filter(Boolean).join(" · ");
const logLine = (l: InspectedTimeLog): string =>
  [`${l.start}–${l.end}`, l.taskTitle ? `${l.taskId} (${l.taskTitle})` : l.taskId, l.comment ? `"${l.comment}"` : undefined].filter(Boolean).join(" · ");
const projectLine = (p: InspectedProject): string => [p.id, p.name, p.customerName ?? p.customerId].filter(Boolean).join(" · ");

/**
 * A step from one answer: failed when nothing in it could be read, a warning when items were left out or a field the
 * items are expected to have was found on none, ok otherwise. An answer ARIA can't read shows its start.
 */
function stepOf<T>(base: TrackerTryStep, inspection: Inspection<T>, raw: string, line: (item: T) => string, empty: string): TrackerTryStep {
  const read = inspection.read.length;
  const missing = read > 0 && inspection.fields.some((f) => f.expected && f.found === 0);
  const state = inspection.outcome === "unreadable" ? "failed" : inspection.dropped.length > 0 || missing ? "warning" : base.state;
  return {
    ...base,
    state,
    items: inspection.items,
    read,
    ...(read > 0 ? { samples: inspection.read.slice(0, SAMPLES).map(line), fields: inspection.fields } : {}),
    ...(inspection.dropped.length > 0 ? { dropped: inspection.dropped } : {}),
    ...(inspection.outcome === "empty" && !base.note ? { note: empty } : {}),
    ...(inspection.outcome === "unreadable"
      ? {
          ...(inspection.keys ? { keys: inspection.keys } : {}),
          raw: cleanUntrustedText(raw, RAW_MAX),
          ...(inspection.items === 0 && !inspection.keys ? { note: "ARIA found nothing it could read as a list in the answer." } : {}),
        }
      : {}),
  };
}

/** The watcher's last read, from one answer of `tasks.myTasks`: undefined for a tracker without an inspector. */
export function readSummary(tracker: TaskTracker, raw: unknown, at: number, zone: string): TrackerReadSummary | undefined {
  const inspection = tracker.inspect?.tasks(raw, zone);
  if (!inspection) return undefined;
  const tasks = inspection.read.length;
  return {
    at,
    items: inspection.items,
    tasks,
    dropped: inspection.dropped.reduce((sum, d) => sum + d.count, 0),
    missing: tasks > 0 ? inspection.fields.filter((f) => f.expected && f.found === 0).map((f) => f.key) : [],
  };
}

export async function tryTrackerReads(deps: TryReadsDeps): Promise<TrackerTryReport> {
  const { tracker, server, zone } = deps;
  const inspect = tracker.inspect;
  const steps: TrackerTryStep[] = [];
  const report = (): TrackerTryReport => {
    const myWork = steps.find((s) => s.part === "myWork");
    const state = !myWork || myWork.state === "failed" ? "failed" : steps.some((s) => s.state === "warning" || s.state === "failed") ? "warning" : "ok";
    return { label: tracker.label, server, at: deps.now, state, steps };
  };
  if (!inspect) {
    steps.push({ part: "myWork", state: "failed", note: `${tracker.label} has no config to read its answers with.` });
    return report();
  }

  /** One read with the first tool of the choice that answers; why none could, when none did. */
  const read = async (tools: readonly string[], args: Record<string, unknown>): Promise<Read> => {
    const { candidates, skipped } = deps.candidates(tools);
    if (candidates.length === 0) {
      const why = skipped.map((s) => (s.reason === "rule" ? `${s.tool} is set to Ask or Never for ARIA` : `${s.tool} isn't in ${server}'s tools filter`));
      return { ok: false, ...(tools[0] ? { tool: tools[0] } : {}), note: `${why.join("; ") || "There is no tool to call"}.` };
    }
    let first: Read | undefined;
    for (const candidate of candidates) {
      const outcome = await deps.call({ tool: candidate.tool, wireName: candidate.wireName, args }).catch((error: unknown) => ({ ok: false as const, error: errorText(error) }));
      if (outcome === undefined) {
        return {
          ok: false,
          tool: candidate.tool,
          note: `ARIA can't call ${server} itself: it needs a saved token, a key in the address, or a local server, or a connection through Copilot CLI.`,
        };
      }
      if (outcome.ok) return { ok: true, tool: candidate.tool, result: outcome.result };
      const note = isMcpAuthError(outcome.error) ? `${server} needs signing in (Customize › Integrations).` : errorText(outcome.error) || `${candidate.tool} failed.`;
      first ??= { ok: false, tool: candidate.tool, note };
    }
    return first!;
  };

  /** A step for a read that didn't answer. */
  const failed = (part: TrackerTryStep["part"], r: Extract<Read, { ok: false }>, args?: Record<string, unknown>): TrackerTryStep => ({
    part,
    state: "failed",
    ...(r.tool ? { tool: r.tool } : {}),
    ...(args ? { args: argsText(args) } : {}),
    note: r.note,
  });

  /** A step, or a failed one with the error, so one step's exception never ends the try. */
  const guarded = async (part: TrackerTryStep["part"], run: () => Promise<TrackerTryStep>): Promise<void> => {
    try {
      steps.push(await run());
    } catch (error) {
      steps.push({ part, state: "failed", note: errorText(error) });
    }
  };

  // 1. My work: the tasks the watcher polls.
  let tasks: TrackerTask[] = [];
  await guarded("myWork", async () => {
    const r = await read(tracker.tasks.myTasks, {});
    if (!r.ok) return failed("myWork", r, {});
    const inspection = inspect.tasks(r.result, zone);
    tasks = inspection.read;
    const closed = tasks.filter((t) => t.closed).length;
    return stepOf(
      { part: "myWork", state: "ok", tool: r.tool, args: argsText({}), ...(closed > 0 ? { note: `${closed} of them closed: My work leaves those out.` } : {}) },
      inspection,
      r.result,
      taskLine,
      "The answer is an empty list: no open tasks, so the steps that need one aren't tried.",
    );
  });
  const first = tasks.find((t) => !t.closed) ?? tasks[0];
  const needsTask = (part: TrackerTryStep["part"]): TrackerTryStep => ({ part, state: "skipped", note: "It needs a task from My work, and there is none." });

  // 2. Task details: the first task, by its ID.
  const byId = tracker.tasks.byId;
  if (byId) {
    await guarded("taskDetails", async () => {
      if (!first) return needsTask("taskDetails");
      const args = byId.args([first.taskId]);
      const r = await read(byId.tools, args);
      if (!r.ok) return failed("taskDetails", r, args);
      const inspection = inspect.tasks(r.result, zone);
      const same = inspection.read.some((t) => t.taskId === first.taskId);
      const step = stepOf({ part: "taskDetails", state: "ok", tool: r.tool, args: argsText(args) }, inspection, r.result, taskLine, `The answer is an empty list: ${first.taskId} wasn't found.`);
      if (inspection.outcome !== "read") return inspection.outcome === "empty" ? { ...step, state: "warning" } : step;
      return same ? { ...step, note: `It returned ${first.taskId}, the task asked for.` } : { ...step, state: "warning", note: `It didn't return ${first.taskId}, the task asked for.` };
    });
  }

  // 3. Registered time: today's time logs, else the previous workday's, else (D86) the newest day with time logs of the
  // last 14 days, so the time-log fields are checked after a holiday too. At most 3 reads.
  const timeLogs = tracker.timeLogs;
  if (timeLogs) {
    await guarded("registered", async () => {
      const today = epochToLocalWallTime(deps.now, zone).date;
      const workday = previousWorkday(today);
      type Tried = { date: string; args: Record<string, unknown>; r: Read; inspection: Inspection<InspectedTimeLog> | undefined; note?: string };
      const day = async (date: string): Promise<Tried> => {
        const args = timeLogs.byRange.args(date, addDaysIso(date, 1));
        const r = await read(timeLogs.byRange.tools, args);
        return { date, args, r, inspection: r.ok ? inspect.timeLogs(r.result, date, zone) : undefined };
      };
      const empty = (t: Tried) => t.r.ok && t.inspection !== undefined && t.inspection.items === 0 && t.inspection.outcome !== "unreadable";
      const from = addDaysIso(today, -(RECENT_DAYS - 1));
      // One read of the last 14 days: the newest day with a time log ARIA reads, else today (what it can't read is on no day).
      const recent = async (): Promise<Tried | string> => {
        const args = timeLogs.byRange.args(from, addDaysIso(today, 1));
        const r = await read(timeLogs.byRange.tools, args);
        if (!r.ok) return r.note;
        for (let date = today; date >= from; date = addDaysIso(date, -1)) {
          const inspection = inspect.timeLogs(r.result, date, zone, "skip");
          if (inspection.read.length > 0) {
            return { date, args, r, inspection, note: `Nothing is registered on ${today} or ${workday}, so ARIA read the last ${RECENT_DAYS} days: ${date} is the newest day with time logs.` };
          }
        }
        return { date: today, args, r, inspection: inspect.timeLogs(r.result, today, zone, "skip") };
      };
      let tried = await day(today);
      let emptyNote = `Nothing is registered on ${today} or ${workday}.`;
      if (empty(tried)) {
        const before = await day(workday);
        if (!before.r.ok || (before.inspection && before.inspection.items > 0)) tried = before;
        else if (empty(before)) {
          const last = await recent();
          if (typeof last === "string") emptyNote = `Nothing is registered on ${today} or ${workday}, and the read of the last ${RECENT_DAYS} days didn't answer: ${last}`;
          else {
            tried = last;
            emptyNote = `Nothing is registered from ${from} to ${today}.`;
          }
        }
      }
      const { date, args, r, inspection, note } = tried;
      if (!r.ok) return failed("registered", r, args);
      if (!inspection) throw new Error("The time-log answer wasn't read.");
      return stepOf(
        { part: "registered", state: "ok", tool: r.tool, args: argsText(args), date, ...(note ? { note } : {}) },
        inspection,
        r.result,
        logLine,
        date === today ? emptyNote : `Nothing is registered on ${date}.`,
      );
    });
  }

  // 4. Project search: the first task's project, by name.
  const search = tracker.projects?.search;
  if (search) {
    await guarded("projects", async () => {
      if (!first) return needsTask("projects");
      const name = tasks.find((t) => t.projectName)?.projectName;
      if (!name) return { part: "projects", state: "skipped", tool: search.tool, note: "No task has a project name to search for." };
      const args = search.args(name);
      const r = await read([search.tool], args);
      if (!r.ok) return failed("projects", r, args);
      const inspection = inspect.projects(r.result);
      const step = stepOf({ part: "projects", state: "ok", tool: r.tool, args: argsText(args) }, inspection, r.result, projectLine, `It found no project for "${name}".`);
      return inspection.outcome === "empty" ? { ...step, state: "warning" } : step;
    });
  }

  // 5. Submit: the create template, filled with a sample row on a task, and not sent.
  if (timeLogs) {
    await guarded("submit", async () => {
      const task = tasks.find((t) => !t.closed && t.projectId && t.customerId) ?? first;
      if (!task) return needsTask("submit");
      const date = epochToLocalWallTime(deps.now, zone).date;
      const row: TimesheetEntry = {
        id: "try-it",
        date,
        start: "09:00",
        end: "09:30",
        minutes: 30,
        trackerTaskId: task.taskId,
        trackerId: tracker.id,
        trackerTaskTitle: task.title,
        ...(task.projectId ? { trackerProjectId: task.projectId } : {}),
        ...(task.customerId ? { trackerCustomerId: task.customerId } : {}),
        comment: "Try it (not sent)",
        sources: [],
        mappedBy: "you",
        confidence: "certain",
        state: "draft",
        createdAt: deps.now,
        updatedAt: deps.now,
      };
      const base = { part: "submit" as const, tool: timeLogs.create.tool };
      try {
        const args = timeLogs.create.args([row], { zone });
        return { ...base, state: "ok", args: argsText(args), note: `Not sent. This is what Submit would send for 09:00–09:30 on ${task.taskId} on ${date}.` };
      } catch (error) {
        return {
          ...base,
          state: "warning",
          note: `${errorText(error)} Submit fills a missing project or customer in from the tracker's task lookups when it can; a row it can't fill in isn't sent.`,
        };
      }
    });
  }

  // 6. The connection test.
  const test = tracker.testConnectionTool;
  if (test) {
    await guarded("test", async () => {
      const r = await read([test], {});
      return r.ok ? { part: "test", state: "ok", tool: r.tool, args: argsText({}), note: "It answered." } : failed("test", r, {});
    });
  }

  return report();
}
