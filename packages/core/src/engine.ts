/**
 * AriaEngine: the UI-agnostic core (PLAN.md §3, §4.2–4.4, §4.9–4.12). The one chat with the Conductor, the repo
 * registry, model settings, worker profiles and background tasks. The desktop app (or a test) drives it and listens
 * to events.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  Activity,
  ActivitySource,
  AppEdition,
  AppState,
  AttachmentItem,
  AttentionSettings,
  AvailableUpdateInfo,
  BranchList,
  BudgetSettings,
  CardItem,
  ChatItem,
  ConductorPermissionDecision,
  ConductorSettings,
  ConductorStatus,
  ConductorTranscript,
  DailyBudgetState,
  DataState,
  DoctorReport,
  EngineEvent,
  ExportedSettings,
  GitHubState,
  ImportSettingsRequest,
  InstalledPluginItem,
  IntegrationScope,
  IntegrationsState,
  IntegrationTestResult,
  MarketplaceCatalogPlugin,
  Memory,
  MemoryScope,
  MemorySource,
  MemoryState,
  ModelOption,
  MyWorkState,
  NativeCreditRate,
  NativeRuntimeKind,
  NativeRuntimeState,
  NoticeItem,
  OllamaState,
  OnboardingState,
  PermissionDecision,
  PlanDecision,
  PcState,
  PolicySettings,
  Profile,
  ProfilePolicy,
  PcFolders,
  Project,
  PromptInfo,
  PromptVersion,
  ReleaseNoteEntry,
  Reminder,
  ResolvedAttachment,
  Routine,
  RouteAction,
  RuleCheck,
  RuleOffer,
  RuleScope,
  SandboxPermission,
  SaveMcpServerInput,
  SearchResults,
  SearchScope,
  SettingsCheck,
  SettingsGroup,
  SettingsImportResult,
  SettingsSummary,
  SettingsUndoResult,
  SetPhonePushSecretsInput,
  Task,
  TaskDiff,
  TaskFile,
  TelegramRelayStatus,
  TrackerChangePreview,
  TrackerImportResult,
  TrackerLinkCheck,
  TrackerPurgeCounts,
  TrackerTryReport,
  TrackerTryResult,
  TimelineItem,
  TimeRegisteredCardPayload,
  TimeRule,
  TimeRuleKind,
  TimeRuleMatchMode,
  TimeViewState,
  TimekeeperSettings,
  TimesheetCardPayload,
  TimesheetSourceRef,
  ToolRuleEffect,
  TranscriptEntry,
  TranscriptPage,
  TranscriptPageInput,
  UiState,
  UpdateCheckResult,
  UtilitySettings,
  Watch,
  YourWords,
} from "@aria/protocol";
import { editionForVersion, encodingDamageText, forHost, MAX_NATIVE_CREDITS_PER_USD, NATIVE_RUNTIME_KINDS, SANDBOX_PROFILE_LABELS, SANDBOX_PROFILE_OPENS, SANDBOX_PROFILES, SANDBOX_ROLLOUT_LABELS, transcriptPage, withoutProfileReferences, type SandboxProfile, type SandboxRollout } from "@aria/protocol";
import type { z } from "zod";
import { Attention, DEFAULT_ATTENTION } from "./attention/attention.ts";
import { realClock } from "./attention/clock.ts";
import { DailyBudget } from "./attention/daily-budget.ts";
import { Digest, withDigest } from "./attention/digest.ts";
import {
  normalizeNtfyServerUrl,
  PhoneNotifier,
} from "./attention/phone.ts";
import {
  TelegramRelay,
  type TelegramWaitingContext,
} from "./relay/telegram.ts";
import { ConductorPolicy } from "./conductor/policy.ts";
import { ConductorPermissions } from "./conductor/permissions.ts";
import { insideDir } from "./util/places.ts";
import { isTimeZone, liveIn, timeZoneNow } from "./util/time-zone.ts";
import { ConductorInspector, type SentPrompt } from "./conductor/inspector.ts";
import { profileNote } from "./conductor/profile-refs.ts";
import { elsewhereRefusal, messageProjects } from "./conductor/project-refs.ts";
import { conductorPrompt } from "./conductor/prompt.ts";
import { conductorSettingsFrom, patchedTimekeeperSettings, patchedUtilitySettings, timekeeperSettingsFrom, utilitySettingsFrom } from "./conductor/model-settings.ts";
import { executeSlashCommand, type SlashCommandDeps } from "./conductor/slash.ts";
import {
  conductorTools,
  type ActionToolDeps,
  type MemoryToolDeps,
  type SchedulerToolDeps,
  type TaskToolDeps,
  type TimeToolDeps,
} from "./conductor/tools.ts";
import { findGh, type GitHubAccess } from "./github/access.ts";
import { ActionRunner, type ActionTracker } from "./integrations/actions.ts";
import { EMPTY_MCP_CONFIG, type McpConfigStore } from "./integrations/config.ts";
import type { McpDirectClient } from "./integrations/mcp-client.ts";
import { normalizeTimeZone } from "./timekeeper/checks.ts";
import { ActivityCollector } from "./timekeeper/collectors.ts";
import { MAX_TIME_RULES, validateTimeRuleInput } from "./timekeeper/rules.ts";
import { timekeeperScope } from "./timekeeper/scope.ts";
import { recordTimelineActivity } from "./timekeeper/timeline-activity.ts";
import { DEFAULT_TIMEKEEPER_SETTINGS, TimekeeperRunner } from "./timekeeper/session.ts";
import type { PullRequests } from "./tasks/pr.ts";
import type { CiFixes } from "./tasks/fix.ts";
import { digestText } from "./github/text.ts";
import { GitHub } from "./github/github.ts";
import type { MyWork } from "./watchers/mywork.ts";
import { Proactive } from "./proactive/proactive.ts";
import type { OutlookWatcher } from "./watchers/outlook.ts";
import type { TrackerWatcher } from "./watchers/tracker.ts";
import {
  builtInActive,
  chooseConfig,
  chooseDataTracker,
  chooseTracker,
  dataTrackerId,
  expectedConfigFile,
  describeActive,
  describeListing,
  noneActive,
  readTrackerChoice,
  writeTrackerChoice,
  type ActiveTracker,
  type TrackerChoice,
} from "./trackers/active.ts";
import { listTrackerConfigs, parseTrackerConfig, trackersDir, type ConfigListing } from "./trackers/config/load.ts";
import { createConfigTracker } from "./trackers/config/tracker.ts";
import { importTarget, importTrackerConfigText, type ImportExists } from "./trackers/import.ts";
import { keepConfigLinks, readConfigLink, readConfigLinks, setConfigLink } from "./trackers/link.ts";
import { windowTrackerInfo } from "./trackers/info.ts";
import { isNoTracker, NO_TRACKER } from "./trackers/none.ts";
import { rankTrackerServers, readToolCandidates } from "./trackers/servers.ts";
import { trackerReads, trackerReserved, trackerServers, trackerToolStatus } from "./trackers/setup.ts";
import { afterUseLine, tryTrackerReads } from "./trackers/try.ts";
import { TrackerDrafter } from "./trackers/draft/drafter.ts";
import { unionToolSets } from "./trackers/tool-sets.ts";
import type { TaskTracker } from "./trackers/types.ts";
import type { Watchers } from "./watchers/watchers.ts";
import type { WorkflowDispatches } from "./watchers/dispatch.ts";
import { viewTools, isSeen, type Catalog, type Scopes, type StoredRule } from "./integrations/rules.ts";
import { Integrations } from "./integrations/integrations.ts";
import { Plugins } from "./integrations/plugins.ts";
import { serverWirePrefix } from "./integrations/scope.ts";
import { assertForgetGrounded, assertMemoryGrounded, briefNotes, conductorMemoryBlock, conductorNotes, MEMORIES_MAX, memoryBlock, memoryProblem } from "./memory/memories.ts";
import { listPcFolders, pcProjectFolder, pcRootFolder, type FolderPlaces } from "./memory/folders.ts";
import { assertCloneGrounded, assertCreateGrounded, cloneRepo, createRepo, defaultProjectRoots, parseRemote, readFolderInfo, samePath, scanRoots, type RepoInfo } from "./memory/repos.ts";
import {
  assertReminderGrounded,
  assertRoutineGrounded,
  Scheduler,
} from "./scheduler/scheduler.ts";
import { searchAria } from "./search/search.ts";
import {
  normalizeVoiceCloudEndpoint,
  VoiceService,
} from "./voice/voice.ts";
import { checkRule } from "./policy/breadth.ts";
import { applyOffer } from "./policy/offers.ts";
import {
  EMPTY_ATTACHMENT_PROMPT,
  formatAttachmentDigestSuffix,
  readAttachmentPreviewDataUrl,
  resolveAttachmentPaths,
  sanitizeIncomingAttachments,
  savePastedAttachmentFile,
  toRuntimeAttachments,
} from "./attachments.ts";
import { aliasesFor } from "./policy/shell-aliases.ts";
import { copilotExtensionReadonlyPaths, extractBriefPaths, grantablePaths, ariaDirs, namesPath, prepareAriaDirs, reachesSecrets, realPath, sandboxSpec, type AriaDirs } from "./policy/sandbox.ts";
import { loginEnvironment, runtimeEnv } from "./runtime/environment.ts";
import { nameTrouble, type NameTrouble } from "./policy/sandbox-names.ts";
import { trySandbox, whyNoSandbox, type SandboxSupport } from "./policy/sandbox-trial.ts";
import { PolicyStore, type ProjectSandboxPatch, type RuleInput, type SandboxSettings } from "./policy/settings.ts";
import { PromptLibrary } from "./prompts/library.ts";
import { describeRuntimeFallback } from "./runtime/fallback.ts";
import { HelperSessions } from "./runtime/helper-sessions.ts";
import { modelRuntime, runsKind, sameModelOn, SESSION_KINDS, type RuntimeName, type SessionKind } from "./runtime/routing.ts";
import type { AnyAriaTool, ConductorHandle, McpActionOutcome, PolicyDecider, RuntimeEvent, RuntimeModel, SkillRef, UtilitySummaryRequest, UtilitySummaryResult, WorkerSandbox } from "./runtime/types.ts";
import { CONTEXT_SUMMARY_PROMPT, SUMMARIZE_ACTIVITY } from "./runtime/native/context.ts";
import type { LocalModelSource } from "./runtime/native/model.ts";
import { TranscriptRetentionRunner } from "./store/retention.ts";
import { reportSlowCalls } from "./store/slow-calls.ts";
import { Store } from "./store/store.ts";
import { listBranches, RemoteBranches } from "./tasks/branches.ts";
import { encodingRepairMessage } from "./tasks/brief.ts";
import { TaskManager, within, type MessageOutcome } from "./tasks/manager.ts";
import { Profiles, type ProfileInput, unavailableProfilesNotice } from "./tasks/profiles.ts";
import type { RefFetchOptions } from "./tasks/refs.ts";
import { chatsRefusal } from "./tasks/repo-links.ts";
import { TaskStarts } from "./tasks/start.ts";
import { createReadingCopy, currentBranch, removeWorktree, resolveWorktreeRoot, slugify } from "./tasks/worktrees.ts";
import { taskInAnswer } from "./proactive/planner.ts";
import { SettingsTransfer } from "./transfer/transfer.ts";
import { FileLogger, parseLogLevel, type Logger } from "./util/logger.ts";
import { redactText } from "./util/redact.ts";
import { runDoctor } from "./doctor/doctor.ts";
import { DEFAULT_APP_VERSION, RELEASES, resolveOnboardingStartup } from "./releases/releases.ts";
import { AppUpdates, UPDATE_SNOOZE_MS } from "./releases/updates.ts";
import type { EngineOptions } from "./engine-options.ts";
import type { LanSettings, LanStored } from "./lan/devices.ts";
import { ignoreCleanupFailure, onlyWaitedFor } from "./util/ignore.ts";

export const DEFAULT_CONDUCTOR_SESSION_ID = "aria-conductor";

/**
 * A model's answer that ended before it was finished. Gemini 4 Hydrogen does this on every turn of a long conversation
 * whose history holds a runtime instruction update (the sandbox reminder the runtime adds on resume), while it answers
 * in a fresh conversation and other models answer in that one: a model you just switched to can't read the history.
 */
const UNFINISHED_ANSWER = /missing_finish_reason|ended without completing/i;

/** Before your message in a fresh conversation, so ARIA knows it starts without the earlier one. */
const FRESH_CONVERSATION_NOTE =
  "<fresh_conversation>\nThis is a fresh conversation: the previous one couldn't continue on this model, so you don't have its history. list_tasks and your memories have the current state; ask the user for anything else you need from before.\n</fresh_conversation>";

/**
 * Before the first message after ARIA Preview's switch moved the Conductor to the other runtime (D96): the conversation
 * on the runtime it left can't move with it, so it starts a fresh one there.
 */
function movedConversationNote(to: RuntimeName): string {
  return `<fresh_conversation>
This is a fresh conversation: you now run on ${runtimeWords(to)}, and the previous conversation couldn't move with you, so you don't have its history. list_tasks and your memories have the current state; ask the user for anything else you need from before.
</fresh_conversation>`;
}

const runtimeWords = (runtime: RuntimeName): string => (runtime === "native" ? "ARIA's own runtime" : "Copilot's runtime");

/** Where ARIA Preview keeps the AI credits per US dollar its own runtime counts at (D92, D96); null: Copilot's prices. */
const NATIVE_CREDIT_RATE_SETTING = "native.creditsPerUsd";
/** Whether ARIA Preview offers local models from Ollama on its own runtime (D96): off unless you turn it on. */
const LOCAL_MODELS_SETTING = "native.ollama";
/** A rate the field takes: a number above 0, up to MAX_NATIVE_CREDITS_PER_USD. */
const validCreditRate = (rate: unknown): rate is number =>
  typeof rate === "number" && Number.isFinite(rate) && rate > 0 && rate <= MAX_NATIVE_CREDITS_PER_USD;

export type { EngineOptions } from "./engine-options.ts";

/** How long the Utility model may take to summarize ARIA's conversation (a long one is long to read). */
const CONVERSATION_SUMMARY_TIMEOUT_MS = 180_000;

/** How often a routine's turn looks again when no status change woke it (a turn can end without one). */
const ROUTINE_RECHECK_MS = 250;

const DEFAULT_UI: UiState = { sidebarCollapsed: false, view: "chat" };
/** What the window shows while ARIA runs one of its own tools. */
const builtinActivity = (trackerLabel: string): Record<string, string> => ({
  [SUMMARIZE_ACTIVITY]: "Summarizing the conversation to make room",
  view: "Reading a file",
  glob: "Looking for files",
  grep: "Searching files",
  skill: "Reading a skill",
  powershell: "Running a command",
  read_powershell: "Reading command output",
  stop_powershell: "Stopping a command",
  list_powershell: "Checking running commands",
  bash: "Running a command",
  read_bash: "Reading command output",
  stop_bash: "Stopping a command",
  list_bash: "Checking running commands",
  list_repos: "Checking your projects",
  register_repo: "Adding a project",
  set_project_account: "Setting a project's GitHub account",
  start_task: "Starting a session",
  list_tasks: "Checking your tasks",
  get_task: "Checking a task",
  message_task: "Messaging a task",
  set_task_agent: "Switching a task's agent",
  answer_question: "Answering a task",
  decide_permission: "Deciding a request",
  review_plan: "Reviewing a plan",
  continue_budget: "Raising a budget",
  cancel_task: "Stopping a task",
  cleanup_task: "Cleaning up a task",
  list_profiles: "Checking your profiles",
  watch: "Setting up a watch",
  list_watches: "Checking your watches",
  unwatch: "Stopping a watch",
  run_workflow: "Proposing a workflow run",
  switch_github_account: "Proposing a GitHub account switch",
  list_action_tools: "Checking action tools",
  request_action: "Proposing an action",
  link_task_tracker: `Linking a ${trackerLabel} task`,
  list_activities: "Checking your work activity",
  list_time_rules: "Checking your time rules",
  save_time_rule: "Saving a time rule",
  delete_time_rule: "Deleting a time rule",
  prepare_timesheet: "Preparing your timesheet",
  get_timesheet: "Checking your timesheet",
  update_timesheet_entry: "Updating your timesheet",
  remember: "Saving a memory",
  forget: "Removing a memory",
  remind_me: "Setting a reminder",
  schedule_routine: "Scheduling a routine",
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a purge cleared, for the notice: only what there was. Registered entries stay as history, so they aren't in it. */
function describeCleared(counts: TrackerPurgeCounts, fromLabel: string): string {
  const count = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [
    ...count(counts.cachedTasks, "cached task", "cached tasks"),
    ...count(counts.rules, "rule", "rules"),
    ...count(counts.draftRowsWithTasks, "draft row's task", "draft rows' tasks"),
    ...count(counts.linkedActivities, "activity link", "activity links"),
  ];
  return `Cleared ${parts.join(", ")} from ${fromLabel}; a backup of the database was made first.`;
}
/** How long quitting waits for the Conductor's session to detach. */
const DISCONNECT_WAIT_MS = 5_000;
/** How often the runtime is asked whether it still answers, and how soon again after it didn't. */
const RUNTIME_CHECK_MS = 15_000;
const RUNTIME_RECHECK_MS = 1_000;
/** No answer this many times in a row and it's gone: one can be the PC waking from sleep. */
const RUNTIME_MISSES = 3;
/** How long one read of Try it waits for the server (D82). */
const TRY_CALL_TIMEOUT_MS = 45_000;
/** From link…'s checks (D84): how long Import may use one, and how many are kept. */
const CHECKED_LINK_MS = 30 * 60_000;
const MAX_CHECKED_LINKS = 5;
/** Your words in a digest line, quoted and kept short. */
const quote = (text: string, max = 200) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return `"${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}"`;
};
const MESSAGE_ROUTE_NOTES: Partial<Record<MessageOutcome, string>> = {
  queued: "It gets this once it's ready for it.",
  continuing: "It continues in its session with this.",
  held: "It's paused at its budget: it gets this when you raise the budget.",
};

export class AriaEngine {
  private readonly emitter = new EventEmitter();
  private readonly options: EngineOptions;
  /** The task tracker: every part that needs it gets `tracker: () => this.tracker`. Chosen at start, swapped by `setActiveTracker`. */
  private tracker: TaskTracker;
  /** Where the active tracker came from: the code that made the engine (tests), or a config file and its hash. */
  private activeTracker: ActiveTracker;
  /** The trackers folder as last read: at start, on a listing, an import and Integrations' Refresh. */
  private trackerListing: ConfigListing[] = [];
  /** The Try it that is running (D82): one at a time. */
  private trackerTry: Promise<TrackerTryReport> | undefined;
  /** Try it after Use (D86): for the tracker in use when it started (`key`), while it runs, then its report. */
  private afterUse: { key: string; running: boolean; result?: TrackerTryResult } | undefined;
  /** Why the config the setting names isn't the one in use: it didn't load at start. A switch clears it. */
  private trackerError: string | undefined;
  /** The reserved and confirm tools the action checks read: the union over every config in the folder. */
  private toolSets: ActionTracker = { reservedTools: new Set(), confirmTools: new Set() };
  private store: Store | undefined;
  private fileLogger: FileLogger | undefined;
  private conductor: ConductorHandle | undefined;
  private status: ConductorStatus = { state: "starting", detail: "Starting" };
  /**
   * What ARIA's session opened with (its tools and the servers it leaves out): it reopens before your next message
   * only when the scopes now say otherwise, not for a rule for tasks or a check that found the same.
   */
  private conductorOpenedWith = "";
  /** The Integrations' sign-ins that connected, when ARIA's session opened: it reopens when that moved. */
  private conductorSignIns = 0;
  /** The runtime has started (Refresh and Sign in need it). */
  private runtimeStarted = false;
  private models: RuntimeModel[] = [];
  /** The AI-credit rate ARIA's own runtime counts at, as it was when the models were last listed (ARIA Preview's section). */
  private nativeCreditRate: NativeCreditRate = {};
  private readonly activeTools = new Map<string, string>();
  /**
   * The user-initiated switch in flight, so its model_change event isn't reported as a runtime switch (D15), and
   * the model the runtime reported while it ran.
   */
  private pendingModel: { id: string; reported?: string } | undefined;
  /**
   * A model you switched ARIA to, until it has answered once in this conversation, and the last message of yours it
   * was given (to which session). If that answer ends before it's finished, ARIA continues in a fresh conversation on
   * the model and sends your message again.
   */
  private modelOnTrial: { model: string; sent?: SentPrompt & { sessionId: string } } | undefined;
  /**
   * Opening the Conductor and changing its model happen one at a time, in order: a choice made while the conversation
   * is still opening is applied to the opened session, and each switch's model_change event matches its own request.
   */
  private conductorQueue: Promise<void> = Promise.resolve();
  /** A Conductor session that's still letting go of its id after a reopen timed out: nothing opens it again until then. */
  private conductorClosing: Promise<void> | undefined;
  /** The runtime the open Conductor runs on (a routing runtime's), so a move of ARIA Preview's switch can reopen it. */
  private conductorRuntime: RuntimeName | undefined;
  /** Goes before the next message's digest, once: why ARIA starts without the earlier conversation (`movedConversationNote`). */
  private freshNote: string | undefined;
  /** The runtime is up and the model catalog and tool scope are loaded, so the Conductor can be (re)opened. */
  private runtimeReady = false;
  /** The next check whether the runtime still answers, while it's up. */
  private runtimeWatch: NodeJS.Timeout | undefined;
  /** The stop of a runtime that stopped answering: the next start or stop waits for it. */
  private runtimeStopping: Promise<void> | undefined;
  /** Of the Conductor's newest session: once closed, what that session still reports is ignored. */
  private conductorGate: { open: boolean } | undefined;
  private stopped = false;
  /** Bumped by every change to the Conductor's tools (profiles, policy). */
  private toolsVersion = 0;
  private profilesStore: Profiles | undefined;
  private taskManager: TaskManager | undefined;
  private worktreeRootPath: string | undefined;
  private attachmentsFallback: string | undefined;
  private latestDoctorReport: DoctorReport | undefined;
  private pc: PcState;
  /** What's waiting for the status to change. */
  private readonly statusWaiters = new Set<() => void>();

  /** What happened since your last message, for ARIA's next digest (PLAN.md §4.3). */
  private readonly digest = new Digest({ db: () => this.db, pending: () => this.taskManager?.pendingItems() ?? [] });
  private readonly policyStore = new PolicyStore({ db: () => this.db });
  private readonly prompts = new PromptLibrary({
    db: () => this.db,
    profiles: () => this.profiles.list(),
    setInstructions: (id, text) => this.profiles.setInstructions(id, text),
  });
  /** Whether this PC can run the runtime's sandbox (D20); checked when the runtime has started. */
  /** On Linux: what the runtime was started with (`linuxEnvironment`). */
  private taskEnvironment: Record<string, string> | undefined;
  private sandboxSupport: SandboxSupport = { supported: false, reason: "ARIA hasn't checked yet." };
  /** ARIA's own folders next to the worktrees (caches, the runtime's temp folder, the sandbox's shell script). */
  private dirs: AriaDirs | undefined;
  private dirsError: string | undefined;
  /** Validated external paths attached in ARIA chat, so ARIA's read-only Conductor can view them. */
  private readonly conductorAttachedPaths = new Set<string>();
  /** Normalized paths attached in the latest Conductor user turn, so ARIA can ground `allowedPaths` on `start_task`. */
  private lastConductorAttachedPaths = new Set<string>();
  /** Normalized paths attached or resolved in this session/history, allowed for bounded image thumbnail reads. */
  private readonly knownPreviewPaths = new Set<string>();
  /** The system prompt the open conversation has: after an edit in Customize › Prompts it's reopened with the new one. */
  private conductorPromptText: string | undefined;
  /** Toasts and the "while you were away" card (PLAN.md §4.5, §5.5); it lives before start(), so the shell can report
   * whether you're there at any time. */
  private readonly attention: Attention;
  private conductorPermissions: ConductorPermissions | undefined;
  private actions: ActionRunner | undefined;
  private collector: ActivityCollector | undefined;
  private timekeeper: TimekeeperRunner | undefined;
  /** Drafting a tracker config from a server's own answers (D83): one at a time, on a card. */
  private drafter: TrackerDrafter | undefined;
  /** From link…'s checks (D84), by token: the text Import writes, and when it was read. The last 5, for 30 minutes. */
  private readonly checkedLinks = new Map<string, { text: string; link: string; at: number }>();
  private scheduler: Scheduler | undefined;
  /** D1: trims finished tasks' transcripts once a day (Customize › Data). */
  private retention: TranscriptRetentionRunner | undefined;
  /** Customize › Data's Export and Import (docs/settings-transfer-plan.md). */
  private readonly transfer: SettingsTransfer;
  private readonly voice: VoiceService;
  private readonly phone: PhoneNotifier;
  private readonly telegram: TelegramRelay;
  private readonly helperSessions: HelperSessions;
  private readonly dailyBudget: DailyBudget;
  private readonly inspector: ConductorInspector;
  private readonly taskStarts: TaskStarts;
  /** Customize › Integrations: what ARIA knows of your MCP servers and tools, your rules, and the scopes from them. */
  private readonly integrations: Integrations;
  private readonly plugins: Plugins;
  /** GitHub (who ARIA reads it as) and the watchers (PLAN.md §4.6). */
  private readonly github: GitHub;
  /** What each project's remotes said they have, for a minute (New session's list of branches). */
  private readonly remoteBranches = new RemoteBranches();
  /** Customize › Proactive: your rules, and what ARIA prepares by itself (docs/proactive-plan.md). */
  readonly proactive: Proactive;
  /** ARIA's own updates: the check for a newer release, and Update now (D80). */
  private readonly updates: AppUpdates;

  constructor(options: EngineOptions) {
    this.options = options;
    this.pc = { platform: process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux", kind: options.host ?? "desktop" };
    this.updates = new AppUpdates({
      appVersion: this.appVersion(),
      clock: options.attentionClock ?? realClock,
      ...(options.updateCheckFetch ? { checkFetch: options.updateCheckFetch } : {}),
      ...(options.updateInstaller ? { installer: options.updateInstaller } : {}),
      ...(options.updatePackage !== undefined ? { package: options.updatePackage } : {}),
      ...(options.updateFailed ? { failed: options.updateFailed } : {}),
      ...(options.watchJitter !== undefined ? { jitter: options.watchJitter } : {}),
      autoCheck: () => this.attentionSettings().autoUpdateCheck !== false,
      edition: this.appEdition(),
      busyTasks: () => this.taskManager?.busyCount() ?? 0,
      emit: (event) => this.emit(event),
      logFailure: (step) => this.logFailure(step),
    });
    // None until `start()` chooses one, so nothing reads an unset tracker.
    this.tracker = options.tracker ?? NO_TRACKER;
    this.activeTracker = isNoTracker(this.tracker) ? noneActive() : builtInActive(this.tracker);
    this.emitter.setMaxListeners(50);
    this.helperSessions = new HelperSessions({
      db: () => this.db,
      isOpen: () => this.isOpen(),
      runtime: options.runtime,
      stopped: () => this.stopped,
    });
    this.dailyBudget = new DailyBudget({
      db: () => this.db,
      isOpen: () => this.isOpen(),
      clock: options.attentionClock ?? realClock,
      timekeeper: () => this.timekeeper,
      emit: (event) => this.emit(event),
      notice: (level, text, cause) => this.notice(level, text, cause),
      digest: (line) => this.digest.add(line),
      attention: (event) => this.attention.event(event),
    });
    this.inspector = new ConductorInspector({
      db: () => this.db,
      log: (text) => this.log(text),
      emit: (event) => this.emit(event),
      holdTurns: options.inspectorHoldTurns,
    });
    this.taskStarts = new TaskStarts({
      db: () => this.db,
      tracker: () => this.tracker,
      profiles: () => this.profiles,
      tasks: () => this.tasks,
      addToTimeline: (item) => this.addToTimeline(item),
      digest: (line) => this.digest.add(line),
      yourPaths: (text) => this.yourPaths(text),
      holdsSecrets: (target) => reachesSecrets(target, [this.options.dataDir]),
      sanitizeAttachments: (items) => this.sanitizeAttachments(items),
      chatProject: () => this.chatProject(),
      startedFor: (messageId, task, instead) => this.startedFor(messageId, task, instead),
      rollout: () => this.policyStore.rollout(),
    });
    this.integrations = new Integrations({
      db: () => this.db,
      tracker: () => this.tracker,
      trackerState: () => ({
        active: isNoTracker(this.tracker) ? undefined : this.activeTracker,
        choice: this.store ? readTrackerChoice(this.db) : {},
        listing: this.trackerListing,
        links: this.store ? readConfigLinks(this.db) : {},
        ...(this.afterUse && this.afterUse.key === this.activeKey()
          ? { afterUse: { running: this.afterUse.running, ...(this.afterUse.result ? { result: this.afterUse.result } : {}) } }
          : {}),
        error: this.trackerProblem(),
      }),
      relistTrackers: () => {
        this.listTrackers();
      },
      isOpen: () => this.isOpen(),
      options,
      emit: (event) => {
        this.emit(event);
        // Which servers ARIA reaches itself decides where the Timekeeper's drafts run: ARIA Preview's section says so.
        if (event.type === "integrations") this.emitNativeRuntime();
      },
      log: (text) => this.log(text),
      logFailure: (step) => this.logFailure(step),
      notice: (level, text, cause) => this.notice(level, text, cause),
      runtimeStarted: () => this.runtimeStarted,
      stopped: () => this.stopped,
      wakeTracker: () => {
        this.trackerWatcher?.wake();
        this.outlookWatcher?.wake();
      },
      refreshConductorTools: () => this.refreshConductorTools(),
      actionModel: () => this.actionModel(),
      timekeeperSettings: () => this.timekeeperSettings(),
      helperSessions: this.helperSessions,
    });
    this.plugins = new Plugins({
      integrations: this.integrations,
      options,
      runtimeStarted: () => this.runtimeStarted,
      projectRoots: () => this.projectRoots,
      refreshConductorTools: () => this.refreshConductorTools(),
      logFailure: (step) => this.logFailure(step),
      notice: (level, text, cause) => this.notice(level, text, cause),
    });
    this.proactive = new Proactive({
      db: () => this.db,
      isOpen: () => this.isOpen(),
      clock: options.watchClock ?? options.attentionClock ?? realClock,
      today: () => this.dailyBudgetState().date,
      emit: (event) => this.emit(event),
      tracker: () => this.tracker,
      yourNames: () => [...(this.timekeeperSettings().ownAuthors ?? []), ...(this.github.githubPool?.availableLogins() ?? [])],
      planner: {
        label: () => this.tracker.label,
        readTask: (taskId, signal) => this.readTrackerTask(taskId, signal),
        projects: () => this.db.listRepos().filter((p) => !p.hidden),
        tasks: () => this.tasks.list(),
        model: (profileId) => {
          const profile = (profileId ? this.profiles.get(profileId) : undefined) ?? this.profiles.default();
          return profile ? { model: profile.model, ...(profile.reasoningEffort ? { reasoningEffort: profile.reasoningEffort } : {}) } : undefined;
        },
        disabledMcpServers: () => this.catalog.servers.map((s) => s.name),
        run: options.runtime.runTaskPlanner ? (request) => options.runtime.runTaskPlanner!(request) : undefined,
        copy: (project, name) => this.readingCopy(project, name),
        helperId: () => this.helperSessions.helperId(),
        helperDone: (id) => this.helperSessions.helperDone(id),
      },
      startPlan: (input) => this.taskStarts.startPlan(input),
      // A reply is written as a Utility summary is run: on that kind's runtime.
      draftModel: () => {
        const { model, reasoningEffort } = this.conductorModelFor("utility");
        return model ? { model, ...(reasoningEffort ? { reasoningEffort } : {}) } : undefined;
      },
      mailTools: () => viewTools(this.catalog, this.integrations.toolRules),
      write: async (call) => {
        if (!this.actions) throw new Error("ARIA is still starting.");
        return (await this.actions.executeApprovedMcpCall(call)).outcome;
      },
      queue: { ready: () => this.runtimeReady && !this.stopped, tasksWaiting: () => this.tasks.list().some((t) => t.state === "queued"), spent: (nanoAiu) => this.dailyBudget.recordDailyUsage(nanoAiu) },
      attention: (event) => this.attention.event(event),
      digest: (line) => this.digest.add(line),
      attentionSettings: () => this.attentionSettings(),
      utilitySettings: () => this.utilitySettings(),
      // The queue counts what it prepares itself: what you asked for isn't ARIA's own.
      runUtility: options.runtime.runUtilitySummary
        ? (req) => options.runtime.runUtilitySummary!({ onUsage: (nanoAiu) => this.proactiveUsage(nanoAiu), ...req })
        : undefined,
      inbox: {
        github: (account) => this.github.inboxAccess(account),
        inbox: () => this.watchers?.inbox(),
        markedRead: (threadIds) => this.watchers?.inboxMarkedRead(threadIds),
      },
      saveCard: (card) => this.addToTimeline(card),
      removeCard: (cardId) => {
        if (this.db.deleteTimelineItem(cardId)) this.emit({ type: "timeline_removed", id: cardId });
      },
      log: (line) => this.log(line),
      budgetReached: () => this.dailyBudgetState().limitReached,
      outlook: () => this.outlookWatcher,
    });
    this.github = new GitHub({
      db: () => this.db,
      tracker: () => this.tracker,
      options,
      log: (line) => this.log(line),
      emit: (event) => this.emit(event),
      addToTimeline: (item) => this.addToTimeline(item),
      attention: (event) => this.attention.event(event),
      digest: this.digest,
      notice: (level, text, cause) => this.notice(level, text, cause),
      integrations: this.integrations,
      runtimeStarted: () => this.runtimeStarted && !this.stopped,
      attentionSettings: () => this.attentionSettings(),
      utilitySettings: () => this.utilitySettings(),
      ...(options.runtime.runUtilitySummary
        ? { runUtilityTriage: (req) => options.runtime.runUtilitySummary!({ ...req, onUsage: (nanoAiu) => this.proactiveUsage(nanoAiu) }) }
        : {}),
      proactive: () => this.proactive,
      tasks: () => this.tasks,
      profiles: () => this.profiles,
      resolveProject: (ref) => this.resolveProject(ref),
      saveRepo: (info, addedVia) => this.saveRepo(info, addedVia),
    });
    this.transfer = new SettingsTransfer({
      engine: this,
      db: () => this.db,
      integrations: this.integrations,
      profiles: () => this.profiles,
      policy: this.policyStore,
      prompts: this.prompts,
      dataDir: options.dataDir,
      host: options.host ?? "desktop",
      ...(options.homeDir ? { home: options.homeDir } : {}),
      excludePaths: options.excludePaths ?? [],
      tracker: () => this.chosenTracker(),
      modelsFor: (kind) => this.modelsFor(kind),
      modelHere: (kind, model) => {
        const runtime = this.options.runtime.nameFor?.(kind);
        return runtime ? sameModelOn(model, runtime, this.models) : undefined;
      },
      githubLogins: () => this.github.githubPool?.availableLogins() ?? [],
      keyStores: {
        ...(options.voiceSecretStore ? { voice: options.voiceSecretStore } : {}),
        ...(options.phoneSecretStore ? { phone: options.phoneSecretStore } : {}),
        ...(options.telegramSecretStore ? { telegram: options.telegramSecretStore } : {}),
        ...(options.anthropicKeyStore ? { anthropic: options.anthropicKeyStore } : {}),
        ...(options.openaiKeyStore ? { openai: options.openaiKeyStore } : {}),
      },
      keyTrouble: () => {
        const state = this.pc.keys?.state;
        if (state === undefined || state === "keyring" || state === "file") return undefined;
        return state === "none"
          ? "This computer has no keyring, so ARIA has nowhere to keep your keys. Customize › General › Your keys says what you can do."
          : "Your keyring is locked, so ARIA can't get to your keys. Unlock it in Customize › General › Your keys first.";
      },
      settingsPutBack: (groups) => this.settingsPutBack(groups),
      setProjectRoots: (roots) => this.replaceProjectRoots(roots),
      profilesChanged: async () => {
        this.emitProfiles();
        await this.refreshConductorTools();
      },
      timeRulesChanged: () => this.emit({ type: "time_rules", timeRules: this.db.listTimeRules(this.tracker.id) }),
      setInbox: async (on) => {
        // Without GitHub in this run there's nothing to watch yet: the choice counts from when there is.
        if (this.options.github) await this.github.setInboxWatch(on);
        else this.db.setSetting("github.inbox", on ? "on" : "off");
      },
      keepChatModel: (chat) => {
        this.db.setSetting("conductor.settings", chat);
        this.emit({ type: "settings", conductor: this.conductorSettings() });
      },
      newId: () => randomUUID(),
      log: () => this.logger("settings"),
    });
    this.voice = new VoiceService({
      settings: () => this.attentionSettings(),
      ...(options.voiceSecretStore ? { secretStore: options.voiceSecretStore } : {}),
      ...(options.voiceTranscriber ? { transcriber: options.voiceTranscriber } : {}),
      ...(options.voiceSynthesizer ? { synthesizer: options.voiceSynthesizer } : {}),
      ...(options.voiceFetch ? { fetch: options.voiceFetch } : {}),
    });
    this.phone = new PhoneNotifier({
      settings: () => this.attentionSettings(),
      ...(options.phoneSecretStore ? { secretStore: options.phoneSecretStore } : {}),
      ...(options.pushoverEndpoint ? { pushoverEndpoint: options.pushoverEndpoint } : {}),
      ...(options.deviceLink ? { link: options.deviceLink } : {}),
      ...(options.phoneFetch ? { fetch: options.phoneFetch } : {}),
      log: (msg) => this.log(msg),
    });
    this.telegram = new TelegramRelay({
      settings: () => this.attentionSettings(),
      ...(options.telegramSecretStore ? { secretStore: options.telegramSecretStore } : {}),
      // Null: another bot's token was saved, and its messages are counted anew.
      getLastUpdateId: () => (this.store ? (this.db.getSetting<number | null>("telegram.lastUpdateId") ?? undefined) : undefined),
      setLastUpdateId: (id) => {
        if (this.store) this.db.setSetting("telegram.lastUpdateId", id ?? null);
      },
      onInboundMessage: (text) => this.sendMessage(text, { via: "telegram" }),
      findWaitingForCard: (cardId) => this.findTelegramWaitingForCard(cardId),
      onStatusChange: (telegram) => this.emit({ type: "telegram", telegram }),
      ...(options.telegramApiBaseUrl ? { apiBaseUrl: options.telegramApiBaseUrl } : {}),
      ...(options.telegramPollIntervalMs !== undefined ? { pollIntervalMs: options.telegramPollIntervalMs } : {}),
      ...(options.telegramLongPollTimeoutSeconds !== undefined ? { longPollTimeoutSeconds: options.telegramLongPollTimeoutSeconds } : {}),
      ...(options.telegramRetryBaseMs !== undefined ? { retryBaseMs: options.telegramRetryBaseMs } : {}),
      ...(options.telegramFetch ? { fetch: options.telegramFetch } : {}),
      log: (msg) => this.log(msg),
    });
    this.attention = new Attention({
      tracker: () => this.tracker,
      clock: options.attentionClock ?? realClock,
      settings: () => this.attentionSettings(),
      emit: (event) => this.emit(event),
      addCard: (card) => this.addToTimeline(card),
      heardElsewhere: () => options.heardElsewhere?.() ?? false,
      waiting: () => this.taskManager?.waitingOnYou() ?? [],
      taskState: (taskId) => this.taskManager?.get(taskId)?.state,
      reminderActive: (cardId) => this.scheduler?.isReminderCardActive(cardId) ?? false,
      outlookCardActive: (cardId) => {
        if (!cardId || !this.store) return false;
        const item = this.db.getTimelineItem(cardId);
        return Boolean(item && item.kind === "card" && item.cardType === "outlook_mail");
      },
      phonePush: (event) => {
        void this.phone.send(event).catch(this.logFailure("Phone push"));
      },
      relayEvent: (event, priority) => {
        void this.telegram.onAttentionEvent(event, priority).catch(this.logFailure("Telegram alert"));
      },
    });
  }

  private findTelegramWaitingForCard(cardId: string | undefined): TelegramWaitingContext | undefined {
    if (!cardId || !this.taskManager) return undefined;
    const item = this.taskManager.waitingOnYou().find((w) => w.cardId === cardId);
    if (!item) return undefined;
    const task = this.taskManager.get(item.taskId);
    return {
      ...item,
      ...(task?.question?.choices ? { choices: task.question.choices } : {}),
      ...(task?.slug ? { slug: task.slug } : {}),
    };
  }

  // ── events ──────────────────────────────────────────────────────────────────────────────────────────────────

  onEvent(listener: (event: EngineEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  private emit(event: EngineEvent): void {
    this.emitter.emit("event", event);
    // Update when they're done (D80) waits for the tasks.
    if (event.type === "task" || event.type === "task_removed") this.updates.tasksChanged();
  }

  private setStatus(status: ConductorStatus): void {
    this.status = status;
    this.emit({ type: "status", status });
    this.wakeStatusWaiters();
  }

  private wakeStatusWaiters(): void {
    for (const wake of [...this.statusWaiters]) wake();
  }

  /** Until the status changes, the engine stops, or `ms` have passed. */
  private statusChange(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.statusWaiters.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.statusWaiters.add(wake);
    });
  }

  private get db(): Store {
    if (!this.store) throw new Error("ARIA engine isn't started");
    return this.store;
  }

  private get profiles(): Profiles {
    if (!this.profilesStore) throw new Error("ARIA engine isn't started");
    return this.profilesStore;
  }

  private get tasks(): TaskManager {
    if (!this.taskManager) throw new Error("ARIA engine isn't started");
    return this.taskManager;
  }

  private worktreeRoot(): string {
    this.worktreeRootPath ??= resolveWorktreeRoot(this.options.worktreeRoot, this.appEdition());
    return this.worktreeRootPath;
  }

  get projectRoots(): string[] {
    if (this.store) {
      const stored = this.db.getSetting<unknown>("projects.roots");
      if (Array.isArray(stored)) {
        return stored.filter((r): r is string => typeof r === "string" && r.trim().length > 0);
      }
    }
    if (this.options.projectRoots) return this.options.projectRoots;
    return defaultProjectRoots();
  }

  private chatProject(): Project {
    return {
      id: 0,
      name: "Chats",
      path: path.join(this.options.dataDir, "chats"),
      kind: "folder",
      addedVia: "local",
      pinned: false,
      hidden: false,
    };
  }

  // ── lifecycle ───────────────────────────────────────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    if (this.stopped) return;
    this.store = new Store(path.join(this.options.dataDir, "aria.db"), this.options.storeBackup ? { backup: this.options.storeBackup } : {});
    // ARIA's own runtime keeps its sessions here (docs/standalone-harness-plan.md, Phase 3).
    this.options.runtime.useSessionStore?.(this.store);
    // Before anything looks at the clock.
    if (this.options.host === "service") this.useTimeZone();
    const storedLogLevel = this.db.getSetting<string>("log.level");
    const effectiveLogLevel = this.options.logLevel ?? parseLogLevel(storedLogLevel ?? process.env.ARIA_LOG_LEVEL, "info");
    this.fileLogger = new FileLogger({
      logDir: path.join(this.options.dataDir, "logs"),
      level: effectiveLogLevel,
    });
    this.fileLogger.info("engine", "Starting AriaEngine", { dataDir: this.options.dataDir, logLevel: effectiveLogLevel });
    // P5: a store call long enough to hold up the window goes in the log (at debug level).
    reportSlowCalls(this.db, (call, ms) => this.fileLogger?.debug("store", "A store call took longer than a frame", { call, ms: Math.round(ms) }));
    // Live session steps are written together a moment after they come in; nothing waits on that write to hear it failed.
    this.db.onQueueError = this.logFailure("Saving the steps a session sent");
    // The WAL is checkpointed in a worker; if that stops, the commits do it again (and can stall the window for it).
    this.db.onCheckpointError = this.logFailure("Checkpointing the database in a worker");
    // D1: a clean-up that left much of the file free is followed by a compact as the store opens.
    for (const note of this.db.migrationNotes) this.fileLogger.info("store", "Migrated the database", { note });
    const compact = this.db.compactedAtOpen;
    if (compact?.error) this.fileLogger.warn("store", "Couldn't compact the database", { error: compact.error });
    else if (compact) this.fileLogger.info("store", "Compacted the database", { beforeBytes: compact.beforeBytes, afterBytes: compact.afterBytes, ms: compact.ms });
    this.transfer.open();
    // The task tracker is chosen as soon as the store is open, before anything reads it.
    this.chooseTrackerAtStart();
    this.retention = new TranscriptRetentionRunner({
      db: () => this.db,
      clock: this.options.attentionClock ?? realClock,
      stopped: () => this.stopped,
      failed: this.logFailure("Cleaning up old transcripts"),
    });
    this.retention.start();
    this.profilesStore = new Profiles({ db: () => this.db, models: () => this.modelsFor("worker") });
    this.collector = new ActivityCollector({
      db: () => this.db,
      tracker: () => this.tracker,
      projects: () => this.db.listRepos(),
      tasks: () => this.tasks.list(),
      refreshActiveTasks: () => this.taskManager?.refreshActiveStretches(),
      githubLogin: () => this.githubAccess?.login,
      ownAuthors: () => this.timekeeperSettings().ownAuthors ?? [],
    });
    this.taskManager = new TaskManager({
      db: () => this.db,
      tracker: () => this.tracker,
      runtime: this.options.runtime,
      models: () => this.modelsFor("worker"),
      profileInstructions: (id) => (id ? this.profiles.get(id)?.instructions : undefined),
      worktreeRoot: () => this.worktreeRoot(),
      workerScope: () => {
        const mcpServers = this.mcpConfigStore?.buildScopedServers({
          disabledMcpServers: this.scopes.tasks.disabledMcpServers,
          allowedWireTools: this.scopes.tasks.availableTools,
        });
        const mcpState = this.mcpConfigStore?.getState();
        const pluginDirectories = mcpState?.pluginDirectories;
        const skillDirectories = mcpState?.skillDirectories;
        const agentDirectories = mcpState?.agentDirectories;
        const disabledSkills = mcpState?.disabledSkills;
        const readonlyRoots = this.extensionReadableRoots();
        return {
          ...this.scopes.tasks,
          ...(mcpServers && Object.keys(mcpServers).length ? { mcpServers } : {}),
          ...(pluginDirectories?.length ? { pluginDirectories } : {}),
          ...(skillDirectories?.length ? { skillDirectories } : {}),
          ...(agentDirectories?.length ? { agentDirectories } : {}),
          ...(disabledSkills?.length ? { disabledSkills } : {}),
          ...(readonlyRoots.length ? { readonlyRoots } : {}),
          mcp: (server: string, wireName: string) => this.scopes.lookup("tasks", server, wireName),
        };
      },
      policyRules: () => this.policyStore.rules(),
      sandboxFor: (task) => this.sandboxFor(task),
      sandboxProfile: (repoId) => this.policyStore.taskProfile(repoId),
      sandboxSearchTools: () => this.options.runtime.sandboxToolPaths().length > 0,
      sandboxNames: () => this.sandboxNames(),
      allowedSandboxPaths: (repoId) => [...this.policyStore.sandbox().allowedPaths, ...(this.policyStore.activeProjectSandbox(repoId)?.allowedPaths ?? [])],
      allowedSandboxHosts: (repoId) => [...this.policyStore.sandbox().allowedHosts, ...(this.policyStore.activeProjectSandbox(repoId)?.allowedHosts ?? [])],
      refFetch: (repoId) => this.refFetchOptions(repoId),
      fetchForTasks: () => this.policyStore.rollout().fetchForTasks,
      protectedSandboxPaths: () => [this.options.dataDir],
      persistSandboxException: (exception, repoId) => this.persistSandboxException(exception, repoId),
      briefTemplate: () => this.prompts.active("brief"),
      memoryFor: (repoId) => memoryBlock(briefNotes(this.db.listMemories(), repoId).shown),
      digest: (line) => this.digest.add(line),
      emit: (event) => this.emit(event),
      attention: (event) => this.attention.event(event),
      addCard: (card) => this.addToTimeline(card),
      removeCardsForTask: (taskId, ...cardTypes) => this.removeCardsForTask(taskId, ...cardTypes),
      notice: (level, text, cause, taskId) => this.notice(level, text, cause, taskId),
      log: (line) => this.log(line),
      onActivity: (record, stretch, stretchStartedAt, stretchEndedAt) =>
        this.collector?.recordTaskStretch({
          task: record,
          stretch,
          stretchStartedAt,
          ...(stretchEndedAt !== undefined ? { stretchEndedAt } : {}),
          ...(record.trackerTaskManual ? { trackerTaskManual: true } : {}),
        }),
      onTrackerLink: (taskId, trackerTaskId) => this.collector?.syncTaskTrackerLink(taskId, trackerTaskId),
      budgetWarningPercent: () => this.budgetSettings().budgetWarningPercent,
      onUsageDelta: (nanoAiu) => this.dailyBudget.recordDailyUsage(nanoAiu),
      ...(this.options.maxConcurrentTasks ? { maxConcurrent: this.options.maxConcurrentTasks } : {}),
      ...(this.options.taskSettleMs !== undefined ? { settleMs: this.options.taskSettleMs } : {}),
      ...(this.options.autopilotGraceMs !== undefined ? { autopilotGraceMs: this.options.autopilotGraceMs } : {}),
      ...(this.options.shutdownWaitMs !== undefined ? { stopWaitMs: this.options.shutdownWaitMs } : {}),
      ...(this.options.sessionWaitMs !== undefined ? { sessionWaitMs: this.options.sessionWaitMs } : {}),
      ...(this.options.cloudStartTimeoutMs !== undefined ? { cloudStartTimeoutMs: this.options.cloudStartTimeoutMs } : {}),
    });
    // Tasks that were working when ARIA closed are interrupted (one card offers to resume them).
    this.tasks.markInterrupted();
    this.conductorPermissions = new ConductorPermissions({
      saveCard: (card) => this.addToTimeline(card),
      cards: (...types) => this.db.listCards(...types),
      card: (cardId) => {
        const item = this.db.getTimelineItem(cardId);
        return item?.kind === "card" ? item : undefined;
      },
      emit: (event) => this.emit(event),
      attention: (event) => this.attention.event(event),
      policyRules: () => this.policyStore.rules(),
      savePolicyRules: (rules) => this.savePolicyRules(rules),
      readableRoots: () => this.conductorReadableRoots(),
      defaultCwd: () => this.projectRoots[0] ?? this.options.dataDir,
      protectedDirs: () => [this.options.dataDir],
      aliasesFor: (ask, fallbackCwd) => aliasesFor(ask, fallbackCwd),
      abortConductor: async () => {
        await this.conductor?.abort().catch(ignoreCleanupFailure);
      },
    });
    this.conductorPermissions.markInterrupted();
    this.hydrateKnownAttachments();
    // ARIA's own MCP configuration and client, and what Customize › Integrations showed last time (Phase 7A).
    this.integrations.open();
    this.actions = new ActionRunner({
      tracker: () => this.toolSets,
      mcpClient: this.mcpClient,
      runtime: this.options.runtime,
      catalog: () => this.catalog,
      rules: () => this.toolRules,
      actionModel: () => this.actionModel(),
      runtimeReady: () => this.runtimeStarted && !this.stopped,
      helperId: () => this.helperSessions.helperId(),
      helperDone: (id) => this.helperSessions.helperDone(id),
      card: (cardId) => {
        const item = this.db.getTimelineItem(cardId);
        return item?.kind === "card" ? item : undefined;
      },
      cards: () => this.db.listCards("action_request"),
      saveCard: (card) => this.addToTimeline(card),
      digest: (line) => this.digest.add(line),
      ...(this.options.shutdownWaitMs !== undefined ? { shutdownWaitMs: this.options.shutdownWaitMs } : {}),
    });
    this.actions.markInterrupted();
    const clock = this.options.attentionClock ?? realClock;
    this.timekeeper = new TimekeeperRunner({
      db: () => this.db,
      tracker: () => this.tracker,
      runtime: this.options.runtime,
      collector: () => this.activityCollector,
      catalog: () => this.catalog,
      toolRules: () => this.toolRules,
      mcpConfig: () => this.mcpConfigStore?.getState() ?? EMPTY_MCP_CONFIG,
      // On Copilot's runtime the servers of Copilot's own config come by themselves; ARIA's own runtime has to be given them.
      mcpServersForScope: ({ runtime, ...opts }) => this.mcpConfigStore?.buildScopedServers({ ...opts, includeCliServers: (runtime ?? this.options.runtime.nameFor?.("timekeeper")) === "native" }) ?? {},
      settings: () => this.timekeeperSettings(),
      runtimeFor: (servers) => this.timekeeperRuntime(servers),
      model: (runtime) => this.timekeeperRunModel(runtime),
      onUsage: (nanoAiu) => this.dailyBudget.recordDailyUsage(nanoAiu),
      runtimeReady: () => this.runtimeStarted && !this.stopped,
      helperId: () => this.helperSessions.helperId(),
      helperDone: (id) => this.helperSessions.helperDone(id),
      cards: () => this.db.listCards("timesheet_draft"),
      registeredCards: () => this.db.listCards("time_registered"),
      saveCard: (card) => this.addToTimeline(card),
      executeApprovedMcpCall: (input) => this.actionRunner.executeApprovedMcpCall(input),
      callReadMcpTool: (input) => this.callTrackerRead(input),
      onTimeChanged: () => this.emit({ type: "today_time", todayTime: this.timekeeperRunner.todaySummary() }),
      saveTimeRule: (input) => this.saveTimeRule(input),
      digest: (line) => this.digest.add(line),
      now: () => clock.now(),
      ...(this.options.shutdownWaitMs !== undefined ? { shutdownWaitMs: this.options.shutdownWaitMs } : {}),
    });
    this.timekeeper.recover();
    this.drafter = new TrackerDrafter({
      runtime: this.options.runtime,
      runtimeReady: () => this.runtimeStarted && !this.stopped,
      runtimeFor: (server) => this.drafterRuntime(server),
      model: (runtime) => this.drafterModel(runtime),
      readContext: () => this.integrations.trackerContext(),
      // On Copilot's runtime the servers of Copilot's own config come by themselves; ARIA's own runtime has to be given them.
      mcpServersForScope: ({ runtime, ...opts }) => this.mcpConfigStore?.buildScopedServers({ ...opts, includeCliServers: (runtime ?? this.options.runtime.nameFor?.("drafter")) === "native" }) ?? {},
      pluginDirectories: () => this.mcpConfigStore?.getState().pluginDirectories ?? [],
      takenIds: () => new Set(this.trackerListing.map((entry) => entry.id)),
      tryReads: (tracker, server) => this.tryReadsOn(tracker, server),
      importText: (text, replace) => {
        const result = this.importTrackerConfig(text, { replace });
        if (result.status === "exists") return { status: "exists", file: result.file, ...(result.existingHash ? { existingHash: result.existingHash } : {}), active: result.active };
        if (result.status === "imported") return { status: "imported", file: result.file, replaced: result.replaced, ...(result.note ? { note: result.note } : {}) };
        if (result.status === "invalid") return { status: "invalid", errors: result.errors };
        if (result.status === "failed") return { status: "failed", error: result.error };
        return { status: "failed", error: "The import was canceled." };
      },
      helperId: () => this.helperSessions.helperId(),
      helperDone: (id) => this.helperSessions.helperDone(id),
      card: (cardId) => {
        const item = this.db.getTimelineItem(cardId);
        return item?.kind === "card" && item.cardType === "tracker_draft" ? item : undefined;
      },
      cards: () => this.db.listCards("tracker_draft"),
      saveCard: (card) => this.addToTimeline(card),
      onUsage: (nanoAiu) => this.dailyBudget.recordDailyUsage(nanoAiu),
      budgetReached: () => this.dailyBudgetState().limitReached,
      now: () => clock.now(),
      zone: () => normalizeTimeZone(),
      ...(this.options.shutdownWaitMs !== undefined ? { shutdownWaitMs: this.options.shutdownWaitMs } : {}),
      ...(this.fileLogger ? { log: this.fileLogger.child("tracker-drafter") } : {}),
    });
    this.drafter.recover();
    this.scheduler = new Scheduler({
      db: () => this.db,
      clock,
      timesheetTime: () => this.timekeeperSettings().timesheetTime ?? "16:30",
      tracksTime: () => this.tracker.info.capabilities.timeLogs,
      trackerId: () => this.tracker.id,
      onSyncTimesheetTime: (hhmm) => {
        const current = this.timekeeperSettings();
        if (current.timesheetTime !== hhmm) {
          const next = { ...current, timesheetTime: hhmm };
          this.db.setSetting("timekeeper.settings", next);
          this.emit({ type: "timekeeper", timekeeper: next });
        }
      },
      utilitySettings: () => this.utilitySettings(),
      disabledMcpServers: () => this.catalog.servers.map((s) => s.name),
      helperId: () => this.helperSessions.helperId(),
      helperDone: (id) => this.helperSessions.helperDone(id),
      ...(this.options.runtime.runUtilitySummary ? { runUtilitySummary: (req) => this.runUtilitySummary(req) } : {}),
      prepared: () => this.proactive.preparedCounts(),
      prepareTimesheet: (date) => this.prepareTimesheet(date),
      getTimeView: (date) => this.getTimeView(date),
      getDaySummary: (date, today) => this.timekeeperRunner.getDaySummary(date, today),
      tasks: () => this.tasks.list(),
      timeline: () => this.db.listTimeline(),
      saveCard: (card) => this.addToTimeline(card),
      attention: (event) => this.attention.event(event),
      digest: (line) => this.digest.add(line),
      notice: (level, text, cause) => this.notice(level, text, cause),
      emitRoutines: (routines) => this.emit({ type: "routines", routines }),
      emitReminders: (reminders) => this.emit({ type: "reminders", reminders }),
      runPromptRoutine: (routine) => this.runPromptRoutine(routine),
    });
    this.scheduler.seedBuiltins();
    this.reconcileOnboardingAndReleases();
    // At start, then every 6 hours (D80).
    this.updates.start();
    // GitHub's watchers don't need the Copilot runtime: they start now, and resume what was watched (§4.10).
    this.github.startWatchers();
    this.opened();
    await this.connectRuntime();
  }

  private reconcileOnboardingAndReleases(): void {
    if (!this.store) return;
    const now = (this.options.attentionClock ?? realClock).now();
    const stored = this.db.getSetting<OnboardingState>("onboarding.state");
    const resolved = resolveOnboardingStartup(stored, this.appVersion(), now, this.releases());
    if (resolved.changed) {
      this.db.setSetting("onboarding.state", resolved.state);
      this.emit({ type: "onboarding", onboarding: resolved.state });
    }
    if (resolved.whatsNewReleases.length > 0) {
      this.addToTimeline({
        kind: "card",
        id: `whats-new-${this.appVersion()}-${now}`,
        cardType: "whats_new",
        createdAt: now,
        payload: {
          ...(resolved.previousVersion ? { fromVersion: resolved.previousVersion } : {}),
          toVersion: this.appVersion(),
          releases: resolved.whatsNewReleases,
        },
      });
    }
  }

  /** Starts the runtime and everything that needs it, at startup and again on Reconnect. Trouble ends in the error status. */
  private async connectRuntime(): Promise<void> {
    // stop() can arrive at any await below (the window closed while starting): then nothing else is opened or written.
    try {
      // ARIA's folders next to the worktrees: package caches for sandboxed tasks, and the runtime's temp folder. The
      // sandbox lets tasks use the runtime's temp folder, so that mustn't be your own %TEMP% (spike 10).
      let tempDir: string | undefined;
      try {
        this.dirs = ariaDirs(this.worktreeRoot());
        prepareAriaDirs(this.dirs);
        tempDir = this.dirs.tmp;
      } catch (error) {
        this.dirs = undefined;
        this.dirsError = message(error);
      }
      // ARIA Preview's setting moves kinds of session to ARIA's own runtime (D96) before any of them starts, and sets the
      // rate it counts what it spends at.
      this.applyNativeRuntime();
      this.applyNativeCreditRate();
      this.applyLocalModels();
      this.setStatus({ state: "starting", detail: "Starting the Copilot runtime" });
      const environment = await this.linuxEnvironment();
      if (this.stopped) return;
      await this.options.runtime.start({ ...(tempDir ? { tempDir } : {}), ...(environment ? { environment } : {}) });
      if (this.stopped) return;
      this.runtimeStarted = true;
      // Your Copilot CLI updated itself past what ARIA's SDK speaks: ARIA runs, on its bundled runtime, and says so.
      const fallback = this.options.runtime.runtimeFallback?.();
      if (fallback) {
        this.fileLogger?.warn("engine", "Using the bundled Copilot runtime", { cli: fallback.from, runtime: fallback.to, reason: fallback.reason });
        this.notice("warning", describeRuntimeFallback(fallback).text, "runtime_fallback");
      }
      await this.helperSessions.sweepHelpers();
      if (this.stopped) return;
      const support = await this.checkSandbox();
      this.sandboxSupport = { ...support, ...(support.reason ? { reason: forHost(this.options.command, support.reason) } : {}) };
      if (this.stopped) return;
      this.emitPolicy();
      this.setStatus({ state: "starting", detail: "Scanning your projects" });
      await this.rescanProjects();
      if (this.stopped) return;
      this.setStatus({ state: "starting", detail: "Loading models and tools" });
      this.models = await this.options.runtime.listModels();
      if (this.stopped) return;
      if (this.nativeRuntimeAvailable()) this.nativeCreditRate = (await this.options.runtime.creditRate?.()) ?? {};
      if (this.stopped) return;
      this.emit({ type: "models", models: this.listModels() });
      this.emit({ type: "timekeeper", timekeeper: this.timekeeperSettings() });
      this.emit({ type: "utility", utility: this.utilitySettings() });
      this.emitNativeRuntime();
      this.emit({ type: "budget", budget: this.dailyBudgetState() });
      if (this.profiles.seedIfEmpty()) this.emitProfiles();
      // A profile stored with a model that isn't available to ARIA (Quick seeded with a model Copilot refuses, before
      // 2026-12-02): its tasks can't start, so say so now rather than when one fails.
      const stuckProfiles = unavailableProfilesNotice(this.profiles.list(), this.modelsFor("worker"));
      if (stuckProfiles) this.notice("warning", stuckProfiles, "profile_model_unavailable");
      await this.integrations.checkIntegrations();
      if (this.stopped) return;
      this.runtimeReady = true;
      this.trackerWatcher?.wake();
      this.outlookWatcher?.wake();
      this.proactive.start();
      this.watchRuntime();
      // Tasks still in the queue start now.
      this.tasks.startQueued();
      await this.inConductorQueue(() => this.openConductor());
      if (!this.stopped) this.conversationOpened();
    } catch (error) {
      if (!this.stopped) {
        this.setStatus({ state: "error", detail: message(error) });
        void this.runDoctor().catch(ignoreCleanupFailure);
      }
    }
  }

  /** What waited for the conversation starts. Safe to repeat on Reconnect: what's already running stays as it is. */
  private conversationOpened(): void {
    this.scheduler?.start();
    this.emit({ type: "routines", routines: this.scheduler?.listRoutines() ?? [] });
    this.emit({ type: "reminders", reminders: this.scheduler?.listReminders() ?? [] });
    this.telegram.sync();
  }

  /**
   * Reconnect in the chat: tries again after ARIA couldn't connect, so fixing Copilot CLI doesn't take a restart of
   * ARIA. The runtime starts over (one that's running may not notice a new sign-in) and the startup's steps run again.
   * A task that's working would end with the runtime, so then only the conversation is opened again. How it went shows
   * in the status.
   */
  async reconnect(): Promise<void> {
    if (this.stopped || this.status.state !== "error") return;
    this.setStatus({ state: "starting", detail: "Reconnecting to the Copilot runtime" });
    if (this.runtimeReady && !this.tasks.pauseForRestart()) {
      try {
        await this.inConductorQueue(async () => {
          if (this.stopped) return;
          // Already open: it was checking its tools that failed.
          if (this.conductor) this.setStatus({ state: "ready", ...this.conductorSettings() });
          else await this.openConductor();
        });
        if (!this.stopped) this.conversationOpened();
      } catch (error) {
        if (!this.stopped) this.setStatus({ state: "error", detail: `${message(error)} A task is still working, so the Copilot runtime wasn't restarted: stop the task and reconnect to restart it too.` });
      }
      return;
    }
    this.runtimeReady = false;
    this.unwatchRuntime();
    // As when ARIA quits: what uses the runtime goes first, no longer than a runtime that doesn't answer allows.
    const wait = this.options.shutdownWaitMs ?? DISCONNECT_WAIT_MS;
    const signIn = this.integrations.signInRun;
    if (signIn) await within(wait, () => signIn.cancel());
    const conductor = this.dropConductor();
    if (conductor) await within(wait, () => conductor.disconnect());
    this.runtimeStarted = false;
    await this.runtimeStopping;
    await this.options.runtime.stop().catch(this.logFailure("Stopping the runtime"));
    if (!this.stopped) await this.connectRuntime();
  }

  /** Asks the runtime now and then whether it still answers, because it says nothing by itself when it ends or hangs. */
  private watchRuntime(delay = this.options.runtimeCheckMs ?? RUNTIME_CHECK_MS, misses = 0): void {
    clearTimeout(this.runtimeWatch);
    const watch = setTimeout(() => {
      void this.options.runtime
        .isAlive()
        .catch(() => false)
        .then((alive) => {
          // Reconnect or quitting took over while it asked.
          if (this.runtimeWatch !== watch) return;
          if (alive) this.watchRuntime();
          else if (misses + 1 < RUNTIME_MISSES) this.watchRuntime(Math.min(RUNTIME_RECHECK_MS, this.options.runtimeCheckMs ?? RUNTIME_RECHECK_MS), misses + 1);
          else this.runtimeLost();
        });
    }, delay);
    watch.unref();
    this.runtimeWatch = watch;
  }

  private unwatchRuntime(): void {
    clearTimeout(this.runtimeWatch);
    this.runtimeWatch = undefined;
  }

  /** The conversation's session is no use anymore: nothing it still reports counts. Returns it, to let go of it. */
  private dropConductor(): ConductorHandle | undefined {
    if (this.conductorGate) this.conductorGate.open = false;
    this.conductorPermissions?.releasePending("abort");
    const conductor = this.conductor;
    this.conductor = undefined;
    this.activeTools.clear();
    return conductor;
  }

  /**
   * The runtime stopped answering while ARIA runs: the chat shows it with Reconnect, and the tasks working on it are
   * interrupted, as when ARIA closes. It's stopped too, so one that only hangs doesn't hold on to its sessions.
   */
  private runtimeLost(): void {
    this.unwatchRuntime();
    if (this.stopped || !this.runtimeReady) return;
    const detail = "The Copilot runtime stopped answering while ARIA was running.";
    this.fileLogger?.warn("engine", detail);
    this.runtimeReady = false;
    this.runtimeStarted = false;
    if (this.activeRoutineTurn) this.activeRoutineTurn.error = detail;
    this.activeRoutineTurn = undefined;
    this.dropConductor();
    this.tasks.runtimeLost();
    this.setStatus({ state: "error", detail });
    this.integrations.emitIntegrations();
    this.runtimeStopping = this.options.runtime.stop().catch(this.logFailure("Stopping the runtime"));
  }

  private inConductorQueue(work: () => Promise<void>): Promise<void> {
    const run = this.conductorQueue.then(work);
    this.conductorQueue = run.catch(onlyWaitedFor);
    return run;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.updates.stop();
    this.wakeStatusWaiters();
    this.runtimeReady = false;
    this.unwatchRuntime();
    // A sign-in, starting or waiting for the browser, ends with ARIA (its session is deleted), but no longer than the
    // other steps: a runtime that doesn't answer mustn't keep ARIA from quitting. A session left then is swept at the
    // next start (its id stays noted).
    const signIn = this.integrations.signInRun;
    if (signIn) await within(this.options.shutdownWaitMs ?? DISCONNECT_WAIT_MS, () => signIn.cancel());
    this.runtimeStarted = false;
    this.inspector.release();
    // First: tasks stopping now (failed, cancelled) mustn't toast while ARIA quits.
    this.attention.stop();
    await this.telegram.stop().catch(this.logFailure("Stopping the Telegram relay"));
    this.scheduler?.stop();
    // No poll writes after this, and none waits long; My work's list (and a search on its way) goes, and a push on its
    // way is ended (its process tree too).
    this.myWorkList?.stop();
    this.trackerWatcher?.stop();
    this.outlookWatcher?.stop();
    // A plan being written ends with ARIA: it goes back in the queue at the next start.
    await within(this.options.shutdownWaitMs ?? DISCONNECT_WAIT_MS, () => this.proactive.stop());
    this.prs?.stop();
    this.fixes?.stop();
    await this.dispatches?.stop().catch(this.logFailure("Stopping workflow dispatches"));
    await this.actions?.stop().catch(this.logFailure("Stopping actions"));
    this.conductorPermissions?.releasePending("shutdown");
    await this.timekeeper?.stop().catch(this.logFailure("Stopping the timekeeper"));
    await this.drafter?.stop().catch(this.logFailure("Stopping the tracker drafter"));
    await this.mcpClient?.stop().catch(this.logFailure("Stopping the MCP client"));
    await this.watchers?.stop().catch(this.logFailure("Stopping the watchers"));
    // Each step is bounded (the task manager bounds its own): a session that never answers mustn't keep ARIA from
    // quitting, and the runtime's stop ends whatever is left.
    await this.taskManager?.stop().catch(this.logFailure("Stopping the task manager"));
    const conductor = this.conductor;
    this.conductor = undefined;
    if (conductor) await within(this.options.shutdownWaitMs ?? DISCONNECT_WAIT_MS, () => conductor.disconnect());
    await this.runtimeStopping;
    await this.options.runtime.stop().catch(this.logFailure("Stopping the runtime"));
    // A clean-up of transcripts stops at its next batch, before the store closes (D1).
    await this.retention?.finish();
    // Before the log closes: closing writes the session steps still queued, and a failure to is logged (P5).
    const store = this.store;
    this.store = undefined;
    await store?.closeAsync();
    this.fileLogger?.info("engine", "Stopped AriaEngine");
    this.fileLogger?.close();
    this.fileLogger = undefined;
  }

  private conductorReadableRoots(): string[] {
    return [
      ...this.db.listRepos().filter((p) => !p.hidden).map((p) => p.path),
      ...this.extensionReadableRoots(),
      ...(this.dirs?.attachments ? [this.dirs.attachments] : []),
      ...this.conductorAttachedPaths,
    ];
  }

  /** `fresh`: a new session instead of resuming the saved one (the model you switched to can't continue that one). */
  private async openConductor(options: { fresh?: boolean } = {}): Promise<void> {
    if (options.fresh) this.conductorPermissions?.clearGrants();
    // It stopped answering since this was asked for: Reconnect opens the conversation.
    if (!this.runtimeReady) throw new Error("The Copilot runtime isn't running.");
    // Its session id is still being let go of: opening it now would let that late detach close the new conversation.
    if (this.conductorClosing) throw new Error("ARIA is still closing its previous conversation. Try again in a moment.");
    const stored = this.db.getSetting<ConductorSettings>("conductor.settings");
    const settings = this.conductorSettings();
    const model = settings.model;
    if (!model) throw new Error("No model is available for ARIA.");
    // Where it runs now (a routing runtime's: ARIA Preview's switch moves it, D96), and where its conversation is.
    const runtime = this.options.runtime.nameFor?.("conductor");
    const previous = this.db.getSetting<string>("conductor.sessionId");
    const was = this.db.getSetting<RuntimeName>("conductor.runtime") ?? "copilot";
    // The switch moved it: the conversation on the runtime it left can't move, so it starts a fresh one here.
    const moved = !options.fresh && runtime !== undefined && previous !== undefined && runtime !== was;
    // A saved choice the runtime no longer offers (model gone or disabled, effort dropped) is replaced, and said so. One
    // of the other runtime stays saved: the Conductor runs on its twin here (`conductorSettings`), and it's back when the
    // Conductor moves back.
    const ownModel = stored?.model !== undefined && (runtime === undefined || modelRuntime(stored.model) === runtime);
    if (stored?.model && ownModel && (stored.model !== settings.model || stored.reasoningEffort !== settings.reasoningEffort)) {
      this.db.setSetting("conductor.settings", settings);
      if (stored.model !== settings.model) {
        this.notice("warning", `Your saved model for ARIA, ${stored.model}, isn't available anymore, so ARIA uses ${settings.model} now. You can pick another one in Customize › Models.`, "model_unavailable");
      } else if (stored.reasoningEffort) {
        this.notice("warning", `${settings.model} doesn't offer ${stored.reasoningEffort} reasoning effort anymore, so ARIA uses ${settings.reasoningEffort ?? "its default"} now. You can change it in Customize › Models.`, "effort_unavailable");
      }
    }
    this.emit({ type: "settings", conductor: settings });
    const preferred =
      options.fresh || moved ? `${DEFAULT_CONDUCTOR_SESSION_ID}-${Date.now()}` : (this.options.conductorSessionId ?? previous ?? DEFAULT_CONDUCTOR_SESSION_ID);
    const toolsVersion = this.toolsVersion;
    // A change of the scope while it opens: the next message reopens it (ensureCurrentPrompt), as for a changed prompt.
    const opensWith = this.integrations.ariaOpensWith();
    const signIns = this.integrations.signInsConnected;
    const systemPrompt = this.conductorSystemPrompt();
    const mcpConfigState = this.mcpConfigStore?.getState() ?? EMPTY_MCP_CONFIG;
    const mcpServers = this.mcpConfigStore?.buildScopedServers({
      disabledMcpServers: this.scopes.aria.disabledMcpServers,
      allowedWireTools: this.scopes.aria.availableTools,
    });
    const basePolicy = new ConductorPolicy({
      mcp: (server, wireName) => this.scopes.lookup("aria", server, wireName),
      readableRoots: () => this.conductorReadableRoots(),
    });
    const policy: PolicyDecider = {
      decide: (ask) =>
        ask.kind === "shell" && this.conductorPermissions
          ? this.conductorPermissions.evaluateAndRequest(ask)
          : basePolicy.decide(ask),
    };
    const config = {
      name: "ARIA",
      model,
      ...(settings.reasoningEffort ? { reasoningEffort: settings.reasoningEffort } : {}),
      workingDirectory: this.projectRoots[0] ?? this.options.dataDir,
      systemPrompt,
      tools: this.conductorToolset(),
      availableTools: this.scopes.aria.availableTools,
      disabledMcpServers: this.scopes.aria.disabledMcpServers,
      ...(mcpServers && Object.keys(mcpServers).length ? { mcpServers } : {}),
      ...(mcpConfigState.pluginDirectories.length ? { pluginDirectories: mcpConfigState.pluginDirectories } : {}),
      ...(mcpConfigState.skillDirectories?.length ? { skillDirectories: mcpConfigState.skillDirectories } : {}),
      ...(mcpConfigState.agentDirectories?.length ? { agentDirectories: mcpConfigState.agentDirectories } : {}),
      ...(mcpConfigState.disabledSkills?.length ? { disabledSkills: mcpConfigState.disabledSkills } : {}),
      // On ARIA's own runtime, the skills its `skill` tool offers, and the conversation summarized by the Utility model (Phase 3).
      skills: () => this.conductorSkills(),
      summarize: (conversation: string, signal: AbortSignal) => this.summarizeConversation(conversation, signal),
      // Your rules are read on every request: a tool you turn off is refused at once, also before the reopen.
      policy,
    };
    // Each attempt starts from a status without a model and gets its own event gate, so nothing a failed attempt
    // reported (or reports later) ends up on the session that replaces it.
    const attempt = async (sessionId: string): Promise<ConductorHandle> => {
      this.setStatus({ state: "starting", detail: "Opening the conversation" });
      const gate = { open: true };
      this.conductorGate = gate;
      try {
        return await this.options.runtime.openConductor({
          ...config,
          sessionId,
          onEvent: (event: RuntimeEvent) => {
            if (gate.open) this.onRuntimeEvent(event, sessionId);
          },
        });
      } catch (error) {
        gate.open = false;
        throw error;
      }
    };
    let handle: ConductorHandle;
    let resumeError: unknown;
    try {
      handle = await attempt(preferred);
    } catch (error) {
      // A fresh one that couldn't open: another wouldn't either.
      if (this.stopped || !this.runtimeReady || moved) throw error;
      // A damaged or incompatible session: continue in a fresh one; the timeline above stays visible.
      resumeError = error;
      handle = await attempt(`${DEFAULT_CONDUCTOR_SESSION_ID}-${Date.now()}`);
    }
    if (this.stopped || !this.runtimeReady) {
      await handle.disconnect().catch(ignoreCleanupFailure);
      return;
    }
    if (resumeError !== undefined) {
      this.notice("warning", `ARIA couldn't resume the previous conversation (${message(resumeError)}), so it started a fresh one. Your messages above are kept.`, "resume_failed");
    }
    if (moved) {
      this.freshNote = movedConversationNote(runtime);
      this.notice(
        "info",
        `ARIA runs on ${runtimeWords(runtime)} now, in a fresh conversation: the one on ${runtimeWords(was)} can't move over. Your messages above stay here, but ARIA doesn't remember the earlier conversation.`,
        "conductor_moved",
      );
    }
    this.conductor = handle;
    this.conductorRuntime = runtime;
    if (runtime) this.db.setSetting("conductor.runtime", runtime);
    if (!handle.resumed) {
      this.db.markTranscriptBackfilled("conductor");
    }
    this.conductorPromptText = systemPrompt;
    this.conductorOpenedWith = opensWith;
    this.conductorSignIns = signIns;
    this.db.setSetting("conductor.sessionId", handle.sessionId);
    // The window hears which session this is: after a fresh one (the old one couldn't be resumed), the inspector reads
    // that one (what the engine held of the old one is read again too: it's another session).
    this.emit({ type: "conductor_transcript", sessionId: handle.sessionId, entries: [] });
    // Profiles or the policy changed while it opened: it opened with the tools from before.
    if (this.toolsVersion !== toolsVersion) await this.refreshConductorTools();
    if (this.stopped || this.conductor !== handle) return;
    // After a crash the runtime reports interrupted tool calls shortly after resuming (Phase 0: ~160 ms).
    if (handle.resumed) await sleep(this.options.resumeSettleMs ?? 600);
    if (this.stopped || this.conductor !== handle) return;
    // What actually runs: a different model the runtime reported while this attempt opened (the status was reset for
    // it, and the D15 warning is already shown), else the requested settings.
    const reported = this.status.model;
    const running: ConductorSettings =
      reported && reported !== model ? { model: reported, ...(this.status.reasoningEffort ? { reasoningEffort: this.status.reasoningEffort } : {}) } : settings;
    this.setStatus({ state: "ready", ...running });
  }

  // ── conductor events ────────────────────────────────────────────────────────────────────────────────────────

  private onRuntimeEvent(event: RuntimeEvent, sessionId: string): void {
    // Late events while shutting down (the store is closed by then) change nothing.
    if (this.stopped) return;
    switch (event.type) {
      case "transcript":
        for (const entry of event.entries) if (entry.kind === "user") this.messageReached(entry.text);
        this.inspector.onTranscript(event.entries, sessionId);
        break;
      case "usage":
        this.dailyBudget.recordDailyUsage(event.nanoAiu);
        break;
      case "turn_start":
        if (this.status.state !== "busy") this.setStatus({ ...this.status, state: "busy" });
        break;
      case "delta":
        this.emit({ type: "delta", itemId: event.messageId, text: event.text });
        break;
      case "message":
        // It answered (text or a tool call), so it can read this conversation.
        if (this.modelOnTrial && sessionId === this.conductor?.sessionId) this.modelOnTrial = undefined;
        if (event.text.trim()) {
          if (this.activeRoutineTurn) this.activeRoutineTurn.reply = event.text;
          const item: ChatItem = { kind: "chat", id: event.messageId, role: "assistant", content: event.text, createdAt: Date.now(), ...(event.model ? { model: event.model } : {}) };
          this.addToTimeline(item);
        }
        break;
      case "tool_start":
        this.activeTools.set(event.toolCallId, this.activityLabel(event.toolName));
        this.emit({ type: "activity", label: this.activeTools.get(event.toolCallId)! });
        this.conductorPermissions?.onToolStart(event.toolCallId, event.toolName, event.args);
        break;
      case "tool_output":
        this.conductorPermissions?.onToolOutput(event.toolCallId, event.chunk);
        break;
      case "tool_end":
        this.conductorPermissions?.onToolEnd(event.toolCallId, event.success, event.result, event.error);
        this.activeTools.delete(event.toolCallId);
        this.emit({ type: "activity", label: [...this.activeTools.values()].at(-1) ?? null });
        break;
      case "idle":
        this.activeTools.clear();
        this.emit({ type: "activity", label: null });
        this.activeRoutineTurn = undefined;
        // The runtime recorded a waiting message differently from how it was sent, so its turn wasn't recognized: it's next.
        if (this.waitingMessages.length > 0) this.answering = this.waitingMessages.shift()!;
        if (this.status.state === "busy") this.setStatus({ ...this.status, state: "ready" });
        break;
      case "error":
        if (this.leaveForFreshConversation(event.message, sessionId)) break;
        if (this.activeRoutineTurn) {
          this.activeRoutineTurn.error = event.message;
        }
        this.activeRoutineTurn = undefined;
        this.notice("error", `Something went wrong: ${event.message}`, "session_error");
        if (this.status.state === "busy") this.setStatus({ ...this.status, state: "ready" });
        break;
      case "model_change": {
        const wanted = this.pendingModel?.id ?? this.conductorSettings().model;
        if (this.pendingModel) this.pendingModel.reported = event.model;
        // D15: the runtime can switch models on its own (refusal fallback); show it, don't hide it.
        if (event.cause || (wanted && event.model !== wanted)) {
          this.notice("warning", `The runtime switched ARIA from ${event.previousModel ?? "its model"} to ${event.model}${event.cause ? ` (${event.cause.replace(/_/g, " ")})` : ""}. Pick a model in Customize › Models to switch back.`, event.cause ?? "model_mismatch");
        }
        this.setStatus({ ...this.status, model: event.model, ...(event.reasoningEffort ? { reasoningEffort: event.reasoningEffort } : {}) });
        break;
      }
      case "warning":
        if (event.warningType === "interrupted_tools") {
          this.notice("info", "ARIA was interrupted in the middle of an answer last time, so that answer may be incomplete.", "interrupted_tools");
        } else {
          this.notice("warning", event.message, event.warningType);
        }
        break;
    }
  }

  /**
   * The model you switched to failed its first answer in this conversation because its answer ended before it was
   * finished: ARIA leaves this conversation for a fresh one on the same model and sends your message again (your
   * messages stay in the chat). False when it's another failure, a routine's turn, or not the conversation in use.
   */
  private leaveForFreshConversation(error: string, sessionId: string): boolean {
    const trial = this.modelOnTrial;
    const sent = trial?.sent;
    if (!trial || !sent || this.activeRoutineTurn || sent.sessionId !== sessionId || this.conductor?.sessionId !== sessionId || !UNFINISHED_ANSWER.test(error)) return false;
    this.modelOnTrial = undefined;
    // Nothing more from the session being left (it may still report its turn's end); no message goes to it meanwhile.
    if (this.conductorGate) this.conductorGate.open = false;
    this.activeTools.clear();
    this.emit({ type: "activity", label: null });
    const name = this.models.find((m) => m.id === trial.model)?.name ?? trial.model;
    this.notice(
      "warning",
      `${name}'s answer ended before it was finished: it can't continue this conversation. ARIA continues in a fresh conversation on ${name} and sends your message again. Your messages above stay here, but ARIA doesn't remember the earlier conversation.`,
      "fresh_conversation",
    );
    this.setStatus({ state: "starting", detail: "Continuing in a fresh conversation" });
    void this.continueInFreshConversation(sessionId, sent);
    return true;
  }

  private async continueInFreshConversation(left: string, sent: SentPrompt): Promise<void> {
    try {
      await this.inConductorQueue(async () => {
        // ARIA stopped, or the runtime went (Reconnect opens the conversation then).
        if (this.stopped || this.conductor?.sessionId !== left) return;
        const old = this.dropConductor();
        // The fresh one has its own id, so the old one's detach can't close it: nothing to wait for.
        void old?.disconnect().catch(this.logFailure("Closing ARIA's previous conversation"));
        await this.openConductor({ fresh: true });
      });
    } catch (error) {
      if (!this.stopped) this.setStatus({ state: "error", detail: message(error) });
      return;
    }
    const conductor = this.conductor;
    if (this.stopped || !conductor || conductor.sessionId === left || this.status.state !== "ready") return;
    const digest = sent.digest ? `${FRESH_CONVERSATION_NOTE}\n\n${sent.digest}` : FRESH_CONVERSATION_NOTE;
    const again: SentPrompt = {
      prompt: withDigest(sent.text, digest),
      text: sent.text,
      digest,
      ...(sent.attachments?.length ? { attachments: sent.attachments } : {}),
    };
    this.inspector.promptSent(again);
    this.setStatus({ ...this.status, state: "busy" });
    try {
      await conductor.send(again.prompt, again.attachments);
    } catch (error) {
      this.inspector.promptNotSent(again);
      this.notice("error", `ARIA couldn't send your message again: ${message(error)}`, "send_failed");
      this.turnNotSent();
    }
  }

  /** Says more about the tool that's running than its name does, once it knows (which project a session starts in). */
  private nameActivity(label: string): void {
    const running = [...this.activeTools].findLast(([, shown]) => shown === this.activityLabel("start_task"));
    if (!running) return;
    this.activeTools.set(running[0], label);
    this.emit({ type: "activity", label });
  }

  private activityLabel(toolName: string): string {
    const builtin = builtinActivity(this.tracker.label)[toolName];
    if (builtin) return builtin;
    const server = this.catalog.servers.find((s) => toolName.startsWith(serverWirePrefix(s.name)));
    return server ? `Checking ${server.name}` : `Using ${toolName}`;
  }

  private addToTimeline(item: TimelineItem): void {
    this.db.upsertTimeline(item);
    recordTimelineActivity(item, {
      collector: () => this.collector,
      tracker: () => this.tracker,
      task: (taskId) => this.taskManager?.get(taskId),
      watch: (watchId) => this.watchers?.list().find((w) => w.id === watchId),
      projects: () => this.github.githubProjects(),
    });
    this.emit({ type: "timeline", item });
    if (item.kind === "chat" && item.role === "assistant") {
      const isTelegramTurn = this.db.lastUserChat()?.via === "telegram";
      if (isTelegramTurn || this.attention.isAway()) {
        void this.telegram.onAssistantReply(item.content).catch(this.logFailure("Telegram reply"));
      }
    }
  }

  private removeCardsForTask(taskId: string, ...cardTypes: CardItem["cardType"][]): void {
    if (!this.store || cardTypes.length === 0) return;
    const matching = this.db
      .listCards(...cardTypes)
      .filter((c) => "taskId" in c.payload && (c.payload as { taskId?: unknown }).taskId === taskId);
    for (const card of matching) {
      if (this.db.deleteTimelineItem(card.id)) {
        this.emit({ type: "timeline_removed", id: card.id });
      }
    }
  }

  private notice(level: NoticeItem["level"], text: string, cause?: string, taskId?: string): void {
    const now = Date.now();
    if (this.store) {
      const timeline = this.db.listTimeline(100);
      let lastUserIdx = -1;
      for (let i = timeline.length - 1; i >= 0; i--) {
        const it = timeline[i]!;
        if (it.kind === "chat" && it.role === "user") {
          lastUserIdx = i;
          break;
        }
      }
      const searchFrom = taskId ? 0 : Math.max(0, lastUserIdx + 1);
      for (let i = timeline.length - 1; i >= searchFrom; i--) {
        const existing = timeline[i]!;
        if (existing.kind !== "notice" || existing.taskId !== taskId) continue;
        const sameSessionRuntimeNotice =
          taskId !== undefined &&
          cause !== undefined &&
          existing.cause === cause &&
          existing.level === level &&
          (cause === "model_mismatch" ||
            cause === "refusal_fallback" ||
            cause === "model_switch_failed" ||
            cause === "agent_switch_failed" ||
            cause === "mode_switch_failed" ||
            cause === "cloud_cancel_failed");
        const sameMessage = existing.level === level && existing.cause === cause && existing.message === text;
        if (sameSessionRuntimeNotice || sameMessage) {
          const updated: NoticeItem = {
            ...existing,
            level,
            message: text,
            ...(cause ? { cause } : {}),
            ...(taskId ? { taskId } : {}),
            updatedAt: now,
            count: (existing.count ?? 1) + 1,
          };
          this.addToTimeline(updated);
          return;
        }
      }
    }
    this.addToTimeline({
      kind: "notice",
      id: randomUUID(),
      level,
      message: text,
      ...(cause ? { cause } : {}),
      ...(taskId ? { taskId } : {}),
      createdAt: now,
    });
  }

  // ── chat ────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Your message in the chat. `@slug text` goes straight to that task (PLAN.md §4.5); anything else goes to ARIA, with
   * what happened since your last message and what tasks wait for in front of it (the digest, §4.3).
   */
  async sendMessage(text: string, options?: { via?: "telegram"; device?: string; attachments?: AttachmentItem[] }): Promise<void> {
    const from = { ...(options?.via ? { via: options.via } : {}), ...(options?.device ? { device: options.device } : {}) };
    const cleanAttachments = this.sanitizeAttachments(options?.attachments);
    if (!text.trim() && cleanAttachments.length === 0) {
      throw new Error("Write a message or attach a file first.");
    }
    const mention = cleanAttachments.length > 0
      ? /^@([\w.-]+)(?:\s+([\s\S]*))?$/.exec(text.trim())
      : /^@([\w.-]+)\s+([\s\S]*\S[\s\S]*)$/.exec(text.trim());
    const targets = mention && this.store ? this.tasks.bySlug(mention[1]!) : [];
    if (targets.length > 1) {
      throw new Error(`More than one task goes by @${mention![1]}: ${targets.map((t) => `"${t.title}" (${t.repoName})`).join(", ")}. Pick one in the @ list, or use Reply on its card.`);
    }
    if (mention && targets[0]) {
      await this.reply({
        taskId: targets[0].id,
        text: (mention[2] ?? "").trim(),
        ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
        ...from,
      });
      return;
    }

    let conductorText = text;
    if (text.trim().startsWith("/") && cleanAttachments.length === 0 && this.store) {
      const slash = await executeSlashCommand(text, this.slashDeps());
      if (slash.handled) {
        const now = Date.now();
        this.addToTimeline({ kind: "chat", id: randomUUID(), role: "user", content: text.trim(), createdAt: now, ...from });
        this.addToTimeline({ kind: "chat", id: randomUUID(), role: "assistant", content: slash.reply, model: "slash", createdAt: now });
        if (slash.digestLine) this.digest.add(slash.digestLine);
        return;
      }
      if (slash.rewritePrompt) {
        conductorText = slash.rewritePrompt;
      }
    }

    if (!this.conductor || !this.conductorUsable()) throw new Error("ARIA isn't ready yet.");
    if (this.inAutomatedTurn) {
      throw new Error("ARIA is finishing a scheduled routine right now. Send your message again in a moment.");
    }
    for (const granted of grantablePaths(cleanAttachments.map((a) => a.path), [this.options.dataDir])) {
      this.conductorAttachedPaths.add(granted);
    }
    this.lastUserMessage = conductorText;
    await this.ensureCurrentPrompt();
    const conductor = this.conductor;
    // Reopening for a new prompt can fail, or ARIA can stop or enter a routine turn meanwhile.
    if (!conductor || !this.conductorUsable() || this.inAutomatedTurn) throw new Error("ARIA isn't ready yet.");
    this.lastConductorUserMessage = conductorText;
    this.lastConductorAttachedPaths = new Set(
      grantablePaths(cleanAttachments.map((a) => a.path), [this.options.dataDir]).map((p) => this.normalizeAttachmentKey(p)),
    );
    // A `/command` isn't read for projects, as the window doesn't show any in it.
    const profiles = this.profiles.list();
    // A `!quick` isn't a word about a project of that name.
    const about = text.trim().startsWith("/") && cleanAttachments.length === 0 ? { only: [] } : messageProjects(withoutProfileReferences(conductorText, profiles), this.db.listRepos());
    const blocks = [about.note, profileNote(text, profiles)].filter(Boolean).join("\n");
    const digest = this.nextDigest(blocks);
    const baseText = conductorText.trim() ? conductorText : EMPTY_ATTACHMENT_PROMPT;
    const wireText = cleanAttachments.length > 0
      ? `${baseText}\n\n<attached_files>\n${cleanAttachments.map((a) => `- ${a.name}: ${a.path}`).join("\n")}\n</attached_files>`
      : baseText;
    const prompt = withDigest(wireText, digest.text);
    const runtimeAttachments = toRuntimeAttachments(cleanAttachments);
    const messageId = randomUUID();
    this.addToTimeline({
      kind: "chat",
      id: messageId,
      role: "user",
      content: text,
      createdAt: Date.now(),
      ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
      ...(digest.text ? { digest: digest.text } : {}),
      ...from,
    });
    const sent: SentPrompt = {
      prompt,
      text: conductorText,
      ...(digest.text ? { digest: digest.text } : {}),
      ...(runtimeAttachments.length ? { attachments: runtimeAttachments } : {}),
    };
    this.inspector.promptSent(sent);
    // Before it's sent: the session can report its answer before send returns.
    if (this.modelOnTrial) this.modelOnTrial.sent = { ...sent, sessionId: conductor.sessionId };
    this.messageSent({ id: messageId, prompt, only: about.only, text });
    this.setStatus({ ...this.status, state: "busy" });
    try {
      await conductor.send(prompt, runtimeAttachments.length ? runtimeAttachments : undefined);
      this.digestSent(digest);
    } catch (error) {
      // It never reached the session, so no entry will match it (a retry is a message of its own).
      this.inspector.promptNotSent(sent);
      this.waitingMessages = this.waitingMessages.filter((m) => m.id !== messageId);
      if (this.modelOnTrial?.sent?.prompt === prompt) delete this.modelOnTrial.sent;
      this.notice("error", `ARIA couldn't send that: ${message(error)}`, "send_failed");
      this.turnNotSent();
      // If the runtime is gone, that shows now instead of at the next check.
      if (this.runtimeWatch) this.watchRuntime(0);
    }
  }

  /**
   * The digest for the Conductor's next message: the note of a fresh conversation (`freshNote`) first, while one is due, and
   * the projects your message names (`projects`) last, next to your words.
   */
  private nextDigest(projects?: string): ReturnType<Digest["build"]> & { note?: string } {
    const digest = this.digest.build();
    const note = this.freshNote;
    const body = [digest.text, projects].filter(Boolean).join("\n");
    const text = [note, body].filter(Boolean).join("\n\n");
    return { ...digest, ...(text ? { text } : {}), ...(note ? { note } : {}) };
  }

  /** A message carried this digest: its lines are told, and its note too (a send that failed keeps both for the next one). */
  private digestSent(digest: ReturnType<Digest["build"]> & { note?: string }): void {
    this.digest.drain(digest.upTo);
    if (digest.note !== undefined && this.freshNote === digest.note) this.freshNote = undefined;
  }

  /** A prompt didn't reach the session, so no turn is coming. If the runtime went meanwhile, the status stays as it says. */
  private turnNotSent(): void {
    if (this.status.state === "busy") this.setStatus({ ...this.status, state: "ready" });
  }

  private slashDeps(): SlashCommandDeps {
    return {
      command: this.options.command,
      tracker: () => this.tracker,
      status: () => this.status,
      attention: () => this.attentionSettings(),
      setFocusMode: (focusMode) => this.setAttention({ focusMode }),
      tasks: () => this.tasks.list(),
      pendingItems: () => this.tasks.pendingItems(),
      cancelTask: async (taskId) => {
        const task = this.tasks.get(taskId);
        await this.tasks.cancel(taskId);
        if (task) this.digest.add(`You stopped "${task.title}" (${task.repoName}).`);
      },
      continueBudget: (ref, addCredits) => {
        const shortItem = this.tasks.byShortId(ref);
        let task: Task;
        if (shortItem) {
          if (shortItem.kind !== "budget") {
            throw new Error(`${ref} isn't a budget pause (it's a ${shortItem.kind}).`);
          }
          task = shortItem.task;
        } else {
          const slugMatch = /^@?([\w.-]+)$/.exec(ref.trim());
          const bySlug = slugMatch ? this.tasks.bySlug(slugMatch[1]!) : [];
          if (bySlug.length === 1) task = bySlug[0]!;
          else if (bySlug.length > 1) {
            throw new Error(`More than one task goes by @${slugMatch![1]}: ${bySlug.map((t) => `"${t.title}" (${t.repoName})`).join(", ")}.`);
          } else {
            task = this.tasks.find(ref);
          }
        }
        this.continueBudget(task.id, addCredits);
        return this.tasks.get(task.id)!;
      },
      watches: () => (this.watchers ? this.watchers.list() : []),
      github: () => this.watchers?.githubState() ?? { status: "off", inbox: false },
      unwatch: (ref) => {
        const found = this.watch.find(ref);
        if (!found) throw new Error(`There's no watch matching "${ref}".`);
        const ended = this.watch.end(found.id, "you");
        this.digest.addGitHub(`${found.id}:watch`, `[watch] You stopped watching ${ended.kind === "inbox" ? `the GitHub inbox${ended.account ? ` of @${ended.account}` : ""}` : digestText(ended.title, 80)}${ended.repoName ? ` on ${ended.repoName}` : ""} (${ended.shortId}).`);
        return ended;
      },
      reminders: () => (this.scheduler ? this.scheduler.listReminders() : []),
      todayTime: () => (this.timekeeper ? this.timekeeper.todaySummary() : undefined),
      dailyBudget: () => this.dailyBudgetState(),
      setDailyBudget: (credits) => this.setBudgetSettings({ dailyBudgetCredits: credits }),
      agents: () => this.catalog.agents ?? [],
      setTaskAgent: async (ref, agent) => {
        const slugMatch = /^@?([\w.-]+)$/.exec(ref.trim());
        const bySlug = slugMatch ? this.tasks.bySlug(slugMatch[1]!) : [];
        let target: Task;
        if (bySlug.length === 1) target = bySlug[0]!;
        else if (bySlug.length > 1) {
          throw new Error(`More than one task goes by @${slugMatch![1]}: ${bySlug.map((t) => `"${t.title}" (${t.repoName})`).join(", ")}.`);
        } else {
          target = this.tasks.find(ref);
        }
        return this.tasks.setAgent(target.id, agent);
      },
      skills: () => {
        const disabledSet = new Set(this.mcpConfigStore?.getState().disabledSkills ?? []);
        return (this.catalog.skills ?? []).map((s) => ({
          ...s,
          enabled: s.enabled !== false && !disabledSet.has(s.name),
        }));
      },
      runDoctor: () => this.runDoctor(),
      trackerCommand: (arg) => this.trackerCommand(arg),
      releases: () => this.releases(),
      appVersion: () => this.appVersion(),
    };
  }

  /** ARIA's system prompt from the template in use (Customize › Prompts) and your saved memories (Phase 6A, D23). */
  private conductorSystemPrompt(): string {
    const visibleIds = new Set(this.db.listRepos().filter((r) => !r.hidden).map((r) => r.id));
    const memory = conductorMemoryBlock(conductorNotes(this.db.listMemories(), visibleIds).shown);
    return conductorPrompt({ projectRoots: this.projectRoots, memory, server: this.options.host === "service" }, this.prompts.active("conductor"));
  }

  private conductorUsable(): boolean {
    return this.status.state !== "starting" && this.status.state !== "error";
  }

  /**
   * After you edit ARIA's system prompt, the conversation is reopened with it before your next message (resuming a
   * session applies a changed system message: spike 11). Only between turns: reopening would end a turn in progress.
   */
  private async ensureCurrentPrompt(): Promise<void> {
    // Its prompt changed, the tools you let it use (Customize › Integrations), or you signed in to one of its servers:
    // the session gets them when it opens.
    const outdated = () =>
      this.conductor !== undefined &&
      this.status.state === "ready" &&
      (this.conductorPromptText !== this.conductorSystemPrompt() ||
        this.conductorOpenedWith !== this.integrations.ariaOpensWith() ||
        this.conductorSignIns !== this.integrations.signInsConnected ||
        // ARIA Preview's switch moved it to the other runtime: it opens there, in a fresh conversation (openConductor).
        this.conductorRuntime !== this.options.runtime.nameFor?.("conductor"));
    if (!outdated()) return;
    await this.inConductorQueue(async () => {
      if (!outdated()) return;
      const old = this.conductor!;
      this.conductor = undefined;
      // The same session is resumed, so only once the old one has let go of it: a detach still on its way would close
      // the reopened conversation. One that takes too long reopens it when it's done (ARIA says it's reopening).
      const closing = old.disconnect().catch(this.logFailure("Closing ARIA's old session"));
      const closed = await within(this.options.shutdownWaitMs ?? DISCONNECT_WAIT_MS, () => closing);
      if (this.stopped) return;
      if (!closed) {
        // Every way of opening it waits for this (openConductor refuses until then).
        this.conductorClosing = closing;
        this.setStatus({ state: "starting", detail: "Reopening the conversation with your new settings" });
        void closing.then(() =>
          this.inConductorQueue(async () => {
            if (this.conductorClosing === closing) this.conductorClosing = undefined;
            if (this.stopped || this.conductor) return;
            await this.openConductor().catch((error: unknown) => {
              if (!this.stopped) this.setStatus({ state: "error", detail: message(error) });
            });
          }),
        );
        throw new Error("ARIA is still closing its conversation to reopen it with your new settings. Send it again in a moment.");
      }
      try {
        await this.openConductor();
      } catch (error) {
        if (!this.stopped) this.setStatus({ state: "error", detail: message(error) });
        throw error;
      }
    });
  }

  /**
   * Your message straight to a task, without ARIA (reply-to or @mention, PLAN.md §4.5): it answers the question the
   * task waits on, or else it's a message to the task. Approvals and rejections only happen with the card's buttons.
   * The chat shows it with where it went, and ARIA hears about it in its next digest.
   */
  async reply(input: {
    taskId: string;
    item?: { kind: "question" | "permission" | "plan"; id: string } | undefined;
    text: string;
    attachments?: AttachmentItem[] | undefined;
    via?: "telegram" | undefined;
    device?: string | undefined;
  }): Promise<void> {
    const task = this.tasks.get(input.taskId);
    if (!task) throw new Error("That task doesn't exist anymore.");
    const cleanAttachments = this.sanitizeAttachments(input.attachments);
    const text = input.text.trim();
    if (!text && cleanAttachments.length === 0) throw new Error("Write something first.");
    if (input.item && input.item.kind !== "question") throw new Error("Use the card's buttons for that: a reply can't approve or reject.");
    const question = task.question;
    if (input.item && question?.id !== input.item.id) throw new Error("That question was already answered, or the task stopped waiting for it.");
    // Your newest message, wherever it went, is what ARIA's approvals are checked against.
    this.lastUserMessage = text;
    const suffix = formatAttachmentDigestSuffix(cleanAttachments);
    let routed: { action: RouteAction; shortId?: string; note?: string; noteTone?: "warning"; choice?: boolean };
    if (question) {
      // A choice in other letter case is that choice (only when no files are attached alongside it).
      const choice = cleanAttachments.length === 0 ? question.choices?.find((c) => c.trim().toLowerCase() === text.toLowerCase()) : undefined;
      await this.tasks.answer(task.id, question.id, choice ?? text, choice === undefined, "you", cleanAttachments);
      if (choice === undefined && text) this.rememberYours(task.id, { kind: "answer", text, questionId: question.id });
      routed = { action: "answer", shortId: question.shortId, ...(choice !== undefined ? { choice: true } : {}) };
      this.digest.add(`You answered ${question.shortId} from "${task.title}" directly: ${quote(choice ?? (text || "attached files"))}${suffix}`);
    } else {
      const outcome = await this.tasks.message(task.id, text, false, undefined, this.yourPaths(text), cleanAttachments);
      if (text) this.rememberYours(task.id, { kind: "message", text });
      // A "yes" to a task that waits for a decision is only a message: say so, next to it.
      const undecided = [task.plan?.shortId, ...(task.permissions ?? []).map((p) => p.shortId)].filter((id): id is string => Boolean(id));
      const note = undecided.length
        ? `This doesn't decide ${undecided.join(" or ")}: use the buttons on ${undecided.length === 1 ? "its card" : "their cards"}.`
        : MESSAGE_ROUTE_NOTES[outcome];
      routed = { action: "message", ...(note ? { note } : {}), ...(undecided.length ? { noteTone: "warning" as const } : {}) };
      this.digest.add(`You told "${task.title}" directly: ${quote(text || "attached files")}${suffix}`);
    }
    this.addToTimeline({
      kind: "chat",
      id: randomUUID(),
      role: "user",
      content: text,
      createdAt: Date.now(),
      ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
      routedTo: { taskId: task.id, title: task.title, ...routed },
      ...(input.via ? { via: input.via } : {}),
      ...(input.device ? { device: input.device } : {}),
    });
    if (input.via === "telegram") {
      const confirmText =
        routed.action === "answer"
          ? `↩ Answered ${routed.shortId ?? "question"} on "${task.title}".`
          : `↩ Sent to "${task.title}"${routed.note ? ` (${routed.note})` : ""}.`;
      void this.telegram.onAssistantReply(confirmText);
    }
  }

  /** A server has nobody next to it, and outside the sandbox a task could open ARIA's control socket: there it's the sandbox or nothing. */
  private needsSandbox(): boolean {
    return this.options.host === "service";
  }

  /** A service: the time zone you live in, for everything ARIA does by the clock, and for your tasks. `null`: the machine's own. */
  setTimeZone(name: string | null): void {
    if (this.options.host !== "service") throw new Error("ARIA uses this PC's own time zone.");
    if (name !== null && !isTimeZone(name)) throw new Error(`"${name}" isn't a time zone. One looks like Europe/Brussels.`);
    this.db.setSetting("timeZone", name);
    this.useTimeZone();
    this.scheduler?.timeZoneChanged();
    this.emit({ type: "routines", routines: this.scheduler?.listRoutines() ?? [] });
  }

  private useTimeZone(): void {
    const chosen = this.db.getSetting<string | null>("timeZone") ?? undefined;
    liveIn(chosen);
    if (this.taskEnvironment) this.taskEnvironment = { ...this.taskEnvironment, TZ: timeZoneNow() };
    this.setPc({ timeZone: { name: timeZoneNow(), chosen: chosen !== undefined } });
  }

  /** What only the PC itself knows (its keyring, its tray), from the desktop app. */
  setPc(patch: Partial<PcState>): void {
    this.pc = { ...this.pc, ...patch };
    this.emit({ type: "pc", pc: this.pc });
  }

  /** The keys and tokens can be read now, though they couldn't when ARIA started (a keyring you unlocked): what needs one starts. */
  keysReadable(): void {
    if (!this.store || this.stopped) return;
    this.telegram.sync();
    this.trackerWatcher?.wake();
    this.outlookWatcher?.wake();
    this.integrations.emitIntegrations();
    this.emitNativeRuntime();
    void this.listModelsAgain("Listing the models once the keys could be read");
  }

  getState(): AppState {
    const trackerInfo = windowTrackerInfo(this.tracker);
    return {
      status: this.status,
      pc: this.pc,
      ...(trackerInfo ? { tracker: trackerInfo } : {}),
      timeline: this.store ? this.db.listTimeline() : [],
      projects: this.store ? this.db.listRepos() : [],
      projectRoots: this.projectRoots,
      models: this.listModels(),
      conductor: this.store ? this.conductorSettings() : {},
      ui: this.store ? (this.db.getSetting<UiState>("ui") ?? DEFAULT_UI) : DEFAULT_UI,
      tasks: this.store ? this.tasks.list() : [],
      profiles: this.store ? this.profiles.list() : [],
      profilePolicy: this.store ? this.profiles.policy() : "me",
      ...(this.store && this.profiles.ciFixId() ? { ciFixProfileId: this.profiles.ciFixId()! } : {}),
      policy: this.store ? this.policySettings() : { rules: [], sandbox: { ...this.sandboxSupport, enabled: true, allowedHosts: [], allowedPaths: [] } },
      conductorGrants: this.store && this.conductorPermissions ? this.conductorPermissions.grants() : [],
      attention: this.attentionSettings(),
      memory: this.store ? this.memoryState() : { memories: [], templateUsesMemory: true, leftOut: [] },
      integrations: this.integrationsState(),
      watches: this.store && this.watchers ? this.watchers.list() : [],
      github: this.watchers?.githubState() ?? { status: "off", inbox: false },
      timeRules: this.store ? this.db.listTimeRules(this.tracker.id) : [],
      timekeeper: this.store ? this.timekeeperSettings() : DEFAULT_TIMEKEEPER_SETTINGS,
      ...(this.store && this.timekeeper ? { todayTime: this.timekeeper.todaySummary() } : {}),
      utility: this.store ? this.utilitySettings() : { enabled: false },
      ...(this.store ? { proactive: this.proactive.state() } : {}),
      routines: this.store && this.scheduler ? this.scheduler.listRoutines() : [],
      reminders: this.store && this.scheduler ? this.scheduler.listReminders() : [],
      telegram: this.telegram.getStatus(),
      ...(this.store ? { budget: this.dailyBudgetState() } : {}),
      appVersion: this.appVersion(),
      onboarding: this.onboardingState(),
      releases: [...this.releases()],
      ...(this.updates.availableUpdate() ? { availableUpdate: this.updates.availableUpdate() } : {}),
      updateStatus: this.updates.updateStatus(),
      canInstallUpdates: this.updates.canInstall,
      appEdition: this.appEdition(),
      ...(this.store ? { nativeRuntime: this.nativeRuntimeState() } : {}),
      ...(this.latestDoctorReport ? { doctor: this.latestDoctorReport } : {}),
    };
  }

  // ── GitHub watches (PLAN.md §4.6) ───────────────────────────────────────────────────────────────────────────
  // The work is in github/github.ts; the rest of the engine (stopping, the tools, the tests) reaches it through these.

  private get githubAccess(): GitHubAccess | undefined {
    return this.github.githubAccess;
  }

  private get watchers(): Watchers | undefined {
    return this.github.watchers;
  }

  private get trackerWatcher(): TrackerWatcher | undefined {
    return this.github.trackerWatcher;
  }

  private get outlookWatcher(): OutlookWatcher | undefined {
    return this.github.outlookWatcher;
  }

  private get myWorkList(): MyWork | undefined {
    return this.github.myWorkList;
  }

  private get prs(): PullRequests | undefined {
    return this.github.prs;
  }

  private get fixes(): CiFixes | undefined {
    return this.github.fixes;
  }

  private get dispatches(): WorkflowDispatches | undefined {
    return this.github.dispatches;
  }

  private get watch(): Watchers {
    return this.github.watch;
  }

  confirmWorkflowDispatch(input: { cardId: string; revision: number; ref?: string; inputs?: Record<string, string> }): Promise<void> {
    return this.github.confirmWorkflowDispatch(input);
  }

  setWorkflowDispatchAccount(input: {
    cardId: string;
    revision: number;
    account: string;
    rememberProject?: boolean;
    ref?: string;
    inputs?: Record<string, string>;
  }): Promise<void> {
    return this.github.setWorkflowDispatchAccount(input);
  }

  dismissWorkflowDispatch(cardId: string): void {
    this.github.dismissWorkflowDispatch(cardId);
  }

  unwatch(watchId: number): void {
    this.github.unwatch(watchId);
  }

  retryGitHub(): Promise<GitHubState> {
    return this.github.retryGitHub();
  }

  /**
   * gh's token for GitHub's own MCP server, which ARIA's own runtime reaches itself (runtime/native/mcp.ts): the
   * account gh has active, on github.com only (none in a test run). The runtime sends it only to that server's address.
   */
  githubMcpToken(): Promise<string | undefined> {
    return this.githubAccess?.mcpToken() ?? Promise.resolve(undefined);
  }

  retryInbox(): void {
    this.github.retryInbox();
  }

  setInboxWatch(on: boolean): Promise<GitHubState> {
    return this.github.setInboxWatch(on);
  }

  useGitHubAccount(cardId: string): void {
    this.github.useGitHubAccount(cardId);
  }

  switchGitHubAccount(cardId: string): Promise<void> {
    return this.github.switchGitHubAccount(cardId);
  }

  watchDefaultBranch(repoId: number): Promise<Watch> {
    return this.github.watchDefaultBranch(repoId);
  }

  myWork(refresh: boolean): Promise<MyWorkState> {
    return this.github.myWork(refresh);
  }

  watchPullRequest(key: string): Promise<Watch> {
    return this.github.watchPullRequest(key);
  }

  /** The PC woke up or was unlocked (from the shell): the watchers and scheduler look at what's due at once. */
  systemResumed(): void {
    if (this.stopped) return;
    this.watchers?.wake();
    this.updates.wake();
    this.trackerWatcher?.wake();
    this.outlookWatcher?.wake();
    this.scheduler?.wake();
  }

  // ── attention (PLAN.md §4.5, §5.5, D25) ─────────────────────────────────────────────────────────────────────

  /**
   * From the shell: whether you're there (the window in front and focused, the screen unlocked, the PC awake, not
   * idle). `since`: when that changed, if earlier than now (you went idle a while ago). `locked`: away because the
   * screen is locked (toasts wait for the unlock). Fine before start().
   */
  setPresence(present: boolean, since?: number, locked = false): void {
    if (this.stopped) return;
    this.attention.setPresence(present, since, locked);
  }

  private opened!: () => void;
  private readonly opening = new Promise<void>((resolve) => (this.opened = resolve));

  /**
   * Once there's something to show: the chat, your tasks, the tracker. On Linux the app's window is there before that, since the keyring and
   * your shell's PATH come first. What it's told of ARIA too early, it would go on showing.
   */
  whenOpen(): Promise<void> {
    return this.opening;
  }

  /** Whether the database is open, so what's read from it is what you've set rather than the defaults. */
  isOpen(): boolean {
    return this.store !== undefined;
  }

  attentionSettings(): AttentionSettings {
    const stored = this.store ? this.db.getSetting<Partial<AttentionSettings>>("attention.settings") : undefined;
    const {
      hasVoiceCloudApiKey: _ignoreVoice,
      hasNtfyToken: _ignoreNtfy,
      hasPushoverCredentials: _ignorePushover,
      hasTelegramBotToken: _ignoreTelegram,
      ...rest
    } = stored ?? {};
    return {
      ...DEFAULT_ATTENTION,
      ...rest,
      hasVoiceCloudApiKey: this.voice.hasCloudApiKey(),
      hasNtfyToken: this.phone.hasNtfyToken(),
      hasPushoverCredentials: this.phone.hasPushoverCredentials(),
      hasTelegramBotToken: this.telegram.hasBotToken(),
    };
  }

  setAttention(patch: Partial<AttentionSettings>): AttentionSettings {
    const cleanPatch = { ...patch };
    delete cleanPatch.hasVoiceCloudApiKey;
    delete cleanPatch.hasNtfyToken;
    delete cleanPatch.hasPushoverCredentials;
    delete cleanPatch.hasTelegramBotToken;
    if (cleanPatch.voiceCloudEndpoint !== undefined) {
      const trimmed = cleanPatch.voiceCloudEndpoint.trim();
      cleanPatch.voiceCloudEndpoint = trimmed ? normalizeVoiceCloudEndpoint(trimmed) : "";
    }
    if (cleanPatch.ntfyServerUrl !== undefined) {
      const trimmed = cleanPatch.ntfyServerUrl.trim();
      cleanPatch.ntfyServerUrl = trimmed ? normalizeNtfyServerUrl(trimmed) : DEFAULT_ATTENTION.ntfyServerUrl ?? "https://ntfy.sh";
    }
    if (cleanPatch.nativeRuntimeKinds !== undefined) {
      const chosen = new Set(cleanPatch.nativeRuntimeKinds);
      cleanPatch.nativeRuntimeKinds = NATIVE_RUNTIME_KINDS.filter((kind) => chosen.has(kind));
    }
    const {
      hasVoiceCloudApiKey: _ignoreVoice,
      hasNtfyToken: _ignoreNtfy,
      hasPushoverCredentials: _ignorePushover,
      hasTelegramBotToken: _ignoreTelegram,
      ...current
    } = this.attentionSettings();
    const toStore = { ...current, ...cleanPatch };
    this.db.setSetting("attention.settings", toStore);
    const settings = this.attentionSettings();
    this.emit({ type: "attention", settings });
    if (cleanPatch.autoUpdateCheck !== undefined) this.updates.autoCheckChanged();
    if (cleanPatch.nativeRuntimeKinds !== undefined && this.nativeSettingApplies()) {
      // New sessions of a kind it moved start on the other runtime now; running ones stay where they are (D92, D96).
      this.applyNativeRuntime();
      this.emit({ type: "models", models: this.listModels() });
      this.emit({ type: "timekeeper", timekeeper: this.timekeeperSettings() });
      this.emit({ type: "utility", utility: this.utilitySettings() });
      this.emitNativeRuntime();
      // The Conductor moves between turns, in a fresh conversation: now when it's ready, else before your next message.
      if (this.conductor && this.conductorRuntime !== this.options.runtime.nameFor?.("conductor")) {
        this.emit({ type: "settings", conductor: this.conductorSettings() });
        void this.ensureCurrentPrompt().catch(this.logFailure("Moving ARIA to the other runtime"));
      }
    }
    if (this.runtimeReady && !this.stopped) {
      this.telegram.sync();
    }
    if (!this.stopped) {
      this.outlookWatcher?.wake();
      if (cleanPatch.outlookTriageMode !== undefined) this.proactive.aiChanged();
    }
    return settings;
  }

  /** Reads or writes an encrypted setting blob (used by the desktop main process for `safeStorage` ciphertext). */
  getEncryptedSetting(key: string): string | undefined {
    if (!this.store) return undefined;
    const val = this.db.getSetting<{ ciphertext?: string }>(`encrypted.${key}`);
    return typeof val?.ciphertext === "string" && val.ciphertext.length > 0 ? val.ciphertext : undefined;
  }

  setEncryptedSetting(key: string, ciphertext: string | null): void {
    const storageKey = `encrypted.${key}`;
    if (ciphertext && ciphertext.length > 0) {
      this.db.setSetting(storageKey, { ciphertext });
    } else {
      this.db.setSetting(storageKey, {});
    }
  }

  /** What the access from other devices keeps (lan/lan.ts, D109): the switch, the devices and the PIN's hash. */
  lanSettings(): LanSettings {
    return {
      read: () => (this.store ? this.db.getSetting<LanStored>("lan") : undefined) ?? { enabled: false, devices: [] },
      write: (next) => this.db.setSetting("lan", next),
    };
  }

  setVoiceCloudApiKey(apiKey: string | null): AttentionSettings {
    this.voice.setCloudApiKey(apiKey);
    const settings = this.attentionSettings();
    this.emit({ type: "attention", settings });
    return settings;
  }

  setPhonePushSecrets(input: z.infer<typeof SetPhonePushSecretsInput>): AttentionSettings {
    this.phone.setSecrets(input);
    const settings = this.attentionSettings();
    this.emit({ type: "attention", settings });
    return settings;
  }

  testPhonePush(): Promise<{ ok: boolean; error?: string }> {
    return this.phone.test();
  }

  setTelegramBotToken(botToken: string | null): AttentionSettings {
    this.telegram.setBotToken(botToken);
    const settings = this.attentionSettings();
    this.emit({ type: "attention", settings });
    return settings;
  }

  testTelegramRelay(): Promise<{ ok: boolean; botUsername?: string; error?: string }> {
    return this.telegram.test();
  }

  telegramStatus(): TelegramRelayStatus {
    return this.telegram.getStatus();
  }

  transcribeAudio(input: { audioBase64: string; mimeType?: string }): Promise<{ text: string }> {
    return this.voice.transcribeAudio(input);
  }

  synthesizeSpeech(input: { text: string }): Promise<{ audioBase64: string; mimeType: string }> {
    return this.voice.synthesizeSpeech(input);
  }

  // ── the inspector (PLAN.md §5.3) ────────────────────────────────────────────────────────────────────────────

  /**
   * The last `turns` of your messages and what followed each. `reload` reads the session again (the inspector opens);
   * otherwise what's held is used ("Show more"). While the conversation reopens (a new prompt), what's held is kept.
   */
  conductorTranscript(input: { turns?: number | undefined; reload?: boolean | undefined } = {}, viewer?: string): Promise<ConductorTranscript> {
    return this.inspector.conductorTranscript(this.conductor, input, viewer);
  }

  /** The inspector closed, in the window or on a device (`viewer`): once nobody has it open, nothing is held anymore. */
  releaseConductorTranscript(viewer?: string): void {
    this.inspector.release(viewer);
  }

  private log(text: string): void {
    const cleaned = redactText(text);
    this.fileLogger?.warn("engine", cleaned);
    if (this.options.log) {
      this.options.log(cleaned);
    } else if (!this.fileLogger) {
      console.warn(cleaned);
    }
  }

  /** For a step whose failure mustn't stop what called it: it's logged, so it can be traced afterwards. */
  private logFailure(step: string): (error: unknown) => void {
    return (error) => this.log(`${step} failed: ${message(error)}`);
  }

  /** Returns a subsystem-scoped diagnostic logger (Phase 9). */
  logger(subsystem = "aria"): Logger | undefined {
    return this.fileLogger?.child(subsystem);
  }

  budgetSettings(): BudgetSettings {
    return this.dailyBudget.budgetSettings();
  }

  /**
   * The skills ARIA's own runtime offers the Conductor (docs/standalone-harness-plan.md, Phase 3): the ones in
   * Customize › Plugins & skills that you haven't turned off and that are on disk (a path to read their SKILL.md from).
   */
  private conductorSkills(): SkillRef[] {
    const disabled = new Set(this.mcpConfigStore?.getState().disabledSkills ?? []);
    return (this.catalog.skills ?? []).flatMap((skill) =>
      skill.enabled !== false && !disabled.has(skill.name) && skill.path ? [{ name: skill.name, description: skill.description, path: skill.path }] : [],
    );
  }

  /**
   * ARIA's conversation summarized to make room, on ARIA's own runtime (docs/standalone-harness-plan.md, Phase 3): by the
   * Utility model, when Utility summaries are on, in a helper session. Undefined otherwise, or when it fails: the runtime
   * then summarizes with the conversation's own model.
   */
  private async summarizeConversation(conversation: string, signal: AbortSignal): Promise<string | undefined> {
    const utility = this.utilitySettings();
    if (!utility.enabled || !utility.model || !this.options.runtime.runUtilitySummary) return undefined;
    const sessionId = this.helperSessions.helperId();
    try {
      const result = await this.runUtilitySummary({
        sessionId,
        model: utility.model,
        ...(utility.reasoningEffort ? { reasoningEffort: utility.reasoningEffort } : {}),
        systemPrompt: CONTEXT_SUMMARY_PROMPT,
        prompt: conversation,
        disabledMcpServers: this.catalog.servers.map((s) => s.name),
        timeoutMs: CONVERSATION_SUMMARY_TIMEOUT_MS,
        signal,
      });
      return result.ok ? result.text : undefined;
    } finally {
      this.helperSessions.helperDone(sessionId);
    }
  }

  /** A Utility summary (the morning brief, the triage notes), its cost counted in the daily budget whichever runtime runs it. */
  private runUtilitySummary(request: UtilitySummaryRequest): Promise<UtilitySummaryResult> {
    return this.options.runtime.runUtilitySummary!({
      ...request,
      onUsage: (nanoAiu) => {
        request.onUsage?.(nanoAiu);
        this.dailyBudget.recordDailyUsage(nanoAiu);
      },
    });
  }

  dailyBudgetState(): DailyBudgetState {
    return this.dailyBudget.dailyBudgetState();
  }

  setBudgetSettings(patch: { dailyBudgetCredits?: number | null; budgetWarningPercent?: number }): DailyBudgetState {
    return this.dailyBudget.setBudgetSettings(patch);
  }

  // ── Customize › Data (D1) ───────────────────────────────────────────────────────────────────────────────────

  private get retentionRunner(): TranscriptRetentionRunner {
    if (!this.retention) throw new Error("ARIA engine isn't started");
    return this.retention;
  }

  dataState(): DataState {
    const undoImport = this.transfer.undoable();
    return { ...this.retentionRunner.state(), ...(undoImport ? { undoImport } : {}) };
  }

  setTranscriptRetention(patch: { enabled?: boolean | undefined; keepDays?: number | undefined }): DataState {
    this.retentionRunner.setSettings(patch);
    return this.dataState();
  }

  /** "Clean up now": with the days set, also when the daily clean-up is off. */
  async cleanUpTranscripts(): Promise<DataState> {
    await this.retentionRunner.cleanUp();
    return this.dataState();
  }

  // ── models ──────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * The models a kind of session can run on: its runtime's own (D92), so no pick of ARIA's lands on one the routing
   * would refuse. Every model when the runtime doesn't route sessions.
   */
  private modelsFor(kind: SessionKind): RuntimeModel[] {
    const runtime = this.options.runtime.nameFor?.(kind);
    return this.models.filter((m) => (!runtime || modelRuntime(m.id) === runtime) && runsKind(m, kind));
  }

  /**
   * Where a draft from `server` runs: the drafter's runtime, but Copilot's when that's ARIA's own and ARIA can't reach
   * the server itself (a remote server signed in only through Copilot's runtime, such as Work IQ without an app of your
   * organization for ARIA's own sign-in).
   */
  private drafterRuntime(server: string): RuntimeName | undefined {
    const runtime = this.options.runtime.nameFor?.("drafter");
    return runtime === "native" && !this.integrations.reachesItself(server) ? "copilot" : runtime;
  }

  /**
   * The tracker drafter's model: the Timekeeper's, on the draft's runtime (D92). When the two run on different runtimes,
   * the same model on the draft's, with the Timekeeper's effort if it has it; when the draft's runtime has no such model,
   * its default for the Timekeeper (D96), which ARIA Preview's runtime section says.
   */
  private drafterModel(on?: RuntimeName): { model: string; reasoningEffort?: string } | { error: string } | undefined {
    const tk = this.timekeeperSettings();
    if (!tk.model) return undefined;
    const runtime = on ?? this.options.runtime.nameFor?.("drafter");
    const where = runtime === "native" ? "ARIA's own runtime" : "Copilot's runtime";
    return (
      this.timekeeperModelOn(runtime) ?? {
        error: `The drafter uses the Timekeeper's model, ${tk.model}, and ${where}, where the drafter runs, doesn't have it. Pick a model both runtimes have (such as a Claude model) for the Timekeeper in Customize › Models, then draft again.`,
      }
    );
  }

  /**
   * The Timekeeper's model on `runtime`: the same model there (`sameModelOn`), with its effort if it has it; else that
   * runtime's default for the Timekeeper (D96). Undefined when there's no model, or that runtime has none for it.
   */
  private timekeeperModelOn(runtime: RuntimeName | undefined): { model: string; reasoningEffort?: string } | undefined {
    const tk = this.timekeeperSettings();
    if (!tk.model) return undefined;
    const model = runtime ? sameModelOn(tk.model, runtime, this.models) : tk.model;
    if (!model) return runtime ? this.timekeeperDefaultOn(runtime) : undefined;
    const efforts = this.models.find((m) => m.id === model)?.efforts;
    const effort = tk.reasoningEffort && (model === tk.model || !efforts || efforts.includes(tk.reasoningEffort)) ? tk.reasoningEffort : undefined;
    return { model, ...(effort ? { reasoningEffort: effort } : {}) };
  }

  /** The model one Timekeeper run uses on the runtime it goes to (`timekeeperRuntime`), or why there's none. */
  private timekeeperRunModel(on?: RuntimeName): { model: string; reasoningEffort?: string } | { error: string } | undefined {
    if (!this.timekeeperSettings().model) return undefined;
    const runtime = on ?? this.options.runtime.nameFor?.("timekeeper");
    const where = runtime === "native" ? "ARIA's own runtime" : "Copilot's runtime";
    return this.timekeeperModelOn(runtime) ?? { error: `${where}, where this timesheet draft runs, has no model for the Timekeeper.` };
  }

  /**
   * Where a Timekeeper run reading `servers` goes: the Timekeeper's runtime, but Copilot's when that's ARIA's own and ARIA
   * can't reach one of them itself (Work IQ without an app of your organization for ARIA's own sign-in). GitHub's server
   * of Copilot's runtime doesn't hold it back: ARIA's own runtime reaches GitHub's own server itself, with gh's token
   * (runtime/native/mcp.ts), and the GitHub work it drafts from is collected by ARIA itself.
   */
  private timekeeperRuntime(servers: readonly string[]): RuntimeName | undefined {
    const runtime = this.options.runtime.nameFor?.("timekeeper");
    return runtime === "native" && this.outOfReach(servers).length > 0 ? "copilot" : runtime;
  }

  /** Of `servers`, those ARIA can't reach itself, but for GitHub's, which ARIA's own runtime reaches (see `timekeeperRuntime`). */
  private outOfReach(servers: readonly string[]): string[] {
    const github = new Set(this.catalog.servers.filter((s) => s.github).map((s) => s.name));
    return servers.filter((server) => !github.has(server) && !this.integrations.reachesItself(server));
  }

  /** The servers ARIA's conversation uses now (its scope), for ARIA Preview's runtime section. */
  private conductorServers(): string[] {
    const off = new Set(this.scopes.aria.disabledMcpServers);
    return [...new Set(this.catalog.servers.filter((s) => isSeen(this.catalog, s) && !off.has(s.name)).map((s) => s.name))];
  }

  /** The servers the Timekeeper reads now (its scope), for ARIA Preview's runtime section. */
  private timekeeperServers(): string[] {
    return timekeeperScope(this.tracker, this.catalog, this.toolRules, this.mcpConfigStore?.getState() ?? EMPTY_MCP_CONFIG).servers;
  }

  /** The Timekeeper's default model and effort among `runtime`'s models, or undefined when it has none. */
  private timekeeperDefaultOn(runtime: RuntimeName): { model: string; reasoningEffort?: string } | undefined {
    const { model, reasoningEffort } = timekeeperSettingsFrom(undefined, this.models.filter((m) => modelRuntime(m.id) === runtime && runsKind(m, "timekeeper")), this.options.defaultModel);
    return model ? { model, ...(reasoningEffort ? { reasoningEffort } : {}) } : undefined;
  }

  // ── ARIA's own runtime in ARIA Preview (D96) ──────────────────────────────────────────────────────────────────

  /** Whether this build can move kinds of session to ARIA's own runtime: ARIA Preview, routing with a native runtime. */
  private nativeRuntimeAvailable(): boolean {
    const runtime = this.options.runtime;
    return this.appEdition() === "preview" && runtime.setNativeKinds !== undefined && runtime.hasNative?.() === true;
  }

  /** Whether ARIA Preview's setting decides where its kinds run: no `ARIA_NATIVE_RUNTIME` of a development build wins. */
  private nativeSettingApplies(): boolean {
    return this.nativeRuntimeAvailable() && this.options.nativeRuntimeFromEnvironment !== true;
  }

  /** Points the routing where ARIA Preview's setting says, at start and when it changes. Stable ARIA ignores it. */
  private applyNativeRuntime(): void {
    if (!this.nativeSettingApplies()) return;
    const chosen = new Set<NativeRuntimeKind>(this.attentionSettings().nativeRuntimeKinds ?? []);
    this.options.runtime.setNativeKinds!(NATIVE_RUNTIME_KINDS.filter((kind) => chosen.has(kind)));
  }

  /** Where each kind ARIA Preview's switch moves starts now, and what its model comes to there. */
  nativeRuntimeState(): NativeRuntimeState {
    const nameFor = this.options.runtime.nameFor?.bind(this.options.runtime);
    return {
      available: this.nativeRuntimeAvailable(),
      fromEnvironment: this.options.nativeRuntimeFromEnvironment === true,
      anthropicKey: this.options.anthropicKeyStore?.hasKey() === true,
      openaiKey: this.options.openaiKeyStore?.hasKey() === true,
      ...(this.options.localModels ? { ollama: this.ollamaState(this.options.localModels) } : {}),
      creditRate: this.nativeCreditRate,
      kinds: NATIVE_RUNTIME_KINDS.map((kind) => {
        const runtime = nameFor?.(kind) ?? "copilot";
        const note = this.models.length > 0 ? this.nativeKindNote(kind, runtime) : undefined;
        return { kind, runtime, ...(note ? { note } : {}) };
      }),
    };
  }

  /** What a kind's model comes to on `runtime` when the model it was set to isn't there; undefined when it is. */
  private nativeKindNote(kind: NativeRuntimeKind, runtime: RuntimeName): string | undefined {
    const where = runtime === "native" ? "ARIA's own runtime" : "Copilot's runtime";
    const name = (id: string) => this.models.find((m) => m.id === id)?.name ?? id;
    if (kind === "utility") {
      const stored = this.store ? this.db.getSetting<Partial<UtilitySettings>>("utility.settings")?.model : undefined;
      if (!stored || sameModelOn(stored, runtime, this.models)) return undefined;
      const now = this.utilitySettings().model;
      return now
        ? `Its model, ${name(stored)}, isn't on ${where}: it uses ${name(now)} there until you pick another under Utility model.`
        : `Its model, ${name(stored)}, isn't on ${where}, which has none for it.`;
    }
    if (kind === "timekeeper") {
      const notes: string[] = [];
      const stored = this.store ? this.db.getSetting<Partial<TimekeeperSettings>>("timekeeper.settings")?.model : undefined;
      if (stored && !sameModelOn(stored, runtime, this.models)) {
        const now = this.timekeeperSettings().model;
        notes.push(
          now
            ? `Its model, ${name(stored)}, isn't on ${where}: it uses ${name(now)} there until you pick another for the Timekeeper.`
            : `Its model, ${name(stored)}, isn't on ${where}, which has none for it.`,
        );
      }
      const missing = runtime === "native" ? this.outOfReach(this.timekeeperServers()) : [];
      if (missing.length > 0) {
        notes.push(`ARIA can't reach ${missing.join(", ")} itself, so drafts still run on Copilot's runtime. ARIA's own sign-in, in Customize › Integrations, can change that.`);
      }
      return notes.length > 0 ? notes.join(" ") : undefined;
    }
    if (kind === "conductor") {
      const notes: string[] = [];
      const stored = this.store ? this.db.getSetting<ConductorSettings>("conductor.settings")?.model : undefined;
      if (stored && !sameModelOn(stored, runtime, this.models)) {
        const now = this.conductorSettings().model;
        notes.push(
          now
            ? `ARIA's model, ${name(stored)}, isn't on ${where}: it uses ${name(now)} there until you pick another for ARIA.`
            : `ARIA's model, ${name(stored)}, isn't on ${where}, which has none for it.`,
        );
      }
      const missing = runtime === "native" ? this.outOfReach(this.conductorServers()) : [];
      if (missing.length > 0) {
        notes.push(
          `ARIA can't reach ${missing.join(", ")} itself, so ARIA doesn't have ${missing.length === 1 ? "its" : "their"} tools there. ARIA's own sign-in, in Customize › Integrations, can change that.`,
        );
      }
      return notes.length > 0 ? notes.join(" ") : undefined;
    }
    const tk = this.timekeeperSettings().model;
    if (!tk || sameModelOn(tk, runtime, this.models)) return undefined;
    const fallback = this.timekeeperDefaultOn(runtime)?.model;
    return fallback
      ? `It uses the Timekeeper's model, ${name(tk)}, which ${where} doesn't have: drafts there use ${name(fallback)} until the Timekeeper has a model both runtimes have.`
      : `It uses the Timekeeper's model, ${name(tk)}, which ${where} doesn't have, and it has none for it.`;
  }

  /**
   * Saves the Anthropic API key ARIA's own runtime signs in with (ARIA Preview, D96), or removes it (null or blank). Its
   * next request to Anthropic uses it, in a session that's running too.
   */
  setAnthropicApiKey(apiKey: string | null): NativeRuntimeState {
    const store = this.options.anthropicKeyStore;
    if (!store) throw new Error("ARIA has nowhere to keep an Anthropic API key here.");
    const key = apiKey?.trim() || null;
    // A key is one word of printable characters: anything else couldn't go in a request's header.
    if (key && !/^[\x21-\x7e]+$/.test(key)) throw new Error("That isn't an Anthropic API key: a key has no spaces or special characters.");
    store.setKey(key);
    this.emitNativeRuntime();
    return this.nativeRuntimeState();
  }

  /**
   * Saves the OpenAI API key ARIA's own runtime signs in with (ARIA Preview, D92, D96), or removes it (null or blank).
   * OpenAI's models are offered only with a key, so the pickers hear of them at once; its next request to OpenAI uses
   * it, in a session that's running too.
   */
  async setOpenAIApiKey(apiKey: string | null): Promise<NativeRuntimeState> {
    const store = this.options.openaiKeyStore;
    if (!store) throw new Error("ARIA has nowhere to keep an OpenAI API key here.");
    const key = apiKey?.trim() || null;
    // A key is one word of printable characters: anything else couldn't go in a request's header.
    if (key && !/^[\x21-\x7e]+$/.test(key)) throw new Error("That isn't an OpenAI API key: a key has no spaces or special characters.");
    store.setKey(key);
    await this.listModelsAgain("Listing the models with OpenAI's key changed");
    this.emitNativeRuntime();
    return this.nativeRuntimeState();
  }

  /**
   * Lists the runtime's models again and tells the pickers, once ARIA runs (a key or a rate that changes them), and the
   * slots whose model may have come back or gone with them.
   */
  private async listModelsAgain(what: string): Promise<void> {
    if (!this.runtimeStarted || this.stopped) return;
    try {
      this.models = await this.options.runtime.listModels();
      this.emit({ type: "models", models: this.listModels() });
      this.emit({ type: "timekeeper", timekeeper: this.timekeeperSettings() });
      this.emit({ type: "utility", utility: this.utilitySettings() });
    } catch (error) {
      this.logFailure(what)(error);
    }
  }

  /** The rate set in ARIA Preview's runtime section, when there's a valid one (null or nothing: Copilot's prices). */
  private storedNativeCreditRate(): number | undefined {
    const rate = this.db.getSetting<unknown>(NATIVE_CREDIT_RATE_SETTING);
    return validCreditRate(rate) ? rate : undefined;
  }

  /** Gives ARIA's own runtime the rate ARIA Preview's section set, at start (D92, D96). Stable ARIA ignores it. */
  private applyNativeCreditRate(): void {
    if (!this.nativeRuntimeAvailable()) return;
    this.options.runtime.setCreditsPerUsd?.(this.storedNativeCreditRate());
  }

  /**
   * Sets the AI credits per US dollar ARIA's own runtime counts what it spends at (ARIA Preview, D92, D96), or goes back
   * to Copilot's prices (null). It counts at it from its next cost on, in a session that's running too; what it counted
   * before stays as it was. Its models' prices in the pickers follow.
   */
  async setNativeCreditRate(creditsPerUsd: number | null): Promise<NativeRuntimeState> {
    if (!this.nativeRuntimeAvailable()) throw new Error("ARIA's own runtime isn't there to set a rate for.");
    if (creditsPerUsd !== null && !validCreditRate(creditsPerUsd)) {
      throw new Error(`An AI-credit rate is a number above 0, up to ${MAX_NATIVE_CREDITS_PER_USD.toLocaleString("en-US")} credits per US dollar.`);
    }
    this.db.setSetting(NATIVE_CREDIT_RATE_SETTING, creditsPerUsd);
    this.options.runtime.setCreditsPerUsd?.(creditsPerUsd ?? undefined);
    this.nativeCreditRate = (await this.options.runtime.creditRate?.()) ?? {};
    // Its models' prices are in AI credits at this rate: the pickers show the new ones.
    await this.listModelsAgain("Listing the models at the new AI-credit rate");
    this.emitNativeRuntime();
    return this.nativeRuntimeState();
  }

  /** Turns ARIA Preview's local models on or off as its section saved them, at start (D96). Stable ARIA has none. */
  private applyLocalModels(): void {
    if (!this.nativeRuntimeAvailable()) return;
    this.options.localModels?.setOn(this.db.getSetting<unknown>(LOCAL_MODELS_SETTING) === true);
  }

  /** What ARIA Preview's section says about Ollama: on or off, where it looks, and what it found there. */
  private ollamaState(source: LocalModelSource): OllamaState {
    const found = source.found();
    return { on: source.isOn(), host: source.host, ...(found ? { models: found.models, ...(found.problem ? { problem: found.problem } : {}) } : {}) };
  }

  /**
   * Offers local models from Ollama on ARIA's own runtime, or stops (ARIA Preview, D96). On, it looks for them now, and
   * again each time it lists its models; pressed again, it looks again. Off, it doesn't connect to Ollama.
   */
  async setLocalModels(on: boolean): Promise<NativeRuntimeState> {
    if (!this.nativeRuntimeAvailable()) throw new Error("ARIA's own runtime isn't there to offer local models on.");
    const source = this.options.localModels;
    if (!source) throw new Error("ARIA has no local models to look for here.");
    this.db.setSetting(LOCAL_MODELS_SETTING, on);
    source.setOn(on);
    await this.listModelsAgain(on ? "Looking for local models" : "Listing the models without local ones");
    this.emitNativeRuntime();
    return this.nativeRuntimeState();
  }

  /** Tells ARIA Preview's runtime section where its kinds start and what their models come to (D96). */
  private emitNativeRuntime(): void {
    if (this.appEdition() === "preview" && this.store) this.emit({ type: "native_runtime", nativeRuntime: this.nativeRuntimeState() });
  }

  /**
   * The catalog for the pickers, each model with the kinds of session it's for when not every kind can run on it: those
   * on its runtime, and of those only the ones that call no tools when it can't call any.
   */
  listModels(): ModelOption[] {
    const nameFor = this.options.runtime.nameFor?.bind(this.options.runtime);
    return this.models.map((model) => {
      const { tools: _tools, ...m } = model;
      const kinds = SESSION_KINDS.filter((kind) => (!nameFor || modelRuntime(m.id) === nameFor(kind)) && runsKind(model, kind));
      return { ...m, ...(kinds.length < SESSION_KINDS.length ? { kinds: [...kinds] } : {}) };
    });
  }

  /**
   * The Conductor's model and effort: the stored choice if the runtime still offers it (an unsupported effort falls back
   * to the model's default), else the configured default, else the cheapest enabled lightweight model at its lowest
   * effort. Before the catalog is loaded, the stored choice as is.
   */
  conductorSettings(): ConductorSettings {
    const stored = this.store ? this.db.getSetting<ConductorSettings>("conductor.settings") : undefined;
    // On the runtime the Conductor runs on now (ARIA Preview's switch): the same model there, else its default (D96).
    return conductorSettingsFrom(this.onRuntimeOf("conductor", stored), this.modelsFor("conductor"), this.defaultConductorModel());
  }

  /** The model a Conductor starts on when none is picked: the configured default, else the default profile's. */
  private defaultConductorModel(): string | undefined {
    return this.options.defaultModel ?? (this.store && this.profilesStore ? this.profilesStore.default()?.model : undefined);
  }

  /**
   * The model an approved MCP call borrows when it needs a session of its own (`runMcpAction`: a server only Copilot's
   * runtime reaches; a card's Send, a timesheet's submit): the Conductor's, on the runtime that session runs on. That's
   * Copilot's (`action` is fixed there), so with the Conductor on ARIA's own runtime it's the same model on Copilot's
   * (`sameModelOn`: anthropic/claude-sonnet-5-5 is claude-sonnet-5.5), with the Conductor's effort when it takes it;
   * else Copilot's default for the Conductor. Before the catalog is loaded, the Conductor's as is.
   */
  actionModel(): ConductorSettings {
    return this.conductorModelFor("action");
  }

  /** The Conductor's model for a session of this kind, which may run on the other runtime. */
  private conductorModelFor(kind: SessionKind): ConductorSettings {
    const conductor = this.conductorSettings();
    const runtime = this.options.runtime.nameFor?.(kind);
    if (!conductor.model || !runtime || modelRuntime(conductor.model) === runtime || this.models.length === 0) return conductor;
    const same = sameModelOn(conductor.model, runtime, this.models);
    return conductorSettingsFrom(same ? { ...conductor, model: same } : undefined, this.modelsFor(kind), this.defaultConductorModel());
  }

  /**
   * Validated in ARIA's own code: the runtime's allowedModels silently substitutes instead of rejecting (Phase 0).
   * Changes are applied one at a time, in the order they were asked for, after the conversation has opened.
   */
  setConductorModel(input: { model: string; reasoningEffort?: string }): Promise<void> {
    return this.inConductorQueue(() => this.applyConductorModel(input));
  }

  private async applyConductorModel(input: { model: string; reasoningEffort?: string }): Promise<void> {
    const model = this.modelsFor("conductor").find((m) => m.id === input.model);
    if (!model || !model.enabled) throw new Error(`${input.model} isn't an available model.`);
    let effort = input.reasoningEffort;
    if (model.efforts.length === 0) effort = undefined;
    else if (!effort || !model.efforts.includes(effort)) throw new Error(`${model.name} supports these effort levels: ${model.efforts.join(", ")}.`);
    const settings: ConductorSettings = { model: model.id, ...(effort ? { reasoningEffort: effort } : {}) };
    // Switch the live session first so a failed switch isn't saved as the choice.
    let reported: string | undefined;
    const switchedFrom = this.conductor ? this.status.model : undefined;
    if (this.conductor) {
      const switching: { id: string; reported?: string } = { id: model.id };
      this.pendingModel = switching;
      try {
        await this.conductor.setModel(model.id, effort);
      } finally {
        this.pendingModel = undefined;
      }
      reported = switching.reported;
    }
    if (this.stopped) return;
    this.db.setSetting("conductor.settings", settings);
    this.emit({ type: "settings", conductor: settings });
    if (this.conductor) {
      // If the runtime reported a different model during the switch, the status already shows it (with a D15 warning).
      if (!reported || reported === model.id) {
        this.setStatus({ ...this.status, model: model.id, ...(effort ? { reasoningEffort: effort } : { reasoningEffort: undefined }) } as ConductorStatus);
        // Another model now continues this conversation: until it has answered once, a failed first answer moves it to a
        // fresh conversation (leaveForFreshConversation).
        if (switchedFrom !== model.id) this.modelOnTrial = { model: model.id };
      }
    } else if (this.runtimeReady && !this.conductorClosing) {
      // No conversation although the runtime is up: opening it failed (opening only happens in this queue, so it isn't
      // still in progress). Try again with the new choice instead of asking for a restart. (While the previous one is
      // still closing, the reopen that follows picks up the new choice.)
      try {
        await this.openConductor();
      } catch (error) {
        if (!this.stopped) this.setStatus({ state: "error", detail: message(error) });
        throw error;
      }
    }
  }

  // ── projects ────────────────────────────────────────────────────────────────────────────────────────────────

  private saveRepo(info: RepoInfo, addedVia: Project["addedVia"]): Project {
    return this.db.upsertRepo({
      name: info.name,
      path: info.path,
      ...(info.host ? { host: info.host } : {}),
      ...(info.owner ? { owner: info.owner } : {}),
      ...(info.repo ? { repo: info.repo } : {}),
      ...(info.upstream ? { upstream: info.upstream } : {}),
      ...(info.defaultBranch ? { defaultBranch: info.defaultBranch } : {}),
      ...(info.kind === "folder" ? { kind: "folder" as const } : {}),
      addedVia,
    });
  }

  private emitProjects(): Project[] {
    const projects = this.db.listRepos();
    this.emit({ type: "projects", projects });
    return projects;
  }

  async rescanProjects(): Promise<Project[]> {
    const found = await scanRoots(this.projectRoots, { exclude: this.options.excludePaths ?? [] });
    for (const info of found) this.saveRepo(info, "scan");
    return this.emitProjects();
  }

  async addProjectRoot(folder: string): Promise<string[]> {
    const trimmed = folder.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) throw new Error("Give an absolute folder path for the project folder.");
    const resolved = path.resolve(trimmed);
    if (!existsSync(resolved)) throw new Error(`${resolved} doesn't exist.`);
    if ((this.options.excludePaths ?? []).some((x) => samePath(x, resolved))) throw new Error("That's ARIA's own repository.");
    const current = this.projectRoots;
    const next = [resolved, ...current.filter((r) => !samePath(r, resolved))];
    this.db.setSetting("projects.roots", next);
    this.emit({ type: "project_roots", projectRoots: next });
    await this.rescanProjects();
    return next;
  }

  async removeProjectRoot(folder: string): Promise<string[]> {
    const trimmed = folder.trim();
    const resolved = path.resolve(trimmed);
    const next = this.projectRoots.filter((r) => !samePath(r, resolved));
    this.db.setSetting("projects.roots", next);
    this.emit({ type: "project_roots", projectRoots: next });
    return next;
  }

  /** The project folders all at once, from a settings file; null: the ones ARIA looks in by itself again. */
  private async replaceProjectRoots(roots: string[] | null): Promise<void> {
    this.db.setSetting("projects.roots", roots);
    this.emit({ type: "project_roots", projectRoots: this.projectRoots });
    await this.rescanProjects();
  }

  private folderPlaces(): FolderPlaces {
    return { roots: this.projectRoots, protectedDirs: [this.options.dataDir] };
  }

  /** The PC's folders, for picking one on another device (memory/folders.ts). */
  listPcFolders(folder?: string): PcFolders {
    return listPcFolders(folder, this.folderPlaces());
  }

  /** A folder picked there, as a project. */
  addPcFolder(folder: string): Promise<Project> {
    return this.addProjectFolder(pcProjectFolder(folder, this.folderPlaces()));
  }

  /** A project root that's added there: never where your credentials or ARIA's own data are. */
  addPcRoot(folder: string): Promise<string[]> {
    return this.addProjectRoot(pcRootFolder(folder, this.folderPlaces()));
  }

  /** You answered this card, or what it asks (`id`: the card's, or the question's, the request's or the plan's), on a device. */
  answeredOn(id: string, device: string | undefined): void {
    if (!this.store) return;
    const byId = this.db.getTimelineItem(id);
    const card =
      byId?.kind === "card"
        ? byId
        : this.db
            .listCards("task_question", "task_permission", "task_plan")
            .find((c) => (c.cardType === "task_question" ? c.payload.questionId : c.cardType === "task_permission" ? c.payload.permissionId : c.payload.planId) === id);
    if (!card || card.answeredOn === device) return;
    const { answeredOn: _before, ...rest } = card;
    this.addToTimeline({ ...rest, ...(device ? { answeredOn: device } : {}) } as CardItem);
  }

  async addProjectFolder(folder: string): Promise<Project> {
    const resolved = path.resolve(folder);
    if ((this.options.excludePaths ?? []).some((x) => samePath(x, resolved))) throw new Error("That's ARIA's own repository.");
    const info = await readFolderInfo(resolved);
    const project = this.saveRepo(info, "local");
    this.emitProjects();
    return project;
  }

  /** The branches a session in this project can start from; `remotes`: also asks origin and upstream (docs/branch-picker-plan.md). */
  async listBranches(repoId: number, remotes = false): Promise<BranchList> {
    const project = this.db.getRepo(repoId);
    if (!project) throw new Error("That project doesn't exist anymore.");
    if (project.kind === "folder") return { branches: [] };
    return listBranches({
      repoPath: project.path,
      ...(this.policyStore.rollout().fetchForTasks ? { fetch: this.refFetchOptions(repoId) } : {}),
      ...(remotes ? { remotes: this.remoteBranches } : {}),
      log: (line) => this.log(line),
    });
  }

  removeProject(repoId: number): Project[] {
    const project = this.db.getRepo(repoId);
    if (!project) throw new Error("That project doesn't exist.");
    if (!project.hidden) {
      this.db.setRepoHidden(repoId, true);
      if (this.watchers) {
        for (const w of this.watchers.list()) {
          if (w.repoId === repoId && w.state === "active") {
            this.watchers.end(w.id, "you");
          }
        }
      }
      this.emitMemories();
    }
    return this.emitProjects();
  }

  async cloneProject(url: string): Promise<Project> {
    const root = this.projectRoots[0];
    if (!root) throw new Error("No project folder is configured to clone into.");
    let cloneOpts: Parameters<typeof cloneRepo>[2];
    if (this.options.github?.kind === "github.com") {
      const parsed = parseRemote(url.includes("://") || url.startsWith("git@") ? url : `https://github.com/${url.trim()}`);
      const resolved = parsed.host === "github.com" ? this.github.resolveAccountForOwner(parsed.owner) : undefined;
      const ghPath = resolved?.login ? findGh(process.env)[0] : undefined;
      if (resolved?.login && ghPath) cloneOpts = { ghPath, githubAccount: resolved.login, otherAccounts: this.github.otherAccountsFor(resolved) };
    }
    const project = this.saveRepo(await cloneRepo(url, root, cloneOpts), "url");
    this.emitProjects();
    return project;
  }

  setProjectGitHubAccount(repoId: number, githubAccount: string | null): Project[] {
    return this.github.setProjectAccount(repoId, githubAccount);
  }

  async createProject(options: {
    name: string;
    visibility?: "private" | "public" | "internal";
    description?: string;
    addReadme?: boolean;
    gitignore?: string;
    license?: string;
    localOnly?: boolean;
    rootFolder?: string;
  }): Promise<Project> {
    const root = options.rootFolder ? path.resolve(options.rootFolder) : this.projectRoots[0];
    if (!root) throw new Error("No project folder is configured to create repositories in.");
    if (!existsSync(root)) {
      await mkdir(root, { recursive: true });
    }
    const ghCandidates = findGh(process.env);
    const ghPath = ghCandidates[0];
    const info = await createRepo({
      ...options,
      root,
      ghPath,
      env: process.env,
    });
    const project = this.saveRepo(info, options.localOnly ? "local" : "url");
    this.emitProjects();
    return project;
  }

  // ── settings to another ARIA (docs/settings-transfer-plan.md; the work is in transfer/) ──────────────────────

  settingsSummary(): SettingsSummary {
    return this.transfer.summary();
  }

  /** Your settings as a file's name and text; without `groups`, all of them. Your keys only with a passphrase, sealed with it. */
  exportSettings(input: { groups?: readonly SettingsGroup[] | undefined; passphrase?: string | undefined } = {}): Promise<ExportedSettings> {
    return this.transfer.export(input);
  }

  /** What a settings file would do here, with a token for `importSettings`. Nothing changes. The passphrase opens its keys. */
  checkSettings(input: { text: string; passphrase?: string | undefined }): Promise<SettingsCheck> {
    return this.transfer.check(input.text, input.passphrase);
  }

  importSettings(input: ImportSettingsRequest): Promise<SettingsImportResult> {
    return this.transfer.import(input);
  }

  /** Undo the last import: `dataState().undoImport` says which, while there is one. */
  undoSettingsImport(): Promise<SettingsUndoResult> {
    return this.transfer.undo();
  }

  /** Undoing an import put the rows of these groups back: what's kept in memory is read again, and the window hears of it. */
  private async settingsPutBack(groups: readonly SettingsGroup[]): Promise<void> {
    const has = (group: SettingsGroup) => groups.includes(group);
    if (has("models")) {
      this.emit({ type: "timekeeper", timekeeper: this.timekeeperSettings() });
      this.emit({ type: "utility", utility: this.utilitySettings() });
      this.emit({ type: "budget", budget: this.dailyBudgetState() });
      this.emit({ type: "settings", conductor: this.conductorSettings() });
      this.emitNativeRuntime();
    }
    if (has("models") || has("prompts")) this.emitProfiles();
    if (has("permissions")) this.emitPolicy();
    if (has("proactive") || has("models")) this.proactive.reload();
    if (has("notes") || has("prompts")) this.emitMemories();
    if (has("time")) {
      this.emit({ type: "time_rules", timeRules: this.db.listTimeRules(this.tracker.id) });
      this.scheduler?.reload();
    }
    // The keys were put back too: what needs one starts, and the window hears which there are.
    this.emit({ type: "attention", settings: this.attentionSettings() });
    this.keysReadable();
    await this.refreshConductorTools();
    const { model, reasoningEffort } = this.conductorSettings();
    if (has("models") && this.conductor && model && (this.status.model !== model || this.status.reasoningEffort !== reasoningEffort)) {
      await this.setConductorModel({ model, ...(reasoningEffort ? { reasoningEffort } : {}) }).catch(this.logFailure("Going back to the chat's model"));
    }
  }

  // ── UI state ────────────────────────────────────────────────────────────────────────────────────────────────

  setUiState(patch: Partial<UiState>): UiState {
    const next = { ...(this.db.getSetting<UiState>("ui") ?? DEFAULT_UI), ...patch };
    this.db.setSetting("ui", next);
    return next;
  }

  // ── guards: what needs your own words (grounding and policy) ────────────────────────────────────────────────
  // Whatever ARIA reads can end up in what it writes, so its tools act only on your latest message, and never during a
  // scheduled routine's turn. Every check on its tools is in this section, and the tools below it call them. Your
  // message is noted by sendMessage, reply, messageTask and answerQuestion; a routine's turn is set by runPromptRoutine
  // and ends on the session's idle or error, or when the runtime is lost. The grounding rules: memory/ and scheduler/.

  /** Your latest chat message, wherever it went: ARIA's approvals are checked against it. */
  private lastUserMessage = "";
  /** Your latest message sent to ARIA (the Conductor), used to ground `remember`, `forget`, `remind_me`, and `schedule_routine` calls (D63, D65). */
  private lastConductorUserMessage = "";
  /** Active scheduled `"prompt"` routine turn on the Conductor, blocking user-gated actions and capturing session errors (D65). */
  private activeRoutineTurn: { error?: string; reply?: string } | undefined;

  private get inAutomatedTurn(): boolean {
    return this.activeRoutineTurn !== undefined;
  }

  /**
   * Approvals through ARIA need your own words: your latest message (to ARIA, or straight to a task) has to name the
   * item ("approve P-2"). Content ARIA reads (files, mails, task output) can't approve anything on your behalf (an
   * injection guard).
   */
  private assertNamedByUser(shortId: string, verb: string): void {
    if (this.inAutomatedTurn) {
      throw new Error(`Not done: automated routine turns cannot ${verb} ${shortId}.`);
    }
    const [kind, number] = shortId.split("-");
    const named = new RegExp(`(^|[^\\p{L}\\p{N}])${kind}\\s*-?\\s*${number}($|[^\\p{L}\\p{N}])`, "iu").test(this.lastUserMessage);
    if (!named) {
      throw new Error(
        `Not done: to ${verb} ${shortId}, the user has to name it in their own message (for example "${verb} ${shortId}"), or press the button on its card. Ask them; don't do it on your own.`,
      );
    }
  }

  /** A pending item of this kind by its short id, for ARIA's tools. */
  private pendingOf(id: string, kind: "permission" | "plan" | "budget") {
    const item = this.tasks.byShortId(id);
    if (!item || item.kind !== kind) throw new Error(`${id} isn't a ${kind === "permission" ? "permission request" : kind === "plan" ? "plan" : "budget pause"} that's waiting. What's waiting is in <pending>.`);
    const shortId = kind === "permission" ? item.task.permissions?.find((p) => p.id === item.itemId)?.shortId : kind === "plan" ? item.task.plan?.shortId : item.task.budgetShortId;
    return { ...item, shortId: shortId ?? id };
  }

  /** The paths in your own words that a task gets to read (never your credentials or ARIA's own data). */
  private yourPaths(text: string): string[] {
    return grantablePaths(extractBriefPaths(text), [this.options.dataDir]);
  }

  /**
   * The message of yours that ARIA is answering: the sessions it starts are for this one (the line under it says so), only in
   * the projects it refers to with `#` (`only`, D128), and on the worker profile it asks for (`text`, D131, D132).
   */
  private answering: { id?: string; only: Project[]; text: string } = { only: [], text: "" };
  /** Messages you sent while ARIA was still answering, with the prompt each will be recorded as. */
  private waitingMessages: Array<{ id: string; prompt: string; only: Project[]; text: string }> = [];

  /** A message goes to ARIA. While it's still answering, that's about the one before, until this one's turn starts. */
  private messageSent(sent: { id: string; prompt: string; only: Project[]; text: string }): void {
    if (this.status.state === "busy") {
      this.waitingMessages.push(sent);
      return;
    }
    this.answering = sent;
    this.waitingMessages = [];
  }

  private messageReached(prompt: string): void {
    const at = this.waitingMessages.findIndex((m) => m.prompt === prompt);
    if (at >= 0) this.answering = this.waitingMessages.splice(0, at + 1).at(-1)!;
  }

  /** The line under your message: a session started for it. */
  private startedFor(messageId: string, task: Task, instead?: string): void {
    const item = this.db.getTimelineItem(messageId);
    if (item?.kind !== "chat" || item.role !== "user") return;
    const entry = { taskId: task.id, repoId: task.repoId, repoName: task.repoName, title: task.title };
    const before = item.started ?? [];
    const started = instead !== undefined && before.some((s) => s.taskId === instead) ? before.map((s) => (s.taskId === instead ? entry : s)) : [...before, entry];
    this.addToTimeline({ ...item, started });
  }

  /** A `#project` in your message is a choice: ARIA can't start its session somewhere else. A routine has no message of yours. */
  private assertInReferredProject(project: Project): void {
    const refusal = this.inAutomatedTurn ? undefined : elsewhereRefusal(project, this.answering.only);
    if (refusal) throw new Error(refusal);
  }

  /**
   * What ARIA may hand a task to read: only what your latest message to it named. What ARIA writes can carry words
   * from a file, a mail or a web page, so a path in it grants nothing by itself (an injection guard).
   */
  private groundedPaths(asked: readonly string[]): string[] {
    if (this.inAutomatedTurn) return [];
    return grantablePaths(asked, [this.options.dataDir]).filter(
      (p) => namesPath(this.lastConductorUserMessage, p) || this.lastConductorAttachedPaths.has(this.normalizeAttachmentKey(p)),
    );
  }

  private normalizeAttachmentKey(target: string): string {
    const resolved = realPath(target);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  }

  /** The same without looking at the disk: the path as it's written. */
  private writtenKey(target: string): string {
    const resolved = path.resolve(target);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  }

  private hydrateKnownAttachments(): void {
    if (!this.store) return;
    for (const item of this.db.listTimeline()) {
      if (item.kind === "chat" && item.attachments?.length) {
        for (const att of item.attachments) {
          this.knownPreviewPaths.add(this.normalizeAttachmentKey(att.path));
          for (const granted of grantablePaths([att.path], [this.options.dataDir])) {
            this.conductorAttachedPaths.add(granted);
          }
        }
      }
    }
    for (const task of this.db.listTasks()) {
      for (const p of task.allowedPaths ?? []) {
        this.knownPreviewPaths.add(this.normalizeAttachmentKey(p));
        this.knownPreviewPaths.add(this.writtenKey(p));
      }
      for (const att of task.attachments ?? []) {
        this.knownPreviewPaths.add(this.normalizeAttachmentKey(att.path));
      }
    }
  }

  attachmentsDir(): string {
    if (this.dirs?.attachments) {
      mkdirSync(this.dirs.attachments, { recursive: true });
      return this.dirs.attachments;
    }
    try {
      const dirs = ariaDirs(this.worktreeRoot());
      mkdirSync(dirs.attachments, { recursive: true });
      return dirs.attachments;
    } catch {
      // A folder nobody else can have made, or look in: on Linux everyone on the PC shares the one it's in.
      return (this.attachmentsFallback ??= mkdtempSync(path.join(os.tmpdir(), "aria-attachments-")));
    }
  }

  private sanitizeAttachments(items: readonly AttachmentItem[] | undefined): AttachmentItem[] {
    const cleaned = sanitizeIncomingAttachments(items, [this.options.dataDir]);
    for (const att of cleaned) {
      this.knownPreviewPaths.add(this.normalizeAttachmentKey(att.path));
    }
    return cleaned;
  }

  savePastedAttachment(input: { dataBase64: string; mimeType: string; fileName?: string }): ResolvedAttachment {
    const saved = savePastedAttachmentFile(this.attachmentsDir(), input);
    this.knownPreviewPaths.add(this.normalizeAttachmentKey(saved.path));
    return saved;
  }

  resolveFilePaths(paths: readonly string[]): ResolvedAttachment[] {
    const resolved = resolveAttachmentPaths(paths, [this.options.dataDir]);
    for (const item of resolved) {
      this.knownPreviewPaths.add(this.normalizeAttachmentKey(item.path));
    }
    return resolved;
  }

  getAttachmentPreview(targetPath: string): string | null {
    const trimmed = targetPath.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) return null;
    const allowedRoots = [
      this.attachmentsDir(),
      ...(this.store ? this.db.listRepos().map((r) => r.path) : []),
    ];
    // By its name first. Only looking at a path like \\other-pc\share makes Windows sign in to that other PC as you, and a
    // device that may only look can ask for any path (D109).
    const asked = path.resolve(trimmed);
    const named = allowedRoots.some((root) => insideDir(asked, root) || insideDir(asked, realPath(root)));
    if (!named && !this.knownPreviewPaths.has(this.writtenKey(asked))) return null;
    if (reachesSecrets(trimmed, [this.options.dataDir])) return null;
    const real = realPath(trimmed);
    if (reachesSecrets(real, [this.options.dataDir])) return null;
    const key = process.platform === "win32" ? real.toLowerCase() : real;
    const inRoot = allowedRoots.some((root) => {
      const rel = path.relative(realPath(root), real);
      return rel === "" || (!/^\.\.(?:[\\/]|$)/.test(rel) && !path.isAbsolute(rel));
    });
    if (!inRoot && !this.knownPreviewPaths.has(key)) return null;
    return readAttachmentPreviewDataUrl(real);
  }

  /** create_repo: your latest message has to ask for it by name (an injection guard). The window's own form doesn't come through here. */
  private async createProjectTool(input: Parameters<AriaEngine["createProject"]>[0]): Promise<Project> {
    if (this.inAutomatedTurn) throw new Error("Not created: automated routine turns cannot create repositories.");
    assertCreateGrounded(this.lastConductorUserMessage, input);
    const { rootFolder: _windowOnly, ...options } = input;
    return this.createProject(options);
  }

  /** clone_repo: your latest message has to name the repository (an injection guard). */
  private async cloneProjectTool(url: string): Promise<Project> {
    if (this.inAutomatedTurn) throw new Error("Not cloned: automated routine turns cannot clone repositories.");
    assertCloneGrounded(this.lastConductorUserMessage, url);
    return this.cloneProject(url);
  }

  /**
   * Phase 6A (`remember` tool, completing D23): ARIA saves or updates a one-line preference or project fact in
   * response to your message. Grounded against `lastUserMessage` (D63) and announced with a timeline notice so no
   * memory change is ever silent.
   */
  rememberMemory(input: { text: string; repo?: string; id?: string }): { memory: Memory; updated: boolean } {
    if (this.inAutomatedTurn) {
      throw new Error("Not saved: automated routine turns cannot modify memories.");
    }
    const text = input.text.trim();
    const problem = memoryProblem(text);
    if (problem) throw new Error(problem);
    const project = input.repo ? this.resolveProject(input.repo) : undefined;
    assertMemoryGrounded(this.lastConductorUserMessage, text, project?.name);
    const scope: MemoryScope = project ? "project" : "global";
    const repoId = project?.id;
    const source: MemorySource = { kind: "aria", at: Date.now() };
    let saved: Memory;
    let updated = false;
    if (input.id) {
      const existing = this.db.getMemory(input.id.trim());
      if (!existing) throw new Error(`There's no memory with id "${input.id.trim()}".`);
      saved = this.db.saveMemory({ id: existing.id, scope, repoId, text, source });
      updated = true;
    } else {
      const existing = this.db
        .listMemories()
        .find((m) => m.scope === scope && m.repoId === repoId && m.text.toLowerCase() === text.toLowerCase());
      if (existing) {
        saved = this.db.saveMemory({ id: existing.id, scope, repoId, text, source });
        updated = true;
      } else {
        if (this.db.listMemories().length >= MEMORIES_MAX) {
          throw new Error(`You have ${MEMORIES_MAX} notes, the most ARIA keeps: delete or forget one first.`);
        }
        saved = this.db.saveMemory({ id: randomUUID(), scope, repoId, text, source });
      }
    }
    this.emitMemories();
    this.notice(
      "info",
      `ARIA ${updated ? "updated the memory" : "remembered"}${project ? ` for ${project.name}` : ""}: “${saved.text}”.`,
      "memory_remembered",
    );
    return { memory: saved, updated };
  }

  /**
   * Phase 6A (`forget` tool, completing D23): ARIA removes a saved memory by its `id` or matching `query` text.
   * Grounded against `lastUserMessage` (D63) and announced with a timeline notice.
   */
  forgetMemory(input: { id?: string; query?: string; repo?: string }): Memory {
    if (this.inAutomatedTurn) {
      throw new Error("Not removed: automated routine turns cannot modify memories.");
    }
    const id = input.id?.trim();
    const query = input.query?.trim();
    if (!id && !query) throw new Error("Give the memory's id or text to forget.");
    const project = input.repo ? this.resolveProject(input.repo) : undefined;
    const all = this.db.listMemories();
    const pool = project ? all.filter((m) => m.scope === "project" && m.repoId === project.id) : all;
    let target: Memory | undefined;
    if (id) {
      target = pool.find((m) => m.id === id);
      if (!target) throw new Error(`There's no saved memory${project ? ` for ${project.name}` : ""} with id "${id}".`);
    } else if (query) {
      const q = query.toLowerCase();
      const exact = pool.filter((m) => m.text.toLowerCase() === q);
      const matches = exact.length > 0 ? exact : pool.filter((m) => m.text.toLowerCase().includes(q));
      if (matches.length === 0) {
        throw new Error(`No saved memory${project ? ` for ${project.name}` : ""} matches "${query}".`);
      }
      if (matches.length > 1) {
        const list = matches.map((m) => `[${m.id}] (${m.repoName ?? "global"}) "${m.text}"`).join("; ");
        throw new Error(`Several memories match "${query}": ${list}. Pass the id of the one to forget.`);
      }
      target = matches[0]!;
    }
    assertForgetGrounded(this.lastConductorUserMessage, target!);
    this.db.deleteMemory(target!.id);
    this.emitMemories();
    this.notice(
      "info",
      `ARIA forgot${target!.repoName ? ` (${target!.repoName})` : ""}: “${target!.text}”.`,
      "memory_forgotten",
    );
    return target!;
  }

  private remindMeTool(input: { text: string; inMinutes?: number; at?: string }): Reminder {
    if (this.inAutomatedTurn) {
      throw new Error("Not scheduled: automated routine turns cannot schedule reminders.");
    }
    assertReminderGrounded(this.lastConductorUserMessage, input.text, {
      ...(input.inMinutes !== undefined ? { inMinutes: input.inMinutes } : {}),
      ...(input.at !== undefined ? { at: input.at } : {}),
    });
    return this.schedulerRunner.createReminder({ ...input, createdBy: "aria" });
  }

  private scheduleRoutineTool(input: {
    id?: string;
    name: string;
    cron: string;
    prompt?: string;
    enabled?: boolean;
  }): Routine {
    if (this.inAutomatedTurn) {
      throw new Error("Not scheduled: automated routine turns cannot schedule or modify routines.");
    }
    assertRoutineGrounded(this.lastConductorUserMessage, input.name, input.prompt);
    return this.schedulerRunner.saveRoutine({ ...input, createdBy: "aria" });
  }

  // ── the Conductor's tools ───────────────────────────────────────────────────────────────────────────────────

  private conductorToolset(): AnyAriaTool[] {
    return conductorTools({
      tracker: () => this.tracker,
      listProjects: () => this.db.listRepos(),
      registerProject: (folder) => this.addProjectFolder(folder),
      setProjectAccount: (repo, account) => {
        if (this.inAutomatedTurn) throw new Error("Not updated: automated routine turns cannot change project GitHub accounts.");
        const target = this.resolveProject(repo);
        const list = this.github.setProjectAccount(target.id, account);
        return list.find((p) => p.id === target.id) ?? target;
      },
      createProject: (options) => this.createProjectTool(options),
      cloneProject: (url) => this.cloneProjectTool(url),
      tasks: this.taskToolDeps(),
      watches: this.github.watchToolDeps(),
      actions: this.actionToolDeps(),
      time: this.timeToolDeps(),
      memory: this.memoryToolDeps(),
      scheduler: this.schedulerToolDeps(),
      proactive: {
        list: () => this.proactive.forAria(),
        proposeRule: (input) => {
          if (this.inAutomatedTurn) throw new Error("Not proposed: automated routine turns can't propose rules.");
          this.proactive.proposeFromChat(this.lastConductorUserMessage, input);
        },
      },
    });
  }

  private schedulerToolDeps(): SchedulerToolDeps {
    return {
      remindMe: (input) => this.remindMeTool(input),
      scheduleRoutine: (input) => this.scheduleRoutineTool(input),
    };
  }

  private memoryToolDeps(): MemoryToolDeps {
    return {
      remember: (input) => this.rememberMemory(input),
      forget: (input) => this.forgetMemory(input),
    };
  }

  private timeToolDeps(): TimeToolDeps {
    return {
      listActivities: (input) => {
        const repoId = input.repo ? this.resolveProject(input.repo).id : undefined;
        return this.listActivities({
          ...(input.since !== undefined ? { since: input.since } : {}),
          ...(input.until !== undefined ? { until: input.until } : {}),
          ...(repoId !== undefined ? { repoId } : {}),
          ...(input.source ? { source: input.source } : {}),
          ...(input.scanGit !== undefined ? { scanGit: input.scanGit } : {}),
        });
      },
      listRules: () => this.listTimeRules(),
      saveRule: (input) => {
        const project = input.repo ? this.resolveProject(input.repo) : undefined;
        return this.saveTimeRule({
          ...(input.id ? { id: input.id } : {}),
          kind: input.kind,
          ...(project ? { repoId: project.id } : {}),
          pattern: project && !input.pattern.trim() ? project.name : input.pattern,
          ...(input.matchMode ? { matchMode: input.matchMode } : {}),
          ...(input.trackerTaskId !== undefined ? { trackerTaskId: input.trackerTaskId } : {}),
          ...(input.trackerTaskTitle ? { trackerTaskTitle: input.trackerTaskTitle } : {}),
          ...(input.defaultMinutes !== undefined ? { defaultMinutes: input.defaultMinutes } : {}),
          createdFrom: "you",
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        });
      },
      deleteRule: (id) => this.deleteTimeRule(id),
      prepareTimesheet: (date) => this.prepareTimesheet(date),
      getTimesheet: (date) => this.timekeeperRunner.getTimesheet(date),
      updateTimesheetEntry: (input) =>
        this.updateTimesheetEntry({
          date: input.date ?? this.timekeeperRunner.todayIso(),
          ...(input.entryId ? { entryId: input.entryId } : {}),
          ...(input.start ? { start: input.start } : {}),
          ...(input.end ? { end: input.end } : {}),
          ...(input.minutes !== undefined ? { minutes: input.minutes } : {}),
          ...(input.trackerTaskId ? { trackerTaskId: input.trackerTaskId } : {}),
          ...(input.trackerTaskTitle ? { trackerTaskTitle: input.trackerTaskTitle } : {}),
          ...(input.trackerProjectId ? { trackerProjectId: input.trackerProjectId } : {}),
          ...(input.trackerCustomerId ? { trackerCustomerId: input.trackerCustomerId } : {}),
          comment: input.comment,
        }),
    };
  }

  private actionToolDeps(): ActionToolDeps {
    return {
      list: (filter) => this.actionRunner.listTools(filter),
      propose: (input) => {
        const card = this.actionRunner.propose(input);
        return {
          shortId: card.payload.shortId,
          cardId: card.id,
          server: card.payload.server,
          tool: card.payload.tool,
          wireName: card.payload.wireName,
          cls: card.payload.cls,
        };
      },
    };
  }

  private get actionRunner(): ActionRunner {
    if (!this.actions) throw new Error("ARIA engine isn't started");
    return this.actions;
  }

  /** Your click on Send / Run on an Action-request card (Phase 5A, PLAN.md §4.13, D19, D22). */
  async confirmAction(input: { cardId: string; revision: number; argsJson?: string; confirmedDestructive?: boolean }): Promise<void> {
    await this.actionRunner.confirm(input);
  }

  /** Your click on Cancel on an Action-request card. */
  cancelAction(cardId: string): void {
    this.actionRunner.cancel(cardId, "you");
  }

  /** Picks the active tracker from the saved choice. A tracker given in the options (tests) is used as it is. */
  private chooseTrackerAtStart(): void {
    this.readTrackerFolder();
    if (!this.options.tracker) {
      const chosen = chooseTracker(this.options.dataDir, readTrackerChoice(this.db), dataTrackerId(this.db), this.options.trackerConfig);
      this.activeTracker = chosen.active;
      this.tracker = chosen.active.tracker;
      this.trackerError = chosen.error;
      if (chosen.notice) this.notice("warning", chosen.notice, "tracker_config");
    }
    this.refreshToolSets();
    this.noteDataTracker();
  }

  /** Reads the trackers folder again, and with it the tool sets that are the union over its configs. */
  private readTrackerFolder(): ConfigListing[] {
    this.trackerListing = listTrackerConfigs(this.options.dataDir);
    if (this.store) keepConfigLinks(this.db, new Set(this.trackerListing.map((entry) => entry.file)));
    this.refreshToolSets();
    return this.trackerListing;
  }

  private refreshToolSets(): void {
    this.toolSets = unionToolSets([this.tracker], this.trackerListing);
  }

  /**
   * What the Integrations view says is wrong with the config the setting names: it didn't load at start, or its file has
   * gone wrong since (the version that was loaded stays in use). Undefined when nothing is.
   */
  private trackerProblem(): string | undefined {
    if (this.trackerError) return this.trackerError;
    const file = this.activeTracker.source === "config" ? this.activeTracker.file : undefined;
    if (!file) return undefined;
    const current = this.trackerListing.find((c) => c.file === file);
    if (!current) return `${file} is no longer in the trackers folder. The version that was loaded stays in use.`;
    return current.ok ? undefined : `${file} has an error: ${current.errors[0] ?? "it is invalid"}. The version that was loaded stays in use.`;
  }

  /** Records the active tracker's id as the one whose data the store holds, keeping the rest of the choice. */
  private noteDataTracker(): void {
    // No tracker stores nothing: `none` is never a tracker's id, and the id of the last real one stays.
    if (isNoTracker(this.tracker)) return;
    const choice = readTrackerChoice(this.db);
    if (choice.dataId !== this.tracker.id) writeTrackerChoice(this.db, { ...choice, dataId: this.tracker.id });
  }

  /** The tracker in use as a choice, for a settings file: also one whose config doesn't load now. Undefined for one a test gave. */
  private chosenTracker(): { config: string | null; servers?: string[] } | undefined {
    const { config, servers } = readTrackerChoice(this.db);
    const id = config !== undefined ? config : this.activeTracker.source === "config" ? this.tracker.id : this.activeTracker.source === "none" ? null : undefined;
    return id === undefined ? undefined : { config: id, ...(id !== null && servers?.length ? { servers } : {}) };
  }

  /**
   * What a switch to `choice` would give: the tracker, or why it is refused, and what another tracker's data
   * would come to (`purge`: the window asks whether to keep it, dormant, or clear it). Nothing changes. It can be the
   * tracker of ARIA's data (no `config`), any config of the trackers folder, or none (`config: null`, which never asks); the
   * whole switch is refused while the Timekeeper is working, since a prepare or a submit finishes with the reader it
   * started with.
   */
  private planTrackerChange(
    choice: TrackerChoice,
  ): { ok: true; next: ActiveTracker; servers: string[] | undefined; purge?: NonNullable<TrackerChangePreview["purge"]> } | { ok: false; error: string } {
    if (!this.store) return { ok: false, error: "ARIA is still starting." };
    if (this.timekeeperRunner.isBusy()) return { ok: false, error: "Wait until the timesheet is done." };
    if (choice.config === null) return { ok: true, next: noneActive(), servers: undefined };
    // The servers of the tracker being left stay only for the same tracker (no `config` is the tracker of the data, whose id that is).
    const saved = readTrackerChoice(this.db);
    const dataId = dataTrackerId(this.db);
    const idOf = (config: string | null | undefined) => (config === undefined ? dataId : config);
    const servers = choice.servers ?? (idOf(saved.config) === idOf(choice.config) ? saved.servers : undefined);
    let next: ActiveTracker;
    if (choice.config === undefined) {
      const chosen = chooseDataTracker(this.options.dataDir, dataId, servers);
      if (chosen.error) return { ok: false, error: `${chosen.error} It is the tracker of ARIA's data: its config is expected in ${expectedConfigFile(this.options.dataDir, dataId!)}.` };
      next = chosen.active;
    } else {
      const chosen = chooseConfig(this.options.dataDir, choice.config, servers);
      if (!chosen.ok) return chosen;
      next = chosen.active;
    }
    return { ok: true, next, servers, ...this.purgeQuestion(next.tracker) };
  }

  /**
   * The question a switch to `tracker` asks when the store holds another tracker's data: what there is to clear
   * (cached tasks, rules that name a task, draft rows with a task, linked activities; registered entries stay as history
   * either way) and whose it is. Nothing to clear, nothing to ask.
   */
  private purgeQuestion(tracker: TaskTracker): { purge?: NonNullable<TrackerChangePreview["purge"]> } {
    // The same tracker with other servers (or a reloaded config) changes no one's data: nothing to ask.
    if (tracker.id === this.tracker.id) return {};
    const counts = this.db.trackerPurgeCounts(tracker.id);
    if (counts.cachedTasks + counts.rules + counts.draftRowsWithTasks + counts.linkedActivities === 0) return {};
    const others = this.db.otherTrackerIds(tracker.id);
    const recorded = dataTrackerId(this.db);
    const from = recorded !== undefined && others.includes(recorded) ? recorded : (others[0] ?? "");
    const listed = this.trackerListing.find((c) => c.id === from);
    const fromLabel = (listed?.ok ? listed.config.label : undefined) || from || "an earlier tracker";
    return { purge: { from, fromLabel, counts } };
  }

  /**
   * Switches the active tracker: the tracker of ARIA's data (no `config`), a config of the trackers folder, or none
   * (`config: null`). Refused while the Timekeeper is working, since a prepare or a submit finishes with the reader it
   * started with.
   */
  setActiveTracker(choice: TrackerChoice, options: { purge?: boolean; tryAfter?: boolean } = {}): { ok: true; message: string } | { ok: false; error: string } {
    const plan = this.planTrackerChange(choice);
    if (!plan.ok) return plan;
    const { next, servers } = plan;
    const none = isNoTracker(next.tracker);
    // Another tracker's data is kept, dormant, unless the question was answered "clear it": then it goes in one
    // transaction after a backup, and a backup that can't be made (no room) refuses the switch with the data untouched.
    let cleared: TrackerPurgeCounts | undefined;
    if (options.purge === true && plan.purge) {
      try {
        cleared = this.db.purgeTrackerData(next.tracker.id);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
    // Whose data the store holds, before the switch: another tracker's entries and lookups aren't this one's.
    const kept = dataTrackerId(this.db);
    const dataChangesHands = !none && (kept ?? next.tracker.id) !== next.tracker.id;
    const dataId = none ? kept : next.tracker.id;
    writeTrackerChoice(this.db, {
      ...(choice.config !== undefined ? { config: choice.config } : {}),
      ...(servers ? { servers } : {}),
      ...(dataId !== undefined ? { dataId } : {}),
    });
    this.tracker = next.tracker;
    this.activeTracker = next;
    this.trackerError = undefined;
    // A report from Try it after an earlier Use is about that Use, even of the same config (another server).
    this.afterUse = undefined;
    this.refreshToolSets();
    // What the Timekeeper keeps in memory is the old tracker's (its registered entries, its lookups): none has none.
    if (dataChangesHands || none) this.timekeeperRunner.forgetTrackerState();
    this.trackerWatcher?.trackerChanged();
    this.proactive.trackerChanged();
    void this.refreshConductorTools();
    this.integrations.emitIntegrations();
    this.emit({ type: "tracker", tracker: windowTrackerInfo(this.tracker) });
    // The rules in use are this tracker's (and the ones that name no task): the window's list changes with it.
    this.emit({ type: "time_rules", timeRules: this.db.listTimeRules(this.tracker.id) });
    const message = (none ? "No task tracker." : `Task tracker: ${describeActive(next)}.`) + (cleared && plan.purge ? ` ${describeCleared(cleared, plan.purge.fromLabel)}` : "");
    this.notice("info", message, "tracker_changed");
    if (options.tryAfter && !none) void this.tryAfterUse(servers?.[0]);
    return { ok: true, message };
  }

  /** Which tracker is in use, as Try it after Use's report is kept for it: its id and its config's hash. */
  private activeKey(): string {
    return `${this.activeTracker.tracker.id}:${this.activeTracker.hash ?? ""}`;
  }

  /**
   * Try it after Use (D86): the tracker just chosen is tried once, on the server it was chosen for. The report goes to
   * the Task tracker panel; the chat gets a line only when something needs a look, or Try it couldn't run. A report
   * after a Use that isn't the last one (another Use since, of any config) is dropped.
   */
  private async tryAfterUse(server: string | undefined): Promise<void> {
    const key = this.activeKey();
    const mine = { key, running: true };
    this.afterUse = mine;
    this.integrations.emitIntegrations();
    // A Try it that is running (the panel's, or one after an earlier Use) finishes first.
    await this.trackerTry?.catch(() => undefined);
    const result = this.afterUse === mine ? await this.tryTracker(server ? { server } : {}) : undefined;
    if (!this.store || this.afterUse !== mine || this.activeKey() !== key || !result) return;
    this.afterUse = { key, running: false, result };
    this.integrations.emitIntegrations();
    const line = afterUseLine(result);
    if (line) this.notice("warning", line, "tracker_try");
  }

  /**
   * The trackers folder and the active tracker. When the active config's file has changed since it was loaded
   * the new version is swapped in the way a switch is (the same id, so nothing is cleared); if the Timekeeper is busy
   * that waits for the next listing, and says so.
   */
  listTrackers(): { active: ActiveTracker; configs: ConfigListing[]; notice?: string } {
    const configs = this.readTrackerFolder();
    const notice = this.reloadActiveConfig();
    return { active: this.activeTracker, configs, ...(notice ? { notice } : {}) };
  }

  /** The active config's file changed since it was loaded: the new version is swapped in, and a notice says so or why not. */
  private reloadActiveConfig(): string | undefined {
    const active = this.activeTracker;
    const current = active.source === "config" ? this.trackerListing.find((c) => c.file === active.file) : undefined;
    if (!current?.ok || current.hash === active.hash) return undefined;
    const saved = readTrackerChoice(this.db);
    const swapped = this.setActiveTracker({ config: current.id, ...(saved.servers ? { servers: saved.servers } : {}) });
    return swapped.ok ? `${current.file} had changed, so the new version is in use.` : `${current.file} has changed; the new version is loaded the next time this list is shown. ${swapped.error}`;
  }

  /** What choosing `choice` would do: why it is refused, or which of the config's tools its servers have, and what ARIA would call without asking. */
  previewTrackerChange(choice: TrackerChoice): TrackerChangePreview {
    const plan = this.planTrackerChange(choice);
    if (!plan.ok) return { refusal: plan.error, tools: [], reads: [], reserved: [] };
    const tracker = plan.next.tracker;
    // No tracker reaches nothing and has no name.
    if (isNoTracker(tracker)) return { tools: [], reads: [], reserved: [] };
    const context = this.integrations.trackerContext();
    const servers = plan.servers && plan.servers.length > 0 ? plan.servers : trackerServers(tracker, context);
    return {
      label: tracker.label,
      tools: trackerToolStatus(tracker, servers, context),
      reads: trackerReads(tracker),
      reserved: trackerReserved(tracker),
      ...(plan.purge ? { purge: plan.purge } : {}),
    };
  }

  /**
   * One read of a tracker tool by ARIA's own MCP client, with no model in between: the Timekeeper's duplicate checks
   * and lookups, and Try it. Undefined when ARIA can't call the server itself (no saved token or key, no sign-in of
   * its own, not a local server, and no connection of the runtime to fall back on).
   */
  private async callTrackerRead(input: {
    server: string;
    tool: string;
    wireName: string;
    args: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<McpActionOutcome | undefined> {
    if (!this.mcpClient) return undefined;
    const hasRealDirect =
      Boolean(this.options.mcpClient) ||
      Boolean(this.options.mcpTransportFactory) ||
      this.integrations.reachesItself(input.server);
    const fakeResults = (this.options.runtime as { mcpResults?: Record<string, unknown> }).mcpResults;
    const hasExplicitFakeResult = fakeResults !== undefined && Object.hasOwn(fakeResults, input.wireName);
    const catServer = this.catalog.servers.find((s) => s.name === input.server);
    const canFallbackToRuntime =
      fakeResults === undefined &&
      Boolean(catServer && isSeen(this.catalog, catServer) && catServer.status !== "disabled" && catServer.status !== "needs-auth");
    if (!hasRealDirect && !hasExplicitFakeResult && !canFallbackToRuntime) return undefined;
    return this.mcpClient.callTool({
      server: input.server,
      tool: input.tool,
      wireName: input.wireName,
      approvedArgs: input.args,
      ...(input.signal ? { signal: input.signal } : {}),
    });
  }

  /**
   * Try it (D82, trackers/try.ts): a tracker's reads, once, on one server, and what ARIA made of each answer. The
   * tracker in use (no `config`), or a config of the trackers folder before it is used; its best server, or the one
   * named. Only reads ARIA already makes on its own, through the same rules and filters, and never a write. One at a time.
   */
  async tryTracker(input: { config?: string; server?: string } = {}): Promise<TrackerTryResult> {
    if (!this.store) return { error: "ARIA is still starting." };
    if (this.trackerTry) return { error: "Try it is already running." };
    let tracker: TaskTracker;
    if (input.config === undefined) {
      if (isNoTracker(this.tracker)) return { error: "There is no task tracker in use to try." };
      tracker = this.tracker;
    } else {
      // A config from the folder, as Use would take it: the server named is its server.
      const chosen = chooseConfig(this.options.dataDir, input.config, input.server ? [input.server] : undefined);
      if (!chosen.ok) return { error: chosen.error };
      tracker = chosen.active.tracker;
    }
    const ctx = this.integrations.trackerContext();
    const server = input.server ?? rankTrackerServers(tracker, ctx.catalog, ctx.mcpConfig, { remembered: false })[0];
    if (!server) return { error: `No server of yours is ${tracker.label}'s. Pick one with Use as task tracker first.` };
    const run = this.tryReadsOn(tracker, server);
    this.trackerTry = run;
    try {
      return await run;
    } finally {
      this.trackerTry = undefined;
    }
  }

  /** One task as the tracker gives it now, whole (its `tasks.byId`); what ARIA last saw of it when that can't be read. */
  private async readTrackerTask(taskId: string, signal: AbortSignal): Promise<unknown> {
    const { tracker } = this;
    const ctx = this.integrations.trackerContext();
    const server = rankTrackerServers(tracker, ctx.catalog, ctx.mcpConfig, { remembered: false })[0];
    const { byId } = tracker.tasks;
    let other: unknown;
    if (server && byId) {
      for (const candidate of readToolCandidates(tracker, server, byId.tools, ctx).candidates) {
        const outcome = await this.callTrackerRead({ server, ...candidate, args: byId.args([taskId]), signal: AbortSignal.any([signal, AbortSignal.timeout(TRY_CALL_TIMEOUT_MS)]) });
        if (!outcome?.ok) continue;
        const task = taskInAnswer(outcome.result, (value) => Object.values(value).some((v) => (typeof v === "string" || typeof v === "number") && String(v) === taskId));
        if (task !== undefined) return task;
        other ??= outcome.result;
      }
    }
    const cached = this.db.getTrackerTaskCache(tracker.id, taskId);
    if (!cached) throw new Error(`${tracker.label} doesn't give ARIA task ${taskId} now.`);
    const last = cached.lastSeen && Object.keys(cached.lastSeen).length > 0 ? cached.lastSeen : { title: cached.title };
    // An answer that doesn't name the task may still say something about it, but never stands in for it.
    return other === undefined ? last : { ...last, trackerAnswer: other };
  }

  /** What ARIA prepares and sorts by itself costs: toward the daily budget, and toward its own limit. */
  private proactiveUsage(nanoAiu: number): void {
    this.dailyBudget.recordDailyUsage(nanoAiu);
    this.proactive.recordUsage(nanoAiu);
  }

  /** The project's committed code, to read: a worktree on no branch. A plain folder has only itself. */
  private async readingCopy(project: Project, name: string): Promise<{ path: string; remove: () => Promise<void> }> {
    if (project.kind === "folder") return { path: project.path, remove: () => Promise.resolve() };
    const base = project.defaultBranch ?? (await currentBranch(project.path));
    if (!base) throw new Error(`ARIA doesn't know ${project.name}'s default branch.`);
    const root = this.worktreeRoot();
    const make = () => createReadingCopy({ repoPath: project.path, root, repoName: project.name, name, base });
    const drop = (worktree: string) => removeWorktree({ repoPath: project.path, root, worktree });
    // One a crash left behind has the same name: it goes first.
    const left = path.join(root, slugify(project.name, 30), name);
    if (existsSync(left)) await drop(left);
    const copy = await make();
    return { path: copy.path, remove: () => drop(copy.path).catch(this.logFailure("Removing a plan's copy of the code")) };
  }

  /** Try it's reads (D82) with `tracker` on `server`: the tracker in use, a config of the folder, or a draft (D83). */
  private tryReadsOn(tracker: TaskTracker, server: string): Promise<TrackerTryReport> {
    const ctx = this.integrations.trackerContext();
    return tryTrackerReads({
      tracker,
      server,
      candidates: (tools) => readToolCandidates(tracker, server, tools, ctx),
      call: (call) => this.callTrackerRead({ server, ...call, signal: AbortSignal.timeout(TRY_CALL_TIMEOUT_MS) }),
      now: (this.options.attentionClock ?? realClock).now(),
      zone: normalizeTimeZone(),
    });
  }

  /** Draft a config… and `/tracker new` (D83): drafts a config from `server`'s own answers, on a card in the chat. */
  draftTrackerConfig(input: { server: string }): { cardId: string } | { error: string } {
    if (!this.store || !this.drafter) return { error: "ARIA is still starting." };
    return this.drafter.start(input.server);
  }

  /** Import on a tracker draft card. */
  importTrackerDraft(input: { cardId: string; revision: number; replace?: boolean }): void {
    if (!this.drafter) throw new Error("ARIA is still starting.");
    this.drafter.importDraft(input.cardId, input.revision, input.replace ?? false);
  }

  /** Discard on a tracker draft card (and Stop while it drafts). */
  discardTrackerDraft(cardId: string): void {
    if (!this.drafter) throw new Error("ARIA is still starting.");
    this.drafter.discard(cardId);
  }

  /** `/tracker new <server>`: the server of your setup the words name (its exact name first, then the only one they're part of). */
  private draftCommand(words: string): string {
    const ctx = this.integrations.trackerContext();
    const names = [...new Set(ctx.catalog.servers.filter((s) => isSeen(ctx.catalog, s)).map((s) => s.name))].sort((a, b) => a.localeCompare(b));
    const list = names.length > 0 ? `Your servers: ${names.join(", ")}.` : "There are no servers in your setup yet: add one in Customize › Integrations.";
    if (!words) return `Name the tracker's server: \`/tracker new <server>\`. ${list}`;
    const lower = words.toLowerCase();
    const exact = names.filter((n) => n.toLowerCase() === lower);
    const partial = names.filter((n) => n.toLowerCase().includes(lower));
    const server = exact[0] ?? (partial.length === 1 ? partial[0] : undefined);
    if (!server) return partial.length > 1 ? `"${words}" is part of more than one server's name (${partial.join(", ")}). Name one of them.` : `No server of your setup is called "${words}". ${list}`;
    const started = this.draftTrackerConfig({ server });
    if ("error" in started) return started.error;
    return `Drafting a task tracker config from **${server}**. It reads with ${server}'s read tools only, and the card shows the draft and what ARIA read with it. Nothing goes into the trackers folder before you click Import.`;
  }

  /**
   * Imports a config file's text into the trackers folder: checked as a whole, then copied in as `<id>.json`.
   * A file of that name is replaced only with `replace` (the caller asks first); the config in use is loaded again then.
   * `link`: the https link the text was read from (From link…), kept for Check link again; without it, the file's link is forgotten.
   */
  importTrackerConfig(text: string, options: { replace?: boolean; link?: string } = {}): TrackerImportResult | ImportExists {
    const outcome = importTrackerConfigText(this.options.dataDir, text, options);
    if (outcome.status === "invalid") return { status: "invalid", errors: outcome.errors };
    if (outcome.status === "failed") return { status: "failed", error: outcome.error };
    if (outcome.status === "exists") {
      return {
        status: "exists",
        id: outcome.config.id,
        label: outcome.config.label,
        file: outcome.file,
        hash: outcome.hash,
        ...(outcome.existingHash ? { existingHash: outcome.existingHash } : {}),
        active: this.activeTracker.source === "config" && this.activeTracker.file === outcome.file,
      };
    }
    if (this.store) setConfigLink(this.db, outcome.file, options.link ? { url: options.link, hash: outcome.hash } : undefined);
    this.readTrackerFolder();
    const note = this.store ? this.reloadActiveConfig() : undefined;
    this.integrations.emitIntegrations();
    const tracker = createConfigTracker(outcome.config, { hash: outcome.hash });
    return {
      status: "imported",
      id: outcome.config.id,
      label: outcome.config.label,
      file: outcome.file,
      hash: outcome.hash,
      replaced: outcome.replaced,
      reads: trackerReads(tracker),
      reserved: trackerReserved(tracker),
      ...(note ? { note } : {}),
    };
  }

  /**
   * From link… (D84): reads the config file an https link names and checks it as Import config… checks a picked file.
   * Nothing is written: a config that loads is kept under a token for Import, which writes exactly that text.
   */
  async checkTrackerLink(input: { url: string }): Promise<TrackerLinkCheck> {
    const fetch = this.options.trackerLinkFetch ?? ((url: string, init?: RequestInit) => globalThis.fetch(url, init));
    const read = await readConfigLink(input.url, fetch);
    if (!read.ok) return { status: "failed", error: read.error };
    const parsed = parseTrackerConfig(read.text);
    if (!parsed.ok) return { status: "invalid", link: read.link, url: read.url, errors: parsed.errors };
    const { config, hash } = parsed;
    const file = `${config.id}.json`;
    const there = importTarget(this.options.dataDir, config.id);
    if (there.present && there.folder) return { status: "failed", error: `${file} in the trackers folder is a folder, not a file.` };
    const now = Date.now();
    for (const [token, checked] of this.checkedLinks) if (now - checked.at > CHECKED_LINK_MS) this.checkedLinks.delete(token);
    while (this.checkedLinks.size >= MAX_CHECKED_LINKS) this.checkedLinks.delete(this.checkedLinks.keys().next().value!);
    const token = randomBytes(12).toString("hex");
    this.checkedLinks.set(token, { text: read.text, link: read.link, at: now });
    const tracker = createConfigTracker(config, { hash });
    return {
      status: "ready",
      token,
      link: read.link,
      url: read.url,
      id: config.id,
      label: config.label,
      file,
      hash,
      reads: trackerReads(tracker),
      reserved: trackerReserved(tracker),
      text: read.text,
      ...(there.present
        ? {
            exists: {
              ...(there.existingHash ? { existingHash: there.existingHash } : {}),
              active: this.activeTracker.source === "config" && this.activeTracker.file === file,
            },
          }
        : {}),
    };
  }

  /** Import after From link…: the text its check read goes into the trackers folder, as Import config… would put a file. */
  importTrackerLink(input: { token: string; replace?: boolean }): TrackerImportResult {
    const checked = this.checkedLinks.get(input.token);
    if (!checked || Date.now() - checked.at > CHECKED_LINK_MS) {
      this.checkedLinks.delete(input.token);
      return { status: "failed", error: "That check is too old, or ARIA restarted since. Check the link again." };
    }
    const result = this.importTrackerConfig(checked.text, { replace: input.replace ?? false, link: checked.link });
    if (result.status === "exists") return { status: "failed", error: `${result.file} is in the trackers folder now. Check the link again to replace it.` };
    if (result.status === "imported") this.checkedLinks.delete(input.token);
    return result;
  }

  /** The trackers folder (`<data folder>/trackers`), for the window's Open folder. */
  trackersFolder(): string {
    return trackersDir(this.options.dataDir);
  }

  /** `/tracker`: the configs and the active tracker, or `/tracker <id>`, `/tracker none` and `/tracker default` to switch. */
  private trackerCommand(arg: string): string {
    const word = arg.trim();
    const draft = /^new(?:\s+([\s\S]*))?$/i.exec(word);
    if (draft) return this.draftCommand((draft[1] ?? "").trim());
    if (word) {
      const lower = word.toLowerCase();
      const result = this.setActiveTracker(lower === "default" ? {} : lower === "none" ? { config: null } : { config: word });
      return result.ok ? result.message : result.error;
    }
    const { active, configs, notice } = this.listTrackers();
    const lines = ["**Task tracker**", `Active: ${describeActive(active)}`, ""];
    lines.push(...(configs.length > 0 ? ["Configs in ARIA's trackers folder:", ...describeListing(configs, active.file)] : ["No configs in ARIA's trackers folder."]));
    if (notice) lines.push("", notice);
    lines.push(
      "",
      "`/tracker <id>` switches to a config, `/tracker none` to no tracker, `/tracker default` to the tracker of your task data (or none, with no data). `/tracker new <server>` drafts a config from one of your servers.",
    );
    return lines.join("\n");
  }

  /** start_task's profile list and rule live in the tool's schema and description, so they're refreshed on change. */
  private async refreshConductorTools(): Promise<void> {
    // Counted, so a Conductor that was still opening with the old tools gets the new ones once it's open.
    this.toolsVersion++;
    await this.conductor?.setTools(this.conductorToolset()).catch((error: unknown) => this.notice("warning", `ARIA couldn't update its task tools: ${message(error)}`, "tools_refresh_failed"));
  }

  private taskToolDeps(): TaskToolDeps {
    return {
      profiles: () => this.profiles.list(),
      policy: () => this.profiles.policy(),
      agents: () => this.catalog.agents ?? [],
      skills: () => {
        const disabledSet = new Set(this.mcpConfigStore?.getState().disabledSkills ?? []);
        return (this.catalog.skills ?? []).map((s) => ({
          ...s,
          enabled: s.enabled !== false && !disabledSet.has(s.name),
        }));
      },
      startTask: async (input) => {
        const project = this.resolveProject(input.repo);
        this.assertInReferredProject(project);
        // Chats is an empty folder: a brief about a repository's code starts in its project (docs/sandbox-access-plan.md, A3).
        const rollout = this.policyStore.rollout();
        const elsewhere = project.id === 0 && rollout.codeLinks ? chatsRefusal(input.brief, this.db.listRepos(), "aria", { fetches: rollout.fetchForTasks }) : undefined;
        if (elsewhere) throw new Error(elsewhere);
        this.nameActivity(`${this.profiles.policy() === "ask" ? "Proposing" : "Starting"} a session in ${project.name}`);
        // A routine's sessions are for no message of yours.
        const messageId = this.inAutomatedTurn ? undefined : this.answering.id;
        const { profile, note } = this.profiles.forTask({
          ...(input.profile ? { requested: input.profile } : {}),
          startedBy: "aria",
          // A routine has no message of yours.
          ...(this.inAutomatedTurn ? {} : { lastUserMessage: this.answering.text }),
          ...(input.reason ? { reason: input.reason } : {}),
        });
        const allowedPaths = this.groundedPaths([...(input.allowedPaths ?? []), ...extractBriefPaths(input.brief)]);
        // A grant holds the real path, so a path asked for through a link or a short (8.3) name is compared as one too.
        const refused = (input.allowedPaths ?? []).filter((p) => !allowedPaths.some((allowed) => samePath(allowed, p) || samePath(allowed, realPath(p))));
        const notAllowed = refused.length ? { pathsNotAllowed: refused } : {};
        // Profile policy "ask" (§4.12): a proposal card, and nothing runs until you press Start.
        if (this.profiles.policy() === "ask") return { proposal: this.taskStarts.propose(project, { ...input, allowedPaths, messageId }, profile), ...notAllowed };
        const task = await this.tasks.start({
          project,
          brief: input.brief,
          title: input.title,
          profile,
          ...(note ? { profileNote: note } : {}),
          ...(input.agent?.trim() ? { agent: input.agent.trim() } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.base ? { baseBranch: input.base } : {}),
          ...(input.trackerTaskId ? { trackerTaskId: input.trackerTaskId } : {}),
          ...(input.where ? { where: input.where } : {}),
          ...(input.remote !== undefined ? { remote: input.remote } : {}),
          ...(allowedPaths.length ? { allowedPaths } : {}),
          ...(input.extraContext ? { extraContext: input.extraContext } : {}),
          ...(input.files?.length ? { files: input.files } : {}),
          ...(messageId ? { messageId } : {}),
          startedBy: "aria",
        });
        if (messageId) this.startedFor(messageId, task);
        return { task, ...notAllowed };
      },
      listTasks: () => this.tasks.list(),
      findTask: (ref) => this.tasks.find(ref),
      messageTask: async (ref, text, steer, agent) => {
        const found = this.tasks.find(ref);
        if (agent !== undefined) await this.tasks.setAgent(found.id, agent);
        return this.tasks.message(found.id, text, steer, undefined, this.groundedPaths(extractBriefPaths(text)));
      },
      setTaskAgent: (ref, agent) => this.tasks.setAgent(this.tasks.find(ref).id, agent),
      answerQuestion: (ref, answer) => {
        const item = this.tasks.byShortId(ref);
        if (item && item.kind !== "question") throw new Error(`${ref} isn't a question. Use the tool for that kind of item.`);
        const task = item?.task ?? this.tasks.find(ref);
        if (!task.question) throw new Error(`${task.title} isn't waiting for an answer.`);
        const choice = task.question.choices?.find((c) => c.trim().toLowerCase() === answer.trim().toLowerCase());
        // ARIA's words, not yours: they're never offered for "Save as memory".
        this.tasks.answer(task.id, task.question.id, choice ?? answer, choice === undefined, "aria");
      },
      decidePermission: (id, decision, note) => {
        const item = this.pendingOf(id, "permission");
        if (decision !== "reject") this.assertNamedByUser(item.shortId, "approve");
        this.tasks.decidePermission(item.task.id, item.itemId, decision === "approve_for_task" ? "task" : decision === "approve" ? "once" : "reject", note);
      },
      reviewPlan: async (id, decision, mode, feedback) => {
        const item = this.pendingOf(id, "plan");
        if (decision === "approve") this.assertNamedByUser(item.shortId, "approve");
        await this.tasks.reviewPlan(item.task.id, item.itemId, decision === "approve" ? (mode ?? "autopilot") : decision, feedback);
      },
      continueBudget: (id, credits) => {
        const item = this.pendingOf(id, "budget");
        this.assertNamedByUser(item.shortId, "continue");
        this.tasks.continueBudget(item.task.id, credits);
      },
      cancelTask: (ref) => this.tasks.cancel(this.tasks.find(ref).id),
      cleanupTask: (ref) => this.tasks.cleanup(this.tasks.find(ref).id),
      setTrackerTask: (ref, trackerTaskId) => this.tasks.setTrackerTask(this.tasks.find(ref).id, trackerTaskId),
      // Only proposes (D19, D22): a card you confirm; nothing is pushed or opened by this.
      ...(this.prs
        ? {
            openPr: async (ref: string, title?: string) => {
              const card = await this.prs!.propose(this.tasks.find(ref).id, "aria", title);
              return { card: card.id };
            },
          }
        : {}),
    };
  }

  // ── pull requests (PLAN.md §4.3, §4.4, item 3, D41–D44) ─────────────────────────────────────────────────────

  /** Open PR on a task's Done card: its PR card (made, or worked out again). */
  async proposePr(taskId: string): Promise<void> {
    if (!this.prs) throw new Error("GitHub isn't set up in this run of ARIA.");
    await this.prs.propose(taskId, "you");
  }

  /** Your click on the PR card: push and open, exactly as the card shows it with your edits. */
  async confirmPr(input: { cardId: string; revision: number; title: string; body: string; draft: boolean; openOn: { owner: string; repo: string }; workflowsChecked: boolean }): Promise<void> {
    if (!this.prs) throw new Error("GitHub isn't set up in this run of ARIA.");
    await this.prs.confirm(input);
  }

  /** Switches the GitHub account on a `pr_confirm` card (and optionally saves it on the project). */
  async setPrAccount(input: {
    cardId: string;
    revision: number;
    account: string;
    rememberProject?: boolean;
    title?: string;
    body?: string;
    draft?: boolean;
    openOn?: { owner: string; repo: string };
  }): Promise<void> {
    await this.github.setPrAccount(input);
  }

  dismissPr(cardId: string): void {
    if (!this.prs) throw new Error("GitHub isn't set up in this run of ARIA.");
    this.prs.dismiss(cardId);
  }

  // ── Fix it and Address comments (item 4, D45–D53) ────────────────────────────────────────────────────────────

  private get fix(): CiFixes {
    if (!this.fixes) throw new Error("GitHub isn't set up in this run of ARIA.");
    return this.fixes;
  }

  /** Fix it on a red CI card: your click. */
  async fixCi(cardId: string): Promise<void> {
    await this.fix.fixCi(cardId);
  }

  /** Address comments on a review card: your click (`ticked`: D51's extra tick). */
  async addressReview(cardId: string, ticked: boolean): Promise<void> {
    await this.fix.addressReview(cardId, ticked);
  }

  /** Start on ARIA's proposal (D48). */
  async startFixProposal(cardId: string, revision: number, ticked: boolean): Promise<void> {
    await this.fix.startProposal(cardId, revision, ticked);
  }

  dismissFixProposal(cardId: string): void {
    this.fix.dismissProposal(cardId);
  }

  /** "Fix it uses" (D47). */
  setCiFixProfile(profileId: string | null): void {
    this.profiles.setCiFix(profileId);
    this.emitProfiles();
  }

  /** You pressed Start on a proposal, with its profile or another one (and optional agent) you picked. */
  startProposal(cardId: string, profileId?: string, agent?: string | null): Promise<Task> {
    return this.taskStarts.startProposal(cardId, profileId, agent);
  }

  dismissProposal(cardId: string): void {
    this.taskStarts.dismissProposal(cardId);
  }

  /** Clears a card or notice from the chat timeline. */
  dismissCard(cardId: string): void {
    const item = this.db.getTimelineItem(cardId);
    if (!item || (item.kind !== "card" && item.kind !== "notice")) return;
    if (item.kind === "card" && item.cardType === "outlook_mail") {
      this.outlookWatcher?.dismissMessage(item.payload.messageId);
    }
    if (item.kind === "card" && item.cardType === "inbox_batch") this.proactive.batchDismissed(item);
    if (this.db.deleteTimelineItem(cardId)) {
      this.emit({ type: "timeline_removed", id: cardId });
    }
  }

  /** A project by name (any letter case), folder, `owner/repo`, or a unique part of its name. */
  private resolveProject(ref: string): Project {
    const query = ref.trim().toLowerCase();
    if (query === "chats" || query === "chat" || query === "general" || query === "general chat") {
      return this.chatProject();
    }
    const projects = this.db.listRepos().filter((p) => !p.hidden);
    const folder = path.isAbsolute(ref) ? projects.find((p) => samePath(p.path, ref)) : undefined;
    if (folder) return folder;
    // Only folders are unique: two projects can have one name, or be clones of one repository.
    const named = projects.filter((p) => p.name.toLowerCase() === query);
    const exact = named.length > 0 ? named : projects.filter((p) => p.owner && p.repo && `${p.owner}/${p.repo}`.toLowerCase() === query);
    if (exact.length === 1) return exact[0]!;
    if (exact.length > 1) throw new Error(`"${ref}" is more than one project: ${exact.map((p) => p.path).join(", ")}. Which one? Give its folder path.`);
    const partial = projects.filter((p) => p.name.toLowerCase().includes(query));
    if (partial.length === 1) return partial[0]!;
    if (partial.length > 1) throw new Error(`"${ref}" matches several projects: ${partial.map((p) => p.name).join(", ")}. Which one?`);
    throw new Error(`There's no project called "${ref}". Use list_repos to see the projects.`);
  }

  // ── tasks (from the window) ─────────────────────────────────────────────────────────────────────────────────
  // What you do on cards and in the session view goes into ARIA's next digest, so it never contradicts you.

  /** A task you start yourself (New session or "Rerun with…"): your profile choice is used as is. */
  startTask(input: Parameters<TaskStarts["startTask"]>[0]): Promise<Task> {
    return this.taskStarts.startTask(input);
  }

  /** Links or clears a tracker task ID on an ARIA task (from the window, Phase 5B). */
  setTaskTracker(taskId: string, trackerTaskId: string | null): Task {
    const updated = this.tasks.setTrackerTask(taskId, trackerTaskId);
    // With no tracker only an unlink gets here (a link can't be read), and it names no tracker.
    this.digest.add(
      updated.trackerTaskId
        ? `You linked "${updated.title}" (${updated.repoName}) to ${this.tracker.label} task ${updated.trackerTaskId}.`
        : isNoTracker(this.tracker)
          ? `You unlinked the task tracker task from "${updated.title}" (${updated.repoName}).`
          : `You unlinked the ${this.tracker.label} task from "${updated.title}" (${updated.repoName}).`,
    );
    return updated;
  }

  // ── Work tracking, activities and mapping rules (Phase 5B, PLAN.md §4.14, §8) ────────────────────────────────

  private get activityCollector(): ActivityCollector {
    if (!this.collector) throw new Error("ARIA engine isn't started");
    return this.collector;
  }

  async listActivities(input: { since?: number; until?: number; repoId?: number; source?: ActivitySource; scanGit?: boolean } = {}): Promise<Activity[]> {
    if (input.scanGit !== false && (!input.source || input.source === "git")) {
      await this.activityCollector.scanLocalGitActivities({
        ...(input.since !== undefined ? { since: input.since } : {}),
        ...(input.until !== undefined ? { until: input.until } : {}),
        ...(input.repoId !== undefined ? { repoId: input.repoId } : {}),
      }).catch(this.logFailure("Scanning local git activity"));
    }
    return this.activityCollector.listActivities({
      ...(input.since !== undefined ? { since: input.since } : {}),
      ...(input.until !== undefined ? { until: input.until } : {}),
      ...(input.repoId !== undefined ? { repoId: input.repoId } : {}),
      ...(input.source ? { source: input.source } : {}),
    });
  }

  async scanGitActivities(options: { since?: number; until?: number; repoId?: number; force?: boolean } = {}): Promise<number> {
    return this.activityCollector.scanLocalGitActivities(options);
  }

  listTimeRules(): TimeRule[] {
    return this.db.listTimeRules(this.tracker.id);
  }

  saveTimeRule(input: {
    id?: string;
    kind: TimeRuleKind;
    repoId?: number;
    pattern: string;
    matchMode?: TimeRuleMatchMode;
    trackerTaskId?: string;
    trackerTaskTitle?: string;
    defaultMinutes?: number | null;
    createdFrom?: "you" | "correction";
    enabled?: boolean;
  }): TimeRule {
    if (input.kind === "repo" && input.repoId !== undefined && !this.db.getRepo(input.repoId)) {
      throw new Error("That project doesn't exist anymore.");
    }
    const validated = validateTimeRuleInput(this.tracker, input);
    let id = input.id;
    if (id) {
      if (!this.db.getTimeRule(id)) throw new Error("That mapping rule doesn't exist anymore.");
    } else {
      const existing = this.db.listTimeRules(this.tracker.id);
      if (existing.length >= MAX_TIME_RULES) {
        throw new Error(`You have ${MAX_TIME_RULES} mapping rules, the most ARIA keeps: delete one first.`);
      }
      id = randomUUID();
    }
    const saved = this.db.saveTimeRule(this.tracker.id, { id, ...validated });
    this.emit({ type: "time_rules", timeRules: this.db.listTimeRules(this.tracker.id) });
    return saved;
  }

  deleteTimeRule(id: string): void {
    if (!this.db.deleteTimeRule(id)) throw new Error("That mapping rule doesn't exist anymore.");
    this.emit({ type: "time_rules", timeRules: this.db.listTimeRules(this.tracker.id) });
  }

  // ── Timekeeper and Timesheet draft (Phase 5C, PLAN.md §4.12, §4.14, §5.4) ────────────────────────────────────

  private get timekeeperRunner(): TimekeeperRunner {
    if (!this.timekeeper) throw new Error("ARIA engine isn't started");
    return this.timekeeper;
  }

  timekeeperSettings(): TimekeeperSettings {
    const stored = this.store ? this.db.getSetting<Partial<TimekeeperSettings>>("timekeeper.settings") : undefined;
    return timekeeperSettingsFrom(this.onRuntimeOf("timekeeper", stored), this.modelsFor("timekeeper"), this.options.defaultModel);
  }

  setTimekeeperSettings(patch: Partial<TimekeeperSettings>): TimekeeperSettings {
    const current = this.timekeeperSettings();
    const next = patchedTimekeeperSettings(current, patch, this.modelsFor("timekeeper"));
    this.db.setSetting("timekeeper.settings", this.keptModel("timekeeper", "timekeeper.settings", current, next));
    this.emit({ type: "timekeeper", timekeeper: next });
    this.emitNativeRuntime();
    if (patch.timesheetTime && next.timesheetTime) {
      this.scheduler?.syncDailyTimesheetTime(next.timesheetTime);
    }
    if (this.timekeeper) {
      this.emit({ type: "today_time", todayTime: this.timekeeper.todaySummary() });
    }
    return next;
  }

  prepareTimesheet(date?: string): Promise<TimesheetCardPayload> {
    return this.timekeeperRunner.prepare(date);
  }

  updateTimesheetEntry(given: {
    date: string;
    entryId?: string;
    addNew?: boolean;
    start?: string;
    end?: string;
    minutes?: number;
    trackerTaskId?: string;
    trackerTaskTitle?: string;
    trackerProjectId?: string;
    trackerCustomerId?: string;
    comment: string;
    sources?: TimesheetSourceRef[];
  }): TimesheetCardPayload {
    // With no tracker a row has times and a comment only: a task named anyway is left out, not an error.
    const input = isNoTracker(this.tracker) ? Object.fromEntries(Object.entries(given).filter(([key]) => !key.startsWith("tracker"))) as typeof given : given;
    const payload = this.timekeeperRunner.updateEntry(input);
    const updated = input.entryId
      ? payload.entries.find((e) => e.id === input.entryId)
      : payload.entries.reduce<TimesheetCardPayload["entries"][number] | undefined>(
          (latest, e) => (!latest || e.createdAt >= latest.createdAt ? e : latest),
          undefined,
        );
    const span = input.start && input.end ? `${input.start}–${input.end}` : updated ? `${updated.minutes}m (${updated.start}–${updated.end})` : `${input.minutes ?? 15}m`;
    this.digest.add(
      `[timesheet] You updated your timesheet draft for ${input.date} (${span}${input.trackerTaskId ? ` → ${this.tracker.label} task ${input.trackerTaskId}` : ""}).`,
    );
    return payload;
  }

  confirmTimesheetEntry(date: string, entryId: string): TimesheetCardPayload {
    const payload = this.timekeeperRunner.confirmEntry(date, entryId);
    this.digest.add(`[timesheet] You confirmed a row on your timesheet draft for ${date}.`);
    return payload;
  }

  deleteTimesheetEntry(date: string, entryId: string): TimesheetCardPayload {
    const payload = this.timekeeperRunner.deleteEntry(date, entryId);
    this.digest.add(`[timesheet] You removed a row from your timesheet draft for ${date}.`);
    return payload;
  }

  acceptTimesheetRuleOffer(date: string, offerId: string): TimesheetCardPayload {
    return this.timekeeperRunner.acceptRuleOffer(date, offerId);
  }

  dismissTimesheetRuleOffer(date: string, offerId: string): TimesheetCardPayload {
    return this.timekeeperRunner.dismissRuleOffer(date, offerId);
  }

  getTimeView(date?: string): TimeViewState {
    return this.timekeeperRunner.getTimeView(date);
  }

  resolveTimesheetTasks(date?: string): Promise<TimesheetCardPayload> {
    return this.timekeeperRunner.resolveMissingTaskIdsForDate(date);
  }

  submitTimesheet(date: string, entryIds?: string[]): Promise<TimeRegisteredCardPayload> {
    return this.timekeeperRunner.submit(date, entryIds);
  }

  updateRegisteredEntry(input: {
    date: string;
    trackerEntryId: string;
    start: string;
    end: string;
    trackerTaskId: string;
    trackerTaskTitle?: string;
    trackerProjectId?: string;
    trackerCustomerId?: string;
    comment: string;
  }): Promise<TimesheetCardPayload> {
    return this.timekeeperRunner.updateRegisteredEntry(input);
  }

  deleteRegisteredEntries(input: {
    date: string;
    trackerEntryIds: string[];
    confirmed: boolean;
  }): Promise<TimesheetCardPayload> {
    return this.timekeeperRunner.deleteRegisteredEntries(input);
  }

  /** A message you typed in a task's session view. */
  async messageTask(taskId: string, text: string, steer: boolean, attachments?: AttachmentItem[]): Promise<void> {
    const task = this.tasks.get(taskId);
    const cleanAttachments = this.sanitizeAttachments(attachments);
    if (!text.trim() && cleanAttachments.length === 0) {
      throw new Error("Write a message or attach a file first.");
    }
    this.lastUserMessage = text;
    await this.tasks.message(taskId, text, steer, undefined, this.yourPaths(text), cleanAttachments);
    if (text.trim()) this.rememberYours(taskId, { kind: "message", text });
    const suffix = formatAttachmentDigestSuffix(cleanAttachments);
    if (task) this.digest.add(`You told "${task.title}" directly${steer ? " (steering its current step)" : ""}: ${quote(text || "attached files")}${suffix}`);
  }

  /**
   * R1: "Ask it to repair" on a Done or PR card. The message is ARIA's, built from what it counted on the task's record,
   * so the task's own file names never pass as your words: they aren't remembered, offered as a memory, put in the
   * digest, or granted to the sandbox as paths (as paths in your messages are). Taken from the record as it's sent, so
   * the other card's button asks nothing again.
   */
  async repairEncoding(taskId: string): Promise<void> {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("That task doesn't exist anymore.");
    const damage = this.tasks.takeEncodingDamage(taskId);
    if (!damage) throw new Error("There's nothing to repair: ARIA already asked this task, or found no damaged text when it last finished.");
    try {
      await this.tasks.message(taskId, encodingRepairMessage(damage), false);
    } catch (error) {
      this.tasks.restoreEncodingDamage(taskId, damage);
      throw error;
    }
    this.digest.add(`You asked "${task.title}" to repair text it damaged with a wrong encoding: ${encodingDamageText(damage)}`);
  }

  answerQuestion(taskId: string, questionId: string, answer: string, wasFreeform: boolean, attachments?: AttachmentItem[]): void | Promise<void> {
    const task = this.tasks.get(taskId);
    const cleanAttachments = this.sanitizeAttachments(attachments);
    if (!answer.trim() && cleanAttachments.length === 0) {
      throw new Error("Write an answer or attach a file first.");
    }
    const result = this.tasks.answer(taskId, questionId, answer, wasFreeform, "you", cleanAttachments);
    // Your own words when it's none of the choices (worked out here: the window's wasFreeform isn't what counts).
    const choices = task?.question?.id === questionId ? (task.question.choices ?? []) : [];
    if (answer.trim() && !choices.some((c) => c.trim().toLowerCase() === answer.trim().toLowerCase())) {
      this.rememberYours(taskId, { kind: "answer", text: answer, questionId });
    }
    this.lastUserMessage = answer;
    const shortId = task?.question?.id === questionId ? task.question.shortId : "its question";
    const suffix = formatAttachmentDigestSuffix(cleanAttachments);
    if (task) this.digest.add(`You answered ${shortId} from "${task.title}" on its card: ${quote(answer || "attached files")}${suffix}`);
    return result;
  }

  decidePermission(
    taskId: string,
    permissionId: string,
    decision: PermissionDecision,
    note?: string,
    options?: { project?: boolean; attachments?: AttachmentItem[] },
  ): void | Promise<void> {
    const task = this.tasks.get(taskId);
    const pending = task?.permissions?.find((p) => p.id === permissionId);
    const cleanAttachments = decision === "reject" ? this.sanitizeAttachments(options?.attachments) : [];
    const result = this.tasks.decidePermission(taskId, permissionId, decision, note, {
      ...(options?.project !== undefined ? { project: options.project } : {}),
      ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
    });
    if (task && pending) {
      const always = options?.project ? "saved as an exact sandbox exception for its project" : "saved as an exact sandbox exception";
      const verb = decision === "reject" ? "rejected" : decision === "task" ? "approved for the rest of the task" : decision === "always" ? always : "approved";
      const suffix = formatAttachmentDigestSuffix(cleanAttachments);
      this.digest.add(`You ${verb} ${pending.shortId} from "${task.title}" (${quote(pending.what)})${note?.trim() ? `, saying ${quote(note)}` : ""}${suffix}.`);
    }
    return result;
  }

  decideConductorPermission(input: {
    cardId: string;
    permissionId: string;
    decision: ConductorPermissionDecision;
    note?: string;
    rules?: Array<{ match: string; exact: boolean }>;
    confirmOverride?: boolean;
  }): void {
    if (!this.conductorPermissions) throw new Error("ARIA engine isn't started");
    this.conductorPermissions.decide(input);
  }

  revokeConductorGrant(grantId: string): void {
    if (!this.conductorPermissions) throw new Error("ARIA engine isn't started");
    this.conductorPermissions.revokeGrant(grantId);
  }

  async stopConductorCommand(cardId?: string): Promise<void> {
    if (!this.conductorPermissions) throw new Error("ARIA engine isn't started");
    await this.conductorPermissions.stopCommand(cardId);
  }

  async reviewPlan(taskId: string, planId: string, decision: PlanDecision, feedback?: string, attachments?: AttachmentItem[]): Promise<void> {
    const task = this.tasks.get(taskId);
    const plan = task?.plan?.id === planId ? task.plan : undefined;
    const cleanAttachments = decision === "revise" ? this.sanitizeAttachments(attachments) : [];
    await this.tasks.reviewPlan(taskId, planId, decision, feedback, cleanAttachments.length ? cleanAttachments : undefined);
    if (task && plan) {
      const suffix = formatAttachmentDigestSuffix(cleanAttachments);
      const what =
        decision === "revise"
          ? `asked "${task.title}" to revise its plan ${plan.shortId}: ${quote(feedback?.trim() || "attached files")}${suffix}`
          : decision === "cancel"
            ? `cancelled "${task.title}" at its plan ${plan.shortId}`
            : `approved the plan ${plan.shortId} of "${task.title}"; it carries it out in ${decision} mode`;
      this.digest.add(`You ${what}.`);
    }
  }

  revokeGrant(taskId: string, grantId: string): void {
    this.tasks.revokeGrant(taskId, grantId);
  }

  /** Your words to a task from the window (never ARIA's): what "Save as memory" is offered on. */
  private rememberYours(taskId: string, words: Omit<YourWords, "id" | "at">): void {
    try {
      this.tasks.recordYours(taskId, words);
    } catch {
      // The task is gone meanwhile: nothing to offer it on.
    }
  }

  yourWords(taskId: string): YourWords[] {
    return this.tasks.yours(taskId);
  }

  async cancelTask(taskId: string): Promise<void> {
    const task = this.tasks.get(taskId);
    await this.tasks.cancel(taskId);
    if (task && !["done", "failed", "cancelled"].includes(task.state)) this.digest.add(`You stopped "${task.title}".`);
  }

  /** "Wrong project?" on a session's card. */
  moveTask(taskId: string, repoId: number): Promise<Task> {
    return this.taskStarts.move(taskId, repoId);
  }

  async discardTask(taskId: string): Promise<void> {
    const task = this.tasks.get(taskId);
    await this.tasks.discard(taskId);
    if (task) this.digest.add(`You discarded "${task.title}" (${task.repoName}): its worktree, branch and session are gone.`);
  }

  retryTask(taskId: string): void {
    const task = this.tasks.get(taskId);
    this.tasks.retry(taskId);
    if (task) this.digest.add(`You retried "${task.title}".`);
  }

  resumeInterrupted(): void {
    this.tasks.resumeInterrupted();
    this.digest.add("You resumed the interrupted tasks.");
  }

  dismissInterrupted(): void {
    this.tasks.dismissInterrupted();
    this.digest.add("You stopped the interrupted tasks.");
  }

  continueBudget(taskId: string, addCredits: number): void {
    const task = this.tasks.get(taskId);
    this.tasks.continueBudget(taskId, addCredits);
    if (task) this.digest.add(`You raised the budget of "${task.title}"${task.budgetShortId ? ` (${task.budgetShortId})` : ""} by ${addCredits} credits; it continues.`);
  }

  async setTaskModel(taskId: string, model: string, reasoningEffort?: string): Promise<void> {
    const task = this.tasks.get(taskId);
    await this.tasks.setModel(taskId, model, reasoningEffort);
    if (task) this.digest.add(`You switched "${task.title}" to ${model}${reasoningEffort ? ` · ${reasoningEffort}` : ""}.`);
  }

  async setTaskAgent(taskId: string, agent: string | null): Promise<Task> {
    const updated = await this.tasks.setAgent(taskId, agent);
    this.digest.add(
      `You switched "${updated.title}" to ${updated.agent ? `agent ${updated.agent}` : "the default coding agent"}.`,
    );
    return updated;
  }

  getTranscript(taskId: string): Promise<TranscriptEntry[]> {
    return this.tasks.transcript(taskId);
  }

  /** A page of a task's transcript for the session view (P4): read whole, sent a page at a time. */
  async getTranscriptPage(input: z.infer<typeof TranscriptPageInput>): Promise<TranscriptPage> {
    return transcriptPage(await this.tasks.transcript(input.taskId), input);
  }

  getTaskDiff(taskId: string): Promise<TaskDiff> {
    return this.tasks.diff(taskId);
  }

  getTaskFile(taskId: string, filePath: string): Promise<TaskFile | null> {
    return Promise.resolve(this.tasks.file(taskId, filePath));
  }

  /** The folder to open in an editor (main opens it). */
  taskWorktree(taskId: string): string {
    const task = this.tasks.get(taskId);
    if (!task?.worktreePath) throw new Error("This task has no worktree.");
    return task.worktreePath;
  }

  // ── worker profiles ─────────────────────────────────────────────────────────────────────────────────────────

  private emitProfiles(): void {
    const ciFix = this.profiles.ciFixId();
    this.emit({ type: "profiles", profiles: this.profiles.list(), policy: this.profiles.policy(), ...(ciFix ? { ciFixProfileId: ciFix } : {}) });
  }

  async saveProfile(input: ProfileInput): Promise<Profile> {
    const before = input.id ? (this.profiles.get(input.id)?.instructions ?? "") : "";
    const profile = this.profiles.save(input);
    // Its instructions are a prompt too (Customize › Prompts keeps their versions).
    this.prompts.recordProfileEdit(profile.id, before, profile.instructions ?? "");
    this.emitProfiles();
    await this.refreshConductorTools();
    return profile;
  }

  /** A profile's own instructions; nothing for one that isn't there yet. */
  profileInstructions(profileId: string | undefined): string {
    return (profileId ? this.profiles.get(profileId)?.instructions : undefined) ?? "";
  }

  async deleteProfile(profileId: string): Promise<void> {
    this.profiles.delete(profileId);
    this.emitProfiles();
    await this.refreshConductorTools();
  }

  setDefaultProfile(profileId: string): void {
    this.profiles.setDefault(profileId);
    this.emitProfiles();
  }

  async setProfilePolicy(policy: ProfilePolicy): Promise<void> {
    this.profiles.setPolicy(policy);
    this.emitProfiles();
    await this.refreshConductorTools();
  }

  // ── permissions and the sandbox (Customize › Permissions; PLAN.md §4.8, D20) ───────────────────────────────

  private extensionReadableRoots(): string[] {
    const mcpState = this.mcpConfigStore?.getState() ?? EMPTY_MCP_CONFIG;
    const extra = [
      ...mcpState.pluginDirectories,
      ...(mcpState.skillDirectories ?? []),
      ...(mcpState.agentDirectories ?? []),
    ];
    return copilotExtensionReadonlyPaths(extra);
  }

  /** How ARIA's git asks a project's remotes: the account it signs in as, and nothing of the repository's runs (refs.ts). */
  private refFetchOptions(repoId?: number): RefFetchOptions {
    const project = repoId !== undefined ? this.db.getRepo(repoId) : undefined;
    const resolved = project && this.options.github?.kind === "github.com" ? this.github.resolveAccountForProject(project) : undefined;
    const ghPath = resolved?.login ? findGh(process.env)[0] : undefined;
    return {
      hooksPath: this.noHooksDir(),
      ...(this.options.fetchFromLocalRemotes ? { allowLocalRemotes: true } : {}),
      ...(resolved?.login && ghPath ? { githubAccount: resolved.login, otherAccounts: this.github.otherAccountsFor(resolved), ghPath } : {}),
    };
  }

  /**
   * An empty folder in ARIA's data for `core.hooksPath` while ARIA fetches for a task (docs/sandbox-access-plan.md, B2):
   * no hook of the repository's runs. Tasks can't write in ARIA's data (it's never granted).
   */
  private noHooksDir(): string {
    const dir = path.join(this.options.dataDir, "git-no-hooks");
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /**
   * The sandbox for a task's session: none when this PC can't run it or its project's setting is Off (C1 in
   * docs/sandbox-access-plan.md; the switch in Customize › Permissions when the project has none); an error (so the
   * task doesn't run unconfined) when it should be sandboxed and ARIA can't set it up. The project's own hosts and
   * paths (C2) come on top of everyone's.
   */
  private async sandboxFor(task: {
    repoPath: string;
    worktreePath: string;
    repoId?: number;
    profile?: SandboxProfile;
    sessionDir?: string;
    allowedPaths?: string[];
    allowedHosts?: string[];
    nonGit?: boolean;
  }): Promise<WorkerSandbox | undefined> {
    const settings = this.policyStore.sandbox();
    const profile = task.profile ?? this.policyStore.taskProfile(task.repoId);
    if (profile === "off") return undefined;
    if (!this.sandboxSupport.supported) {
      if (!this.needsSandbox()) return undefined;
      const { reason, fix } = this.sandboxSupport;
      throw new Error(`On a server tasks only run in the sandbox, which doesn't work here${reason ? `: ${reason}` : ""}.${fix ? ` ${fix}` : ""}`);
    }
    const project = this.policyStore.activeProjectSandbox(task.repoId);
    if (!this.dirs) throw new Error(`ARIA's folder for tasks couldn't be set up${this.dirsError ? ` (${this.dirsError})` : ""}, so the task can't be sandboxed`);
    // The shell script points at the caches; written again in case your NuGet folder moved.
    prepareAriaDirs(this.dirs);
    return sandboxSpec({
      repoPath: task.repoPath,
      worktree: task.worktreePath,
      dirs: this.dirs,
      allowedHosts: [...new Set([...settings.allowedHosts, ...(project?.allowedHosts ?? []), ...(task.allowedHosts ?? [])])],
      allowedPaths: [...settings.allowedPaths, ...(project?.allowedPaths ?? []), ...(task.allowedPaths ?? [])],
      ...(profile === "workspace" ? { workspace: true } : {}),
      ...(task.sessionDir ? { sessionDir: task.sessionDir } : {}),
      ...(task.nonGit ? { nonGit: true } : {}),
      extraReadonly: this.extensionReadableRoots(),
      runtimeTools: this.options.runtime.sandboxToolPaths(),
      protectedDirs: [this.options.dataDir],
      env: this.taskEnvironment,
    });
  }

  /** On Linux, what the runtime and every command of a task get as their environment: the known part of yours, as your login shell has it. */
  private async linuxEnvironment(): Promise<Record<string, string> | undefined> {
    this.taskEnvironment = undefined;
    // Only for a runtime that runs commands: a scripted one in a test needs no login shell.
    if (process.platform !== "linux" || !this.options.runtime.runSandboxed) return undefined;
    // A service has what its administrator gave it (/etc/aria/aria.env), and no shell you sign in to.
    this.taskEnvironment = this.options.host === "service" ? { ...runtimeEnv(), TZ: timeZoneNow() } : runtimeEnv(await loginEnvironment());
    return this.taskEnvironment;
  }

  /**
   * Whether tasks can run in the sandbox. On Linux the runtime only looks for the programs it needs; whether the system lets them work
   * shows when one runs, so ARIA tries one small command there and looks at what it could do.
   */
  private async checkSandbox(): Promise<SandboxSupport> {
    const { runtime } = this.options;
    const support = await runtime.sandboxSupport();
    if (process.platform !== "linux" || !this.dirs || !runtime.runSandboxed) return support;
    const { detail, ...tried } = support.supported
      ? await trySandbox(this.dirs, runtime.runSandboxed.bind(runtime), { runtimeTools: runtime.sandboxToolPaths(), protectedDirs: [this.options.dataDir], env: this.taskEnvironment })
      : await whyNoSandbox(support.reason ?? "", runtime.runSandboxed.bind(runtime), this.dirs.base);
    if (!tried.supported) this.fileLogger?.warn("engine", "The sandbox doesn't work here", { reason: tried.reason, ...(detail ? { detail } : {}) });
    return tried;
  }

  /** Looked at each time: it's solved without starting ARIA again. A scripted runtime has no sandbox to speak of. */
  private sandboxNames(): NameTrouble | undefined {
    return process.platform === "linux" && this.options.runtime.runSandboxed ? nameTrouble() : undefined;
  }

  /** "Always allow this" on a sandbox card: for every project, or only for `repoId`'s (C2). */
  private persistSandboxException(exception: SandboxPermission, repoId?: number): void {
    if (!exception.persistent) throw new Error("That sandbox block cannot be saved safely.");
    if (repoId !== undefined && !this.db.getRepo(repoId)) throw new Error("This task's project can't have exceptions of its own: save it for every project, or allow it for this task.");
    const settings = this.policyStore.sandbox();
    const project = repoId !== undefined ? (this.policyStore.projectSandbox(repoId) ?? { repoId, allowedHosts: [], allowedPaths: [] }) : undefined;
    if (exception.persistent === "path") {
      if (exception.access !== "read") throw new Error("Only read-only sandbox paths can be saved.");
      const safe = grantablePaths([exception.target], [this.options.dataDir]);
      if (safe.length !== 1) throw new Error("That path is too broad or reaches protected data, so it cannot be saved.");
      if (project) this.policyStore.setProjectSandbox(project.repoId, { allowedPaths: [...project.allowedPaths, safe[0]!] });
      else this.policyStore.setSandbox({ allowedPaths: [...settings.allowedPaths, safe[0]!] });
    } else {
      if (exception.access !== "network") throw new Error("Only exact sandbox hosts can be saved.");
      const host = exception.target.trim().toLowerCase();
      if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host) || host.includes("..") || host === "localhost" || host === "127.0.0.1") {
        throw new Error("That host cannot be saved as an exact sandbox exception.");
      }
      if (project) this.policyStore.setProjectSandbox(project.repoId, { allowedHosts: [...project.allowedHosts, host] });
      else this.policyStore.setSandbox({ allowedHosts: [...settings.allowedHosts, host] });
    }
    this.emitPolicy();
  }

  policySettings(): PolicySettings {
    const settings = this.policyStore.sandbox();
    return {
      rules: this.policyStore.rules(),
      ...(this.policyStore.usesDefaults() ? { usesDefaults: true } : {}),
      sandbox: {
        supported: this.sandboxSupport.supported,
        ...(this.sandboxSupport.reason ? { reason: this.sandboxSupport.reason } : {}),
        ...(this.sandboxSupport.fix ? { fix: this.sandboxSupport.fix } : {}),
        ...(this.needsSandbox() ? { required: true } : {}),
        enabled: settings.enabled,
        allowedHosts: settings.allowedHosts,
        allowedPaths: settings.allowedPaths,
        projects: this.policyStore.projectSandboxes(),
        rollout: this.policyStore.rollout(),
      },
    };
  }

  private emitPolicy(): PolicySettings {
    const policy = this.policySettings();
    this.emit({ type: "policy", policy });
    return policy;
  }

  /** Your rules apply to the next permission request; sandbox changes to sessions opened from now on. */
  savePolicyRules(rules: readonly RuleInput[]): PolicySettings {
    this.policyStore.saveRules(rules);
    return this.emitPolicy();
  }

  resetPolicyRules(): PolicySettings {
    this.policyStore.resetRules();
    return this.emitPolicy();
  }

  /** What saving this rule would say (D26), with your other rules (a Never rule it runs past). */
  checkRule(input: { match: string; effect: "auto" | "ask" | "never"; exact?: boolean | undefined; scope?: RuleScope | undefined }): RuleCheck {
    return checkRule(input, this.policyStore.rules());
  }

  ruleOffers(taskId: string): RuleOffer[] {
    return this.tasks.offers(taskId);
  }

  /**
   * "Always allow this": the offer's rules as you edited them, saved to your rules. The scope and what it overrides
   * come from the stored offer, not the window, and every save check runs again (D26–D28); running past a Never rule
   * of yours needs your confirmation.
   */
  acceptOffer(input: { taskId: string; offerId: string; rules: Array<{ match: string; exact: boolean }>; confirmOverride?: boolean | undefined }): PolicySettings {
    const offer = this.tasks.offer(input.taskId, input.offerId);
    if (offer.overrides?.length && !input.confirmOverride) {
      throw new Error(`It runs although your Never rule ${offer.overrides.map((o) => `\`${o.match}\``).join(" and ")} refuses it now: confirm that first.`);
    }
    const existing = this.policyStore.rules();
    for (const rule of input.rules) {
      const { problems } = checkRule({ match: rule.match, effect: "auto", exact: rule.exact, scope: offer.scope }, existing);
      if (problems.length > 0) throw new Error(`\`${rule.match.trim()}\`: ${problems[0]}`);
    }
    const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    this.policyStore.saveRules(applyOffer(existing, offer, input.rules, { note: `Allowed with “Always allow”, ${date}` }));
    const where = offer.scope === "unsandboxed" ? "every task (outside the sandbox too)" : offer.scope === "sandboxed" ? "every sandboxed task" : "every task";
    this.digest.add(`You let ${input.rules.map((r) => `\`${r.match.trim()}\``).join(" and ")} run on its own in ${where} ("Always allow this").`);
    return this.emitPolicy();
  }

  /**
   * One-step "Approve & always allow" on a waiting permission card: validates that the request is still waiting for
   * this offer, saves the offer's rules, and approves the waiting permission (plus any waiting siblings it now covers).
   */
  approveAndSaveOffer(input: {
    taskId: string;
    permissionId: string;
    offerId: string;
    rules: Array<{ match: string; exact: boolean }>;
    confirmOverride?: boolean | undefined;
  }): PolicySettings {
    const task = this.tasks.get(input.taskId);
    const waiting = task?.permissions?.find((p) => p.id === input.permissionId);
    if (!waiting) throw new Error("That request was already decided, or the task stopped waiting for it.");
    if (waiting.offerId !== input.offerId) throw new Error("That rule offer doesn't belong to this permission request.");
    if (waiting.everyTime) throw new Error(`${waiting.shortId} asks every time: approve it once, or reject it.`);
    const policy = this.acceptOffer({
      taskId: input.taskId,
      offerId: input.offerId,
      rules: input.rules,
      confirmOverride: input.confirmOverride,
    });
    this.tasks.approvePermissionWithSavedOffer(input.taskId, input.permissionId, input.offerId);
    return policy;
  }

  // ── memory (D23 & Phase 6A: notes for task briefs and ARIA's own prompt; Customize › Memory) ────────────────

  memoryState(): MemoryState {
    const memories = this.db.listMemories();
    const visibleIds = new Set(this.db.listRepos().filter((r) => !r.hidden).map((r) => r.id));
    const projects = [...new Set(memories.flatMap((m) => (m.scope === "project" && m.repoId !== undefined ? [m.repoId] : [])))];
    const leftOut = [...projects, null]
      .map((repoId) => ({ repoId, ids: briefNotes(memories, repoId).leftOut.map((m) => m.id) }))
      .filter((entry) => entry.ids.length > 0);
    const conductorLeftOut = conductorNotes(memories, visibleIds).leftOut.map((m) => m.id);
    return {
      memories,
      templateUsesMemory: /\{\{\s*memory\s*\}\}/.test(this.prompts.active("brief")),
      conductorUsesMemory: /\{\{\s*memory\s*\}\}/.test(this.prompts.active("conductor")),
      leftOut,
      ...(conductorLeftOut.length > 0 ? { conductorLeftOut } : {}),
    };
  }

  private emitMemories(): void {
    this.emit({ type: "memories", memory: this.memoryState() });
  }

  /**
   * "Save as memory" (or a note typed in Customize › Memory, or an edit there): one line in your own words. Where it
   * came from is worked out here, from your words the engine kept; nothing the window says about it is taken as is.
   */
  saveMemory(input: { id?: string | undefined; text: string; scope: MemoryScope; repoId?: number | undefined; from?: { chatItemId: string } | { taskId: string; wordsId: string } | { cardId: string } | undefined }): Memory {
    const text = input.text.trim();
    const problem = memoryProblem(text);
    if (problem) throw new Error(problem);
    if (input.scope === "project" && (input.repoId === undefined || !this.db.getRepo(input.repoId))) throw new Error("Pick the project it's for.");
    const repoId = input.scope === "project" ? input.repoId : undefined;
    let saved: Memory;
    if (input.id) {
      const existing = this.db.getMemory(input.id);
      if (!existing) throw new Error("That note doesn't exist anymore.");
      saved = this.db.saveMemory({ id: existing.id, scope: input.scope, repoId, text, source: existing.source });
    } else {
      if (this.db.listMemories().length >= MEMORIES_MAX) throw new Error(`You have ${MEMORIES_MAX} notes, the most ARIA keeps: delete one first.`);
      saved = this.db.saveMemory({ id: randomUUID(), scope: input.scope, repoId, text, source: this.memorySource(input.from) });
    }
    this.emitMemories();
    return saved;
  }

  private memorySource(from: { chatItemId: string } | { taskId: string; wordsId: string } | { cardId: string } | undefined): MemorySource {
    const notYours = "Only your own words to a task can be saved as a note.";
    const titleOf = (taskId: string, fallback?: string) => this.tasks.get(taskId)?.title ?? fallback;
    const source = (kind: MemorySource["kind"], at: number, taskId?: string, title?: string): MemorySource => ({ kind, at, ...(taskId ? { taskId } : {}), ...(title ? { taskTitle: title } : {}) });
    if (!from) return source("typed", Date.now());
    if ("chatItemId" in from) {
      const item = this.db.getTimelineItem(from.chatItemId);
      // Only your messages straight to a task (reply-to, @mention) are routed; a picked choice isn't your words.
      if (!item || item.kind !== "chat" || item.role !== "user" || !item.routedTo || item.routedTo.choice) throw new Error(notYours);
      return source(item.routedTo.action === "answer" ? "answer" : "message", item.createdAt, item.routedTo.taskId, titleOf(item.routedTo.taskId, item.routedTo.title));
    }
    if ("wordsId" in from) {
      const words = this.tasks.yours(from.taskId).find((w) => w.id === from.wordsId);
      if (!words) throw new Error(notYours);
      return source(words.kind, words.at, from.taskId, titleOf(from.taskId));
    }
    const card = this.db.getTimelineItem(from.cardId);
    if (!card || card.kind !== "card" || card.cardType !== "task_question" || card.payload.answeredBy !== "you" || !card.payload.freeform) throw new Error(notYours);
    return source("answer", card.updatedAt ?? card.createdAt, card.payload.taskId, titleOf(card.payload.taskId));
  }

  deleteMemory(id: string): void {
    if (!this.db.deleteMemory(id)) throw new Error("That note doesn't exist anymore.");
    this.emitMemories();
  }

  setSandbox(patch: Partial<SandboxSettings>): PolicySettings {
    this.policyStore.setSandbox(patch);
    return this.emitPolicy();
  }

  /**
   * A project's sandbox setting and exceptions (C1, C2). A looser setting than the one its tasks get now needs
   * `confirm`, which the window asks you for with what it opens. It applies to the project's tasks that start or
   * continue from now on; a running session keeps the sandbox it opened with.
   */
  setProjectSandbox(input: ProjectSandboxPatch & { repoId: number; confirm?: boolean | undefined }): PolicySettings {
    const project = this.db.getRepo(input.repoId);
    if (!project) throw new Error("That project isn't in ARIA any more.");
    if (input.profile !== undefined) {
      const before = this.policyStore.profileFor(input.repoId);
      const after = input.profile ?? (this.policyStore.sandbox().enabled ? "workspace" : "off");
      if (SANDBOX_PROFILES.indexOf(after) > SANDBOX_PROFILES.indexOf(before) && !input.confirm) {
        throw new Error(`${SANDBOX_PROFILE_LABELS[after]} for ${project.name} needs your confirmation: ${SANDBOX_PROFILE_OPENS[after]}`);
      }
    }
    const { repoId, confirm: _confirm, ...patch } = input;
    const before = this.policyStore.profileFor(repoId);
    this.policyStore.setProjectSandbox(repoId, patch);
    const after = this.policyStore.profileFor(repoId);
    if (after !== before) this.digest.add(`You set the sandbox for ${project.name} to ${SANDBOX_PROFILE_LABELS[after]}.`);
    return this.emitPolicy();
  }

  /**
   * docs/sandbox-access-plan.md's rollout switches (Phase D). Off brings back how ARIA worked before that behaviour,
   * without changing your rules or sandbox settings; a running session keeps the tools and sandbox it opened with.
   */
  setSandboxRollout(patch: Partial<SandboxRollout>): PolicySettings {
    const before = this.policyStore.rollout();
    const after = this.policyStore.setRollout(patch);
    for (const key of Object.keys(SANDBOX_ROLLOUT_LABELS) as Array<keyof SandboxRollout>) {
      if (after[key] !== before[key]) this.digest.add(`You turned ${after[key] ? "on" : "off"} "${SANDBOX_ROLLOUT_LABELS[key].label}" (Customize › Permissions › Rolling out).`);
    }
    return this.emitPolicy();
  }

  // ── integrations (Customize › Integrations; PLAN.md §4.13, D22, D30–D34) ─────────────────────────────────────
  // The work is in integrations/integrations.ts; the rest of the engine reads what it knows through these getters.

  private get catalog(): Catalog {
    return this.integrations.catalog;
  }

  private get toolRules(): StoredRule[] {
    return this.integrations.toolRules;
  }

  private get scopes(): Scopes {
    return this.integrations.scopes;
  }

  private get mcpConfigStore(): McpConfigStore | undefined {
    return this.integrations.mcpConfigStore;
  }

  private get mcpClient(): McpDirectClient | undefined {
    return this.integrations.mcpClient;
  }

  integrationsState(): IntegrationsState {
    return this.integrations.integrationsState();
  }

  refreshIntegrations(): Promise<IntegrationsState> {
    return this.integrations.refreshIntegrations();
  }

  setIntegrationRule(input: { server: string; wireName: string; scope: IntegrationScope; effect: ToolRuleEffect | null }): IntegrationsState {
    return this.integrations.setIntegrationRule(input);
  }

  moveIntegrationRules(input: { from: string; to: string }): IntegrationsState {
    return this.integrations.moveIntegrationRules(input);
  }

  forgetIntegrationServer(input: { server: string }): IntegrationsState {
    return this.integrations.forgetIntegrationServer(input);
  }

  importCliMcp(input: { overwriteAriaEdits?: boolean } = {}): Promise<{
    state: IntegrationsState;
    imported: number;
    updated: number;
    skipped: number;
  }> {
    return this.integrations.importCliMcp(input);
  }

  setMcpKeepInSync(input: { keepInSync: boolean } | boolean): Promise<IntegrationsState> {
    return this.integrations.setMcpKeepInSync(input);
  }

  saveMcpServer(input: z.infer<typeof SaveMcpServerInput>): IntegrationsState {
    return this.integrations.saveMcpServer(input);
  }

  removeMcpServer(input: { server: string } | string): IntegrationsState {
    return this.integrations.removeMcpServer(input);
  }

  setMcpServerToken(input: { server: string; bearerToken: string | null }): IntegrationsState {
    return this.integrations.setMcpServerToken(input);
  }

  testMcpServer(input: { server: string } | string): Promise<IntegrationTestResult> {
    return this.integrations.testMcpServer(input);
  }

  signIn(server: string, as?: "aria"): Promise<{ url?: string; host?: string; connected?: boolean; userCode?: string }> {
    return this.integrations.signIn(server, as);
  }

  /** Sets (or with `clientId: null` forgets) the app ARIA signs in to a server as, for its own sign-in. */
  setAriaSignInApp(input: { server: string; clientId: string | null; tenant?: string; useCode?: boolean }): IntegrationsState {
    return this.integrations.setAriaSignInApp(input);
  }

  cancelSignIn(): Promise<void> {
    return this.integrations.cancelSignIn();
  }

  finishSignIn(server: string, address: string): Promise<void> {
    return this.integrations.finishSignIn(server, address);
  }

  // ── marketplaces, plugins, agents & skills (Customize › Integrations) ────────────────────────────────────────

  addMarketplace(input: { source: string } | string): Promise<{ state: IntegrationsState; name: string }> {
    return this.plugins.addMarketplace(input);
  }

  removeMarketplace(input: { name: string; force?: boolean }): Promise<{
    state: IntegrationsState;
    removed: boolean;
    dependentPlugins?: string[];
  }> {
    return this.plugins.removeMarketplace(input);
  }

  browseMarketplace(input: { name: string } | string): Promise<{ plugins: MarketplaceCatalogPlugin[] }> {
    return this.plugins.browseMarketplace(input);
  }

  refreshMarketplaces(input: { name?: string } = {}): Promise<IntegrationsState> {
    return this.plugins.refreshMarketplaces(input);
  }

  installPlugin(input: { source: string } | string): Promise<{
    state: IntegrationsState;
    plugin: InstalledPluginItem;
    skillsInstalled: number;
    postInstallMessage?: string;
    deprecationWarning?: string;
  }> {
    return this.plugins.installPlugin(input);
  }

  uninstallPlugin(input: { name: string; directSourceId?: string }): Promise<IntegrationsState> {
    return this.plugins.uninstallPlugin(input);
  }

  updatePlugin(input: { name?: string } = {}): Promise<{
    state: IntegrationsState;
    updatedCount: number;
    message?: string;
  }> {
    return this.plugins.updatePlugin(input);
  }

  setPluginEnabled(input: { name: string; enabled: boolean }): Promise<IntegrationsState> {
    return this.plugins.setPluginEnabled(input);
  }

  setSkillEnabled(input: { name: string; enabled: boolean }): Promise<IntegrationsState> {
    return this.plugins.setSkillEnabled(input);
  }

  addPluginDirectory(input: { path: string } | string): Promise<IntegrationsState> {
    return this.plugins.addPluginDirectory(input);
  }

  removePluginDirectory(input: { path: string } | string): Promise<IntegrationsState> {
    return this.plugins.removePluginDirectory(input);
  }

  addSkillDirectory(input: { path: string } | string): Promise<IntegrationsState> {
    return this.plugins.addSkillDirectory(input);
  }

  removeSkillDirectory(input: { path: string } | string): Promise<IntegrationsState> {
    return this.plugins.removeSkillDirectory(input);
  }

  addAgentDirectory(input: { path: string } | string): Promise<IntegrationsState> {
    return this.plugins.addAgentDirectory(input);
  }

  removeAgentDirectory(input: { path: string } | string): Promise<IntegrationsState> {
    return this.plugins.removeAgentDirectory(input);
  }

  // ── prompts (Customize › Prompts; PLAN.md §5.3) ─────────────────────────────────────────────────────────────
  // The brief template applies to the next task; ARIA's prompt from your next message on (ensureCurrentPrompt).

  listPrompts(): PromptInfo[] {
    return this.prompts.list();
  }

  promptHistory(name: string): PromptVersion[] {
    return this.prompts.history(name);
  }

  savePrompt(name: string, text: string, note?: string): PromptInfo {
    return this.afterPromptChange(name, this.prompts.save(name, text, note));
  }

  rollbackPrompt(name: string, version: number): PromptInfo {
    return this.afterPromptChange(name, this.prompts.rollback(name, version));
  }

  resetPrompt(name: string): PromptInfo {
    return this.afterPromptChange(name, this.prompts.reset(name));
  }

  private afterPromptChange(name: string, info: PromptInfo): PromptInfo {
    // A profile's instructions are part of the profile.
    if (name.startsWith("profile:")) this.emitProfiles();
    // Whether briefs or ARIA's own prompt get your notes depends on {{memory}} in their templates.
    if (name === "brief" || name === "conductor") this.emitMemories();
    return info;
  }

  // ── search (Phase 6A, PLAN.md §5.2, §10 Phase 6A) ────────────────────────────────────────────────────────────

  /**
   * Searches across session transcripts (tasks and ARIA's own conversation), tasks, projects, and memories.
   * Plain code over SQLite (`session_transcripts`, `tasks`, `repos`, `memories`): zero model calls.
   * Lazily backfills `session_transcripts` once for any pre-Phase-6A session that hasn't been indexed yet.
   */
  async search(input: { query: string; scope?: SearchScope; repoId?: number; limit?: number }): Promise<SearchResults> {
    if (input.query.trim() && (!input.scope || input.scope === "all" || input.scope === "transcripts")) {
      await this.tasks.ensureTranscriptsIndexed(input.repoId);
      if (input.repoId === undefined && this.conductor && !this.db.isTranscriptBackfilled("conductor")) {
        try {
          await this.inspector.readHistory(this.conductor);
        } catch {
          // Leave un-backfilled so a subsequent search retries.
        }
      }
    }
    return searchAria(input, {
      tracker: () => this.tracker,
      projects: () => this.db.listRepos(),
      tasks: () => this.tasks.list(),
      memories: () => this.db.listMemories(),
      timeline: () => this.db.listTimeline(),
      searchTranscriptEntries: (tokens, options) => this.db.searchTranscriptEntries(tokens, options),
      hasTranscriptMessage: (ownerId, kind, text) => this.db.hasTranscriptMessage(ownerId, kind, text),
    });
  }

  // ── Automations, Reminders, Morning Brief and Utility Model (Phase 6B, PLAN.md §4.12, §5.2, §5.4, §10 Phase 6B)

  private get schedulerRunner(): Scheduler {
    if (!this.scheduler) throw new Error("ARIA engine isn't started");
    return this.scheduler;
  }

  utilitySettings(): UtilitySettings {
    const stored = this.store ? this.db.getSetting<Partial<UtilitySettings>>("utility.settings") : undefined;
    return utilitySettingsFrom(this.onRuntimeOf("utility", stored), this.modelsFor("utility"), this.options.defaultModel);
  }

  /**
   * A stored model (the Utility model, the Timekeeper's) as the same model on the runtime its kind runs on now (D96):
   * Copilot's claude-haiku-5.5 is ARIA's own anthropic/claude-haiku-5-5. None when that runtime doesn't have it, so the
   * default. The stored model stays until you pick another (`keptModel`), so it's back when the kind moves back.
   */
  private onRuntimeOf<T extends { model?: string; reasoningEffort?: string }>(kind: SessionKind, stored: Partial<T> | undefined): Partial<T> | undefined {
    const runtime = this.options.runtime.nameFor?.(kind);
    if (!stored?.model || !runtime || this.models.length === 0) return stored;
    const model = sameModelOn(stored.model, runtime, this.models);
    if (model === stored.model) return stored;
    const { model: _elsewhere, reasoningEffort: _itsEffort, ...rest } = stored;
    // The same settings, only the model (and its effort) changed: still a Partial<T>.
    return (model ? { ...rest, model, ...(stored.reasoningEffort ? { reasoningEffort: stored.reasoningEffort } : {}) } : rest) as Partial<T>;
  }

  /**
   * What to store of a kind's saved settings (D96): as saved, but when the stored model is the other runtime's and the
   * saved model and effort are only what it comes to on the kind's runtime now (`onRuntimeOf`), unchanged, the stored ones
   * stay, so they're back when the kind moves back. Saving the work hours while the Timekeeper runs on ARIA's own runtime
   * keeps the Copilot model you picked. A model of the kind's own runtime is stored as saved, as before D96.
   */
  private keptModel<T extends { model?: string; reasoningEffort?: string }>(kind: SessionKind, key: string, current: T, next: T): T {
    const stored = this.db.getSetting<Partial<T>>(key);
    const runtime = this.options.runtime.nameFor?.(kind);
    if (!stored?.model || !runtime || modelRuntime(stored.model) === runtime) return next;
    if (next.model !== current.model || next.reasoningEffort !== current.reasoningEffort) return next;
    const { model: _onThisRuntime, reasoningEffort: _itsEffort, ...rest } = next;
    return { ...rest, model: stored.model, ...(stored.reasoningEffort ? { reasoningEffort: stored.reasoningEffort } : {}) } as T;
  }

  setUtilitySettings(patch: Partial<UtilitySettings>): UtilitySettings {
    const current = this.utilitySettings();
    const next = patchedUtilitySettings(current, patch, this.modelsFor("utility"));
    this.db.setSetting("utility.settings", this.keptModel("utility", "utility.settings", current, next));
    this.emit({ type: "utility", utility: next });
    this.emitNativeRuntime();
    this.proactive.aiChanged();
    return next;
  }

  listRoutines(): Routine[] {
    return this.schedulerRunner.listRoutines();
  }

  saveRoutine(input: {
    id?: string;
    name: string;
    cron: string;
    prompt?: string;
    enabled?: boolean;
    runOnFirstOpen?: boolean;
  }): Routine {
    return this.schedulerRunner.saveRoutine({ ...input, createdBy: "you" });
  }

  toggleRoutine(input: { id: string; enabled?: boolean; runOnFirstOpen?: boolean }): Routine {
    return this.schedulerRunner.toggleRoutine(input);
  }

  runRoutine(id: string): Promise<Routine> {
    return this.schedulerRunner.runRoutine(id);
  }

  deleteRoutine(id: string): void {
    this.schedulerRunner.deleteRoutine(id);
  }

  listReminders(): Reminder[] {
    return this.schedulerRunner.listReminders();
  }

  createReminder(input: { text: string; inMinutes?: number; at?: string }): Reminder {
    return this.schedulerRunner.createReminder({ ...input, createdBy: "you" });
  }

  snoozeReminder(reminderId: string, minutes: number): Reminder {
    return this.schedulerRunner.snoozeReminder(reminderId, minutes);
  }

  dismissReminder(reminderId: string): Reminder {
    return this.schedulerRunner.dismissReminder(reminderId);
  }

  deleteReminder(reminderId: string): void {
    this.schedulerRunner.deleteReminder(reminderId);
  }

  // ── Onboarding, Copilot CLI Doctor & Release Notes ───────────────────────────────────────────────────────────

  appVersion(): string {
    return this.options.appVersion?.trim() || DEFAULT_APP_VERSION;
  }

  /** ARIA, or ARIA Preview for a pre-release version (D94): which releases it updates to, and where its worktrees go. */
  appEdition(): AppEdition {
    return editionForVersion(this.appVersion());
  }

  releases(): readonly ReleaseNoteEntry[] {
    return this.options.releases ?? RELEASES;
  }

  availableUpdate(): AvailableUpdateInfo | undefined {
    return this.updates.availableUpdate();
  }

  /**
   * Check now (D80): reads GitHub's latest release, or in ARIA Preview its newest pre-release (D94). It also runs at
   * start and every 6 hours, unless that's turned off. You asked, so Later doesn't hide an update it finds.
   */
  async checkForAppUpdate(): Promise<UpdateCheckResult> {
    const result = await this.updates.checkNow();
    if (result.status === "available" && this.store && this.onboardingState().updateSnooze) {
      this.setOnboardingState({ updateSnooze: null });
    }
    return result;
  }

  /**
   * Update now (D80): the download starts, and its progress comes as `update_status`. `whenIdle`: Update when
   * they're done, the installer starts once no task is in progress.
   */
  installUpdate(options: { whenIdle?: boolean } = {}): void {
    this.updates.install(options);
  }

  /** Cancel on an update that waits for the tasks (D80). */
  cancelUpdate(): void {
    this.updates.cancel();
  }

  /** Later (D80): the update bar stays hidden for the available version for a day. */
  snoozeUpdate(): OnboardingState {
    const update = this.updates.availableUpdate();
    if (!update) return this.onboardingState();
    const until = (this.options.attentionClock ?? realClock).now() + UPDATE_SNOOZE_MS;
    return this.setOnboardingState({ updateSnooze: { version: update.version, until } });
  }

  logDir(): string {
    return path.join(this.options.dataDir, "logs");
  }

  onboardingState(): OnboardingState {
    if (!this.store) {
      return {
        lastSeenVersion: this.appVersion(),
        dismissedWhatsNewVersion: this.appVersion(),
        setupCompleted: false,
        tourCompleted: false,
        updatedAt: Date.now(),
      };
    }
    const stored = this.db.getSetting<OnboardingState>("onboarding.state");
    return (
      stored ?? {
        lastSeenVersion: this.appVersion(),
        dismissedWhatsNewVersion: this.appVersion(),
        setupCompleted: false,
        tourCompleted: false,
        updatedAt: Date.now(),
      }
    );
  }

  setOnboardingState(patch: {
    setupCompleted?: boolean;
    tourCompleted?: boolean;
    lastSeenVersion?: string;
    dismissedWhatsNewVersion?: string;
    dismissedAvailableUpdateVersion?: string;
    /** null: Later is over (Check now found the update). */
    updateSnooze?: { version: string; until: number } | null;
  }): OnboardingState {
    const current = this.onboardingState();
    const now = (this.options.attentionClock ?? realClock).now();
    const next: OnboardingState = {
      ...current,
      ...(patch.setupCompleted !== undefined ? { setupCompleted: patch.setupCompleted } : {}),
      ...(patch.tourCompleted !== undefined ? { tourCompleted: patch.tourCompleted } : {}),
      ...(patch.lastSeenVersion !== undefined ? { lastSeenVersion: patch.lastSeenVersion } : {}),
      ...(patch.dismissedWhatsNewVersion !== undefined
        ? { dismissedWhatsNewVersion: patch.dismissedWhatsNewVersion }
        : {}),
      ...(patch.dismissedAvailableUpdateVersion !== undefined
        ? { dismissedAvailableUpdateVersion: patch.dismissedAvailableUpdateVersion }
        : {}),
      ...(patch.updateSnooze ? { updateSnooze: { ...patch.updateSnooze } } : {}),
      updatedAt: now,
    };
    if (patch.updateSnooze === null) delete next.updateSnooze;
    this.db.setSetting("onboarding.state", next);
    this.emit({ type: "onboarding", onboarding: next });
    return next;
  }

  async runDoctor(): Promise<DoctorReport> {
    let wtPath: string | undefined;
    let wtError: string | undefined;
    try {
      wtPath = this.worktreeRoot();
    } catch (error) {
      wtError = message(error);
    }
    const report = await runDoctor({
      tracker: () => this.tracker,
      now: () => (this.options.attentionClock ?? realClock).now(),
      status: () => this.status,
      conductorSettings: () => (this.store ? this.conductorSettings() : {}),
      models: () => this.listModels(),
      runtimeAlive: async () => (this.runtimeStarted ? this.options.runtime.isAlive().catch(() => false) : false),
      runtimeFallback: () => (this.runtimeStarted ? this.options.runtime.runtimeFallback?.() : undefined),
      worktreeRoot: () => ({
        ...(wtPath ? { path: wtPath } : {}),
        ...(this.dirsError ?? wtError ? { error: this.dirsError ?? wtError } : {}),
      }),
      projectsCount: () => (this.store ? this.db.listRepos().filter((r) => !r.hidden).length : 0),
      sandbox: () =>
        this.store
          ? this.policySettings().sandbox
          : { ...this.sandboxSupport, enabled: true, allowedHosts: [], allowedPaths: [] },
      sandboxNames: () => this.sandboxNames(),
      github: () => this.watchers?.githubState() ?? { status: "off", inbox: false },
      integrations: () => this.integrationsState(),
      trackerRead: () => this.trackerWatcher?.view(),
      ...(this.options.devices ? { devices: this.options.devices } : {}),
      keys: () => this.pc.keys,
      windowSandbox: () => this.pc.windowSandbox,
      logDir: this.logDir(),
      command: this.options.command,
    });
    this.latestDoctorReport = report;
    if (!this.stopped) {
      this.emit({ type: "doctor", doctor: report });
    }
    return report;
  }

  /**
   * Executes a custom `"prompt"` routine on the Conductor when idle, with `this.activeRoutineTurn` set so user-gated
   * tools (`decide_permission` approve, `review_plan` approve, `continue_budget`, `remember`, `forget`, `remind_me`,
   * `schedule_routine`) are refused during the automated turn (D65).
   */
  private async runPromptRoutine(routine: Routine): Promise<string> {
    const promptText = routine.prompt?.trim();
    if (!promptText) throw new Error("This routine has no prompt configured.");

    const waitDeadline = Date.now() + 30_000;
    while ((this.status.state !== "ready" || this.inAutomatedTurn) && !this.stopped) {
      if (Date.now() > waitDeadline) {
        throw new Error("ARIA was busy with another conversation turn.");
      }
      await this.statusChange(ROUTINE_RECHECK_MS);
    }
    if (this.stopped || !this.conductor || this.status.state !== "ready" || this.inAutomatedTurn) {
      throw new Error("ARIA isn't ready right now.");
    }

    const turnState: { error?: string; reply?: string } = {};
    this.activeRoutineTurn = turnState;
    let timedOut = false;
    try {
      await this.ensureCurrentPrompt();
      const conductor = this.conductor;
      if (!conductor || this.status.state !== "ready") {
        throw new Error("ARIA isn't ready right now.");
      }

      const text = `[Scheduled routine: ${routine.name}] ${promptText}`;
      const digest = this.nextDigest();
      const prompt = withDigest(text, digest.text);
      this.addToTimeline({
        kind: "chat",
        id: randomUUID(),
        role: "user",
        content: text,
        createdAt: Date.now(),
        routineId: routine.id,
        ...(digest.text ? { digest: digest.text } : {}),
      });
      const sent = { prompt, text, ...(digest.text ? { digest: digest.text } : {}) };
      this.inspector.promptSent(sent);

      this.setStatus({ ...this.status, state: "busy" });
      try {
        await conductor.send(prompt);
        this.digestSent(digest);
      } catch (error) {
        this.inspector.promptNotSent(sent);
        this.turnNotSent();
        throw error;
      }

      const isBusy = () => this.status.state === "busy";
      const turnDeadline = Date.now() + 60_000;
      while (isBusy() && !this.stopped) {
        if (Date.now() > turnDeadline) {
          timedOut = true;
          await conductor.abort().catch(ignoreCleanupFailure);
          const abortDeadline = Date.now() + 5_000;
          while (isBusy() && !this.stopped && Date.now() <= abortDeadline) {
            await this.statusChange(ROUTINE_RECHECK_MS);
          }
          throw new Error("The scheduled routine timed out after 60 seconds and was aborted.");
        }
        await this.statusChange(ROUTINE_RECHECK_MS);
      }

      if (turnState.error) {
        throw new Error(turnState.error);
      }

      return turnState.reply ?? "Completed.";
    } finally {
      if (!timedOut || (this.status.state as string) !== "busy") {
        if (this.activeRoutineTurn === turnState) {
          this.activeRoutineTurn = undefined;
        }
      }
    }
  }
}
