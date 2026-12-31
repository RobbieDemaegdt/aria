/**
 * Undo the last import (docs/settings-transfer-plan.md, "The copy, and Undo"): before an import changes anything, ARIA keeps what the
 * ticked groups have here, as it is stored. Putting rows back gives exactly what there was, the ids, dates and switches a settings file
 * doesn't have included; an import from a file couldn't. The keys in it are the sealed text of the database: they aren't opened for it,
 * and only this computer can. What has an effect of its own (a switch, the chat's model, the tracker) goes by Customize's functions first.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AttentionSettings, SettingsGroup, SettingsKind, SettingsOrigin, SettingsRemark, TransferMode, UndoableImport } from "@aria/protocol";
import { DEFAULT_ATTENTION } from "../attention/attention.ts";
import { BUILTIN_DAILY_TIMESHEET_ID } from "../scheduler/scheduler.ts";
import type { CopiedRows, CopiedTable } from "../store/store.ts";
import { DEFAULT_TIMEKEEPER_SETTINGS } from "../timekeeper/session.ts";
import { listTrackerConfigs, trackersDir } from "../trackers/config/load.ts";
import { readConfigLinks } from "../trackers/link.ts";
import { ATTENTION, SETTINGS, TABLES } from "./coverage.ts";
import type { TransferDeps } from "./deps.ts";
import { alike } from "./merge-lists.ts";

const COPY = "settings.lastImport";
/** How long an import can be undone. The keys it replaced are in the copy: they shouldn't stay for good. */
const KEPT_MS = 30 * 24 * 60 * 60_000;
const ATTENTION_ROW = "attention.settings";
const TRACKER_ROW = "integrations.tracker";

/** Where each group's keys are sealed. One that couldn't be read for a while waits under `.unreadable` (host's secret-settings.ts). */
const SEALED_IN: Partial<Record<SettingsGroup, readonly string[]>> = {
  general: ["voiceCloudApiKey", "phonePushSecrets", "telegramBotToken"],
  models: ["anthropicApiKey", "openaiApiKey"],
  integrations: ["mcpSecrets", "ariaSignIns"],
};

interface SettingsCopy {
  at: number;
  schema: number;
  origin: SettingsOrigin;
  mode: TransferMode;
  groups: SettingsGroup[];
  rows: CopiedRows;
  /** The attention settings are of several groups: their row is put back field by field. */
  attention: string | null;
  /** A project's GitHub account, by the project's number here. */
  accounts: Array<[number, string | null]>;
  /** The prompts in use, by name; null: ARIA's own. */
  prompts: Array<[string, string | null]>;
  trackers: Array<{ id: string; text: string; link?: string }>;
  tracker: { config: string | null; servers?: string[] } | null;
}

const withFields = (groups: readonly SettingsGroup[]) =>
  Object.entries(ATTENTION).flatMap(([field, where]) => (groups.includes((where === "key" ? "general" : where) as SettingsGroup) ? [field as keyof AttentionSettings] : []));

const keysOf = (groups: readonly SettingsGroup[]) => [
  ...Object.entries(SETTINGS).flatMap(([key, where]) => (groups.includes(where as SettingsGroup) && key !== ATTENTION_ROW ? [key] : [])),
  ...groups.flatMap((group) => SEALED_IN[group] ?? []).flatMap((name) => [`encrypted.${name}`, `encrypted.${name}.unreadable`]),
];
const tablesOf = (groups: readonly SettingsGroup[]) => (["profiles", "memories", "time_rules", "routines"] as const).filter((table) => groups.includes(TABLES[table] as SettingsGroup));

/** Keeps what these groups have here now. One copy: the one of an earlier import goes. */
export function keepCopy(deps: TransferDeps, about: Omit<UndoableImport, "at">, now = Date.now()): void {
  const db = deps.db();
  const { groups } = about;
  const links = readConfigLinks(db);
  const copy: SettingsCopy = {
    ...about,
    at: now,
    schema: db.schemaVersion(),
    rows: db.copyRows(keysOf(groups), tablesOf(groups)),
    attention: db.copyRows([ATTENTION_ROW], []).settings[ATTENTION_ROW]!,
    accounts: groups.includes("permissions") ? db.listRepos().map((repo) => [repo.id, repo.githubAccount ?? null]) : [],
    prompts: groups.includes("prompts") ? deps.prompts.list().map(({ name, text, defaultText }) => [name, text === defaultText ? null : text]) : [],
    trackers: groups.includes("integrations")
      ? listTrackerConfigs(deps.dataDir).flatMap(({ id, file, ok }) => (ok ? [{ id, text: readFileSync(path.join(trackersDir(deps.dataDir), file), "utf8"), ...(links[file] ? { link: links[file].url } : {}) }] : []))
      : [],
    tracker: deps.tracker() ?? null,
  };
  db.setSetting(COPY, copy);
}

const read = (deps: TransferDeps): SettingsCopy | undefined => deps.db().getSetting<SettingsCopy | null>(COPY) ?? undefined;

/** At ARIA's start: a copy that's of no more use goes. */
export function forgetOldCopy(deps: TransferDeps): void {
  if (read(deps) && !undoable(deps)) deps.db().setSetting(COPY, null);
}

/** The import that can be undone, for 30 days. After an update that changed the database none can: its rows are of before. */
export function undoable(deps: TransferDeps, now = Date.now()): UndoableImport | undefined {
  const copy = read(deps);
  if (!copy || copy.schema !== deps.db().schemaVersion() || now - copy.at > KEPT_MS) return undefined;
  const { at, origin, mode, groups } = copy;
  return { at, origin, mode, groups };
}

/** Puts everything back. Throws, with nothing changed, when it can't be done now. */
export async function putBack(deps: TransferDeps): Promise<{ groups: SettingsGroup[]; leftOut: SettingsRemark[] }> {
  const { engine } = deps;
  const db = deps.db();
  const copy = undoable(deps) && read(deps);
  if (!copy) throw new Error("There's no import to undo.");
  const { groups, rows } = copy;
  const has = (group: SettingsGroup) => groups.includes(group);
  if (has("time")) {
    const running = db.listRoutines().find((routine) => routine.lastStatus === "running");
    if (running) throw new Error(`Wait until the routine “${running.name}” is done.`);
  }
  if (has("integrations")) {
    // A timesheet that's being made keeps the tracker it started with: no switch, not even to none.
    const { refusal } = engine.previewTrackerChange({ config: null });
    if (refusal !== undefined) throw new Error(refusal);
  }
  const leftOut: SettingsRemark[] = [];
  const attempt = async (group: SettingsGroup, what: SettingsKind, name: string, run: () => unknown) => {
    try {
      await run();
    } catch (error) {
      leftOut.push({ group, what, name, why: error instanceof Error ? error.message : String(error) });
    }
  };
  /** A setting as the copy has it; undefined for one that wasn't there. */
  const was = <T>(key: string): T | undefined => (rows.settings[key] == null ? undefined : (JSON.parse(rows.settings[key]) as T));
  const is = (key: string) => alike(was(key), db.getSetting<unknown>(key) ?? undefined);

  if (has("integrations")) {
    await configs();
    const tracker = copy.tracker;
    if (tracker && !alike(tracker, deps.tracker())) {
      await attempt("integrations", "setting", "tracker", () => {
        const result = engine.setActiveTracker(tracker);
        if (!result.ok) throw new Error(result.error);
      });
    }
  }
  if (has("permissions")) {
    if (!is("projects.roots")) await attempt("permissions", "projectFolder", "", () => deps.setProjectRoots(was<string[]>("projects.roots") ?? null));
    // The projects that came with the import's folders stay in the list, without what the import set for them.
    const accounts = new Map(copy.accounts);
    for (const { id, name, githubAccount } of db.listRepos()) {
      const account = accounts.get(id) ?? null;
      if (account !== (githubAccount ?? null)) await attempt("permissions", "project", name, () => engine.setProjectGitHubAccount(id, account));
    }
  }
  if (has("models")) {
    if (!is("native.creditsPerUsd")) await attempt("models", "setting", "own.creditsPerUsd", () => engine.setNativeCreditRate(was<number>("native.creditsPerUsd") ?? null));
    if (!is("native.ollama")) await attempt("models", "setting", "own.ollama", () => engine.setLocalModels(was<boolean>("native.ollama") ?? false));
    // Its time is the daily routine's too.
    if (!is("timekeeper.settings")) await attempt("models", "setting", "timekeeper", () => engine.setTimekeeperSettings({ timesheetTime: was<{ timesheetTime?: string }>("timekeeper.settings")?.timesheetTime ?? DEFAULT_TIMEKEEPER_SETTINGS.timesheetTime! }));
  }
  if (has("prompts")) {
    const now = new Map(engine.listPrompts().map((prompt) => [prompt.name, prompt]));
    for (const [name, text] of copy.prompts) {
      const prompt = now.get(name);
      if (!prompt || prompt.text === (text ?? prompt.defaultText)) continue;
      await attempt("prompts", "prompt", prompt.label, () => (text === null ? engine.resetPrompt(name) : engine.savePrompt(name, text, "Before the import")));
    }
  }
  // Never chosen is on.
  const watched = was<string>("github.inbox") !== "off";
  if (has("proactive") && watched !== (db.getSetting<unknown>("github.inbox") !== "off")) await attempt("proactive", "setting", "inbox", () => deps.setInbox(watched));
  if (has("time")) {
    const daily = rows.tables.routines?.find((routine) => routine.id === BUILTIN_DAILY_TIMESHEET_ID);
    const mine = db.getRoutine(BUILTIN_DAILY_TIMESHEET_ID);
    // The Timekeeper's time is this routine's too.
    if (daily && mine && daily.cron !== mine.cron) await attempt("time", "routine", mine.name, () => engine.saveRoutine({ id: mine.id, name: mine.name, cron: String(daily.cron) }));
  }
  const fields = withFields(groups);
  if (fields.length > 0) await attention(fields);

  // A profile's instructions are a prompt: without the prompts, the ones it has now stay.
  const instructions = new Map(deps.profiles().list().map((profile) => [profile.id, profile.instructions]));
  const put: CopiedRows = {
    settings: Object.fromEntries(Object.entries(rows.settings).filter(([key]) => key !== TRACKER_ROW || was<{ config?: unknown }>(TRACKER_ROW)?.config !== undefined)),
    tables: { ...rows.tables, ...(rows.tables.profiles && !has("prompts") ? { profiles: rows.tables.profiles.map((row) => withInstructions(row, instructions)) } : {}) },
  };
  if (has("integrations")) {
    const before = new Set((was<{ servers: Array<{ name: string }> }>("integrations.mcpConfig")?.servers ?? []).map((server) => server.name));
    const brought = (deps.integrations.mcpConfigStore?.getState().servers ?? []).filter((server) => server.source === "aria" && !before.has(server.name));
    deps.integrations.ariaSignIns.putBack(() => db.putRows(put));
    deps.integrations.reload(brought.map((server) => server.name));
  } else db.putRows(put);
  await deps.settingsPutBack(groups);
  // The open conversation went back to its model, which saved it as a choice: one you never made is none again.
  if (has("models")) db.putRows({ settings: { "conductor.settings": rows.settings["conductor.settings"] ?? null }, tables: {} });
  db.setSetting(COPY, null);
  deps.log()?.info("Undid the import of settings", { groups, leftOut: leftOut.length });
  return { groups, leftOut };

  /** The configs the import replaced. One it added stays in the folder, as every config does, and nothing uses it. */
  async function configs() {
    const mine = new Map(listTrackerConfigs(deps.dataDir).map((config) => [config.id, config]));
    for (const { id, text, link } of copy!.trackers) {
      const listed = mine.get(id);
      const now = listed && readFileSync(path.join(trackersDir(deps.dataDir), listed.file), "utf8");
      if (now === text) continue;
      await attempt("integrations", "trackerConfig", `${id}.json`, () => {
        const result = engine.importTrackerConfig(text, { replace: true, ...(link ? { link } : {}) });
        if (result.status !== "imported") throw new Error(result.status === "failed" ? result.error : "it can't be read any more");
      });
    }
  }

  async function attention(own: ReadonlyArray<keyof AttentionSettings>) {
    const before = copy!.attention === null ? undefined : (JSON.parse(copy!.attention) as Partial<AttentionSettings>);
    const now = engine.attentionSettings();
    const patch = Object.fromEntries(own.flatMap((field) => {
      // Null is a choice too: no summary of what you missed.
      const value = before && field in before ? before[field] : DEFAULT_ATTENTION[field];
      return alike(value, now[field]) || field.startsWith("has") ? [] : [[field, value]];
    }));
    if (Object.keys(patch).length > 0) await attempt("general", "setting", "attention", () => engine.setAttention(patch));
    // Never changed before, and nothing else changed since: then it's that again, and follows ARIA's own.
    const { hasVoiceCloudApiKey: _voice, hasNtfyToken: _ntfy, hasPushoverCredentials: _pushover, hasTelegramBotToken: _telegram, ...left } = engine.attentionSettings();
    if (alike(left, { ...DEFAULT_ATTENTION, ...before })) db.putRows({ settings: { [ATTENTION_ROW]: copy!.attention }, tables: {} });
  }
}

function withInstructions(row: CopiedRowsOf<"profiles">, now: ReadonlyMap<string, string | undefined>): CopiedRowsOf<"profiles"> {
  if (!now.has(String(row.id))) return row;
  const { instructions: _before, ...profile } = JSON.parse(String(row.data_json)) as { instructions?: string };
  const mine = now.get(String(row.id));
  return { ...row, data_json: JSON.stringify({ ...profile, ...(mine ? { instructions: mine } : {}) }) };
}
type CopiedRowsOf<T extends CopiedTable> = NonNullable<CopiedRows["tables"][T]>[number];
