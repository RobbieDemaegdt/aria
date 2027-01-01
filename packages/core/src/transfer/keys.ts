/** When two entries are the same one, maybe changed, and what the preview calls it. For fitting, merging and applying alike. */
import { conditionsText, type FilterOutcome, type FilterSource } from "@aria/protocol";
import { ruleKey } from "../policy/settings.ts";
import type { Groups } from "./format.ts";
import { canonical } from "./merge-lists.ts";
import { placeKey } from "./places.ts";

export type Entry<G extends keyof Groups, L extends keyof Groups[G]> = NonNullable<Groups[G][L]> extends readonly (infer T)[] ? T : never;
type FilterRule = Entry<"proactive", "mailRules">;

const low = (text: string) => text.trim().toLowerCase();
const short = (text: string, max = 120) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const rule = (source: FilterSource) => ({
  key: (r: FilterRule) => canonical(r.conditions),
  name: (r: FilterRule) => short(conditionsText(source, r)),
  outcome: (r: FilterRule) => r.outcome as FilterOutcome,
});

export const lists = {
  profile: { key: (p: Entry<"models", "profiles">) => low(p.name), name: (p: Entry<"models", "profiles">) => p.name },
  commandRule: { key: (r: Entry<"permissions", "rules">) => ruleKey(r), name: (r: Entry<"permissions", "rules">) => r.match },
  host: { key: low, name: (host: string) => host },
  project: { key: (p: Entry<"permissions", "projects">) => low(p.project), name: (p: Entry<"permissions", "projects">) => p.project },
  mailRule: rule("mail"),
  githubRule: rule("github"),
  aiRule: { key: (r: Entry<"proactive", "mailAiRules">) => low(r.text), name: (r: Entry<"proactive", "mailAiRules">) => short(r.text) },
  planProject: { key: (p: Entry<"proactive", "planProjects">) => low(p.trackerProject), name: (p: Entry<"proactive", "planProjects">) => p.trackerProject },
  server: { key: (s: Entry<"integrations", "servers">) => s.name, name: (s: Entry<"integrations", "servers">) => s.name },
  toolRule: {
    key: (r: Entry<"integrations", "toolRules">) => canonical([r.server, r.wireName, r.scope]),
    name: (r: Entry<"integrations", "toolRules">) => `${r.wireName} (${r.scope === "aria" ? "ARIA" : "tasks"})`,
  },
  skill: { key: (name: string) => name, name: (name: string) => name },
  trackerConfig: { key: (c: Entry<"integrations", "trackerConfigs">) => c.id, name: (c: Entry<"integrations", "trackerConfigs">) => `${c.id}.json` },
  signInApp: { key: (a: Entry<"integrations", "signInApps">) => a.server, name: (a: Entry<"integrations", "signInApps">) => a.server },
  prompt: {
    key: (p: Entry<"prompts", "texts">) => ("prompt" in p ? p.prompt : `profile:${low(p.profile)}`),
    name: (p: Entry<"prompts", "texts">) => ("prompt" in p ? (p.prompt === "conductor" ? "ARIA (system prompt)" : "Worker brief") : `Profile: ${p.profile}`),
  },
  note: { key: (n: Entry<"notes", "notes">) => canonical([n.project?.toLowerCase(), low(n.text)]), name: (n: Entry<"notes", "notes">) => short(n.project ? `${n.project}: ${n.text}` : n.text) },
  timeRule: {
    key: (r: Entry<"time", "rules">) => canonical([r.kind, r.project?.toLowerCase(), low(r.pattern), r.matchMode, r.tracker]),
    name: (r: Entry<"time", "rules">) => short(r.taskTitle || r.task ? `${r.pattern} → ${r.taskTitle || r.task}` : r.pattern),
  },
  routine: { key: (r: Entry<"time", "routines">) => low(r.name), name: (r: Entry<"time", "routines">) => r.name },
} as const;

/** A folder, on the computer whose home this is. */
export const folder = (home: string) => ({ key: (place: string) => placeKey(place, home), name: (place: string) => place });

/** ARIA's own routines, as the preview names them. */
export const BUILTIN_NAMES: Record<string, string> = {
  "builtin:morning-brief": "Morning brief",
  "builtin:daily-timesheet": "Daily timesheet draft",
  "builtin:weekly-time-overview": "Friday week time overview",
};
