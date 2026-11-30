/**
 * Try it's reading of one answer (D82, docs/tracker-setup-plan.md): the same readers as the watcher, the tracker's
 * `parse` and the Timekeeper's reader (`read.ts`), and for each item left out, why, with the config key that should have
 * read it. It also counts, per optional field the config names, on how many items the field was found: a wrong path
 * reads nothing and says nothing, and a count of 0 is how it shows. Pure: nothing is stored.
 */
import type { TrackerTryDropped, TrackerTryField } from "@aria/protocol";
import { intervalMinutesOnDate, minutesToHHMM } from "../../timekeeper/checks.ts";
import { cleanUntrustedText } from "../../util/clean-text.ts";
import { extractJsonPayloads } from "../../util/mcp-payloads.ts";
import type { InspectedProject, InspectedTimeLog, Inspection, ReadOutcome, TrackerInspector, TrackerTask } from "../types.ts";
import { isPlainObject, readPath, type JsonObject } from "./fields.ts";
import { readTrackerTask, type ConfigReaders } from "./read.ts";
import type { TrackerConfig } from "./schema.ts";

/** How many top-level keys of an answer ARIA can't read are shown, and how long an example is. */
const MAX_KEYS = 12;
const EXAMPLE_MAX = 60;

/** The items left out, counted by reason and key; the first item's value is kept as the example. */
class Drops {
  private readonly byReason = new Map<string, TrackerTryDropped>();
  add(reason: string, key: string, example?: string): void {
    const at = `${key}\u0000${reason}`;
    const seen = this.byReason.get(at);
    if (seen) seen.count++;
    else this.byReason.set(at, { count: 1, reason, key, ...(example ? { example } : {}) });
  }
  list(): TrackerTryDropped[] {
    return [...this.byReason.values()];
  }
}

/** What an item has at the first of `paths` that holds anything, as short untrusted text: what a field read and couldn't use. */
function exampleAt(item: JsonObject, paths: readonly string[] | undefined): string | undefined {
  for (const path of paths ?? []) {
    const value = readPath(item, path);
    if (value === undefined || value === null) continue;
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return cleanUntrustedText(text, EXAMPLE_MAX) || undefined;
  }
  return undefined;
}

/** An object's first keys, as untrusted text. */
const topKeys = (value: JsonObject): string[] =>
  Object.keys(value)
    .slice(0, MAX_KEYS)
    .map((key) => cleanUntrustedText(key, 40))
    .filter(Boolean);

/** A field the config names, counted over what was read. */
function field<T>(key: string, paths: readonly string[] | undefined, read: readonly T[], has: (item: T) => boolean, expected = true): TrackerTryField[] {
  if (!paths || paths.length === 0) return [];
  return [{ key, found: read.filter(has).length, expected }];
}

const outcomeOf = (read: number, emptyList: boolean, emptyAnswer: boolean): ReadOutcome => (read > 0 ? "read" : emptyList || emptyAnswer ? "empty" : "unreadable");

export function createInspector(config: TrackerConfig, readers: ConfigReaders): TrackerInspector {
  const f = config.tasks.fields;

  /** Why an item with no ID was left out: nothing at the paths, or something that doesn't fit the pattern. */
  const noId = (drops: Drops, item: JsonObject, paths: readonly string[] | undefined, pathsKey: string, patternKey: string): void => {
    const example = exampleAt(item, paths);
    if (example === undefined) drops.add(`have no ID at ${pathsKey}`, pathsKey);
    else drops.add(`have an ID that doesn't fit ${patternKey}`, patternKey, example);
  };

  const tasks = (raw: unknown, zone: string): Inspection<TrackerTask> => {
    const byId = new Map<string, TrackerTask>();
    const modified = new Set<string>();
    const drops = new Drops();
    let items = 0;
    let emptyList = false;
    let keys: string[] | undefined;
    for (const payload of extractJsonPayloads(raw)) {
      const list = readers.taskList(payload);
      if (list?.length === 0) emptyList = true;
      for (const item of readers.taskItems(payload)) {
        items++;
        if (!isPlainObject(item)) {
          drops.add("aren't objects", "tasks.lists");
          continue;
        }
        const task = readTrackerTask(readers, item);
        if (!task) {
          if (list === undefined) {
            // The answer itself, read as one task because none of `tasks.lists` is in it.
            keys = topKeys(item);
            drops.add("is an object with none of tasks.lists, and isn't one task either", "tasks.lists");
          } else if (!readers.taskId(item)) noId(drops, item, f.id, "tasks.fields.id", "ids.task");
          else drops.add("have no title at tasks.fields.title", "tasks.fields.title", exampleAt(item, f.title));
          continue;
        }
        if (byId.has(task.taskId)) {
          drops.add("repeat the ID of a task before them", "tasks.fields.id", task.taskId);
          continue;
        }
        byId.set(task.taskId, task);
        if (readers.modifiedAt(item, zone) !== undefined) modified.add(task.taskId);
      }
    }
    const read = [...byId.values()];
    const comments = config.tasks.comments;
    const fields = [
      ...field("tasks.fields.status", f.status, read, (t) => t.status !== undefined),
      ...field("tasks.fields.priority", f.priority, read, (t) => t.priority !== undefined),
      ...field("tasks.fields.taskType", f.taskType, read, (t) => t.taskType !== undefined),
      ...field("tasks.fields.projectId", f.projectId, read, (t) => t.projectId !== undefined),
      ...field("tasks.fields.projectName", f.projectName, read, (t) => t.projectName !== undefined),
      ...field("tasks.fields.customerId", f.customerId, read, (t) => t.customerId !== undefined),
      ...field("tasks.fields.customerName", f.customerName, read, (t) => t.customerName !== undefined),
      ...field("tasks.fields.modifiedAt", f.modifiedAt, read, (t) => modified.has(t.taskId)),
      // Often empty on a real task list: found on none is no warning.
      ...field("tasks.fields.dueDate", f.dueDate, read, (t) => t.dueDate !== undefined, false),
      ...(comments ? [{ key: "tasks.comments", found: read.filter((t) => t.comment !== undefined).length, expected: false }] : []),
    ];
    return {
      outcome: outcomeOf(read.length, emptyList, readers.isEmptyTasksAnswer(raw)),
      items,
      read,
      dropped: drops.list(),
      fields,
      ...(keys && read.length === 0 ? { keys } : {}),
    };
  };

  const timeLogs = (raw: unknown, date: string, zone: string, otherDays: "drop" | "skip" = "drop"): Inspection<InspectedTimeLog> => {
    const tl = config.timeLogs?.fields;
    const byId = new Map<string, InspectedTimeLog & { projectId?: string; customerId?: string }>();
    const drops = new Drops();
    let items = 0;
    let emptyList = false;
    let keys: string[] | undefined;
    const payloads = extractJsonPayloads(raw);
    for (const payload of payloads) {
      const list = readers.timeLogItems(payload);
      if (!list) {
        if (isPlainObject(payload)) keys = topKeys(payload);
        continue;
      }
      if (list.length === 0) emptyList = true;
      for (const item of list) {
        items++;
        if (!isPlainObject(item)) {
          drops.add("aren't objects", "timeLogs.lists");
          continue;
        }
        const id = readers.timeLogId(item);
        if (!id) {
          noId(drops, item, tl?.id, "timeLogs.fields.id", "ids.timeLog");
          continue;
        }
        const taskId = readers.timeLogTaskId(item);
        if (!taskId) {
          const example = exampleAt(item, tl?.taskId);
          if (example === undefined) drops.add("have no task at timeLogs.fields.taskId", "timeLogs.fields.taskId");
          else drops.add("have a task ID that doesn't fit ids.task", "ids.task", example);
          continue;
        }
        const startMs = readers.timeLogStart(item, zone);
        const endMs = readers.timeLogEnd(item, zone);
        if (startMs === undefined) {
          drops.add("have no start time ARIA can read at timeLogs.fields.start", "timeLogs.fields.start", exampleAt(item, tl?.start));
          continue;
        }
        if (endMs === undefined) {
          drops.add("have no end time ARIA can read at timeLogs.fields.end", "timeLogs.fields.end", exampleAt(item, tl?.end));
          continue;
        }
        const interval = intervalMinutesOnDate(startMs, endMs, date, zone);
        if (!interval || interval.endMinutes <= interval.startMinutes) {
          if (otherDays === "skip") items--;
          else drops.add(`aren't on ${date}`, "timeLogs.byRange.args", exampleAt(item, tl?.start));
          continue;
        }
        const taskTitle = readers.timeLogTaskTitle(item);
        const comment = readers.timeLogComment(item);
        const projectId = readers.timeLogProjectId(item);
        const customerId = readers.timeLogCustomerId(item);
        byId.set(id, {
          id,
          taskId,
          start: minutesToHHMM(interval.startMinutes),
          end: minutesToHHMM(interval.endMinutes),
          ...(taskTitle ? { taskTitle } : {}),
          ...(comment ? { comment } : {}),
          ...(projectId ? { projectId } : {}),
          ...(customerId ? { customerId } : {}),
        });
      }
    }
    const all = [...byId.values()];
    const fields = [
      ...field("timeLogs.fields.taskTitle", tl?.taskTitle, all, (l) => l.taskTitle !== undefined),
      ...field("timeLogs.fields.projectId", tl?.projectId, all, (l) => l.projectId !== undefined),
      ...field("timeLogs.fields.customerId", tl?.customerId, all, (l) => l.customerId !== undefined),
      ...field("timeLogs.fields.comment", tl?.comment, all, (l) => l.comment !== undefined, false),
    ];
    const read = all.map(({ projectId: _p, customerId: _c, ...log }) => log);
    return {
      outcome: outcomeOf(read.length, emptyList, payloads.length === 0 && readers.isEmptyTimeLogsAnswer(raw)),
      items,
      read,
      dropped: drops.list(),
      fields,
      ...(keys && items === 0 ? { keys } : {}),
    };
  };

  const projects = (raw: unknown): Inspection<InspectedProject> => {
    const pf = config.projects?.fields;
    const byId = new Map<string, InspectedProject>();
    const drops = new Drops();
    let items = 0;
    let emptyList = false;
    let keys: string[] | undefined;
    for (const payload of extractJsonPayloads(raw)) {
      const list = readers.projectItems(payload);
      if (!list) {
        if (isPlainObject(payload)) keys = topKeys(payload);
        continue;
      }
      if (list.length === 0) emptyList = true;
      for (const item of list) {
        items++;
        if (!isPlainObject(item)) {
          drops.add("aren't objects", "projects.lists");
          continue;
        }
        const project = readers.projectLookup(item);
        if (!project.id) {
          noId(drops, item, pf?.id, "projects.fields.id", "ids.entity");
          continue;
        }
        if (!project.name) {
          drops.add("have no name at projects.fields.name", "projects.fields.name", exampleAt(item, pf?.name));
          continue;
        }
        if (byId.has(project.id)) continue;
        byId.set(project.id, {
          id: project.id,
          name: project.name,
          ...(project.customerId ? { customerId: project.customerId } : {}),
          ...(project.customerName ? { customerName: project.customerName } : {}),
        });
      }
    }
    const read = [...byId.values()];
    return {
      outcome: outcomeOf(read.length, emptyList, false),
      items,
      read,
      dropped: drops.list(),
      fields: [
        ...field("projects.fields.customerId", pf?.customerId, read, (p) => p.customerId !== undefined),
        ...field("projects.fields.customerName", pf?.customerName, read, (p) => p.customerName !== undefined),
      ],
      ...(keys && items === 0 ? { keys } : {}),
    };
  };

  return { tasks, timeLogs, projects };
}
