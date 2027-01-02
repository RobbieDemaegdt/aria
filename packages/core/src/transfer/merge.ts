/**
 * What a group becomes, from what's here and what the file brings: Add or Overwrite. Pure, so the preview and the import can't say
 * different things: both ask here, and the import makes this ARIA what this says (apply.ts).
 */
import { MAX_AI_RULES, MAX_FILTER_RULES, type SettingsChange, type SettingsGroup, type SettingsKind, type SettingsRemark, type TransferMode } from "@aria/protocol";
import { DEFAULT_ATTENTION } from "../attention/attention.ts";
import { MAX_PLUGIN_DIRS } from "../integrations/config.ts";
import { MAX_RULES, MAX_SERVERS } from "../integrations/rules.ts";
import { MEMORIES_MAX } from "../memory/memories.ts";
import { DEFAULT_ALLOWED_HOSTS, DEFAULT_RULES } from "../policy/defaults.ts";
import { defaultProactiveSettings, starterInboxRules } from "../proactive/settings.ts";
import { MAX_ROUTINES } from "../scheduler/scheduler.ts";
import { DEFAULT_RETENTION } from "../store/retention.ts";
import { MAX_TIME_RULES } from "../timekeeper/rules.ts";
import { DEFAULT_TIMEKEEPER_SETTINGS } from "../timekeeper/session.ts";
import { ATTENTION } from "./coverage.ts";
import type { Groups } from "./format.ts";
import { BUILTIN_NAMES, folder, lists } from "./keys.ts";
import { alike, mergeList, mergeSingles, type ListMerge, type MergedList } from "./merge-lists.ts";

export interface Merged {
  next: Partial<Groups>;
  changes: SettingsChange[];
  /** New entries past what ARIA keeps. */
  leftOut: SettingsRemark[];
}

/** How many of each ARIA keeps, where Customize has a limit. */
const MOST = { commandRule: 200, sandboxHost: 100, sandboxFolder: 100, address: 20, planProject: 200, skillOff: 500 } as const;

const shipped = (group: SettingsGroup) => Object.fromEntries(Object.entries(DEFAULT_ATTENTION).filter(([field]) => (ATTENTION as Record<string, unknown>)[field] === group));

/** ARIA's own values: what a setting goes back to when the file says it was never changed. */
const DEFAULTS = {
  attention: shipped("general"),
  outlook: shipped("proactive"),
  budget: { dailyBudgetCredits: null, budgetWarningPercent: 80 },
  rollout: { codeLinks: true, fetchForTasks: true, projectSandbox: true },
} as const;

const plainRules = (rules: ReturnType<typeof starterInboxRules>) => rules.map(({ id: _id, live: _live, ...rule }) => rule);

/** `copilots`: the servers here that Copilot CLI's setup has. */
export function merge(here: Groups, file: Partial<Groups>, mode: TransferMode, home: string, copilots: ReadonlySet<string>): Merged {
  const changes: SettingsChange[] = [];
  const leftOut: SettingsRemark[] = [];
  const next: Partial<Groups> = {};

  const list = <T extends object | string>(input: Omit<ListMerge<T>, "mode">): MergedList<T>["next"] => {
    const merged = mergeList({ ...input, mode });
    const { change } = merged;
    if (change.added.length + change.replaced.length + change.removed.length + change.same > 0) changes.push(change);
    for (const entry of merged.over) leftOut.push({ group: input.group, what: input.what, name: input.name(entry), why: `ARIA keeps at most ${input.max}` });
    return merged.next;
  };
  /** A list that's ARIA's own until you change it (null): yours then starts with ARIA's. */
  const shippedList = <T extends object | string>(input: Omit<ListMerge<T>, "mode" | "here" | "file"> & { here: T[] | null; file: T[] | null; own: readonly T[] }): T[] | null => {
    const { here: mine, file: theirs, own, ...rest } = input;
    if (theirs === null && (mode === "add" || mine === null)) return mine;
    const merged = list<T>({ ...rest, here: mine ?? own, file: theirs ?? own });
    if (theirs === null) return null;
    return alike(merged, mine ?? own) ? mine : merged;
  };
  const values: Partial<Record<SettingsGroup, string[]>> = {};
  const single = <T extends object>(group: SettingsGroup, prefix: string, mine: T | undefined, theirs: T | undefined, defaults: object = {}): T => {
    const merged = mergeSingles((mine ?? {}) as T, theirs, defaults as Partial<T>, mode, `${prefix}.`);
    values[group] = [...(values[group] ?? []), ...merged.changed];
    return merged.next;
  };
  const places = folder(home);
  const folders = (group: SettingsGroup, what: SettingsKind, mine: string[], theirs: string[], max: number) => list({ group, what, here: mine, file: theirs, ...places, max });

  if (file.general) {
    const attention = single("general", "attention", here.general.attention, file.general.attention, DEFAULTS.attention);
    const transcripts = single("general", "transcripts", here.general.transcripts, file.general.transcripts, DEFAULT_RETENTION);
    next.general = { attention, transcripts };
  }

  if (file.models) {
    const mine = here.models;
    const theirs = file.models;
    // Tasks need one: an ARIA that never had any brings none, and then yours stay.
    const profiles = theirs.profiles.length === 0 ? mine.profiles : list({ group: "models", what: "profile", here: mine.profiles, file: theirs.profiles, ...lists.profile });
    const picked = <T>(own: T | undefined, its: T | undefined) => its ?? own;
    const chat = picked(mine.chat, theirs.chat);
    if (!alike(chat, mine.chat)) values.models = [...(values.models ?? []), "chat.model"];
    const timekeeper = single("models", "timekeeper", mine.timekeeper, theirs.timekeeper, DEFAULT_TIMEKEEPER_SETTINGS);
    const utility = single("models", "utility", mine.utility, theirs.utility, { enabled: false });
    const budget = single("models", "budget", mine.budget, theirs.budget, DEFAULTS.budget);
    const choices = single("models", "profiles", mine.choices, { ...(mode === "overwrite" ? { default: mine.choices.default } : {}), ...theirs.choices }, { policy: "me", ciFix: null });
    const own = theirs.own ? single("models", "own", mine.own, theirs.own, { kinds: [], creditsPerUsd: null, ollama: false }) : mine.own;
    next.models = { ...(chat ? { chat } : {}), timekeeper, utility, budget, profiles, choices, ...(own ? { own } : {}) };
  }

  if (file.permissions) {
    const mine = here.permissions;
    const theirs = file.permissions;
    const rules = shippedList({ group: "permissions", what: "commandRule", here: mine.rules, file: theirs.rules, own: DEFAULT_RULES.map(({ id: _id, ...rule }) => rule), ...lists.commandRule, max: MOST.commandRule });
    const hosts = shippedList({ group: "permissions", what: "sandboxHost", here: mine.hosts, file: theirs.hosts, own: DEFAULT_ALLOWED_HOSTS, ...lists.host, max: MOST.sandboxHost });
    const sandboxFolders = folders("permissions", "sandboxFolder", mine.folders, theirs.folders, MOST.sandboxFolder);
    const projectFolders =
      theirs.projectFolders === null && mode === "add"
        ? mine.projectFolders
        : list({ group: "permissions", what: "projectFolder", here: mine.projectFolders ?? [], file: theirs.projectFolders ?? [], ...places });
    const projects = list({ group: "permissions", what: "project", here: mine.projects, file: theirs.projects, ...lists.project });
    next.permissions = {
      rules,
      sandbox: single("permissions", "sandbox", mine.sandbox, theirs.sandbox, { enabled: true }),
      hosts,
      folders: sandboxFolders,
      rollout: single("permissions", "rollout", mine.rollout, theirs.rollout, DEFAULTS.rollout),
      projectFolders: theirs.projectFolders === null && mode === "overwrite" ? null : alike(projectFolders, mine.projectFolders ?? []) ? mine.projectFolders : projectFolders,
      projects,
    };
  }

  if (file.proactive) {
    const mine = here.proactive;
    const theirs = file.proactive;
    const fresh = defaultProactiveSettings();
    const main = single("proactive", "main", mine.main, theirs.main, { enabled: true, inbox: true });
    const outlook = single("proactive", "outlook", mine.outlook, theirs.outlook, DEFAULTS.outlook);
    const mail = single("proactive", "mail", mine.mail, theirs.mail, { autoDraft: false, writingNotes: "" });
    const github = single("proactive", "github", mine.github, theirs.github, { sort: true });
    const plans = single("proactive", "plans", mine.plans, theirs.plans, { mode: fresh.plans.mode, statuses: [], types: [], dailyLimit: fresh.plans.dailyLimit });
    const limits = single("proactive", "limits", mine.limits, theirs.limits, fresh.limits);
    const starters = plainRules(starterInboxRules());
    next.proactive = {
      main,
      outlook,
      mail,
      addresses: list({ group: "proactive", what: "address", here: mine.addresses, file: theirs.addresses, ...lists.host, max: MOST.address }),
      // The first rule that matches decides: the file's come first, as they were there.
      mailRules: list({ group: "proactive", what: "mailRule", here: mine.mailRules, file: theirs.mailRules, ...lists.mailRule, max: MAX_FILTER_RULES, front: true }),
      mailAiRules: list({ group: "proactive", what: "mailAiRule", here: mine.mailAiRules, file: theirs.mailAiRules, ...lists.aiRule, max: MAX_AI_RULES }),
      github,
      githubRules: shippedList({ group: "proactive", what: "githubRule", here: mine.githubRules, file: theirs.githubRules, own: starters, ...lists.githubRule, max: MAX_FILTER_RULES, front: true }),
      githubAiRules: list({ group: "proactive", what: "githubAiRule", here: mine.githubAiRules, file: theirs.githubAiRules, ...lists.aiRule, max: MAX_AI_RULES }),
      plans,
      planProjects: list({ group: "proactive", what: "planProject", here: mine.planProjects, file: theirs.planProjects, ...lists.planProject, max: MOST.planProject }),
      limits,
    };
  }

  if (file.integrations) {
    const mine = here.integrations;
    const theirs = file.integrations;
    // "No tracker" is no reason to take yours away when adding.
    const tracker = theirs.tracker && !(mode === "add" && theirs.tracker.config === null) ? theirs.tracker : mine.tracker;
    if (!alike(tracker, mine.tracker)) values.integrations = ["tracker"];
    next.integrations = {
      main: single("integrations", "main", mine.main, theirs.main, { keepInSync: false }),
      servers: list({ group: "integrations", what: "server", here: mine.servers, file: servers(mine.servers, theirs.servers), ...lists.server, max: MAX_SERVERS }),
      toolRules: list({ group: "integrations", what: "toolRule", here: mine.toolRules, file: theirs.toolRules, ...lists.toolRule, max: MAX_RULES }),
      pluginFolders: folders("integrations", "pluginFolder", mine.pluginFolders, theirs.pluginFolders, MAX_PLUGIN_DIRS),
      skillFolders: folders("integrations", "skillFolder", mine.skillFolders, theirs.skillFolders, MAX_PLUGIN_DIRS),
      agentFolders: folders("integrations", "agentFolder", mine.agentFolders, theirs.agentFolders, MAX_PLUGIN_DIRS),
      skillsOff: list({ group: "integrations", what: "skillOff", here: mine.skillsOff, file: theirs.skillsOff, ...lists.skill, max: MOST.skillOff }),
      trackerConfigs: configs(mine.trackerConfigs, theirs.trackerConfigs),
      ...(tracker ? { tracker } : {}),
      signInApps: list({ group: "integrations", what: "signInApp", here: mine.signInApps, file: theirs.signInApps, ...lists.signInApp }),
    };
  }

  if (file.prompts) next.prompts = { texts: list({ group: "prompts", what: "prompt", here: here.prompts.texts, file: file.prompts.texts, ...lists.prompt }) };
  if (file.notes) next.notes = { notes: list({ group: "notes", what: "note", here: here.notes.notes, file: file.notes.notes, ...lists.note, max: MEMORIES_MAX, front: true }) };

  if (file.time) {
    const mine = here.time;
    const theirs = file.time;
    const builtin = mine.builtin.map((routine) => theirs.builtin.find((r) => r.id === routine.id) ?? routine);
    const moved = builtin.filter((routine, i) => !alike(routine, mine.builtin[i])).map((routine) => BUILTIN_NAMES[routine.id] ?? routine.id);
    // ARIA's own count for the most it keeps, and never go.
    const routines = list({ group: "time", what: "routine", here: mine.routines, file: theirs.routines, ...lists.routine, max: MAX_ROUTINES - mine.builtin.length });
    if (moved.length > 0) changes.push({ group: "time", what: "routine", added: [], replaced: moved, removed: [], same: 0 });
    next.time = {
      rules: list({ group: "time", what: "timeRule", here: mine.rules, file: theirs.rules, ...lists.timeRule, max: MAX_TIME_RULES, front: true }),
      routines,
      builtin,
    };
  }

  for (const [group, changed] of Object.entries(values)) {
    if (changed.length > 0) changes.push({ group: group as SettingsGroup, what: "setting", added: [], replaced: changed, removed: [], same: 0 });
  }
  return { next, changes, leftOut };

  /** A server Copilot CLI has here is Copilot's: it stays as it is, and only its switch in ARIA follows the file. */
  function servers(mine: Groups["integrations"]["servers"], theirs: Groups["integrations"]["servers"]) {
    const own = new Map(mine.filter((s) => copilots.has(s.name)).map((s) => [s.name, s]));
    const named = new Set(theirs.map((s) => s.name));
    return [...theirs.map((s) => (own.has(s.name) ? { ...own.get(s.name)!, enabled: s.enabled } : s)), ...[...own.values()].filter((s) => !named.has(s.name))];
  }

  /** ARIA never deletes a config file: one that isn't in the file stays in the folder, and nothing uses it. */
  function configs(mine: Groups["integrations"]["trackerConfigs"], theirs: Groups["integrations"]["trackerConfigs"]) {
    const merged = mergeList({ group: "integrations", what: "trackerConfig", mode: "add", here: mine, file: theirs, ...lists.trackerConfig });
    const { change } = merged;
    if (change.added.length + change.replaced.length + change.same > 0) changes.push(change);
    return merged.next;
  }
}
