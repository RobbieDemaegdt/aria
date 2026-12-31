/**
 * Every setting ARIA stores, and whether it goes along to another ARIA (docs/settings-transfer-plan.md): in which group, or why it
 * stays. A test holds this to the settings the code reads and writes, the database's tables and `AttentionSettings`, so a new setting
 * can't be forgotten: whoever adds one says here what happens to it.
 */
import type { AttentionSettings, SettingsGroup } from "@aria/protocol";

/** The group it's in; `key`: with the keys, since it's as good as one; or why it stays. */
export type Travels = SettingsGroup | "key" | { stays: string };

const WORK = { stays: "it's your work, or what ARIA noted while working" } as const;
const THIS_COMPUTER = { stays: "it's about this one computer" } as const;
const IDENTITY = { stays: "it's this computer's identity: a copy would let one ARIA pass for another" } as const;

/** The rows of the `settings` table, by key. */
export const SETTINGS: Readonly<Record<string, Travels>> = {
  "attention.settings": "general", // by field: ATTENTION
  "transcripts.retention": "general",
  "budget.settings": "models",
  "conductor.settings": "models",
  "timekeeper.settings": "models",
  "utility.settings": "models",
  "profiles.defaultId": "models",
  "profiles.ciFixId": "models",
  "profiles.policy": "models",
  "native.creditsPerUsd": "models",
  "native.ollama": "models",
  "policy.rules": "permissions",
  "sandbox.settings": "permissions",
  "sandbox.projects": "permissions",
  "sandbox.rollout": "permissions",
  "projects.roots": "permissions",
  "proactive.settings": "proactive",
  "github.inbox": "proactive",
  "integrations.mcpConfig": "integrations",
  "integrations.rules": "integrations",
  "integrations.tracker": "integrations",
  "integrations.trackerLinks": "integrations",

  "budget.daily": WORK,
  "digest.github": WORK,
  "digest.updates": WORK,
  "proactive.declinedRules": WORK,
  "proactive.inbox": WORK,
  "proactive.usage": WORK,
  "reminders.nextShortId": WORK,
  "search.backfilledOwners": WORK,
  "telegram.lastUpdateId": WORK,
  "transcripts.lastCleanup": WORK,
  "transcripts.queuedOwners": WORK,
  "watchers.outlookState": WORK,
  "watchers.trackerState": WORK,

  "conductor.runtime": THIS_COMPUTER,
  "conductor.sessionId": THIS_COMPUTER,
  "github.account": THIS_COMPUTER,
  "github.inbox.off": THIS_COMPUTER,
  "github.notified": THIS_COMPUTER,
  "integrations.catalog": THIS_COMPUTER,
  "integrations.helpers": THIS_COMPUTER,
  "log.level": THIS_COMPUTER,
  "onboarding.state": THIS_COMPUTER,
  "settings.lastImport": THIS_COMPUTER,
  "store.compactPending": THIS_COMPUTER,
  "store.lastCompact": THIS_COMPUTER,
  timeZone: THIS_COMPUTER,
  ui: THIS_COMPUTER,

  lan: IDENTITY,
};

/** What's sealed by this computer's keychain, under `encrypted.<name>` in the same table. */
export const SEALED: Readonly<Record<string, Travels>> = {
  voiceCloudApiKey: "key",
  mcpSecrets: "key",
  phonePushSecrets: "key",
  telegramBotToken: "key",
  anthropicApiKey: "key",
  openaiApiKey: "key",
  // The app's client ID goes with the servers. Two computers that share its tokens can sign each other out.
  ariaSignIns: "integrations",
  lanCertificates: IDENTITY,
};

export const TABLES: Readonly<Record<string, Travels | "by key">> = {
  settings: "by key",
  profiles: "models",
  // A project's own sandbox and its GitHub account. The projects themselves are folders of this computer.
  repos: "permissions",
  prompt_versions: "prompts",
  memories: "notes",
  time_rules: "time",
  routines: "time",
  timeline: WORK,
  tasks: WORK,
  watches: WORK,
  activities: WORK,
  tracker_tasks_cache: WORK,
  timesheet_entries: WORK,
  session_transcripts: WORK,
  transcript_pruned: WORK,
  native_session_events: WORK,
  reminders: WORK,
  filter_log: WORK,
  suggestions: WORK,
};

const HELD = { stays: "it only says whether a key is there" } as const;

/** `attention.settings` holds the settings of several pages of Customize, so each field says where it goes. */
export const ATTENTION = {
  focusMode: "general",
  awayMinutes: "general",
  startAtLogin: "general",
  startMinimized: "general",
  quickPromptHotkey: "general",
  closeWithoutTray: "general",
  spokenAnnouncements: "general",
  ttsProvider: "general",
  ttsVoice: "general",
  ttsRate: "general",
  sttProvider: "general",
  whisperExecutablePath: "general",
  whisperModelPath: "general",
  voiceCloudEndpoint: "general",
  sttCloudModel: "general",
  ttsCloudModel: "general",
  phonePushProvider: "general",
  phonePushScope: "general",
  phonePushLinks: "general",
  ntfyServerUrl: "general",
  // Whoever knows the topic can read your alerts, and send you some.
  ntfyTopic: "key",
  pushoverDevice: "general",
  telegramEnabled: "general",
  telegramChatId: "general",
  telegramOutboundScope: "general",
  telegramPollSeconds: "general",
  autoUpdateCheck: "general",
  outlookWatchEnabled: "proactive",
  outlookPollMinutes: "proactive",
  outlookTriageMode: "proactive",
  outlookOpenIn: "proactive",
  nativeRuntimeKinds: "models",
  hasVoiceCloudApiKey: HELD,
  hasNtfyToken: HELD,
  hasPushoverCredentials: HELD,
  hasTelegramBotToken: HELD,
} as const satisfies Record<keyof AttentionSettings, Travels>;
