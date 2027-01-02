import type { ModelOption, Profile, Project, ResolvedAttachment, StartTaskInput, Task, TaskLocation, TaskMode } from "@aria/protocol";
import type { z } from "zod";
import { toWireAttachments } from "./attachments";
import type { FirstBranch } from "./branches";
import { offeredTo } from "./models";

/** Which New session page is open: yours (+ New session), or the one of "Rerun with…". Each keeps its own draft. */
export type NewSessionKind = "draft" | "rerun";

/** Where a page's staged files are kept in the store (`stagedFiles`). */
export const FILES_KEY: Record<NewSessionKind, string> = { draft: "new-session", rerun: "rerun" };

/**
 * A session you haven't started yet (docs/new-session-page-plan.md). `null` is "not picked": the page then shows, and Start
 * uses, what comes with the project or the profile, so a later change of those still counts.
 */
export interface SessionDraft {
  /** The finished task this runs again ("Rerun with…"): its project is fixed. */
  rerunTaskId: string | null;
  projectId: number | null;
  brief: string;
  title: string;
  extraContext: string;
  profileId: string | null;
  /** For this session only; null: the profile's. */
  model: string | null;
  effort: string | null;
  /** null: the profile's. "" is your pick of the default coding agent. */
  agent: string | null;
  mode: TaskMode | null;
  base: string;
  trackerTask: string;
  where: TaskLocation;
  remote: boolean;
  /** More options is open. */
  more: boolean;
  /** Start was pressed and hasn't answered yet (it may fetch a branch first). */
  starting: boolean;
  /** Why the last Start didn't work. */
  error: string | null;
}

export const EMPTY_DRAFT: SessionDraft = {
  rerunTaskId: null,
  projectId: null,
  brief: "",
  title: "",
  extraContext: "",
  profileId: null,
  model: null,
  effort: null,
  agent: null,
  mode: null,
  base: "",
  trackerTask: "",
  where: "local",
  remote: false,
  more: false,
  starting: false,
  error: null,
};

/** What a draft is read against: all of it is in the store. */
export interface DraftContext {
  projects: readonly Project[];
  profiles: readonly Profile[];
  models: readonly ModelOption[];
}

const profileOf = (draft: Pick<SessionDraft, "profileId">, profiles: readonly Profile[]): Profile | undefined =>
  profiles.find((p) => p.id === draft.profileId) ?? profiles.find((p) => p.isDefault) ?? profiles[0];

/** The draft of "Rerun with…": everything the finished task had, also a model or agent its profile doesn't have. */
export function rerunDraft(source: Task, profiles: readonly Profile[]): SessionDraft {
  const profileId = profiles.find((p) => p.id === source.profileId)?.id ?? null;
  return {
    ...EMPTY_DRAFT,
    rerunTaskId: source.id,
    projectId: source.repoId,
    brief: source.brief,
    title: source.title,
    extraContext: source.extraContext ?? "",
    profileId,
    model: source.model,
    effort: source.reasoningEffort ?? null,
    agent: source.agent ?? (profileOf({ profileId }, profiles)?.agent ? "" : null),
    mode: source.mode,
    base: source.baseBranch ?? "",
    trackerTask: source.trackerTaskId ?? "",
    where: source.where ?? "local",
    remote: Boolean(source.remote),
    more: true,
  };
}

/** What you can start a session in, as the project list shows it. */
export const startableProjects = (projects: readonly Project[]): Project[] =>
  projects.filter((p) => !p.hidden).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

/**
 * The project an empty page starts with: that of the session you have open, else the one you last started a session in,
 * else the first. Chats doesn't count: it has a + of its own.
 */
export function suggestedProject(projects: readonly Project[], tasks: readonly Task[], openTaskId: string | null): number | null {
  const visible = startableProjects(projects);
  const startable = (task: Task | undefined) => task !== undefined && visible.some((p) => p.id === task.repoId);
  const open = tasks.find((t) => t.id === openTaskId);
  if (startable(open)) return open!.repoId;
  const yours = tasks.filter((t) => t.startedBy === "you" && startable(t));
  return yours.reduce<Task | undefined>((last, t) => (last && last.createdAt >= t.createdAt ? last : t), undefined)?.repoId ?? visible[0]?.id ?? null;
}

/** The draft with a project picked: another project's branch, or a mode picked for a project, doesn't go along. */
export function withProject(draft: SessionDraft, projectId: number): SessionDraft {
  if (draft.projectId === projectId) return draft;
  return { ...draft, projectId, base: "", ...(projectId === 0 ? { mode: null } : {}) };
}

/** The draft with another profile picked: that brings its own model, effort and mode. An agent you picked stays. */
export const withProfile = (draft: SessionDraft, profileId: string): SessionDraft => ({ ...draft, profileId, model: null, effort: null, mode: null });

/** The model and effort it runs on: yours while a task can run on that model, else the profile's. */
function resolveModel(draft: SessionDraft, profile: Profile | undefined, models: readonly ModelOption[]) {
  const offered = models.filter((m) => m.enabled && offeredTo(m, "worker"));
  const model = draft.model !== null && offered.some((m) => m.id === draft.model) ? draft.model : (profile?.model ?? "");
  const efforts = models.find((m) => m.id === model)?.efforts ?? [];
  const own = profile?.reasoningEffort ?? "";
  const effort =
    draft.effort !== null && efforts.includes(draft.effort)
      ? draft.effort
      : model === profile?.model || efforts.includes(own)
        ? own
        : (efforts.find((e) => e !== "none") ?? efforts[0] ?? "");
  return { offered, model, efforts, effort, ownModel: profile !== undefined && (model !== profile.model || effort !== own) };
}

/** What the draft comes down to with these projects and profiles: what the page shows, and what Start sends. */
export function resolveDraft(draft: SessionDraft, { projects, profiles, models }: DraftContext) {
  const visible = startableProjects(projects);
  const projectId = draft.projectId ?? visible[0]?.id ?? 0;
  const isChat = projectId === 0;
  const project = isChat ? undefined : visible.find((p) => p.id === projectId);
  const isFolder = project?.kind === "folder";
  const isGit = Boolean(project) && !isFolder;
  const canRunInCloud = Boolean(isGit && project?.owner && project.repo && (!project.host || project.host === "github.com"));
  const profile = profileOf(draft, profiles);
  const where: TaskLocation = draft.where === "cloud" && canRunInCloud ? "cloud" : "local";
  return {
    projects: visible,
    projectId,
    project,
    isChat,
    isFolder,
    isGit,
    canRunInCloud,
    profile,
    where,
    mode: draft.mode ?? (isChat ? "interactive" : (profile?.mode ?? "autopilot")),
    agent: draft.agent ?? profile?.agent ?? "",
    remote: where === "local" && draft.remote,
    ...resolveModel(draft, profile, models),
  };
}

/**
 * What a session starts from when you don't pick a branch. A rerun with the branch of the session it reruns starts from the same
 * commit as that one (start.ts), however far the branch is by now.
 */
export const firstBranch = (source: Pick<Task, "baseBranch"> | undefined, project: Pick<Project, "defaultBranch"> | undefined): FirstBranch =>
  source?.baseBranch ? { name: source.baseBranch, base: source.baseBranch, note: "same commit as that session" } : { name: project?.defaultBranch ?? "", base: "", note: "project default" };

/** Whether there is something to start, apart from files still on their way. */
export function canStart(draft: SessionDraft, files: number, context: DraftContext): boolean {
  const { isChat, project, profile } = resolveDraft(draft, context);
  return !draft.starting && profile !== undefined && (isChat || Boolean(project)) && (draft.brief.trim() !== "" || files > 0);
}

const CONTENT = (Object.keys(EMPTY_DRAFT) as Array<keyof SessionDraft>).filter((key) => key !== "projectId" && key !== "more");

/** Whether there is a draft: something Clear would clear, and the dot on + New session stands for. A project alone isn't one. */
export const hasContent = (draft: SessionDraft, files: number): boolean =>
  files > 0 || CONTENT.some((key) => draft[key] !== EMPTY_DRAFT[key]);

/** What Start sends for the draft. */
export function startInput(
  draft: SessionDraft,
  files: readonly ResolvedAttachment[],
  context: DraftContext & { hasTracker: boolean },
): z.infer<typeof StartTaskInput> {
  const r = resolveDraft(draft, context);
  const title = draft.title.trim();
  // A cloud session takes the name of a branch on GitHub: picked for this PC, it says where it is as well.
  const base = r.where === "cloud" ? draft.base.trim().replace(/^(?:origin|refs\/heads)\//, "") : draft.base.trim();
  const trackerTaskId = draft.trackerTask.trim();
  const extraContext = draft.extraContext.trim();
  return {
    repoId: r.projectId,
    brief: draft.brief.trim(),
    ...(title ? { title } : {}),
    ...(r.profile ? { profileId: r.profile.id } : {}),
    ...(r.ownModel ? { model: r.model, ...(r.effort ? { reasoningEffort: r.effort } : {}) } : {}),
    // Always said, as the page shows it: left out, the engine takes the profile's, or the one of the task it reruns.
    agent: r.agent.trim() || null,
    mode: r.mode,
    ...(r.isGit && base ? { baseBranch: base } : {}),
    ...(context.hasTracker && trackerTaskId ? { trackerTaskId } : {}),
    ...(draft.rerunTaskId ? { rerunOf: draft.rerunTaskId } : {}),
    where: r.where,
    ...(r.remote ? { remote: true } : {}),
    ...(extraContext ? { extraContext } : {}),
    ...(files.length ? { files: files.map((f) => f.path), attachments: toWireAttachments(files) } : {}),
  };
}
