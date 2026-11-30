/**
 * The part of a drafted tracker config that plain code writes (D83). A model that has read a server's tool descriptions
 * and answers (untrusted text) drafts the rest; it never writes words that another session's instructions are made of.
 * Plain code takes out what the model sent for these keys and writes them itself, from the server's name (yours) and
 * the server's own tool names:
 *
 * - `id`, `label` and `servers` (the server the draft is for), `info.taskRefPlaceholder` and `info.serverHint`;
 * - `timekeeper.steps`, `dateRangeHint`, `resolveIdsHint`, `commentHint` and `taskUpdatesName`, and `messages`: the
 *   Timekeeper's and the Conductor's instructions and the errors they read are made of these.
 *
 * Everything else the loader checks as it does any config: a read must be named like a read, a write must be reserved.
 */
import { isTrackerId } from "../config/schema.ts";

/** The keys plain code writes, as `path` names, in the words the model is told. */
export const OWN_KEYS = [
  "schema",
  "id",
  "label",
  "servers",
  "info.taskRefPlaceholder",
  "info.serverHint",
  "timekeeper.steps",
  "timekeeper.dateRangeHint",
  "timekeeper.resolveIdsHint",
  "timekeeper.commentHint",
  "timekeeper.taskUpdatesName",
  "messages",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A server's name as a config's words: one line, no braces (they'd be a template's placeholders), at most `max` characters. */
function plainName(server: string, max: number): string {
  const flat = server
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\p{Cf}/gu, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...flat].slice(0, max).join("").trim();
}

/** The draft's label: the server's name ("Acme Cloud"), which you gave it; at most 40 characters. */
export function draftLabel(server: string): string {
  return plainName(server, 40) || "Task tracker";
}

/** The draft's id, from the server's name: lower-case letters, digits and `-`, not one the folder has (`acme-cloud-2`). */
export function draftId(server: string, taken: ReadonlySet<string>): string {
  let base = server
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!/^[a-z]/.test(base)) base = `tracker${base ? `-${base}` : ""}`;
  base = base.slice(0, 28).replace(/-+$/g, "");
  if (!isTrackerId(base)) base = "tracker";
  for (let n = 1; n < 1000; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (isTrackerId(id) && !taken.has(id)) return id;
  }
  return `tracker-${Date.now().toString(36)}`.slice(0, 32);
}

/** The first of a list of tool names that is one of the server's tools. */
const firstKnown = (value: unknown, tools: ReadonlySet<string>): string | undefined =>
  Array.isArray(value) ? value.find((tool): tool is string => typeof tool === "string" && tools.has(tool)) : undefined;

/**
 * The Timekeeper's steps and hints for a draft, from the tool names it chose, each only when it is one of the server's
 * tools (the draft names it; the loader checks it is named like a read).
 */
export function ownTimekeeperText(draft: Record<string, unknown>, label: string, tools: ReadonlySet<string>): Record<string, unknown> {
  const tasks = isRecord(draft.tasks) ? draft.tasks : {};
  const timeLogs = isRecord(draft.timeLogs) ? draft.timeLogs : undefined;
  const myTasks = firstKnown(tasks.myTasks, tools);
  const byId = isRecord(tasks.byId) ? firstKnown(tasks.byId.tools, tools) : undefined;
  const byRange = timeLogs && isRecord(timeLogs.byRange) ? firstKnown(timeLogs.byRange.tools, tools) : undefined;
  const steps: string[] = [];
  if (myTasks) {
    steps.push(`The user's open ${label} tasks ({prefix}${myTasks})${byId ? ` and the details of any task IDs that need them ({prefix}${byId})` : ""}.`);
  }
  if (byRange) steps.push(`${label} time logs already registered for the target date ({prefix}${byRange}).`);
  return {
    ...(steps.length > 0 ? { steps } : {}),
    ...(byRange ? { dateRangeHint: `The ${label} time logs registered on the target date are read for {date} to {nextDay} (${byRange}).` } : {}),
    ...(byId ? { resolveIdsHint: `Look these ${label} tasks up by ID with {prefix}${byId}: {ids}.` } : {}),
  };
}

export type FinishedDraft = { ok: true; config: Record<string, unknown>; text: string; removed: string[] } | { ok: false; error: string };

/**
 * A draft as the model sent it, finished by plain code: the keys of `OWN_KEYS` taken out (`removed` names the ones it
 * had) and written from the server's name and tools; the rest as sent, in its order. The text is what Import writes.
 */
export function finishDraft(raw: unknown, own: { id: string; server: string; tools: ReadonlySet<string> }): FinishedDraft {
  if (!isRecord(raw)) return { ok: false, error: "config should be an object: the whole tracker config" };
  let draft: Record<string, unknown>;
  try {
    draft = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "config couldn't be read as JSON" };
  }
  const removed: string[] = [];
  const take = (object: Record<string, unknown>, key: string, path: string) => {
    if (Object.hasOwn(object, key)) {
      removed.push(path);
      delete object[key];
    }
  };
  for (const key of ["schema", "id", "label", "servers", "messages"]) take(draft, key, key);
  const info = isRecord(draft.info) ? draft.info : undefined;
  if (info) {
    take(info, "taskRefPlaceholder", "info.taskRefPlaceholder");
    take(info, "serverHint", "info.serverHint");
  }
  const timekeeper = isRecord(draft.timekeeper) ? draft.timekeeper : undefined;
  if (timekeeper) {
    for (const key of ["steps", "dateRangeHint", "resolveIdsHint", "commentHint", "taskUpdatesName"]) take(timekeeper, key, `timekeeper.${key}`);
  }

  const label = draftLabel(own.server);
  const serverName = plainName(own.server, 64);
  const servers = serverName.length >= 3 ? { match: [serverName], prefer: [serverName], fallback: serverName } : {};
  const ownText = ownTimekeeperText(draft, label, own.tools);
  const rest = { ...draft };
  delete rest.info;
  delete rest.timekeeper;
  const config: Record<string, unknown> = {
    schema: 1,
    id: own.id,
    label,
    ...(info ? { info: { ...info, serverHint: plainName(own.server, 60) || label } } : Object.hasOwn(draft, "info") ? { info: draft.info } : {}),
    servers,
    ...rest,
  };
  const routes = timekeeper && Object.hasOwn(timekeeper, "routes") ? { routes: timekeeper.routes } : {};
  const extra = timekeeper ? Object.fromEntries(Object.entries(timekeeper).filter(([key]) => key !== "routes")) : {};
  const tk = { ...routes, ...extra, ...ownText };
  if (Object.keys(tk).length > 0 || timekeeper) config.timekeeper = tk;
  return { ok: true, config, text: `${JSON.stringify(config, null, 2)}\n`, removed };
}
