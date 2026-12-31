/**
 * Taking your settings to another ARIA (docs/settings-transfer-plan.md, D127): export, check, import. As From link… does for a tracker config
 * (D84), a check changes nothing and gives a token, and the import does what that check said, or says why not.
 */
import { randomBytes } from "node:crypto";
import {
  SETTINGS_GROUPS,
  type ImportSettingsRequest,
  type SettingsChange,
  type SettingsCheck,
  type SettingsGroup,
  type SettingsImportResult,
  type SettingsMissing,
  type SettingsPreview,
} from "@aria/protocol";
import { scanRoots } from "../memory/repos.ts";
import { apply, keepQuiet } from "./apply.ts";
import { collect, homeOf, type Here } from "./collect.ts";
import type { TransferDeps } from "./deps.ts";
import { fit, placeProblem, type Fitted } from "./fit.ts";
import { groupsOf, originOf, parseSettingsFile, SETTINGS_FORMAT, SETTINGS_VERSION, settingsText, type Groups, type SettingsFile } from "./format.ts";
import { merge, type Merged } from "./merge.ts";
import { canonical } from "./merge-lists.ts";
import { placeIn, Projects, type PlacedProject } from "./places.ts";
import { risksOf } from "./risks.ts";

/** How long Import may use a check, and how many are kept. */
const CHECK_MS = 30 * 60_000;
const MAX_CHECKS = 5;

/** One look at a file, next to what's here. */
interface Look {
  here: Here;
  fitted: Fitted;
  add: Merged;
  overwrite: Merged;
  answer: Extract<SettingsCheck, { status: "ready" }>;
}

export class SettingsTransfer {
  private readonly checks = new Map<string, { file: SettingsFile; seen: string; at: number }>();
  private importing = false;

  constructor(private readonly deps: TransferDeps) {}

  /** Your settings as a file: every group, or the ones you ticked. Without your keys: it only says which there are. */
  export(groups: readonly SettingsGroup[] = SETTINGS_GROUPS, now = new Date()): { name: string; text: string } {
    const { engine, host } = this.deps;
    const here = collect(this.deps);
    const chosen = SETTINGS_GROUPS.filter((group) => groups.includes(group));
    const file: SettingsFile = {
      format: SETTINGS_FORMAT,
      version: SETTINGS_VERSION,
      exportedAt: now.toISOString(),
      from: { appVersion: engine.appVersion(), edition: engine.appEdition(), platform: this.deps.platform ?? process.platform, host },
      groups: Object.fromEntries(chosen.map((group) => [group, here.groups[group]])) as Partial<Groups>,
      missing: missingFrom(here.missing, chosen),
    };
    this.deps.log()?.info("Exported settings", { groups: chosen });
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    return { name: `aria-settings-${day}.json`, text: settingsText(file) };
  }

  /** What a file would do here. Nothing changes. */
  async check(text: string): Promise<SettingsCheck> {
    const parsed = parseSettingsFile(text);
    if (parsed.status !== "ok") return parsed;
    return this.remember(parsed.file);
  }

  /** Does what the check said. If your settings changed since, it says what it would do now, and does nothing. */
  async import(request: ImportSettingsRequest): Promise<SettingsImportResult> {
    const checked = this.checks.get(request.token);
    if (!checked || Date.now() - checked.at > CHECK_MS) {
      this.checks.delete(request.token);
      return { status: "failed", error: "That check is too old, or ARIA restarted since. Open the file again." };
    }
    if (this.importing) return { status: "failed", error: "ARIA is still importing. Try again in a moment." };
    this.importing = true;
    try {
      const look = await this.look(checked.file, request.token);
      if (seen(look) !== checked.seen) {
        this.checks.delete(request.token);
        return { status: "changed", check: await this.remember(checked.file) };
      }
      this.checks.delete(request.token);
      const chosen = groupsOf(checked.file).filter((group) => request.groups.includes(group));
      const merged = request.mode === "add" ? look.add : look.overwrite;
      const wanted = Object.fromEntries(chosen.map((group) => [group, merged.next[group]])) as Partial<Groups>;
      const { next, keptOff } = request.keepOther ? keepQuiet(look.here.groups, wanted) : { next: wanted, keptOff: [] };
      const failed = await apply(look.here, next, this.deps);
      const ticked = <T extends { group: SettingsGroup }>(list: readonly T[]) => list.filter(({ group }) => chosen.includes(group));
      const leftOut = [...ticked(look.answer[request.mode].leftOut), ...visible(failed)];
      const changes = ticked(look.answer[request.mode].changes);
      this.deps.log()?.info("Imported settings", { groups: chosen, mode: request.mode, leftOut: leftOut.length, ...counts(changes) });
      return { status: "done", changes, leftOut, todo: ticked(look.answer.todo), keptOff, missing: visible(stillMissing(missingFrom(checked.file.missing, chosen), collect(this.deps).missing)) };
    } finally {
      this.importing = false;
    }
  }

  private async remember(file: SettingsFile): Promise<Extract<SettingsCheck, { status: "ready" }>> {
    const token = randomBytes(12).toString("hex");
    const look = await this.look(file, token);
    const now = Date.now();
    for (const [old, { at }] of this.checks) if (now - at > CHECK_MS) this.checks.delete(old);
    while (this.checks.size >= MAX_CHECKS) this.checks.delete(this.checks.keys().next().value!);
    this.checks.set(token, { file, seen: seen(look), at: now });
    return look.answer;
  }

  private async look(file: SettingsFile, token: string): Promise<Look> {
    const here = collect(this.deps);
    const home = homeOf(this.deps);
    const fitted = fit(file.groups, originOf(file), here, await this.projects(file), this.deps);
    const copilots = new Set((this.deps.integrations.mcpConfigStore?.getState().servers ?? []).filter((s) => s.source === "cli").map((s) => s.name));
    const add = merge(here.groups, fitted.groups, "add", home, copilots);
    const overwrite = merge(here.groups, fitted.groups, "overwrite", home, copilots);
    const preview = (merged: Merged): SettingsPreview => visible({ changes: merged.changes, risks: risksOf(here.groups, merged.next, home), leftOut: [...fitted.leftOut, ...merged.leftOut] });
    const answer = {
      status: "ready" as const,
      token,
      origin: visible(originOf(file)),
      groups: groupsOf(file),
      add: preview(add),
      overwrite: preview(overwrite),
      todo: visible(fitted.todo),
      missing: visible(stillMissing(missingFrom(file.missing, groupsOf(file)), here.missing)),
    };
    return { here, fitted, add, overwrite, answer };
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

/** What a check said, as far as it depends on this ARIA: the same text, and Import does what you saw. */
const seen = ({ here, answer }: Look): string => canonical([here.groups, answer.add, answer.overwrite]);

const counts = (changes: readonly SettingsChange[]) => ({
  added: changes.reduce((n, c) => n + c.added.length, 0),
  replaced: changes.reduce((n, c) => n + c.replaced.length, 0),
  removed: changes.reduce((n, c) => n + c.removed.length, 0),
});

/** The keys of the groups that go along: without the integrations, a server's key is no use. */
function missingFrom(missing: SettingsMissing, groups: readonly SettingsGroup[]): SettingsMissing {
  const group = (of: SettingsMissing["keys"][number]["of"]): SettingsGroup => (of === "server" ? "integrations" : of === "anthropic" || of === "openai" ? "models" : "general");
  const servers = groups.includes("integrations");
  return {
    keys: missing.keys.filter((key) => groups.includes(group(key.of))),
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

