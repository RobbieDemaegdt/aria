/** What the window says about settings that move to another ARIA (docs/settings-transfer-plan.md). Pure: the dialogs only lay it out. */
import {
  groupOfKey,
  SETTINGS_GROUPS,
  systemName,
  type AttentionSettings,
  type KeptOff,
  type SettingsChange,
  type SettingsGroup,
  type SettingsKeyChanges,
  type SettingsKeyRef,
  type SettingsKind,
  type SettingsOrigin,
  type SettingsRemark,
  type SettingsRisk,
  type SettingsSummary,
  type UndoableImport,
} from "@aria/protocol";
import type { SettingTarget } from "./settingsIndex";

export const GROUP_NAMES: Record<SettingsGroup, string> = {
  general: "General & notifications",
  models: "Models & budget",
  permissions: "Permissions",
  proactive: "Proactive",
  integrations: "Integrations",
  prompts: "Prompts",
  notes: "Notes",
  time: "Time rules & routines",
};

const KINDS: Record<SettingsKind, readonly [one: string, more: string]> = {
  setting: ["setting", "settings"],
  profile: ["worker profile", "worker profiles"],
  commandRule: ["command rule", "command rules"],
  sandboxHost: ["sandbox host", "sandbox hosts"],
  sandboxFolder: ["sandbox folder", "sandbox folders"],
  projectFolder: ["project folder", "project folders"],
  project: ["project's own settings", "projects' own settings"],
  address: ["address of yours", "addresses of yours"],
  mailRule: ["email rule", "email rules"],
  mailAiRule: ["email AI rule", "email AI rules"],
  githubRule: ["GitHub rule", "GitHub rules"],
  githubAiRule: ["GitHub AI rule", "GitHub AI rules"],
  planProject: ["tracker project", "tracker projects"],
  server: ["MCP server", "MCP servers"],
  toolRule: ["tool rule", "tool rules"],
  pluginFolder: ["plugin folder", "plugin folders"],
  skillFolder: ["skill folder", "skill folders"],
  agentFolder: ["agent folder", "agent folders"],
  skillOff: ["skill turned off", "skills turned off"],
  trackerConfig: ["tracker config", "tracker configs"],
  signInApp: ["sign-in app", "sign-in apps"],
  prompt: ["prompt", "prompts"],
  note: ["note", "notes"],
  timeRule: ["time rule", "time rules"],
  routine: ["routine", "routines"],
  key: ["key", "keys"],
};
export const counted = (count: number, what: SettingsKind): string => `${count} ${KINDS[what][count === 1 ? 0 : 1]}`;

type General = Exclude<keyof AttentionSettings, `has${string}` | "ntfyTopic" | "nativeRuntimeKinds">;
/** Single settings, by the ids of the preview: `attention.focusMode`. */
export const SETTING_NAMES: Record<`attention.${General}`, string> & Record<string, string> = {
  "attention.focusMode": "Focus mode",
  "attention.awayMinutes": "when the “While you were away” summary comes",
  "attention.startAtLogin": "start when you sign in",
  "attention.startMinimized": "start without the window",
  "attention.quickPromptHotkey": "the quick prompt's hotkey",
  "attention.closeWithoutTray": "what closing the window does without a tray",
  "attention.spokenAnnouncements": "what ARIA says aloud",
  "attention.ttsProvider": "the voice ARIA speaks with",
  "attention.ttsVoice": "which voice",
  "attention.ttsRate": "how fast it speaks",
  "attention.sttProvider": "what turns your speech into text",
  "attention.whisperExecutablePath": "where whisper.cpp is",
  "attention.whisperModelPath": "whisper.cpp's model",
  "attention.voiceCloudEndpoint": "the cloud voice's address",
  "attention.sttCloudModel": "the cloud's speech-to-text model",
  "attention.ttsCloudModel": "the cloud's voice model",
  "attention.phonePushProvider": "phone push",
  "attention.phonePushScope": "what goes to your phone",
  "attention.phonePushLinks": "links in phone pushes",
  "attention.ntfyServerUrl": "the ntfy server",
  "attention.pushoverDevice": "the Pushover device",
  "attention.telegramEnabled": "the Telegram relay",
  "attention.telegramChatId": "the Telegram chat",
  "attention.telegramOutboundScope": "what goes to Telegram",
  "attention.telegramPollSeconds": "how often Telegram is checked",
  "attention.outlookWatchEnabled": "watching Outlook",
  "attention.outlookPollMinutes": "how often Outlook is checked",
  "attention.outlookTriageMode": "how emails are sorted",
  "attention.outlookOpenIn": "where emails open",
  "attention.autoUpdateCheck": "checking for updates",
  "transcripts.enabled": "cleaning up transcripts",
  "transcripts.keepDays": "how long transcripts are kept",
  "chat.model": "the chat's model",
  "timekeeper.model": "the Timekeeper's model",
  "timekeeper.reasoningEffort": "the Timekeeper's reasoning effort",
  "timekeeper.expectedMinutes": "your working day's length",
  "timekeeper.roundingMinutes": "how times are rounded",
  "timekeeper.workStart": "when your day starts",
  "timekeeper.workEnd": "when your day ends",
  "timekeeper.timesheetTime": "when the timesheet is drafted",
  "timekeeper.defaultMailMinutes": "the minutes an email counts for",
  "timekeeper.ownAuthors": "your names in git",
  "utility.enabled": "the Utility model",
  "utility.model": "which Utility model",
  "utility.reasoningEffort": "the Utility model's reasoning effort",
  "budget.dailyBudgetCredits": "the daily budget",
  "budget.budgetWarningPercent": "when the budget warns",
  "profiles.default": "the default worker profile",
  "profiles.ciFix": "the “Fix it” profile",
  "profiles.policy": "who picks a task's profile",
  "own.kinds": "what runs on ARIA's own runtime",
  "own.creditsPerUsd": "what a dollar counts for",
  "own.ollama": "local models",
  "sandbox.enabled": "the sandbox",
  "rollout.codeLinks": "links to code from the sandbox",
  "rollout.fetchForTasks": "fetching for tasks in the sandbox",
  "rollout.projectSandbox": "the sandbox per project",
  "main.enabled": "preparing things by itself",
  "main.inbox": "watching your GitHub notifications",
  "main.keepInSync": "keeping servers in sync with Copilot CLI",
  "mail.autoDraft": "drafting replies by itself",
  "mail.writingNotes": "how your drafts are written",
  "github.sort": "sorting GitHub notifications",
  "plans.mode": "when task plans are made",
  "plans.statuses": "the statuses that get a plan",
  "plans.types": "the types that get a plan",
  "plans.dailyLimit": "plans per day",
  "plans.profile": "the plans' profile",
  "limits.creditsPerDay": "credits per day",
  "limits.hours": "the hours it works in",
  tracker: "the task tracker in use",
};
/** `outlook.` is where the preview has the Outlook fields of the attention settings. */
export const settingName = (id: string): string => SETTING_NAMES[id] ?? SETTING_NAMES[id.replace(/^outlook\./, "attention.")] ?? id.replace(/^.*\./, "").replace(/([A-Z])/g, " $1").toLowerCase();

const KEYS: Record<Exclude<SettingsKeyRef["of"], "server">, string> = {
  voice: "the cloud voice's API key",
  ntfyTopic: "the ntfy topic",
  ntfyToken: "the ntfy access token",
  pushover: "the Pushover keys",
  telegram: "the Telegram bot's token",
  anthropic: "the Anthropic API key",
  openai: "the OpenAI API key",
};
export const keyName = (ref: SettingsKeyRef): string => (ref.of === "server" ? `${ref.server}: ${ref.name}` : KEYS[ref.of]);

/** Where in Customize you enter a key. */
export function keyPlace({ of }: SettingsKeyRef): SettingTarget {
  if (of === "server") return { view: "customize", page: "integrations", section: "servers" };
  if (of === "voice") return { view: "customize", page: "general", section: "voice" };
  if (of === "telegram") return { view: "customize", page: "notifications", section: "telegram" };
  if (of === "anthropic" || of === "openai") return { view: "customize", page: "models", section: "native-runtime" };
  return { view: "customize", page: "notifications", section: "phone-push" };
}

/** "a", "a and b", "a, b and c". */
export const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** "Exported from ARIA 0.7.0 on Windows, 31 Dec 2026". */
export function originText({ appVersion, edition, platform, host, exportedAt }: SettingsOrigin): string {
  const system = systemName(platform);
  const day = new Date(exportedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return `${edition === "preview" ? "ARIA Preview" : "ARIA"} ${appVersion} on ${host === "service" ? `a ${system} server` : system}, exported ${day}`;
}

/** What a group has, for the export: "5 worker profiles", "3 MCP servers and 1 tracker config". Rules of one kind count together. */
export function summaryText(group: SettingsGroup, counts: SettingsSummary["counts"]): string {
  const mine = counts.filter((c) => c.group === group);
  if (group === "proactive") {
    const rules = mine.reduce((n, { count }) => n + count, 0);
    return rules === 0 ? "" : `${rules} rule${rules === 1 ? "" : "s"}`;
  }
  return listed(mine.map(({ what, count }) => counted(count, what)));
}

export interface ChangeLine {
  /** "5 worker profiles: 1 new, 4 replace yours". Empty when things only go. */
  text: string;
  /** What's new or other than here, by name. */
  names: string[];
  /** What goes, whole. */
  removes: string[];
}

/** One line of the preview; nothing for entries that are all the same. */
export function changeLine({ what, added, replaced, removed, same }: SettingsChange): ChangeLine | undefined {
  if (added.length + replaced.length + removed.length === 0) return undefined;
  const coming = added.length + replaced.length;
  if (what === "setting") return { text: `${counted(coming, what)} change${coming === 1 ? "s" : ""}`, names: replaced.map(settingName), removes: [] };
  const parts = [...(added.length ? [`${added.length} new`] : []), ...(replaced.length ? [`${replaced.length} ${replaced.length === 1 ? "replaces" : "replace"} yours`] : []), ...(same ? [`${same} the same`] : [])];
  return { text: coming === 0 ? "" : `${counted(coming + same, what)}: ${parts.join(", ")}`, names: [...added, ...replaced], removes: removed.map((name) => `“${name}”`) };
}

export const groupChanges = (changes: readonly SettingsChange[], group: SettingsGroup): ChangeLine[] => changes.filter((c) => c.group === group).flatMap((c) => changeLine(c) ?? []);

export const inGroups = <T extends { group: SettingsGroup }>(list: readonly T[], groups: ReadonlySet<SettingsGroup>): T[] => list.filter(({ group }) => groups.has(group));
export const keysIn = (keys: SettingsKeyChanges, groups: ReadonlySet<SettingsGroup>): SettingsKeyChanges => {
  const ticked = (refs: readonly SettingsKeyRef[]) => refs.filter((ref) => groups.has(groupOfKey(ref)));
  return { added: ticked(keys.added), replaced: ticked(keys.replaced), dropped: ticked(keys.dropped) };
};
export const inOrder = (groups: ReadonlySet<SettingsGroup>): SettingsGroup[] => SETTINGS_GROUPS.filter((group) => groups.has(group));

/** How "Check these" starts each kind of line, the ones that can do most first. */
export const RISKS: Record<SettingsRisk["kind"], string> = {
  runs: "Runs on its own",
  starts: "ARIA starts",
  sandbox: "Sandbox",
  looser: "Less strict",
  tool: "Runs without asking",
  reaches: "Within reach",
  sends: "Sends to",
  orders: "Gives ARIA orders",
  words: "ARIA follows this",
};
export const byKind = (risks: readonly SettingsRisk[]): Array<{ kind: SettingsRisk["kind"]; texts: string[] }> =>
  (Object.keys(RISKS) as Array<SettingsRisk["kind"]>).map((kind) => ({ kind, texts: risks.filter((r) => r.kind === kind).map((r) => r.text) })).filter(({ texts }) => texts.length > 0);

const KEPT_OFF: Record<KeptOff, string> = {
  phonePush: "phone push",
  telegram: "the Telegram relay",
  plans: "task plans",
  drafts: "draft replies",
  routines: "your own routines",
};
export const keptOffText = (kept: readonly KeptOff[]): string => `Off here, so that nothing happens twice: ${listed(kept.map((what) => KEPT_OFF[what]))}.`;

/** What stays out, or still needs you: `MCP server "docs": it starts node, which isn't on this computer`. */
export function remarkText({ what, name, why }: SettingsRemark): string {
  if (what === "key") return `The keys of “${name}”: ${why}`;
  if (what === "setting") return `${capital(settingName(name))}: ${why}`;
  return `${capital(KINDS[what][name === "" ? 1 : 0])}${name === "" ? "" : ` “${name}”`}: ${why}`;
}
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const undoText = ({ at, origin, mode, groups }: UndoableImport): string => {
  const when = new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `Imported on ${when} (${mode === "add" ? "added" : "overwritten"}): ${listed(groups.map((group) => GROUP_NAMES[group]))}. The file came from ${originText(origin)}.`;
};
