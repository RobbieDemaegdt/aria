import { randomUUID } from "node:crypto";
import path from "node:path";
import type { AttachmentItem, CardItem, PlanExecutionOverrides, Profile, Project, ProposalCardPayload, SandboxProfile, SandboxRollout, Task, TaskLocation, TaskMode, TaskPermissionPolicy, TimelineItem } from "@aria/protocol";
import { namesPath } from "../policy/sandbox.ts";
import type { Store } from "../store/store.ts";
import type { TaskTracker } from "../trackers/types.ts";
import type { TaskManager } from "./manager.ts";
import type { Profiles } from "./profiles.ts";
import { chatsRefusal } from "./repo-links.ts";

export interface TaskStartsDeps {
  db: () => Store;
  tracker: () => TaskTracker;
  profiles: () => Profiles;
  tasks: () => TaskManager;
  addToTimeline: (item: TimelineItem) => void;
  digest: (line: string) => void;
  yourPaths: (text: string) => string[];
  sanitizeAttachments?: (items: readonly AttachmentItem[] | undefined) => AttachmentItem[];
  chatProject?: () => Project;
  /** docs/sandbox-access-plan.md's rollout switches (Phase D). Unset: all on. */
  rollout?: () => SandboxRollout;
}

/** Starting tasks: one you start yourself, and one ARIA proposes, from its card to your Start or Dismiss. */
export class TaskStarts {
  /** Proposals being started, so a second click doesn't start the task twice. */
  private readonly startingProposals = new Set<string>();

  constructor(private readonly deps: TaskStartsDeps) {}

  private resolveProjectById(repoId: number): Project | undefined {
    if (repoId === 0) return this.deps.chatProject?.();
    return this.deps.db().getRepo(repoId);
  }

  /** A task you start yourself (New session or "Rerun with…"): your profile choice and overrides are used as is. */
  async startTask(input: {
    repoId: number;
    brief: string;
    title?: string | undefined;
    profileId?: string | undefined;
    model?: string | undefined;
    reasoningEffort?: string | undefined;
    agent?: string | undefined;
    mode?: TaskMode | undefined;
    permissionPolicy?: TaskPermissionPolicy | undefined;
    sandboxOverride?: SandboxProfile | undefined;
    budgetCredits?: number | null | undefined;
    planExecution?: PlanExecutionOverrides | undefined;
    baseBranch?: string | undefined;
    trackerTaskId?: string | undefined;
    rerunOf?: string | undefined;
    where?: TaskLocation | undefined;
    remote?: boolean | undefined;
    allowedPaths?: string[] | undefined;
    extraContext?: string | undefined;
    files?: string[] | undefined;
    attachments?: AttachmentItem[] | undefined;
  }): Promise<Task> {
    const cleanAttachments = input.attachments !== undefined
      ? (this.deps.sanitizeAttachments ? this.deps.sanitizeAttachments(input.attachments) : input.attachments)
      : undefined;
    if (!input.brief.trim() && !(cleanAttachments?.length)) {
      throw new Error("Write a task brief or attach a file first.");
    }
    const project = this.resolveProjectById(input.repoId);
    if (!project) throw new Error("That project doesn't exist anymore.");
    // Chats is an empty folder: a brief about a repository's code starts in its project (docs/sandbox-access-plan.md, A3).
    const rollout = this.deps.rollout?.();
    const elsewhere = project.id === 0 && rollout?.codeLinks !== false ? chatsRefusal(input.brief, this.deps.db().listRepos(), "you", { fetches: rollout?.fetchForTasks !== false }) : undefined;
    if (elsewhere) throw new Error(elsewhere);
    const { profile } = this.deps.profiles().forTask({ ...(input.profileId ? { requested: input.profileId } : {}), startedBy: "you" });
    const effectiveMode: TaskMode | undefined = input.mode ?? (project.id === 0 ? "interactive" : undefined);
    let rerunOf: string | undefined;
    let baseCommit: string | undefined;
    let baseBranch = input.baseBranch?.trim() || undefined;
    let sourceTitle: string | undefined;
    let sourceAgent: string | undefined;
    // A rerun keeps what it could read; only a path you added to the brief is new (the rest of it may be ARIA's words).
    let sourceBrief = "";
    let sourcePaths: string[] = [];
    let sourceExtraContext: string | undefined;
    let sourceFiles: string[] = [];
    let sourceAttachments: AttachmentItem[] | undefined;
    if (input.rerunOf) {
      const source = this.deps.db().getTask(input.rerunOf);
      if (!source || source.archived || source.repoId !== project.id) {
        throw new Error("The task to rerun wasn't found in this project.");
      }
      if (
        source.state !== "done" &&
        source.state !== "failed" &&
        source.state !== "cancelled" &&
        source.state !== "interrupted"
      ) {
        throw new Error("Only finished, failed, cancelled or interrupted tasks can be rerun.");
      }
      rerunOf = source.rerunOf ?? source.id;
      sourceTitle = source.title;
      sourceAgent = source.agent;
      sourceBrief = source.brief;
      sourcePaths = source.allowedPaths ?? [];
      sourceExtraContext = source.extraContext;
      sourceFiles = source.files ?? [];
      sourceAttachments = source.attachments;
      if (!baseBranch || baseBranch === source.baseBranch) {
        baseBranch = source.baseBranch;
        baseCommit = source.baseCommit;
      }
    }
    const effectiveAgent = input.agent?.trim() || profile.agent?.trim() || sourceAgent;
    const extraContext = input.extraContext !== undefined ? input.extraContext : sourceExtraContext;
    const rawFiles = input.files !== undefined ? input.files : (sourceFiles.length ? sourceFiles : undefined);
    const attachments = cleanAttachments !== undefined ? cleanAttachments : sourceAttachments;
    const extraContextPaths = extraContext ? this.deps.yourPaths(extraContext) : [];
    const filePaths = (rawFiles ?? []).filter((p) => path.isAbsolute(p));
    const attachmentPaths = (attachments ?? []).map((a) => a.path).filter((p) => path.isAbsolute(p));
    const mergedFiles = [...new Set([...(rawFiles ?? []), ...attachmentPaths])];
    const files = mergedFiles.length > 0 ? mergedFiles : undefined;
    const allowedPaths = [
      ...(input.allowedPaths ?? []),
      ...filePaths,
      ...attachmentPaths,
      ...sourcePaths,
      ...this.deps.yourPaths(input.brief).filter((p) => !namesPath(sourceBrief, p)),
      ...extraContextPaths,
    ];
    const task = await this.deps.tasks().start({
      project,
      brief: input.brief,
      ...(input.title ? { title: input.title } : {}),
      profile,
      ...(input.model ? { model: input.model } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      ...(effectiveAgent ? { agent: effectiveAgent } : {}),
      ...(effectiveMode ? { mode: effectiveMode } : {}),
      ...(input.permissionPolicy ? { permissionPolicy: input.permissionPolicy } : {}),
      ...(input.sandboxOverride ? { sandboxOverride: input.sandboxOverride } : {}),
      ...(input.budgetCredits !== undefined ? { budgetCredits: input.budgetCredits } : {}),
      ...(input.planExecution ? { planExecution: input.planExecution } : {}),
      ...(baseBranch ? { baseBranch } : {}),
      ...(baseCommit ? { baseCommit } : {}),
      ...(rerunOf ? { rerunOf } : {}),
      ...(input.trackerTaskId ? { trackerTaskId: input.trackerTaskId } : {}),
      ...(input.where ? { where: input.where } : {}),
      ...(input.remote !== undefined ? { remote: input.remote } : {}),
      ...(allowedPaths.length ? { allowedPaths } : {}),
      ...(extraContext?.trim() ? { extraContext: extraContext.trim() } : {}),
      ...(files?.length ? { files } : {}),
      ...(attachments?.length ? { attachments } : {}),
      startedBy: "you",
    });
    if (rerunOf) {
      this.deps.digest(
        `You reran "${sourceTitle ?? task.title}" (${task.repoName}) in a fresh worktree with the ${task.profileName} profile.`,
      );
    } else {
      this.deps.digest(`You started "${task.title}" (${task.repoName}) yourself, with the ${task.profileName} profile.`);
    }
    return task;
  }

  /** A task ARIA proposes under the "ask" profile policy: a card with Start, Change profile/overrides and Dismiss. */
  propose(
    project: Project,
    input: {
      title: string;
      brief: string;
      model?: string | undefined;
      reasoningEffort?: string | undefined;
      agent?: string | undefined;
      reason?: string | undefined;
      mode?: TaskMode | undefined;
      permissionPolicy?: TaskPermissionPolicy | undefined;
      sandboxOverride?: SandboxProfile | undefined;
      budgetCredits?: number | null | undefined;
      planExecution?: PlanExecutionOverrides | undefined;
      base?: string | undefined;
      trackerTaskId?: string | undefined;
      where?: TaskLocation | undefined;
      remote?: boolean | undefined;
      allowedPaths?: string[] | undefined;
    },
    profile: Profile,
  ): ProposalCardPayload {
    let trackerTaskId: string | undefined;
    if (input.trackerTaskId !== undefined && input.trackerTaskId.trim() !== "") {
      trackerTaskId = this.deps.tracker().parseTaskRef(input.trackerTaskId);
      if (!trackerTaskId) {
        throw new Error(this.deps.tracker().messages.invalidTaskRef(input.trackerTaskId.trim()));
      }
    }
    const validatedModel =
      input.model || input.reasoningEffort
        ? this.deps.profiles().validateModelChoice(input.model ?? profile.model, input.reasoningEffort ?? (input.model && input.model !== profile.model ? undefined : profile.reasoningEffort))
        : { model: profile.model, ...(profile.reasoningEffort ? { reasoningEffort: profile.reasoningEffort } : {}) };
    const agent = input.agent?.trim() || profile.agent?.trim();
    const permissionPolicy = input.permissionPolicy ?? profile.permissionPolicy;
    const budgetCredits = input.budgetCredits === null ? undefined : (input.budgetCredits ?? profile.budgetCredits);
    const payload: ProposalCardPayload = {
      repoId: project.id,
      repoName: project.name,
      title: input.title.trim(),
      brief: input.brief.trim(),
      profileId: profile.id,
      profileName: profile.name,
      model: validatedModel.model,
      ...(validatedModel.reasoningEffort ? { reasoningEffort: validatedModel.reasoningEffort } : {}),
      ...(agent ? { agent } : {}),
      ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      ...(input.mode ? { mode: input.mode } : {}),
      ...(permissionPolicy && permissionPolicy !== "standard" ? { permissionPolicy } : {}),
      ...(input.sandboxOverride ? { sandboxOverride: input.sandboxOverride } : {}),
      ...(budgetCredits ? { budgetCredits } : {}),
      ...(input.planExecution ? { planExecution: input.planExecution } : {}),
      ...(input.base ? { baseBranch: input.base } : {}),
      ...(trackerTaskId ? { trackerTaskId } : {}),
      ...(input.where ? { where: input.where } : {}),
      ...(input.remote ? { remote: true } : {}),
      ...(input.allowedPaths?.length ? { allowedPaths: input.allowedPaths } : {}),
    };
    this.deps.addToTimeline({ kind: "card", id: `proposal-${randomUUID()}`, cardType: "profile_proposal", payload, createdAt: Date.now() });
    return payload;
  }

  private proposalCard(cardId: string): Extract<CardItem, { cardType: "profile_proposal" }> {
    const card = this.deps.db().getTimelineItem(cardId);
    if (!card || card.kind !== "card" || card.cardType !== "profile_proposal") throw new Error("That proposal doesn't exist anymore.");
    if (card.payload.decision === "started") throw new Error("That task was already started.");
    if (card.payload.decision === "dismissed") throw new Error("That proposal was dismissed.");
    return card;
  }

  /** You pressed Start on a proposal, with its profile or another one (and optional overrides) you picked. */
  async startProposal(
    cardId: string,
    profileId?: string,
    agent?: string | null,
    overrides?: {
      model?: string | undefined;
      reasoningEffort?: string | undefined;
      mode?: TaskMode | undefined;
      permissionPolicy?: TaskPermissionPolicy | undefined;
      sandboxOverride?: SandboxProfile | null | undefined;
      budgetCredits?: number | null | undefined;
      planExecution?: PlanExecutionOverrides | undefined;
    },
  ): Promise<Task> {
    const card = this.proposalCard(cardId);
    if (this.startingProposals.has(cardId)) throw new Error("That task is already starting.");
    const { payload } = card;
    const project = this.resolveProjectById(payload.repoId);
    if (!project) throw new Error("That project doesn't exist anymore.");
    const profile = this.deps.profiles().get(profileId ?? payload.profileId);
    if (!profile) throw new Error("That profile doesn't exist anymore. Pick another one.");
    this.startingProposals.add(cardId);
    try {
      const picked = profile.id !== payload.profileId;
      const effectiveAgent =
        agent !== undefined
          ? agent?.trim() || undefined
          : picked
            ? profile.agent?.trim() || payload.agent
            : payload.agent;
      const requestedModel = overrides?.model ?? (picked ? profile.model : payload.model);
      const requestedEffort =
        overrides?.reasoningEffort !== undefined
          ? overrides.reasoningEffort
          : overrides?.model
            ? (overrides.model === profile.model ? profile.reasoningEffort : undefined)
            : picked
              ? profile.reasoningEffort
              : payload.reasoningEffort;
      const validatedModel =
        requestedModel !== profile.model || requestedEffort !== profile.reasoningEffort
          ? this.deps.profiles().validateModelChoice(requestedModel, requestedEffort)
          : { model: profile.model, ...(profile.reasoningEffort ? { reasoningEffort: profile.reasoningEffort } : {}) };
      const effectiveMode = overrides?.mode ?? payload.mode;
      const effectivePermissionPolicy = overrides?.permissionPolicy ?? payload.permissionPolicy ?? (picked ? profile.permissionPolicy : undefined);
      const effectiveSandboxOverride =
        overrides?.sandboxOverride === null ? undefined : (overrides?.sandboxOverride ?? payload.sandboxOverride);
      const effectiveBudgetCredits =
        overrides?.budgetCredits === null
          ? null
          : overrides?.budgetCredits !== undefined
            ? overrides.budgetCredits
            : picked
              ? profile.budgetCredits
              : payload.budgetCredits;
      const effectivePlanExecution = overrides?.planExecution ?? payload.planExecution;
      const task = await this.deps.tasks().start({
        project,
        brief: payload.brief,
        title: payload.title,
        profile,
        ...(validatedModel.model !== profile.model ? { model: validatedModel.model } : {}),
        ...(validatedModel.reasoningEffort !== profile.reasoningEffort ? { reasoningEffort: validatedModel.reasoningEffort } : {}),
        ...(effectiveAgent ? { agent: effectiveAgent } : {}),
        profileNote: picked ? `You picked ${profile.name}.` : (payload.reason ?? `ARIA proposed ${profile.name}.`),
        ...(effectiveMode ? { mode: effectiveMode } : {}),
        ...(effectivePermissionPolicy ? { permissionPolicy: effectivePermissionPolicy } : {}),
        ...(effectiveSandboxOverride ? { sandboxOverride: effectiveSandboxOverride } : {}),
        ...(effectiveBudgetCredits !== undefined ? { budgetCredits: effectiveBudgetCredits } : {}),
        ...(effectivePlanExecution ? { planExecution: effectivePlanExecution } : {}),
        ...(payload.baseBranch ? { baseBranch: payload.baseBranch } : {}),
        ...(payload.trackerTaskId ? { trackerTaskId: payload.trackerTaskId } : {}),
        ...(payload.where ? { where: payload.where } : {}),
        ...(payload.remote ? { remote: payload.remote } : {}),
        ...(payload.allowedPaths?.length ? { allowedPaths: payload.allowedPaths } : {}),
        startedBy: "aria",
      });
      const {
        reasoningEffort: _effort,
        agent: _oldAgent,
        mode: _oldMode,
        permissionPolicy: _oldPerm,
        sandboxOverride: _oldSandbox,
        budgetCredits: _oldBudget,
        planExecution: _oldPlanExec,
        ...rest
      } = payload;
      this.deps.addToTimeline({
        ...card,
        payload: {
          ...rest,
          profileId: profile.id,
          profileName: profile.name,
          model: task.model,
          ...(task.reasoningEffort ? { reasoningEffort: task.reasoningEffort } : {}),
          ...(effectiveAgent ? { agent: effectiveAgent } : {}),
          ...(effectiveMode ? { mode: effectiveMode } : {}),
          ...(task.permissionPolicy ? { permissionPolicy: task.permissionPolicy } : {}),
          ...(task.sandboxOverride ? { sandboxOverride: task.sandboxOverride } : {}),
          ...(task.budgetCredits ? { budgetCredits: task.budgetCredits } : {}),
          ...(task.planExecution ? { planExecution: task.planExecution } : {}),
          decision: "started",
          taskId: task.id,
        },
        updatedAt: Date.now(),
      });
      this.deps.digest(`You started the task ARIA proposed, "${task.title}" (${task.repoName}), with the ${profile.name} profile.`);
      return task;
    } finally {
      this.startingProposals.delete(cardId);
    }
  }

  dismissProposal(cardId: string): void {
    const card = this.proposalCard(cardId);
    if (this.startingProposals.has(cardId)) throw new Error("That task is already starting.");
    this.deps.addToTimeline({ ...card, payload: { ...card.payload, decision: "dismissed" }, updatedAt: Date.now() });
    this.deps.digest(`You dismissed the task ARIA proposed, "${card.payload.title}" (${card.payload.repoName}).`);
  }
}
