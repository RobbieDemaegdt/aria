/** Taking your settings to another ARIA (docs/settings-transfer-plan.md): what an import would do, and what it did. */
import { z } from "zod";
import type { AppEdition, HostKind } from "./index.ts";

/** A settings file is never larger. */
export const MAX_SETTINGS_BYTES = 4 * 1024 * 1024;
/** The fewest characters of the passphrase that locks the keys in one. */
export const MIN_PASSPHRASE = 12;

/** What you tick, on export and on import. Keys and tokens aren't one of them: they come with a passphrase of their own. */
export const SETTINGS_GROUPS = ["general", "models", "permissions", "proactive", "integrations", "prompts", "notes", "time"] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

/** `add`: none of your entries goes. `overwrite`: each group you tick becomes what's in the file, and the rest of it goes. */
export type TransferMode = "add" | "overwrite";

/** The ARIA a file came from. */
export interface SettingsOrigin {
  appVersion: string;
  edition: AppEdition;
  platform: string;
  host: HostKind;
  /** ISO date and time. */
  exportedAt: string;
}

/** What a line of the preview is about. `setting`: one with a single value, named by its id. */
export type SettingsKind =
  | "setting"
  | "profile"
  | "commandRule"
  | "sandboxHost"
  | "sandboxFolder"
  | "projectFolder"
  | "project"
  | "address"
  | "mailRule"
  | "mailAiRule"
  | "githubRule"
  | "githubAiRule"
  | "planProject"
  | "server"
  | "toolRule"
  | "pluginFolder"
  | "skillFolder"
  | "agentFolder"
  | "skillOff"
  | "trackerConfig"
  | "signInApp"
  | "prompt"
  | "note"
  | "timeRule"
  | "routine"
  | "key";

/** One kind of entry in one group: what's new, what replaces yours, what goes (only when overwriting), and how many are the same. */
export interface SettingsChange {
  group: SettingsGroup;
  what: SettingsKind;
  added: string[];
  replaced: string[];
  removed: string[];
  same: number;
}

/**
 * Something that decides what runs on this computer, or where things go, and that an import would change: the window shows each in
 * full, and Import waits for your tick.
 * - `runs`: a command that runs on its own; `looser`: a Never or Ask of yours that goes or gets weaker;
 * - `sandbox`: tasks get out of the sandbox; `reaches`: a host or folder they get;
 * - `starts`: a program or code ARIA starts; `sends`: where ARIA sends something; `orders`: who may tell ARIA what to do;
 * - `tool`: an MCP tool that runs without asking; `words`: text ARIA and its tasks follow.
 */
export interface SettingsRisk {
  group: SettingsGroup;
  kind: "runs" | "looser" | "sandbox" | "reaches" | "starts" | "sends" | "orders" | "tool" | "words";
  text: string;
}

/** An entry of the file and something about it: why it's left out, or what it still needs from you. */
export interface SettingsRemark {
  group: SettingsGroup;
  what: SettingsKind;
  name: string;
  why: string;
}

export interface SettingsPreview {
  changes: SettingsChange[];
  risks: SettingsRisk[];
  leftOut: SettingsRemark[];
  keys: SettingsKeyChanges;
}

/**
 * What happens to your keys here. `added` and `replaced` come from the file, once its passphrase opened them. `dropped`: a key only stays
 * with the address or program it's for, so it goes when an import changes that, or removes its server.
 */
export interface SettingsKeyChanges {
  added: SettingsKeyRef[];
  replaced: SettingsKeyRef[];
  dropped: SettingsKeyRef[];
}

/**
 * The keys in a file. `locked`: they need its passphrase (`wrong`: not the one you gave); without it everything else comes along.
 * `changed`: somebody changed the file after it was exported, so its keys stay out: they'd go where the file says now.
 * `trouble`: why this computer can't keep a key now.
 */
export type SettingsKeysState = ({ state: "none" } | { state: "locked"; wrong?: true } | { state: "changed" } | { state: "open" }) & { trouble?: string };

/** A key or token the other ARIA has: never its value. `server`: one of an MCP server's, by the name of its variable or header. */
export type SettingsKeyRef =
  | { of: "voice" | "ntfyToken" | "ntfyTopic" | "pushover" | "telegram" | "anthropic" | "openai" }
  | { of: "server"; server: string; name: string };

/** The group a key goes along with: without the integrations, a server's key is no use. */
export const groupOfKey = ({ of }: SettingsKeyRef): SettingsGroup => (of === "server" ? "integrations" : of === "anthropic" || of === "openai" ? "models" : "general");

/** What there is to export, for the window to show before you choose. `keyTrouble`: why ARIA can't read your keys now. */
export interface SettingsSummary {
  counts: Array<{ group: SettingsGroup; what: SettingsKind; count: number }>;
  keys: SettingsKeyRef[];
  keyTrouble?: string;
}

/** What the other ARIA has that its file doesn't bring, or has locked: you enter it, sign in to it or install it here. */
export interface SettingsMissing {
  keys: SettingsKeyRef[];
  /** MCP servers set up in Copilot CLI alone. */
  copilotServers: string[];
  /** "name@marketplace". */
  plugins: string[];
  marketplaces: string[];
}

export type SettingsCheck =
  | { status: "invalid"; errors: string[] }
  /** A newer ARIA made it: update this one first. */
  | { status: "newer"; appVersion?: string }
  | {
      status: "ready";
      /** Import takes it, and does what this check said. */
      token: string;
      origin: SettingsOrigin;
      /** The groups the file has. */
      groups: SettingsGroup[];
      add: SettingsPreview;
      overwrite: SettingsPreview;
      /** Imported, but it needs something from you before it works. */
      todo: SettingsRemark[];
      keys: SettingsKeysState;
      missing: SettingsMissing;
    };

/** A file with your settings. `keys`: the ones that are in it, locked; `unreadable`: the ones ARIA couldn't read to put them in. */
export interface ExportedSettings {
  name: string;
  text: string;
  keys: SettingsKeyRef[];
  unreadable: SettingsKeyRef[];
}

const groups = z.array(z.enum(SETTINGS_GROUPS)).max(SETTINGS_GROUPS.length);
// Longer than a passphrase may be, and a file than it may be: ARIA then says so itself.
const passphrase = z.string().max(10_000).optional();
const fileText = z.string().max(2 * MAX_SETTINGS_BYTES);

export const ExportSettingsInput = z.object({ groups: groups.min(1).optional(), passphrase });
export const CheckSettingsInput = z.object({ text: fileText, passphrase });
export const ImportSettingsInput = z.object({
  token: z.string().min(1).max(100),
  mode: z.enum(["add", "overwrite"]),
  groups,
  /** You keep using the other ARIA too: what would happen twice stays off here. */
  keepOther: z.boolean(),
});
export type ImportSettingsRequest = z.infer<typeof ImportSettingsInput>;

/** A settings file you pick or save: at the PC in its own dialog, elsewhere as the device does it. */
export const SaveSettingsFileInput = z.object({ name: z.string().regex(/^[\w-]{1,100}\.json$/), text: fileText.min(1) });
export interface SettingsText {
  name: string;
  text: string;
}

/** What "Yes, both" kept off here, though it's on in the file. */
export type KeptOff = "phonePush" | "telegram" | "plans" | "drafts" | "routines";

export type SettingsImportResult =
  | { status: "failed"; error: string }
  /** Your settings, or what the file finds here, aren't what they were at the check: here's the new one. Nothing was changed. */
  | { status: "changed"; check: SettingsCheck }
  | { status: "done"; changes: SettingsChange[]; keys: SettingsKeyChanges; leftOut: SettingsRemark[]; todo: SettingsRemark[]; keptOff: KeptOff[]; missing: SettingsMissing };

/** The last import, while it can be undone. */
export interface UndoableImport {
  at: number;
  origin: SettingsOrigin;
  mode: TransferMode;
  groups: SettingsGroup[];
}

/** `leftOut`: what couldn't be put back, and why. */
export type SettingsUndoResult = { status: "failed"; error: string } | { status: "done"; groups: SettingsGroup[]; leftOut: SettingsRemark[] };
