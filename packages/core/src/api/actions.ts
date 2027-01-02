/**
 * Everything a client of ARIA can ask of it, in one table: the desktop window reaches it over IPC, and other devices are to
 * reach it over the network (docs/lan-access-plan.md). Per action: how its input is checked, what it does, and
 * its level, which says who may ask for it from another device. The window itself may ask for all of them.
 *
 * The table's type wants every action of `CHANNELS` in it, with a level, and an answer that fits `AriaApi`: a new action
 * can't be forgotten here.
 */
import {
  AcceptOfferInput,
  AddMarketplaceInput,
  AnswerQuestionInput,
  ApproveAndSaveOfferInput,
  BrowseMarketplaceInput,
  CardIdInput,
  CheckRuleInput,
  CheckSettingsInput,
  CheckTrackerLinkInput,
  CiFixProfileInput,
  CloneProjectInput,
  FinishSignInInput,
  ConductorTranscriptInput,
  ConfirmActionInput,
  ConfirmPrInput,
  ConfirmTimesheetEntryInput,
  ConfirmWorkflowDispatchInput,
  ContinueBudgetInput,
  CreateProjectInput,
  CreateReminderInput,
  DecideConductorPermissionInput,
  DecideFilterRuleInput,
  DecidePairingInput,
  DecidePermissionInput,
  DeleteRegisteredEntriesInput,
  DeleteTimeRuleInput,
  DeleteTimesheetEntryInput,
  DeviceIdInput,
  DirectoryPathInput,
  DismissPrInput,
  DraftReplyInput,
  DraftTrackerInput,
  ExportSettingsInput,
  FilterFeedbackInput,
  FilterLogInput,
  FinishDraftInput,
  FixInput,
  GetAttachmentPreviewInput,
  ImportCliMcpInput,
  ImportSettingsInput,
  ImportTrackerDraftInput,
  ImportTrackerLinkInput,
  ImportTrackerTextInput,
  InstallPluginInput,
  InstallUpdateInput,
  IntegrationServerInput,
  ListActivitiesInput,
  ListBranchesInput,
  ListPcFoldersInput,
  MarkInboxBatchInput,
  MemoryIdInput,
  MessageTaskInput,
  MoveTaskInput,
  MoveIntegrationRulesInput,
  MyWorkInput,
  OpenCliTerminalInput,
  OpenExternalInput,
  OpenPairingInput,
  PcFolderInput,
  PlanTrackerTaskInput,
  PrepareTimesheetInput,
  ProfileIdInput,
  PromptNameInput,
  ProposalInput,
  ProposePrInput,
  RefreshMarketplacesInput,
  ReminderIdInput,
  RemoveMarketplaceInput,
  RemoveMcpServerInput,
  RemoveProjectInput,
  ReplyInput,
  ResolveFilePathsInput,
  ReviewPlanInput,
  RevokeConductorGrantInput,
  RevokeGrantInput,
  RewriteDraftInput,
  RollbackPromptInput,
  RoutineIdInput,
  SaveMcpServerInput,
  SaveMemoryInput,
  SavePastedAttachmentInput,
  SavePolicyRulesInput,
  SaveProfileInput,
  SavePromptInput,
  SaveRoutineInput,
  SaveSettingsFileInput,
  SaveTimeRuleInput,
  SearchQueryInput,
  SendMessageInput,
  SetActiveTrackerInput,
  SetAnthropicApiKeyInput,
  SetAriaSignInAppInput,
  SetAttentionInput,
  SetBudgetSettingsInput,
  SetConductorModelInput,
  SetDeviceAccessInput,
  SetInboxWatchInput,
  SetIntegrationRuleInput,
  SetKeyStoreInput,
  SetLanAccessInput,
  SetLanPinInput,
  SetTimeZoneInput,
  SetLocalModelsInput,
  SetMcpKeepInSyncInput,
  SetMcpServerTokenInput,
  SetNativeCreditRateInput,
  SetOnboardingStateInput,
  SetOpenAIApiKeyInput,
  SetPhonePushSecretsInput,
  SetPluginEnabledInput,
  SetPrAccountInput,
  SetProactiveInput,
  SetProfilePolicyInput,
  SetProjectGitHubAccountInput,
  SetProjectSandboxInput,
  SetSandboxInput,
  SetSandboxRolloutInput,
  SetSkillEnabledInput,
  SetTaskAgentInput,
  SetTaskModelInput,
  SetTaskTrackerInput,
  SetTelegramBotTokenInput,
  SetTimekeeperSettingsInput,
  SetTranscriptRetentionInput,
  SetUtilitySettingsInput,
  SetVoiceCloudApiKeyInput,
  SetWorkflowDispatchAccountInput,
  SignInInput,
  SnoozeReminderInput,
  StartFixProposalInput,
  StartSuggestionInput,
  StartTaskInput,
  StopConductorCommandInput,
  SubmitTimesheetInput,
  SuggestionIdInput,
  SuggestionProjectInput,
  SynthesizeSpeechInput,
  TaskFileInput,
  TaskIdInput,
  TestMcpServerInput,
  TimeViewGetInput,
  TimesheetRuleOfferInput,
  ToggleRoutineInput,
  TranscribeAudioInput,
  TranscriptPageInput,
  TryFilterRulesInput,
  TryTrackerInput,
  UiPatchInput,
  UninstallPluginInput,
  UpdatePluginInput,
  UpdateRegisteredEntryInput,
  UpdateTimesheetEntryInput,
  WatchDefaultBranchInput,
  WatchIdInput,
  WatchPullRequestInput,
  type ActionName,
  type AriaApi,
  type DeviceAccess,
  type LanCheckItem,
  type LanState,
  type OpenedFolder,
  type ResolvedAttachment,
  type SettingsText,
  type TrackerImportResult,
} from "@aria/protocol";
import type { z } from "zod";
import type { AriaEngine } from "../engine.ts";
import { Decisions } from "./decisions.ts";

/**
 * What another device needs before it may ask for an action:
 * - `look`: only reads;
 * - `act`: what you do every day, a click on a card included;
 * - `sensitive`: loosens a safety rule, holds a secret, or brings in code or instructions that ARIA then runs with;
 * - `pc`: needs someone at the PC's own screen, so no other device can ask for it (it gets something else instead).
 */
export type ActionLevel = "look" | "act" | "sensitive" | "pc";

/** The device that asks, and the page it has open there. */
export interface Asker {
  /** The name you gave it. */
  device: string;
  page: string;
}

export interface Action<Result = unknown> {
  /** Its level when that's the same for every input. */
  readonly fixedLevel?: ActionLevel;
  /** The level of this action with this input. Throws on an input that isn't valid, as `run` does. */
  level(arg: unknown): ActionLevel;
  /** Checks the input, then does it. `asker`: another device; nothing for ARIA's own window. */
  run(arg: unknown, asker?: Asker): Result | Promise<Result>;
}

/** What `AriaApi` promises for an action; for one that promises nothing, whatever the engine returns is fine. */
type ApiAnswer<Name extends ActionName> = Awaited<ReturnType<NonNullable<AriaApi[Name]>>>;
type ActionAnswer<Name extends ActionName> = [ApiAnswer<Name>] extends [void] ? unknown : ApiAnswer<Name>;

export type ActionTable = { readonly [Name in ActionName]: Action<ActionAnswer<Name>> };

/** What needs the PC's own screen: dialogs, its clipboard, its browser, its folders. */
export interface Shell {
  /** Nothing when it's canceled. */
  pickFolder(title: string): Promise<string | undefined>;
  pickFiles(title: string): Promise<string[]>;
  readClipboardFiles(): Promise<ResolvedAttachment[]>;
  openExternal(url: string): void;
  /** Left out where there's no browser (a server): whoever asked gets the page, and opens it. */
  openSignInPage?(url: string): void;
  openInEditor(folder: string): Promise<void>;
  openFolder(kind: "trackers" | "logs", folder: string): Promise<OpenedFolder>;
  openCliTerminal(target: z.infer<typeof OpenCliTerminalInput>["target"]): { launched: boolean; error?: string };
  /** Linux: where your keys are kept (the desktop app's linux/key-store.ts). */
  setKeyStore(to: z.infer<typeof SetKeyStoreInput>["to"]): Promise<void>;
  /** Picks a tracker config's file, asks before it replaces one, and has the engine import it. */
  importTrackerConfig(): Promise<TrackerImportResult>;
  /** Asks where your settings go, and saves them there. Null when it's canceled. */
  saveSettings(file: SettingsText): Promise<{ file: string } | null>;
  /** Asks for a settings file, and reads it. Null when it's canceled. */
  openSettings(): Promise<SettingsText | null>;
  /** Saves the certificate for other devices in the Downloads folder, and shows it there. */
  saveCertificate(certificate: string): Promise<{ file: string }>;
}

/** Using ARIA from other devices (lan/lan.ts, D109). Each answers with how things are after it. */
export interface LanControl {
  state(): LanState;
  set(change: { enabled?: boolean | undefined; keepAwake?: boolean | undefined; networks?: string[] | undefined }): Promise<LanState>;
  setPin(pin: string | null): LanState;
  openPairing(replaces?: string): LanState;
  closePairing(): LanState;
  /** Without an access: that of the device it replaces, or else full. */
  decidePairing(requestId: string, allow: boolean, access?: DeviceAccess): LanState;
  setAccess(deviceId: string, access: DeviceAccess): LanState;
  allowPin(deviceId: string): LanState;
  remove(deviceId: string): LanState;
  check(): Promise<LanCheckItem[]>;
  allowFirewall(): Promise<LanCheckItem[]>;
  /** The certificate a device can install (PEM). Never its key. */
  certificate(): string;
}

/** An action without an input. */
function call<Result>(level: ActionLevel, run: (asker?: Asker) => Result | Promise<Result>): Action<Result> {
  return { fixedLevel: level, level: () => level, run: (_arg, asker) => run(asker) };
}

/** An action with an input; the level can depend on what's in it. */
function take<Schema extends z.ZodType, Result>(
  level: ActionLevel | ((input: z.output<Schema>) => ActionLevel),
  schema: Schema,
  run: (input: z.output<Schema>, asker?: Asker) => Result | Promise<Result>,
): Action<Result> {
  return {
    ...(typeof level === "function" ? {} : { fixedLevel: level }),
    level: (arg) => {
      const input = schema.parse(arg);
      return typeof level === "function" ? level(input) : level;
    },
    run: (arg, asker) => run(schema.parse(arg), asker),
  };
}

/** An action whose input can be left out. */
function takeOptional<Schema extends z.ZodType, Result>(
  level: ActionLevel,
  schema: Schema,
  run: (input: z.output<Schema>, asker?: Asker) => Result | Promise<Result>,
): Action<Result> {
  const action = take(level, schema, run);
  return { fixedLevel: level, level: (arg) => action.level(arg ?? {}), run: (arg, asker) => action.run(arg ?? {}, asker) };
}

/**
 * The settings of `setAttention` that are everyday ones. The others name a program ARIA starts, or where it sends what you
 * say and what your tasks do, so they're sensitive; so is a setting that isn't listed here yet.
 */
const EVERYDAY_ATTENTION: ReadonlySet<string> = new Set<keyof z.output<typeof SetAttentionInput>>([
  "focusMode",
  "awayMinutes",
  "startAtLogin",
  "startMinimized",
  "quickPromptHotkey",
  "closeWithoutTray",
  "spokenAnnouncements",
  "ttsVoice",
  "ttsRate",
  "phonePushScope",
  "telegramOutboundScope",
  "telegramPollSeconds",
  "outlookWatchEnabled",
  "outlookPollMinutes",
  "outlookTriageMode",
  "outlookOpenIn",
  "autoUpdateCheck",
]);

const attentionLevel = (input: z.output<typeof SetAttentionInput>): ActionLevel =>
  Object.keys(input).every((field) => EVERYDAY_ATTENTION.has(field)) ? "act" : "sensitive";

/** `/tracker <id>`, `none` or `new` in the chat does what Customize's buttons do (setActiveTracker, draftTrackerConfig); alone it only lists. */
const messageLevel = (input: z.output<typeof SendMessageInput>): ActionLevel => (/^\s*\/tracker\s+\S/i.test(input.text) ? "sensitive" : "act");

export function ariaActions(engine: AriaEngine, shell: Shell, lan: LanControl): ActionTable {
  const resolveFailed = (error: unknown): void => {
    engine.logger("timesheet")?.warn(`Resolving the timesheet's tasks failed: ${error instanceof Error ? error.message : String(error)}`);
  };
  /** The day with its tasks resolved, or as it was saved when that fails. */
  const resolved = (date: string, saved: ReturnType<AriaEngine["updateTimesheetEntry"]>) =>
    engine.resolveTimesheetTasks(date).catch((error: unknown) => {
      resolveFailed(error);
      return saved;
    });

  const decisions = new Decisions();
  const byCard = (input: { cardId: string }) => ({ card: input.cardId });
  const bySuggestion = (input: { id: string }) => ({ card: input.id });
  /**
   * An answer to something that waits on a card, by the id of what waits (a question, a request, a plan: answered once) or of the
   * card. What you answer on a device gets its name on the card.
   */
  const decides = <Schema extends z.ZodType, Result>(
    level: Parameters<typeof take<Schema, Result>>[0],
    schema: Schema,
    waiting: (input: z.output<Schema>) => { item: string } | { card: string },
    run: (input: z.output<Schema>, asker?: Asker) => Result | Promise<Result>,
  ): Action<Result> =>
    take(level, schema, async (input, asker) => {
      const what = waiting(input);
      const id = "item" in what ? what.item : what.card;
      const result = await decisions.run(id, "item" in what, asker, () => run(input, asker));
      engine.answeredOn(id, asker?.device);
      return result;
    });

  return {
    getState: call("look", async () => {
      await engine.whenOpen();
      return engine.getState();
    }),
    sendMessage: take(messageLevel, SendMessageInput, (input, asker) =>
      engine.sendMessage(input.text, { ...(input.attachments?.length ? { attachments: input.attachments } : {}), ...(asker ? { device: asker.device } : {}) }),
    ),
    setConductorModel: take("act", SetConductorModelInput, (input) => engine.setConductorModel(input)),
    reconnect: call("act", () => engine.reconnect()),
    rescanProjects: call("act", () => engine.rescanProjects()),
    addProjectFolder: call("pc", async () => {
      const folder = await shell.pickFolder("Add a project folder or repository");
      return folder ? engine.addProjectFolder(folder) : null;
    }),
    removeProject: take("act", RemoveProjectInput, (input) => engine.removeProject(input.repoId)),
    listBranches: take("look", ListBranchesInput, (input) => engine.listBranches(input.repoId, input.remotes)),
    setProjectGitHubAccount: take("act", SetProjectGitHubAccountInput, (input) => engine.setProjectGitHubAccount(input.repoId, input.githubAccount)),
    addProjectRoot: take("act", DirectoryPathInput, (input, asker) => (asker ? engine.addPcRoot(input.path) : engine.addProjectRoot(input.path))),
    removeProjectRoot: take("act", DirectoryPathInput, (input) => engine.removeProjectRoot(input.path)),
    pickProjectRoot: call("pc", async () => {
      const folder = await shell.pickFolder("Select a project root folder");
      return folder ? engine.addProjectRoot(folder) : null;
    }),
    pickFiles: call("pc", () => shell.pickFiles("Select files to provide as context")),
    savePastedAttachment: take("act", SavePastedAttachmentInput, (input) => engine.savePastedAttachment(input)),
    resolveFilePaths: take("act", ResolveFilePathsInput, (input) => engine.resolveFilePaths(input.paths)),
    getAttachmentPreview: take("look", GetAttachmentPreviewInput, (input) => engine.getAttachmentPreview(input.path)),
    readClipboardFiles: call("pc", () => shell.readClipboardFiles()),
    createProject: take("act", CreateProjectInput, (input) => engine.createProject(input)),
    cloneProject: take("act", CloneProjectInput, (input) => engine.cloneProject(input.url)),
    setUiState: take("act", UiPatchInput, (input) => {
      engine.setUiState(input);
    }),
    openExternal: take("pc", OpenExternalInput, (input) => shell.openExternal(input.url)),

    startTask: take("act", StartTaskInput, (input) => engine.startTask(input)),
    messageTask: take("act", MessageTaskInput, (input) => engine.messageTask(input.taskId, input.text, input.steer, input.attachments)),
    answerQuestion: decides("act", AnswerQuestionInput, (input) => ({ item: input.questionId }), (input) => engine.answerQuestion(input.taskId, input.questionId, input.answer, input.wasFreeform, input.attachments)),
    cancelTask: take("act", TaskIdInput, ({ taskId }) => engine.cancelTask(taskId)),
    repairEncoding: take("act", TaskIdInput, ({ taskId }) => engine.repairEncoding(taskId)),
    moveTask: take("act", MoveTaskInput, ({ taskId, repoId }) => engine.moveTask(taskId, repoId)),
    discardTask: take("act", TaskIdInput, ({ taskId }) => engine.discardTask(taskId)),
    retryTask: take("act", TaskIdInput, ({ taskId }) => engine.retryTask(taskId)),
    resumeInterrupted: call("act", () => engine.resumeInterrupted()),
    dismissInterrupted: call("act", () => engine.dismissInterrupted()),
    continueBudget: take("act", ContinueBudgetInput, (input) => {
      engine.continueBudget(input.taskId, input.addCredits);
    }),
    setTaskModel: take("act", SetTaskModelInput, (input) => engine.setTaskModel(input.taskId, input.model, input.reasoningEffort)),
    setTaskAgent: take("act", SetTaskAgentInput, (input) => engine.setTaskAgent(input.taskId, input.agent)),
    getTranscript: take("look", TranscriptPageInput, (input) => engine.getTranscriptPage(input)),
    getTaskDiff: take("look", TaskIdInput, ({ taskId }) => engine.getTaskDiff(taskId)),
    getTaskFile: take("look", TaskFileInput, (input) => engine.getTaskFile(input.taskId, input.path)),
    getConductorTranscript: takeOptional("look", ConductorTranscriptInput, (input, asker) => engine.conductorTranscript(input, asker?.page)),
    releaseConductorTranscript: call("look", (asker) => engine.releaseConductorTranscript(asker?.page)),
    openInEditor: take("act", TaskIdInput, ({ taskId }) => shell.openInEditor(engine.taskWorktree(taskId))),

    // Its instructions are a prompt, which has a level of its own (savePrompt); the rest of a profile is everyday.
    saveProfile: take(
      (input) => ((input.instructions ?? "") === (engine.profileInstructions(input.id) ?? "").trim() ? "act" : "sensitive"),
      SaveProfileInput,
      (input) => engine.saveProfile(input),
    ),
    deleteProfile: take("act", ProfileIdInput, (input) => engine.deleteProfile(input.profileId)),
    setDefaultProfile: take("act", ProfileIdInput, (input) => engine.setDefaultProfile(input.profileId)),
    setProfilePolicy: take("act", SetProfilePolicyInput, (input) => engine.setProfilePolicy(input.policy)),

    decidePermission: decides(({ decision }) => (decision === "always" ? "sensitive" : "act"), DecidePermissionInput, (input) => ({ item: input.permissionId }), (input) => {
      const options =
        input.project || input.attachments?.length
          ? { ...(input.project ? { project: true } : {}), ...(input.attachments?.length ? { attachments: input.attachments } : {}) }
          : undefined;
      return engine.decidePermission(input.taskId, input.permissionId, input.decision, input.note, options);
    }),
    decideConductorPermission: decides(
      ({ decision }) => (decision === "always" || decision === "session" ? "sensitive" : "act"),
      DecideConductorPermissionInput,
      (input) => ({ item: input.permissionId }),
      (input) => engine.decideConductorPermission(input),
    ),
    revokeConductorGrant: take("act", RevokeConductorGrantInput, (input) => {
      engine.revokeConductorGrant(input.grantId);
    }),
    stopConductorCommand: takeOptional("act", StopConductorCommandInput, (input) => engine.stopConductorCommand(input.cardId)),
    reviewPlan: decides("act", ReviewPlanInput, (input) => ({ item: input.planId }), (input) => engine.reviewPlan(input.taskId, input.planId, input.decision, input.feedback, input.attachments)),
    reply: take("act", ReplyInput, (input, asker) => engine.reply({ ...input, ...(asker ? { device: asker.device } : {}) })),
    revokeGrant: take("act", RevokeGrantInput, (input) => {
      engine.revokeGrant(input.taskId, input.grantId);
    }),
    startProposal: decides("act", ProposalInput, byCard, (input) => engine.startProposal(input.cardId, input.profileId, input.agent)),
    dismissProposal: decides("act", ProposalInput, byCard, (input) => engine.dismissProposal(input.cardId)),
    dismissCard: take("act", CardIdInput, (input) => engine.dismissCard(input.cardId)),

    savePolicyRules: take("sensitive", SavePolicyRulesInput, (input) => engine.savePolicyRules(input.rules)),
    resetPolicyRules: call("sensitive", () => engine.resetPolicyRules()),
    setSandbox: take("sensitive", SetSandboxInput, (input) => engine.setSandbox(input)),
    setProjectSandbox: take("sensitive", SetProjectSandboxInput, (input) => engine.setProjectSandbox(input)),
    setSandboxRollout: take("sensitive", SetSandboxRolloutInput, (input) => engine.setSandboxRollout(input)),
    checkRule: take("look", CheckRuleInput, (input) => engine.checkRule(input)),
    ruleOffers: take("look", TaskIdInput, ({ taskId }) => engine.ruleOffers(taskId)),
    acceptOffer: take("sensitive", AcceptOfferInput, (input) => engine.acceptOffer(input)),
    approveAndSaveOffer: decides("sensitive", ApproveAndSaveOfferInput, (input) => ({ item: input.permissionId }), (input) => engine.approveAndSaveOffer(input)),
    yourWords: take("look", TaskIdInput, ({ taskId }) => engine.yourWords(taskId)),
    saveMemory: take("act", SaveMemoryInput, (input) => engine.saveMemory(input)),
    deleteMemory: take("act", MemoryIdInput, (input) => engine.deleteMemory(input.id)),
    refreshIntegrations: call("act", () => engine.refreshIntegrations()),
    setIntegrationRule: take("sensitive", SetIntegrationRuleInput, (input) => engine.setIntegrationRule(input)),
    signIn: take("sensitive", SignInInput, async (input) => {
      const started = await engine.signIn(input.server, input.as);
      if (started.url) shell.openSignInPage?.(started.url);
      // The window gets the page's host only (and a code to enter there, signing in with one).
      return { ...(started.url && !shell.openSignInPage ? { url: started.url } : {}), ...(started.host ? { host: started.host } : {}), ...(started.connected ? { connected: true } : {}), ...(started.userCode ? { userCode: started.userCode } : {}) };
    }),
    setAriaSignInApp: take("sensitive", SetAriaSignInAppInput, (input) => engine.setAriaSignInApp(input)),
    cancelSignIn: call("act", () => engine.cancelSignIn()),
    finishSignIn: take("sensitive", FinishSignInInput, (input) => engine.finishSignIn(input.server, input.address)),
    moveIntegrationRules: take("sensitive", MoveIntegrationRulesInput, (input) => engine.moveIntegrationRules(input)),
    forgetIntegrationServer: take("sensitive", IntegrationServerInput, (input) => engine.forgetIntegrationServer(input)),
    importCliMcp: takeOptional("sensitive", ImportCliMcpInput, (input) => engine.importCliMcp(input)),
    setMcpKeepInSync: take("sensitive", SetMcpKeepInSyncInput, (input) => engine.setMcpKeepInSync(input)),
    testMcpServer: take("sensitive", TestMcpServerInput, (input) => engine.testMcpServer(input)),
    saveMcpServer: take("sensitive", SaveMcpServerInput, (input) => engine.saveMcpServer(input)),
    removeMcpServer: take("sensitive", RemoveMcpServerInput, (input) => engine.removeMcpServer(input)),
    setMcpServerToken: take("sensitive", SetMcpServerTokenInput, (input) => engine.setMcpServerToken(input)),
    addMarketplace: take("sensitive", AddMarketplaceInput, (input) => engine.addMarketplace(input)),
    removeMarketplace: take("sensitive", RemoveMarketplaceInput, (input) => engine.removeMarketplace(input)),
    browseMarketplace: take("act", BrowseMarketplaceInput, (input) => engine.browseMarketplace(input)),
    refreshMarketplaces: takeOptional("act", RefreshMarketplacesInput, (input) => engine.refreshMarketplaces(input)),
    installPlugin: take("sensitive", InstallPluginInput, (input) => engine.installPlugin(input)),
    uninstallPlugin: take("sensitive", UninstallPluginInput, (input) => engine.uninstallPlugin(input)),
    updatePlugin: takeOptional("sensitive", UpdatePluginInput, (input) => engine.updatePlugin(input)),
    setPluginEnabled: take("sensitive", SetPluginEnabledInput, (input) => engine.setPluginEnabled(input)),
    setSkillEnabled: take("sensitive", SetSkillEnabledInput, (input) => engine.setSkillEnabled(input)),
    addPluginDirectory: take("sensitive", DirectoryPathInput, (input) => engine.addPluginDirectory(input)),
    removePluginDirectory: take("sensitive", DirectoryPathInput, (input) => engine.removePluginDirectory(input)),
    addSkillDirectory: take("sensitive", DirectoryPathInput, (input) => engine.addSkillDirectory(input)),
    removeSkillDirectory: take("sensitive", DirectoryPathInput, (input) => engine.removeSkillDirectory(input)),
    addAgentDirectory: take("sensitive", DirectoryPathInput, (input) => engine.addAgentDirectory(input)),
    removeAgentDirectory: take("sensitive", DirectoryPathInput, (input) => engine.removeAgentDirectory(input)),
    // `purge` is the answer to the question a switch asks about another tracker's data, not part of the choice.
    setActiveTracker: take("sensitive", SetActiveTrackerInput, ({ purge, tryAfter, ...choice }) =>
      engine.setActiveTracker(choice, { ...(purge === undefined ? {} : { purge }), ...(tryAfter ? { tryAfter } : {}) }),
    ),
    previewTrackerChange: take("look", SetActiveTrackerInput, ({ purge: _purge, ...choice }) => engine.previewTrackerChange(choice)),
    tryTracker: takeOptional("sensitive", TryTrackerInput, (input) => engine.tryTracker(input)),
    draftTrackerConfig: take("sensitive", DraftTrackerInput, (input) => engine.draftTrackerConfig(input)),
    importTrackerDraft: take("sensitive", ImportTrackerDraftInput, (input) => engine.importTrackerDraft(input)),
    discardTrackerDraft: decides("act", CardIdInput, byCard, (input) => engine.discardTrackerDraft(input.cardId)),
    importTrackerConfig: call("pc", () => shell.importTrackerConfig()),
    checkTrackerLink: take("sensitive", CheckTrackerLinkInput, (input) => engine.checkTrackerLink(input)),
    importTrackerLink: take("sensitive", ImportTrackerLinkInput, (input) => engine.importTrackerLink(input)),
    openTrackerFolder: call("act", () => shell.openFolder("trackers", engine.trackersFolder())),
    setAttention: take(attentionLevel, SetAttentionInput, (input) => engine.setAttention(input)),
    unwatch: take("act", WatchIdInput, (input) => engine.unwatch(input.watchId)),
    retryGitHub: call("act", () => engine.retryGitHub()),
    retryInbox: call("act", () => engine.retryInbox()),
    setInboxWatch: take("act", SetInboxWatchInput, (input) => engine.setInboxWatch(input.on)),
    useGitHubAccount: decides("act", CardIdInput, byCard, (input) => engine.useGitHubAccount(input.cardId)),
    switchGitHubAccount: decides("act", CardIdInput, byCard, (input) => engine.switchGitHubAccount(input.cardId)),
    myWork: take("look", MyWorkInput, (input) => engine.myWork(input.refresh)),
    watchPullRequest: take("act", WatchPullRequestInput, (input) => engine.watchPullRequest(input.key)),
    watchDefaultBranch: take("act", WatchDefaultBranchInput, (input) => engine.watchDefaultBranch(input.repoId)),
    // Item 3: the window names a task or a card, and sends your edits; everything else is the engine's own records.
    proposePr: take("act", ProposePrInput, (input) => engine.proposePr(input.taskId)),
    confirmPr: decides("act", ConfirmPrInput, byCard, (input) => engine.confirmPr(input)),
    setPrAccount: take("act", SetPrAccountInput, (input) => engine.setPrAccount(input)),
    dismissPr: decides("act", DismissPrInput, byCard, (input) => engine.dismissPr(input.cardId)),
    // Item 4: the window names the card (and the proposal's revision, D51's tick); the engine works out the rest.
    fixCi: decides("act", FixInput, byCard, (input) => engine.fixCi(input.cardId)),
    addressReview: decides("act", FixInput, byCard, (input) => engine.addressReview(input.cardId, input.ticked === true)),
    startFixProposal: decides("act", StartFixProposalInput, byCard, (input) => engine.startFixProposal(input.cardId, input.revision, input.ticked === true)),
    dismissFixProposal: decides("act", CardIdInput, byCard, (input) => engine.dismissFixProposal(input.cardId)),
    setCiFixProfile: take("act", CiFixProfileInput, (input) => engine.setCiFixProfile(input.profileId)),
    confirmAction: decides("act", ConfirmActionInput, byCard, (input) => engine.confirmAction(input)),
    cancelAction: decides("act", CardIdInput, byCard, (input) => engine.cancelAction(input.cardId)),
    confirmWorkflowDispatch: decides("act", ConfirmWorkflowDispatchInput, byCard, (input) => engine.confirmWorkflowDispatch(input)),
    setWorkflowDispatchAccount: take("act", SetWorkflowDispatchAccountInput, (input) => engine.setWorkflowDispatchAccount(input)),
    dismissWorkflowDispatch: decides("act", CardIdInput, byCard, (input) => engine.dismissWorkflowDispatch(input.cardId)),
    setTaskTracker: take("act", SetTaskTrackerInput, (input) => engine.setTaskTracker(input.taskId, input.trackerTaskId)),
    listActivities: takeOptional("look", ListActivitiesInput, (input) => engine.listActivities(input)),
    // What ARIA prepares by itself (docs/proactive-plan.md): everyday, as routines and reminders are. Sending waits for a click.
    setProactive: take("act", SetProactiveInput, (input) => engine.proactive.set(input)),
    tryFilterRules: take("act", TryFilterRulesInput, (input) => engine.proactive.tryRules(input)),
    filterFeedback: take("act", FilterFeedbackInput, (input) => engine.proactive.feedback(input.source, input.itemId, input.forMe)),
    filterLog: take("look", FilterLogInput, (input) => engine.proactive.log(input.source, input.decision)),
    decideFilterRule: decides("act", DecideFilterRuleInput, byCard, (input) => engine.proactive.decideRule(input.cardId, input.save)),
    draftReply: take("act", DraftReplyInput, (input) => engine.proactive.draftReply(input.messageId)),
    rewriteDraft: take("act", RewriteDraftInput, (input) => engine.proactive.rewriteDraft(input)),
    finishDraft: decides("act", FinishDraftInput, bySuggestion, (input) => engine.proactive.finishDraft(input)),
    planTrackerTask: take("act", PlanTrackerTaskInput, (input) => engine.proactive.planTask(input.trackerTaskId)),
    setSuggestionProject: take("act", SuggestionProjectInput, (input) => engine.proactive.setSuggestionProject(input.id, input.repoId, input.remember)),
    startSuggestion: decides("act", StartSuggestionInput, bySuggestion, (input) => engine.proactive.startSuggestion(input)),
    dismissSuggestion: decides("act", SuggestionIdInput, bySuggestion, (input) => engine.proactive.dismissSuggestion(input.id)),
    retrySuggestion: take("act", SuggestionIdInput, (input) => engine.proactive.retrySuggestion(input.id)),
    markInboxBatch: decides("act", MarkInboxBatchInput, byCard, (input) => engine.proactive.markInboxBatch(input.cardId, input.threadIds)),
    saveTimeRule: take("act", SaveTimeRuleInput, (input) => engine.saveTimeRule(input)),
    deleteTimeRule: take("act", DeleteTimeRuleInput, (input) => engine.deleteTimeRule(input.id)),
    setTimekeeperSettings: take("act", SetTimekeeperSettingsInput, (input) => engine.setTimekeeperSettings(input)),
    prepareTimesheet: takeOptional("act", PrepareTimesheetInput, (input) => engine.prepareTimesheet(input.date)),
    updateTimesheetEntry: take("act", UpdateTimesheetEntryInput, async (input) => {
      const payload = engine.updateTimesheetEntry(input);
      return resolved(input.date, payload);
    }),
    confirmTimesheetEntry: take("act", ConfirmTimesheetEntryInput, async (input) => {
      const payload = engine.confirmTimesheetEntry(input.date, input.entryId);
      return resolved(input.date, payload);
    }),
    deleteTimesheetEntry: take("act", DeleteTimesheetEntryInput, (input) => engine.deleteTimesheetEntry(input.date, input.entryId)),
    acceptTimesheetRuleOffer: take("act", TimesheetRuleOfferInput, async (input) => {
      const payload = engine.acceptTimesheetRuleOffer(input.date, input.offerId);
      return resolved(input.date, payload);
    }),
    dismissTimesheetRuleOffer: take("act", TimesheetRuleOfferInput, (input) => engine.dismissTimesheetRuleOffer(input.date, input.offerId)),
    getTimeView: takeOptional("look", TimeViewGetInput, async (input) => {
      // When resolving fails, the view still opens, with what's recorded.
      await engine.resolveTimesheetTasks(input.date).catch(resolveFailed);
      return engine.getTimeView(input.date);
    }),
    submitTimesheet: take("act", SubmitTimesheetInput, (input) => engine.submitTimesheet(input.date, input.entryIds)),
    updateRegisteredEntry: take("act", UpdateRegisteredEntryInput, (input) => engine.updateRegisteredEntry(input)),
    deleteRegisteredEntries: take("act", DeleteRegisteredEntriesInput, (input) => engine.deleteRegisteredEntries(input)),
    search: take("look", SearchQueryInput, (input) => engine.search(input)),
    setUtilitySettings: take("act", SetUtilitySettingsInput, (input) => engine.setUtilitySettings(input)),
    setBudgetSettings: takeOptional("act", SetBudgetSettingsInput, (input) => engine.setBudgetSettings(input)),
    getDataState: call("look", () => engine.dataState()),
    setTranscriptRetention: takeOptional("act", SetTranscriptRetentionInput, (input) => engine.setTranscriptRetention(input)),
    cleanUpTranscripts: call("act", () => engine.cleanUpTranscripts()),
    // Your settings to another ARIA (docs/settings-transfer-plan.md). A file has your prompts, notes and rules, and can hold your keys; one that
    // comes in decides what runs here. So all of it but the numbers is sensitive.
    getSettingsSummary: call("look", () => engine.settingsSummary()),
    exportSettings: takeOptional("sensitive", ExportSettingsInput, (input) => engine.exportSettings(input)),
    checkSettings: take("sensitive", CheckSettingsInput, (input) => engine.checkSettings(input)),
    importSettings: take("sensitive", ImportSettingsInput, (input) => engine.importSettings(input)),
    undoSettingsImport: call("sensitive", () => engine.undoSettingsImport()),
    saveSettingsFile: take("pc", SaveSettingsFileInput, (input) => shell.saveSettings(input)),
    openSettingsFile: call("pc", () => shell.openSettings()),
    saveRoutine: take("act", SaveRoutineInput, (input) => engine.saveRoutine(input)),
    toggleRoutine: take("act", ToggleRoutineInput, (input) => engine.toggleRoutine(input)),
    runRoutine: take("act", RoutineIdInput, (input) => engine.runRoutine(input.id)),
    deleteRoutine: take("act", RoutineIdInput, (input) => engine.deleteRoutine(input.id)),
    createReminder: take("act", CreateReminderInput, (input) => engine.createReminder(input)),
    snoozeReminder: take("act", SnoozeReminderInput, (input) => engine.snoozeReminder(input.reminderId, input.minutes)),
    dismissReminder: take("act", ReminderIdInput, (input) => engine.dismissReminder(input.reminderId)),
    deleteReminder: take("act", ReminderIdInput, (input) => engine.deleteReminder(input.reminderId)),
    transcribeAudio: take("act", TranscribeAudioInput, (input) => engine.transcribeAudio(input)),
    synthesizeSpeech: take("act", SynthesizeSpeechInput, (input) => engine.synthesizeSpeech(input)),
    setVoiceCloudApiKey: take("sensitive", SetVoiceCloudApiKeyInput, (input) => engine.setVoiceCloudApiKey(input.apiKey)),
    setAnthropicApiKey: take("sensitive", SetAnthropicApiKeyInput, (input) => engine.setAnthropicApiKey(input.apiKey)),
    setOpenAIApiKey: take("sensitive", SetOpenAIApiKeyInput, (input) => engine.setOpenAIApiKey(input.apiKey)),
    // Where what you say goes, as the keys.
    setLocalModels: take("sensitive", SetLocalModelsInput, (input) => engine.setLocalModels(input.on)),
    // As which engine it runs on: what it spends counts at this rate, so a low one would empty the daily budget of its meaning.
    setNativeCreditRate: take("sensitive", SetNativeCreditRateInput, (input) => engine.setNativeCreditRate(input.creditsPerUsd)),
    setPhonePushSecrets: takeOptional("sensitive", SetPhonePushSecretsInput, (input) => engine.setPhonePushSecrets(input)),
    testPhonePush: call("act", () => engine.testPhonePush()),
    setTelegramBotToken: take("sensitive", SetTelegramBotTokenInput, (input) => engine.setTelegramBotToken(input.botToken)),
    testTelegramRelay: call("act", () => engine.testTelegramRelay()),

    listPrompts: call("look", () => engine.listPrompts()),
    promptHistory: take("look", PromptNameInput, (input) => engine.promptHistory(input.name)),
    savePrompt: take("sensitive", SavePromptInput, (input) => engine.savePrompt(input.name, input.text, input.note)),
    rollbackPrompt: take("sensitive", RollbackPromptInput, (input) => engine.rollbackPrompt(input.name, input.version)),
    resetPrompt: take("sensitive", PromptNameInput, (input) => engine.resetPrompt(input.name)),

    runDoctor: call("act", () => engine.runDoctor()),
    setOnboardingState: takeOptional("act", SetOnboardingStateInput, (input) => engine.setOnboardingState(input)),
    installUpdate: takeOptional("sensitive", InstallUpdateInput, (input) => engine.installUpdate(input)),
    cancelUpdate: call("act", () => engine.cancelUpdate()),
    snoozeUpdate: call("act", () => engine.snoozeUpdate()),
    checkForUpdates: call("act", () => engine.checkForAppUpdate()),
    openCliTerminal: take("pc", OpenCliTerminalInput, (input) => shell.openCliTerminal(input.target)),
    setKeyStore: take("pc", SetKeyStoreInput, (input) => shell.setKeyStore(input.to)),
    openLogsFolder: call("act", () => shell.openFolder("logs", engine.logDir())),

    // In place of the PC's own dialogs, on another device.
    listPcFolders: take("act", ListPcFoldersInput, (input) => engine.listPcFolders(input.path)),
    addPcFolder: take("act", PcFolderInput, (input) => engine.addPcFolder(input.path)),
    importTrackerText: take("sensitive", ImportTrackerTextInput, (input) => {
      const result = engine.importTrackerConfig(input.text, { replace: input.replace === true });
      return result.status === "exists" ? { status: "exists" as const, file: result.file, active: result.active } : result;
    }),

    // Who may use ARIA from elsewhere is decided at the PC. Taking a device's access away works from anywhere.
    getLanState: call("look", () => lan.state()),
    setLanAccess: take("pc", SetLanAccessInput, (input) => lan.set(input)),
    setLanPin: take("pc", SetLanPinInput, (input) => lan.setPin(input.pin)),
    setTimeZone: take("act", SetTimeZoneInput, (input) => engine.setTimeZone(input.timeZone)),
    openPairing: takeOptional("pc", OpenPairingInput, (input) => lan.openPairing(input.deviceId)),
    closePairing: call("pc", () => lan.closePairing()),
    decidePairing: take("pc", DecidePairingInput, (input) => lan.decidePairing(input.requestId, input.allow, input.access)),
    setDeviceAccess: take("pc", SetDeviceAccessInput, (input) => lan.setAccess(input.deviceId, input.access)),
    allowDevicePin: take("pc", DeviceIdInput, (input) => lan.allowPin(input.deviceId)),
    removeDevice: take("sensitive", DeviceIdInput, (input) => lan.remove(input.deviceId)),
    checkLanAccess: call("pc", () => lan.check()),
    allowLanFirewall: call("pc", () => lan.allowFirewall()),
    saveLanCertificate: call("pc", () => shell.saveCertificate(lan.certificate())),
  };
}
