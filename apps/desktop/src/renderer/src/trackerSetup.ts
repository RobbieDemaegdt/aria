/**
 * The task tracker in Customize › Integrations, in words: what the tracker in use
 * is, which of a config's tools a server has, and the choices the buttons make. Pure; the window draws what these say.
 */
import {
  draftReadsText,
  type SetActiveTrackerInput,
  type TrackerChangePreview,
  type TrackerConfigListing,
  type TrackerDraftCardPayload,
  type TrackerDraftStatus,
  type TrackerReadSummary,
  type TrackerSetup,
  type TrackerToolPart,
  type TrackerToolStatus,
  type TrackerTryPart,
  type TrackerTryReport,
  type TrackerTryStep,
} from "@aria/protocol";
import type { z } from "zod";

/**
 * The question a switch asks about another tracker's data: what there is, whose it is, and that registered entries
 * stay as history whatever the answer. `purge` is the preview's.
 */
export function purgeText(purge: NonNullable<TrackerChangePreview["purge"]>): string {
  const { counts } = purge;
  const count = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [
    ...count(counts.cachedTasks, "cached task", "cached tasks"),
    ...count(counts.rules, "rule", "rules"),
    ...count(counts.draftRowsWithTasks, "draft row with a task", "draft rows with tasks"),
    ...count(counts.linkedActivities, "activity linked to a task", "activities linked to tasks"),
  ];
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "no data");
  return `ARIA has ${list} from ${purge.fromLabel}. Keep them (used again if you switch back) or clear them? Registered entries stay as history either way.`;
}

/** What Customize calls each part of a tracker. */
export const PART_NAMES: Record<TrackerToolPart, string> = {
  myWork: "My work",
  taskDetails: "Task details",
  registered: "Registered time",
  submit: "Submit",
  update: "Update",
  delete: "Delete",
  projects: "Project search",
  test: "Connection test",
};

/** The panel when there is no task tracker. */
export const NO_TRACKER_TEXT = "None. ARIA works without one; pick an MCP server below to read tasks and register time.";

/** "Acme Tracker, through Acme Cloud — acme.json (3f2a9c1e)"; a tracker the code handed the engine (tests) has "built in" in place of a file. */
export function activeText(active: TrackerSetup["active"]): string {
  if (!active) return NO_TRACKER_TEXT;
  const through = active.servers.length > 0 ? `, through ${active.servers.join(" and ")}` : ", with no server of yours yet (use one below)";
  const source = active.file && active.hash ? ` — ${active.file} (${active.hash})` : active.builtIn ? " — built in" : "";
  return `${active.label}${through}${source}`;
}

/** The first lines of a config's error (a load error, or a validation message). */
export const errorLines = (error: string, max = 4): string[] => {
  const lines = error.split("\n").filter(Boolean);
  return lines.length > max ? [...lines.slice(0, max), `… and ${lines.length - max} more`] : lines;
};

export type PartState = "found" | "direct-only" | "missing";

/** A part's state on its server: found; found only through a formatted twin that works only when ARIA calls the server itself; or missing. */
export const partState = (part: Pick<TrackerToolStatus, "found" | "directOnly">): PartState => (part.found === undefined ? "missing" : part.directOnly ? "direct-only" : "found");

/** One server's parts. */
export const serverParts = (tools: readonly TrackerToolStatus[], server: string): TrackerToolStatus[] => tools.filter((t) => t.server === server);

/** The names of the required parts that a server is missing. */
export const missingRequired = (parts: readonly TrackerToolStatus[]): string[] => parts.filter((p) => p.required && partState(p) === "missing").map((p) => PART_NAMES[p.part]);

/** The configs that load, those whose names suit the server first, then by label. */
export function configsFor(configs: readonly TrackerConfigListing[], server: string): TrackerConfigListing[] {
  return configs
    .filter((c) => c.label !== undefined && c.error === undefined)
    .sort((a, b) => Number(b.suggestedServers.includes(server)) - Number(a.suggestedServers.includes(server)) || (a.label ?? "").localeCompare(b.label ?? ""));
}

/**
 * The config the dialog starts on: the one in use when it can be chosen again and nothing else is suggested for this
 * server (a second server of the same tracker), else the first the list gives (the suggested ones come first).
 */
export function startConfig(setup: TrackerSetup, server: string): string | undefined {
  const list = configsFor(setup.configs, server);
  const inUse = setup.active && !setup.active.builtIn ? list.find((c) => c.id === setup.active!.id) : undefined;
  const otherSuggested = list.some((c) => c !== inUse && c.suggestedServers.includes(server));
  return (inUse && !(otherSuggested && !inUse.suggestedServers.includes(server)) ? inUse : list[0])?.id;
}

type Choice = z.infer<typeof SetActiveTrackerInput>;

/** What choosing `configId` for `server` names: the servers of the config in use when it is the same config, then this one (the first chosen is preferred). */
export function choiceFor(setup: TrackerSetup, configId: string, server: string): Choice & { config: string; servers: string[] } {
  const active = setup.active;
  const same = active && !active.builtIn && active.id === configId ? active.servers : [];
  return { config: configId, servers: [...new Set([...same, server])] };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quoted = (words: readonly string[]) => {
  const list = words.map((w) => `"${w}"`);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} or ${list.at(-1)}` : (list[0] ?? "");
};

/** The panel's next step with no tracker in use (D82): a config that matches a server of yours, or why none does. */
export type NextStep = { kind: "use"; config: string; server: string; text: string } | { kind: "no-match"; text: string };

export function nextStep(setup: TrackerSetup): NextStep | undefined {
  if (setup.active) return undefined;
  const usable = setup.configs.filter((c) => c.error === undefined && c.label !== undefined);
  const matched = usable.find((c) => c.suggestedServers.length > 0);
  if (matched) {
    const server = matched.suggestedServers[0]!;
    return { kind: "use", config: matched.id, server, text: `Not in use yet. ${matched.label} (${matched.file}) matches ${server}.` };
  }
  const only = usable.length === 1 ? usable[0] : undefined;
  if (only) {
    const looks = only.serverMatch && only.serverMatch.length > 0 ? `its config looks for ${quoted(only.serverMatch)} in a server's name` : "its config names nothing to look for in a server's name (servers.match)";
    return { kind: "no-match", text: `Not in use yet. No server of your setup matches ${only.label}: ${looks}. Use as task tracker on a server below picks one by hand.` };
  }
  if (usable.length > 1) return { kind: "no-match", text: "Not in use yet. No server of your setup matches a config in the folder. Use as task tracker on a server below picks one by hand." };
  return undefined;
}

/** Why a server of yours that a config matches isn't offered: ARIA leaves out a server with the same address as another. */
export function duplicateNotes(setup: TrackerSetup): string[] {
  const notes = new Map<string, string>();
  for (const config of setup.configs) {
    for (const { server, keeps } of config.duplicateServers ?? []) notes.set(server, `${server} has the same address as ${keeps}, so ARIA leaves it out and uses ${keeps}.`);
  }
  return [...notes.values()];
}

/** "10:42" in your locale's clock. */
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The watcher's last read of your tasks, in a line, and whether it calls for a look (items left out, a field found on none). */
export function lastReadText(read: TrackerReadSummary, server: string | undefined): { state: "ok" | "warning"; text: string } {
  const parts = [`Last read at ${clock(read.at)}${server ? ` from ${server}` : ""}: ${plural(read.tasks, "task")}`];
  if (read.dropped > 0) parts.push(`${read.dropped} of ${plural(read.items, "item")} left out`);
  if (read.missing.length > 0) parts.push(`nothing found at ${read.missing.join(", ")}`);
  const warn = read.dropped > 0 || read.missing.length > 0;
  return { state: warn ? "warning" : "ok", text: `${parts.join("; ")}.${warn ? " Try it shows why." : ""}` };
}

/** What Try it calls each step. */
export const TRY_PART_NAMES: Record<TrackerTryPart, string> = {
  myWork: PART_NAMES.myWork,
  taskDetails: PART_NAMES.taskDetails,
  registered: PART_NAMES.registered,
  projects: PART_NAMES.projects,
  submit: `${PART_NAMES.submit} (not sent)`,
  test: PART_NAMES.test,
};

/** "Acme Tracker on Acme Cloud"; the server's name once when the tracker is named after it (a draft, D83). */
const triedOn = (report: Pick<TrackerTryReport, "label" | "server">) => (report.label === report.server ? report.server : `${report.label} on ${report.server}`);

/** The report's first line. */
export function tryHeadline(report: TrackerTryReport): string {
  const on = triedOn(report);
  if (report.state === "failed") return `ARIA couldn't read your tasks with ${on}.`;
  if (report.state === "warning") return `ARIA read your tasks with ${on}, but some of it needs a look.`;
  return `ARIA read everything it tried with ${on}.`;
}

/** A step in a line: how much of the answer was read, on which day, and its note (an answer with no items has only its note). */
export function stepSummary(step: TrackerTryStep): string {
  const parts: string[] = [];
  if (step.items && step.read !== undefined) parts.push(`read ${step.read} of ${plural(step.items, "item")}${step.date ? ` on ${step.date}` : ""}`);
  if (step.note) parts.push(step.note);
  return parts.join(". ");
}

/** What a step left out, with the config key to look at, a line each. */
export const droppedLines = (step: TrackerTryStep): string[] =>
  (step.dropped ?? []).map((d) => `${d.count} ${d.reason}${d.example ? ` (such as "${d.example}")` : ""}: check ${d.key}.`);

/** The fields the config names that the items are expected to have and that none had. */
export const missingFields = (step: TrackerTryStep): string[] => (step.fields ?? []).filter((f) => f.expected && f.found === 0).map((f) => f.key);

/** The report as text, to paste to whoever writes the config: every step with what it called, read and left out. */
export function reportText(report: TrackerTryReport): string {
  const lines = [`Try it: ${triedOn(report)}, ${new Date(report.at).toISOString()} (${report.state})`, tryHeadline(report), ""];
  for (const step of report.steps) {
    lines.push(`${TRY_PART_NAMES[step.part]}: ${step.state}${step.tool ? ` (${step.tool}${step.args ? ` ${step.args}` : ""})` : ""}`);
    const summary = stepSummary(step);
    if (summary) lines.push(`  ${summary}`);
    for (const sample of step.samples ?? []) lines.push(`  - ${sample}`);
    for (const line of droppedLines(step)) lines.push(`  Left out: ${line}`);
    for (const field of step.fields ?? []) lines.push(`  ${field.key}: found on ${field.found}${field.expected ? "" : " (often empty)"}`);
    if (step.keys) lines.push(`  The answer's keys: ${step.keys.join(", ")}`);
    if (step.raw) lines.push("  The answer's start:", ...step.raw.split("\n").map((l) => `    ${l}`));
  }
  return lines.join("\n");
}

/** What "Stop using" makes of the choice: the tracker without this server, or no tracker when it was the last one. */
export function stopChoice(setup: TrackerSetup, server: string): Choice {
  const active = setup.active;
  if (!active) return { config: null };
  const rest = active.servers.filter((s) => s !== server);
  if (rest.length === 0) return { config: null };
  return { ...(active.builtIn ? {} : { config: active.id }), servers: rest };
}

/** What a tracker draft card's status says (D83). */
export const DRAFT_STATUS_LABEL: Record<TrackerDraftStatus, string> = {
  drafting: "Drafting…",
  ready: "Needs your click",
  failed: "No draft",
  imported: "Imported",
  discarded: "Discarded",
};

/** A tracker draft card's line: what the drafter did so far, and what Import does. */
export function draftProgressText(p: Pick<TrackerDraftCardPayload, "status" | "server" | "attempts" | "reads">): string {
  const { proposed, loaded, tried } = p.attempts;
  const tally = `${plural(proposed, "draft")} proposed, ${loaded} loaded, ${tried === 0 ? "none" : tried} tried`;
  const reads = p.reads ? draftReadsText(p.reads) : "";
  switch (p.status) {
    case "drafting":
      if (proposed === 0) return `Reading ${p.server} with its read tools${reads ? `: ${reads}` : ""}…`;
      return `${tally}${reads ? ` · ${reads}` : ""}…`;
    case "ready":
      return `${tally}. This is the best of them. Nothing is in the trackers folder until you click Import.`;
    case "failed":
      return tally;
    case "imported":
      return `${tally}.`;
    case "discarded":
      return "Discarded: nothing was written to the trackers folder.";
  }
}
