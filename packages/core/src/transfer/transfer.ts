/**
 * Taking your settings to another ARIA (docs/settings-transfer-plan.md, D127): export, check, import. As From link… does for a tracker config
 * (D84), a check changes nothing and gives a token, and the import does what that check said, or says why not.
 */
import { randomBytes } from "node:crypto";
import {
  groupOfKey,
  SETTINGS_GROUPS,
  type ExportedSettings,
  type ImportSettingsRequest,
  type SettingsChange,
  type SettingsCheck,
  type SettingsGroup,
  type SettingsImportResult,
  type SettingsKeyChanges,
  type SettingsKeyRef,
  type SettingsKeysState,
  type SettingsKind,
  type SettingsMissing,
  type SettingsPreview,
  type SettingsRemark,
  type SettingsSummary,
  type SettingsUndoResult,
  type UndoableImport,
} from "@aria/protocol";
import { z } from "zod";
import { scanRoots } from "../memory/repos.ts";
import { apply, keepQuiet } from "./apply.ts";
import { collect, homeOf, type Here } from "./collect.ts";
import { forgetOldCopy, keepCopy, putBack, undoable } from "./copy.ts";
import type { TransferDeps } from "./deps.ts";
import { fit, placeProblem, type Fitted } from "./fit.ts";
import { groupsOf, originOf, parseSettingsFile, SETTINGS_FORMAT, SETTINGS_VERSION, settingsText, type Groups, type SettingsFile } from "./format.ts";
import { merge, type Merged } from "./merge.ts";
import { alike, canonical } from "./merge-lists.ts";
import { placeIn, Projects, type PlacedProject } from "./places.ts";
import { risksOf } from "./risks.ts";
import { fingerprintOf, passphraseProblem, seal, unseal } from "./seal.ts";
import { eachKey, fitsFile, keysOf, KeysSchema, planKeys, type Keys } from "./secrets.ts";

/** How long Import may use a check, and how many are kept. */
const CHECK_MS = 30 * 60_000;
const MAX_CHECKS = 5;

const BUSY = "ARIA is still importing. Try again in a moment.";

/** A file that was read, and its keys once they're open. */
interface Opened {
  file: SettingsFile;
  state: SettingsKeysState;
  keys?: Keys;
  /** A server's keys that say something else than the file does. */
  leftOut: SettingsRemark[];
}

/** One look at a file, next to what's here. */
interface Look {
  here: Here;
  /** The file's, when they can come along: open, and with a place to keep them here. */
  keys: Keys | undefined;
  fitted: Fitted;
  add: Merged;
  overwrite: Merged;
  answer: Extract<SettingsCheck, { status: "ready" }>;
}

export class SettingsTransfer {
  private readonly checks = new Map<string, Opened & { seen: string; at: number }>();
  private importing = false;

  constructor(private readonly deps: TransferDeps) {}

  /** What an export would have, in numbers. */
  summary(): SettingsSummary {
    const { groups, missing } = collect(this.deps);
    const counts: SettingsSummary["counts"] = [];
    const count = (group: SettingsGroup, what: SettingsKind, list: readonly unknown[] | null) => {
      if (list?.length) counts.push({ group, what, count: list.length });
    };
    const { models, permissions, proactive, integrations, prompts, notes, time } = groups;
    count("models", "profile", models.profiles);
    count("permissions", "commandRule", permissions.rules);
    count("permissions", "projectFolder", permissions.projectFolders);
    count("proactive", "mailRule", proactive.mailRules);
    count("proactive", "mailAiRule", proactive.mailAiRules);
    count("proactive", "githubRule", proactive.githubRules);
    count("proactive", "githubAiRule", proactive.githubAiRules);
    count("integrations", "server", integrations.servers);
    count("integrations", "trackerConfig", integrations.trackerConfigs);
    count("prompts", "prompt", prompts.texts);
    count("notes", "note", notes.notes);
    count("time", "timeRule", time.rules);
    count("time", "routine", time.routines);
    const keyTrouble = this.deps.keyTrouble();
    return { counts, keys: missingFrom(missing, SETTINGS_GROUPS, this.deps.engine.appEdition() === "preview").keys, ...(keyTrouble ? { keyTrouble } : {}) };
  }

  /**
   * Your settings as a file: every group, or the ones you ticked. Your keys only with a passphrase, and sealed with it; without one the
   * file says which there are.
   */
  async export({ groups = SETTINGS_GROUPS, passphrase }: { groups?: readonly SettingsGroup[] | undefined; passphrase?: string | undefined } = {}, now = new Date()): Promise<ExportedSettings> {
    const { engine, host } = this.deps;
    const chosen = SETTINGS_GROUPS.filter((group) => groups.includes(group));
    if (passphrase !== undefined) {
      const problem = passphraseProblem(passphrase) ?? this.deps.keyTrouble();
      if (problem !== undefined) throw new Error(problem);
    }
    const here = collect(this.deps);
    const plain: SettingsFile = {
      format: SETTINGS_FORMAT,
      version: SETTINGS_VERSION,
      exportedAt: now.toISOString(),
      from: { appVersion: engine.appVersion(), edition: engine.appEdition(), platform: this.deps.platform ?? process.platform, host },
      groups: Object.fromEntries(chosen.map((group) => [group, here.groups[group]])) as Partial<Groups>,
      missing: missingFrom(here.missing, chosen, true),
    };
    // As whoever imports it will read it: that's what the fingerprint is of, and a file ARIA can't read is no export.
    const read = parseSettingsFile(settingsText(plain));
    if (read.status !== "ok") throw new Error(`ARIA couldn't make a file it can read again${read.status === "invalid" ? `: ${read.errors[0]}` : ""}.`);
    const keys = keysOf(here.keys, chosen);
    const included = passphrase === undefined ? [] : [...eachKey(keys).values()].map(({ ref }) => ref);
    const file: SettingsFile = passphrase === undefined || included.length === 0 ? plain : { ...plain, keys: await seal({ fingerprint: fingerprintOf(read.file), keys }, passphrase) };
    const unreadable = passphrase === undefined ? [] : plain.missing.keys.filter((ref) => !included.some((had) => alike(had, ref)));
    this.deps.log()?.info("Exported settings", { groups: chosen, keys: included.length });
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    return { name: `aria-settings-${day}.json`, text: settingsText(file), keys: included, unreadable };
  }

  /** What a file would do here. Nothing changes. With its passphrase, what its keys do too: Import then brings them. */
  async check(text: string, passphrase?: string): Promise<SettingsCheck> {
    const parsed = parseSettingsFile(text);
    if (parsed.status !== "ok") return parsed;
    return this.remember({ file: parsed.file, ...(await unlock(parsed.file, passphrase, homeOf(this.deps))) });
  }

  /** At ARIA's start. */
  open(): void {
    forgetOldCopy(this.deps);
  }

  /** The last import, while it can be undone. */
  undoable(): UndoableImport | undefined {
    return undoable(this.deps);
  }

  /** Puts back what the last import changed, and what you changed in the same groups since. */
  async undo(): Promise<SettingsUndoResult> {
    if (this.importing) return { status: "failed", error: BUSY };
    this.importing = true;
    try {
      return { status: "done", ...(await putBack(this.deps)) };
    } catch (error) {
      return { status: "failed", error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.importing = false;
    }
  }

  /** Does what the check said. If your settings changed since, it says what it would do now, and does nothing. */
  async import(request: ImportSettingsRequest): Promise<SettingsImportResult> {
    const checked = this.checks.get(request.token);
    if (!checked || Date.now() - checked.at > CHECK_MS) {
      this.checks.delete(request.token);
      return { status: "failed", error: "That check is too old, or ARIA restarted since. Open the file again." };
    }
    if (this.importing) return { status: "failed", error: BUSY };
    this.importing = true;
    try {
      const look = await this.look(checked, request.token);
      if (seen(look) !== checked.seen) {
        this.checks.delete(request.token);
        return { status: "changed", check: await this.remember(checked) };
      }
      this.checks.delete(request.token);
      const chosen = groupsOf(checked.file).filter((group) => request.groups.includes(group));
      const merged = request.mode === "add" ? look.add : look.overwrite;
      const wanted = Object.fromEntries(chosen.map((group) => [group, merged.next[group]])) as Partial<Groups>;
      const { next, keptOff } = request.keepOther ? keepQuiet(look.here.groups, wanted) : { next: wanted, keptOff: [] };
      const ticks = (refs: readonly SettingsKeyRef[]) => refs.filter((ref) => chosen.includes(groupOfKey(ref)));
      const plan = look.answer[request.mode].keys;
      const keys: SettingsKeyChanges = { added: ticks(plan.added), replaced: ticks(plan.replaced), dropped: ticks(plan.dropped) };
      // An import that changes nothing keeps the copy of the one before it.
      const changesSomething = keys.added.length + keys.replaced.length + keys.dropped.length > 0 || chosen.some((group) => !alike(settled(next[group]!), settled(look.here.groups[group])));
      if (changesSomething) {
        try {
          keepCopy(this.deps, { origin: visible(originOf(checked.file)), mode: request.mode, groups: chosen });
        } catch (error) {
          return { status: "failed", error: `ARIA couldn't keep a copy of your settings first, so it changed nothing: ${error instanceof Error ? error.message : String(error)}` };
        }
      }
      const failed = changesSomething ? await apply(look.here, next, this.deps, { theirs: look.keys, named: checked.file.missing.keys, changes: keys }) : [];
      const ticked = <T extends { group: SettingsGroup }>(list: readonly T[]) => list.filter(({ group }) => chosen.includes(group));
      const leftOut = [...ticked(look.answer[request.mode].leftOut), ...visible(failed)];
      const changes = ticked(look.answer[request.mode].changes);
      this.deps.log()?.info("Imported settings", { groups: chosen, mode: request.mode, leftOut: leftOut.length, ...counts(changes) });
      return { status: "done", changes, keys: visible(keys), leftOut, todo: ticked(look.answer.todo), keptOff, missing: visible(stillMissing(missingFrom(checked.file.missing, chosen, this.deps.engine.appEdition() === "preview"), collect(this.deps).missing)) };
    } finally {
      this.importing = false;
    }
  }

  private async remember(opened: Opened): Promise<Extract<SettingsCheck, { status: "ready" }>> {
    const token = randomBytes(12).toString("hex");
    const look = await this.look(opened, token);
    const now = Date.now();
    for (const [old, { at }] of this.checks) if (now - at > CHECK_MS) this.checks.delete(old);
    while (this.checks.size >= MAX_CHECKS) this.checks.delete(this.checks.keys().next().value!);
    const { file, state, keys, leftOut } = opened;
    this.checks.set(token, { file, state, ...(keys ? { keys } : {}), leftOut, seen: seen(look), at: now });
    return look.answer;
  }

  private async look({ file, keys: opened, state, leftOut }: Opened, token: string): Promise<Look> {
    const here = collect(this.deps);
    const preview = this.deps.engine.appEdition() === "preview";
    // With nowhere to keep a key, everything else still comes along.
    const trouble = file.keys ? this.deps.keyTrouble() : undefined;
    const keys = trouble ? undefined : opened;
    const home = homeOf(this.deps);
    const fitted = fit(file.groups, originOf(file), here, await this.projects(file), this.deps, keys);
    const copilots = new Set((this.deps.integrations.mcpConfigStore?.getState().servers ?? []).filter((s) => s.source === "cli").map((s) => s.name));
    const add = merge(here.groups, fitted.groups, "add", home, copilots);
    const overwrite = merge(here.groups, fitted.groups, "overwrite", home, copilots);
    const shown = (merged: Merged): SettingsPreview =>
      visible({
        changes: merged.changes,
        risks: risksOf(here.groups, merged.next, home, here.keys, keys),
        leftOut: [...leftOut, ...fitted.leftOut, ...merged.leftOut],
        keys: planKeys(here, merged.next, keys, copilots, preview),
      });
    const answer = {
      status: "ready" as const,
      token,
      origin: visible(originOf(file)),
      groups: groupsOf(file),
      add: shown(add),
      overwrite: shown(overwrite),
      todo: visible(fitted.todo),
      keys: { ...state, ...(trouble ? { trouble } : {}) },
      missing: visible(stillMissing(missingFrom(file.missing, groupsOf(file), preview), here.missing)),
    };
    return { here, keys, fitted, add, overwrite, answer };
  }

  /** The projects here, and the ones that come with the file's project folders: their settings can be placed too. */
  private async projects(file: SettingsFile): Promise<Projects> {
    const known: PlacedProject[] = this.deps.db().listRepos();
    const home = homeOf(this.deps);
    const roots = (file.groups.permissions?.projectFolders ?? []).filter((place) => placeProblem(place, true, this.deps) === undefined).flatMap((place) => placeIn(place, home) ?? []);
    if (roots.length === 0) return new Projects(known);
    const paths = new Set(known.map((project) => project.path));
    const coming = await scanRoots(roots, { exclude: [...this.deps.excludePaths] }).catch(() => []);
    return new Projects([...known, ...coming.filter((project) => !paths.has(project.path))]);
  }
}

/**
 * What a file says, as the window may show it: with a mark for each character you can't see, such as the ones that turn the text after
 * them around. Without it `Check these` could show another command than the one that runs.
 */
function visible<T>(value: T): T {
  if (typeof value === "string") return value.replace(/[^\P{Cc}\n\t]|[\p{Cf}\p{Zl}\p{Zp}]/gu, "\uFFFD") as T;
  if (Array.isArray(value)) return value.map(visible) as T;
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, visible(entry)])) as T;
  return value;
}

/** Opens a file's keys with its passphrase. They stay out when the rest of the file isn't what it was when they were sealed. */
async function unlock(file: SettingsFile, passphrase: string | undefined, home: string): Promise<Omit<Opened, "file">> {
  if (!file.keys) return { state: { state: "none" }, leftOut: [] };
  if (!passphrase) return { state: { state: "locked" }, leftOut: [] };
  const inside = z.object({ fingerprint: z.string(), keys: KeysSchema }).safeParse(await unseal(file.keys, passphrase));
  if (!inside.success) return { state: { state: "locked", wrong: true }, leftOut: [] };
  if (inside.data.fingerprint !== fingerprintOf(file)) return { state: { state: "changed" }, leftOut: [] };
  const keys = keysOf(inside.data.keys, groupsOf(file));
  const servers = new Map([...(file.groups.integrations?.servers ?? [])].reverse().map((server) => [server.name, server]));
  const fits = (own: Keys["servers"][number]) => servers.has(own.name) && fitsFile(servers.get(own.name)!, own, home);
  return {
    state: { state: "open" },
    keys: { ...keys, servers: keys.servers.filter(fits) },
    leftOut: keys.servers.filter((own) => !fits(own)).map(({ name }) => ({ group: "integrations", what: "key", name, why: "its keys are for something else than the file says it starts or reaches" })),
  };
}

/** A group without its empty parts: no settings of a kind, and none of that kind ever changed, come to the same. */
const settled = (group: object) => Object.fromEntries(Object.entries(group).filter(([, part]) => part !== undefined && (typeof part !== "object" || part === null || Array.isArray(part) || Object.values(part as object).some((value) => value !== undefined))));

/** What a check said, as far as it depends on this ARIA: the same text, and Import does what you saw. */
const seen = ({ here, answer }: Look): string => canonical([here.groups, answer.add, answer.overwrite]);

const counts = (changes: readonly SettingsChange[]) => ({
  added: changes.reduce((n, c) => n + c.added.length, 0),
  replaced: changes.reduce((n, c) => n + c.replaced.length, 0),
  removed: changes.reduce((n, c) => n + c.removed.length, 0),
});

/** What belongs to the groups that go along. Only ARIA Preview (`preview`) has a use for the keys of its own runtime. */
function missingFrom(missing: SettingsMissing, groups: readonly SettingsGroup[], preview: boolean): SettingsMissing {
  const servers = groups.includes("integrations");
  return {
    keys: missing.keys.filter((key) => groups.includes(groupOfKey(key)) && (preview || (key.of !== "anthropic" && key.of !== "openai"))),
    copilotServers: servers ? missing.copilotServers : [],
    plugins: servers ? missing.plugins : [],
    marketplaces: servers ? missing.marketplaces : [],
  };
}

/** What of it isn't here either. */
function stillMissing(theirs: SettingsMissing, mine: SettingsMissing): SettingsMissing {
  const without = <T>(list: readonly T[], here: readonly T[]) => {
    const there = new Set(here.map(canonical));
    return list.filter((entry) => !there.has(canonical(entry)));
  };
  return {
    keys: without(theirs.keys, mine.keys),
    copilotServers: without(theirs.copilotServers, mine.copilotServers),
    plugins: without(theirs.plugins, mine.plugins),
    marketplaces: without(theirs.marketplaces, mine.marketplaces),
  };
}

