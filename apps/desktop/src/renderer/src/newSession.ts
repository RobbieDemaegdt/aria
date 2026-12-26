import type { Profile, Project, ResolvedAttachment, StartTaskInput, Task, TaskLocation, TaskMode } from "@aria/protocol";
import type { z } from "zod";
import { toWireAttachments } from "./attachments";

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

/** The draft of "Rerun with…": everything the finished task had. */
export function rerunDraft(source: Task, profiles: readonly Profile[]): SessionDraft {
  return {
    ...EMPTY_DRAFT,
    rerunTaskId: source.id,
    projectId: source.repoId,
    brief: source.brief,
    title: source.title,
    extraContext: source.extraContext ?? "",
    profileId: profiles.find((p) => p.id === source.profileId)?.id ?? null,
    agent: source.agent ?? null,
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

/** The draft with a project picked: another project's branch, or a mode picked for a project, doesn't go along. */
export function withProject(draft: SessionDraft, projectId: number): SessionDraft {
  if (draft.projectId === projectId) return draft;
  return { ...draft, projectId, base: "", ...(projectId === 0 ? { mode: null } : {}) };
}

/** What the draft comes down to with these projects and profiles: what the page shows, and what Start sends. */
export function resolveDraft(draft: SessionDraft, projects: readonly Project[], profiles: readonly Profile[]) {
  const visible = startableProjects(projects);
  const projectId = draft.projectId ?? visible[0]?.id ?? 0;
  const isChat = projectId === 0;
  const project = isChat ? undefined : visible.find((p) => p.id === projectId);
  const isFolder = project?.kind === "folder";
  const isGit = Boolean(project) && !isFolder;
  const canRunInCloud = Boolean(isGit && project?.owner && project.repo && (!project.host || project.host === "github.com"));
  const profile = profiles.find((p) => p.id === draft.profileId) ?? profiles.find((p) => p.isDefault) ?? profiles[0];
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
  };
}

/** Whether there is something to start, apart from files still on their way. */
export function canStart(draft: SessionDraft, files: number, projects: readonly Project[], profiles: readonly Profile[]): boolean {
  const { isChat, project } = resolveDraft(draft, projects, profiles);
  return !draft.starting && profiles.length > 0 && (isChat || Boolean(project)) && (draft.brief.trim() !== "" || files > 0);
}

/** Whether Clear has anything to clear. */
export const hasContent = (draft: SessionDraft, files: number): boolean =>
  files > 0 || JSON.stringify({ ...draft, projectId: null, more: false }) !== JSON.stringify(EMPTY_DRAFT);

/** What Start sends for the draft. */
export function startInput(
  draft: SessionDraft,
  files: readonly ResolvedAttachment[],
  context: { projects: readonly Project[]; profiles: readonly Profile[]; hasTracker: boolean },
): z.infer<typeof StartTaskInput> {
  const r = resolveDraft(draft, context.projects, context.profiles);
  const title = draft.title.trim();
  const base = draft.base.trim();
  const trackerTaskId = draft.trackerTask.trim();
  const extraContext = draft.extraContext.trim();
  return {
    repoId: r.projectId,
    brief: draft.brief.trim(),
    ...(title ? { title } : {}),
    ...(r.profile ? { profileId: r.profile.id } : {}),
    ...(r.agent.trim() ? { agent: r.agent.trim() } : {}),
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
