import type { PlanExecutionOverrides, SandboxProfile, TaskLocation, TaskMode, TaskPermissionPolicy } from "@aria/protocol";
import { Paperclip, Plus, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { selectAgents, useHasTracker, useAria, useTracker } from "../store";
import { trackerLabel, trackerTaskRefPlaceholder } from "../tracker";
import { AgentSelectOptions } from "./AgentOptions";
import { AttachmentStrip, seedAttachmentsFromPaths, useAttachments } from "./AttachmentStrip";
import { defaultEffortForModel, PermissionPosturePicker } from "./TaskOverrideControls";

/** Start a task yourself (PLAN.md §5.2 "+ New session"): it skips ARIA but reports back into the chat. */
export function NewSessionDialog() {
  const dialog = useAria((s) => s.newSession);
  const projects = useAria((s) => s.projects);
  const profiles = useAria((s) => s.profiles);
  const models = useAria((s) => s.models);
  const agents = useAria(selectAgents);
  const tracker = useTracker();
  const hasTracker = useHasTracker();
  const refreshingIntegrations = useAria((s) => s.integrations.refreshing);
  const refreshIntegrations = useAria((s) => s.refreshIntegrations);
  const tasks = useAria((s) => s.tasks);
  const close = useAria((s) => s.closeNewSession);
  const startTask = useAria((s) => s.startTask);
  const openTask = useAria((s) => s.openTask);
  const actionError = useAria((s) => s.actionError);
  const visible = projects
    .filter((p) => !p.hidden)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const fallbackProfile = profiles.find((p) => p.isDefault) ?? profiles[0];
  const sourceTask = dialog?.rerunTaskId ? tasks.find((t) => t.id === dialog.rerunTaskId) : undefined;
  const [projectId, setProjectId] = useState<number | "">(() =>
    sourceTask ? sourceTask.repoId : (dialog?.projectId !== undefined ? dialog.projectId : (visible[0]?.id ?? 0))
  );
  const [brief, setBrief] = useState(() => sourceTask?.brief ?? "");
  const [title, setTitle] = useState(() => sourceTask?.title ?? "");
  const [profileId, setProfileId] = useState(() => {
    if (sourceTask) {
      const matched = profiles.find((p) => p.id === sourceTask.profileId) ?? fallbackProfile;
      return matched?.id ?? "";
    }
    return fallbackProfile?.id ?? "";
  });
  const [agent, setAgent] = useState(() => {
    if (sourceTask) return dialog?.agent ?? sourceTask.agent ?? fallbackProfile?.agent ?? "";
    return dialog?.agent ?? fallbackProfile?.agent ?? "";
  });
  const [agentTouched, setAgentTouched] = useState(() => Boolean(dialog?.agent || sourceTask?.agent));
  const [agentFilter, setAgentFilter] = useState("");
  const [mode, setMode] = useState<TaskMode>(() => {
    if (sourceTask) return sourceTask.mode;
    const initialProjectId = dialog?.projectId !== undefined ? dialog.projectId : (visible[0]?.id ?? 0);
    return initialProjectId === 0 ? "interactive" : (fallbackProfile?.mode ?? "autopilot");
  });
  const [model, setModel] = useState(() => sourceTask?.model ?? fallbackProfile?.model ?? "");
  const [effort, setEffort] = useState(() => sourceTask?.reasoningEffort ?? fallbackProfile?.reasoningEffort ?? "");
  const [modelTouched, setModelTouched] = useState(() => Boolean(sourceTask));
  const [permissionPolicy, setPermissionPolicy] = useState<TaskPermissionPolicy>(
    () => sourceTask?.permissionPolicy ?? fallbackProfile?.permissionPolicy ?? "standard",
  );
  const [sandboxOverride, setSandboxOverride] = useState<SandboxProfile | null>(
    () => sourceTask?.sandboxOverride ?? null,
  );
  const [policyTouched, setPolicyTouched] = useState(() => Boolean(sourceTask?.permissionPolicy || sourceTask?.sandboxOverride));
  const [execProfileId, setExecProfileId] = useState(() => sourceTask?.planExecution?.profileId ?? "");
  const [execMode, setExecMode] = useState<"autopilot" | "interactive" | "">(() => sourceTask?.planExecution?.mode ?? "");
  const [execPermissionPolicy, setExecPermissionPolicy] = useState<TaskPermissionPolicy | "">(
    () => sourceTask?.planExecution?.permissionPolicy ?? "",
  );
  const [execSandboxOverride, setExecSandboxOverride] = useState<SandboxProfile | null>(
    () => sourceTask?.planExecution?.sandboxOverride ?? null,
  );
  const [base, setBase] = useState(() => sourceTask?.baseBranch ?? "");
  const [trackerTask, setTrackerTask] = useState(() => sourceTask?.trackerTaskId ?? "");
  const [where, setWhere] = useState<TaskLocation>(() => sourceTask?.where ?? "local");
  const [remote, setRemote] = useState(() => Boolean(sourceTask?.remote));
  const [busy, setBusy] = useState(false);
  const [extraContext, setExtraContext] = useState(() => sourceTask?.extraContext ?? dialog?.extraContext ?? "");
  const attachments = useAttachments(() =>
    seedAttachmentsFromPaths(sourceTask?.files ?? dialog?.files ?? []),
  );
  const [manualFile, setManualFile] = useState("");
  const element = useRef<HTMLDialogElement>(null);
  const briefInput = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!dialog) return;
    setAgentFilter("");
    setManualFile("");
    if (sourceTask) {
      setProjectId(sourceTask.repoId);
      setBrief(sourceTask.brief);
      setTitle(sourceTask.title);
      const matchedProfile = profiles.find((p) => p.id === sourceTask.profileId) ?? fallbackProfile;
      setProfileId(matchedProfile?.id ?? "");
      setAgent(dialog.agent ?? sourceTask.agent ?? matchedProfile?.agent ?? "");
      setAgentTouched(Boolean(dialog.agent || sourceTask.agent));
      setMode(sourceTask.mode);
      setModel(sourceTask.model);
      setEffort(sourceTask.reasoningEffort ?? "");
      setModelTouched(true);
      setPermissionPolicy(sourceTask.permissionPolicy ?? matchedProfile?.permissionPolicy ?? "standard");
      setSandboxOverride(sourceTask.sandboxOverride ?? null);
      setPolicyTouched(Boolean(sourceTask.permissionPolicy || sourceTask.sandboxOverride));
      setExecProfileId(sourceTask.planExecution?.profileId ?? "");
      setExecMode(sourceTask.planExecution?.mode ?? "");
      setExecPermissionPolicy(sourceTask.planExecution?.permissionPolicy ?? "");
      setExecSandboxOverride(sourceTask.planExecution?.sandboxOverride ?? null);
      setBase(sourceTask.baseBranch ?? "");
      setTrackerTask(sourceTask.trackerTaskId ?? "");
      setWhere(sourceTask.where ?? "local");
      setRemote(Boolean(sourceTask.remote));
      setExtraContext(sourceTask.extraContext ?? "");
      void attachments.replacePaths(sourceTask.files ? [...sourceTask.files] : []);
    } else {
      const initialProjectId = dialog.projectId !== undefined ? dialog.projectId : (visible[0]?.id ?? 0);
      setProjectId(initialProjectId);
      setBrief("");
      setTitle("");
      setProfileId(fallbackProfile?.id ?? "");
      setAgent(dialog.agent ?? fallbackProfile?.agent ?? "");
      setAgentTouched(Boolean(dialog.agent));
      setMode(initialProjectId === 0 ? "interactive" : (fallbackProfile?.mode ?? "autopilot"));
      setModel(fallbackProfile?.model ?? "");
      setEffort(fallbackProfile?.reasoningEffort ?? "");
      setModelTouched(false);
      setPermissionPolicy(fallbackProfile?.permissionPolicy ?? "standard");
      setSandboxOverride(null);
      setPolicyTouched(false);
      setExecProfileId("");
      setExecMode("");
      setExecPermissionPolicy("");
      setExecSandboxOverride(null);
      setBase("");
      setTrackerTask("");
      setWhere("local");
      setRemote(false);
      setExtraContext(dialog.extraContext ?? "");
      void attachments.replacePaths(dialog.files ? [...dialog.files] : []);
    }
    // Modal: the rest of the window is inert, so Tab stays in the dialog, and Escape cancels it.
    if (element.current && !element.current.open) element.current.showModal();
    briefInput.current?.focus();
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog]);

  if (!dialog) return null;
  const isChat = projectId === 0;
  const project = isChat ? undefined : visible.find((p) => p.id === projectId);
  const isFolder = Boolean(project?.kind === "folder");
  const isNonGit = isChat || isFolder;
  const canRunInCloud = Boolean(!isNonGit && project?.owner && project?.repo && (!project.host || project.host === "github.com"));
  const effectiveWhere: TaskLocation = where === "cloud" && canRunInCloud ? "cloud" : "local";
  const profile = profiles.find((p) => p.id === profileId);
  const invocableAgents = agents.filter((a) => a.userInvocable !== false);
  const selectedAgent = invocableAgents.find((a) => a.id === agent || a.name === agent);
  const field = "w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-sm outline-none focus:border-accent";

  const handlePickFiles = async () => {
    if (typeof window !== "undefined" && window.aria?.pickFiles) {
      await attachments.pickFiles();
      return;
    }
    fileInputRef.current?.click();
  };

  const addManualFile = () => {
    const trimmed = manualFile.trim();
    if (!trimmed) return;
    void attachments.addPaths([trimmed]);
    setManualFile("");
  };

  const hasAttachments = attachments.items.length > 0;

  return (
    <dialog
      ref={element}
      data-testid="new-session"
      aria-labelledby="new-session-heading"
      className="m-auto max-h-[92vh] max-w-[92vw] overflow-auto border-0 bg-transparent p-0 text-fg backdrop:bg-black/50"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClose={() => {
        if (useAria.getState().newSession) close();
      }}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <form
        {...attachments.dragProps}
        className={`w-[34rem] max-w-full space-y-3 rounded-lg border bg-panel p-4 shadow-xl transition-colors ${
          attachments.dragging ? "border-accent ring-2 ring-accent/40" : "border-line"
        }`}
        onSubmit={async (e) => {
          e.preventDefault();
          if ((!isChat && !project) || (!brief.trim() && !hasAttachments) || attachments.busy) return;
          setBusy(true);
          const files = attachments.items.map((a) => a.path);
          const wireAttachments = attachments.wireItems;
          const modelOverridden = Boolean(model && (model !== profile?.model || effort !== (profile?.reasoningEffort ?? "")));
          const planExec: PlanExecutionOverrides | undefined =
            mode === "plan" && (execProfileId || execMode || execPermissionPolicy || execSandboxOverride)
              ? {
                  ...(execProfileId ? { profileId: execProfileId } : {}),
                  ...(execMode ? { mode: execMode } : {}),
                  ...(execPermissionPolicy ? { permissionPolicy: execPermissionPolicy } : {}),
                  ...(execSandboxOverride ? { sandboxOverride: execSandboxOverride } : {}),
                }
              : undefined;
          const task = await startTask({
            repoId: isChat ? 0 : project!.id,
            brief: brief.trim(),
            ...(title.trim() ? { title: title.trim() } : {}),
            ...(profileId ? { profileId } : {}),
            ...(modelOverridden ? { model, ...(effort ? { reasoningEffort: effort } : {}) } : {}),
            ...(agent.trim() ? { agent: agent.trim() } : {}),
            mode,
            ...(permissionPolicy !== (profile?.permissionPolicy ?? "standard") || policyTouched ? { permissionPolicy } : {}),
            ...(sandboxOverride ? { sandboxOverride } : {}),
            ...(planExec ? { planExecution: planExec } : {}),
            ...(!isNonGit && base.trim() ? { baseBranch: base.trim() } : {}),
            ...(hasTracker && trackerTask.trim() ? { trackerTaskId: trackerTask.trim() } : {}),
            ...(sourceTask ? { rerunOf: sourceTask.id } : {}),
            where: effectiveWhere,
            ...(effectiveWhere === "local" && remote ? { remote: true } : {}),
            ...(extraContext.trim() ? { extraContext: extraContext.trim() } : {}),
            ...(files.length > 0 ? { files } : {}),
            ...(wireAttachments.length > 0 ? { attachments: wireAttachments } : {}),
          });
          setBusy(false);
          if (task) {
            close();
            openTask(task.id);
          }
        }}
      >
        <div id="new-session-heading" data-testid="new-session-heading" className="text-base font-semibold">
          {sourceTask ? `Rerun “${sourceTask.title}”` : isChat ? "New chat" : "New session"}
        </div>
        {sourceTask && (
          <div className="rounded-md border border-accent/30 bg-accent/5 px-3 py-1.5 text-xs text-muted" data-testid="new-session-rerun-note">
            Starts a fresh worktree off the same base commit so you can compare results side by side with another profile or prompt.
          </div>
        )}
        <label className="block space-y-1">
          <span className="text-xs text-muted">Project</span>
          <select
            data-testid="new-session-project"
            className={`${field} disabled:opacity-60`}
            disabled={Boolean(sourceTask)}
            value={projectId}
            onChange={(e) => {
              const nextId = Number(e.target.value);
              setProjectId(nextId);
              if (nextId === 0) setMode("interactive");
            }}
          >
            {visible.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}{p.kind === "folder" ? " (folder)" : ""}
              </option>
            ))}
            <option value={0}>Chats (general questions)</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-muted">{isChat ? "Question or topic" : "What should it do?"}</span>
          <textarea
            ref={briefInput}
            data-testid="new-session-brief"
            rows={5}
            className={`${field} resize-y`}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            onPaste={attachments.onPaste}
            placeholder={
              isChat
                ? "Ask a general question, brainstorm an approach, or draft notes in a dedicated chat thread…"
                : "Add a dark mode toggle to the settings page. Run the tests before finishing."
            }
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-muted">Extra context (optional)</span>
          <textarea
            data-testid="new-session-extra-context"
            rows={3}
            className={`${field} resize-y text-xs`}
            value={extraContext}
            onChange={(e) => setExtraContext(e.target.value)}
            onPaste={attachments.onPaste}
            placeholder="Additional background, constraints, API specs, logs, or reference notes…"
          />
        </label>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">Files &amp; context documents (optional · paste or drop anywhere)</span>
            <button
              type="button"
              data-testid="new-session-add-files"
              onClick={() => void handlePickFiles()}
              className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
            >
              <Paperclip className="h-3 w-3" /> Attach files…
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              data-testid="new-session-hidden-file-input"
              onChange={(e) => {
                if (e.target.files) {
                  const paths = Array.from(e.target.files).map(
                    (f) => window.aria?.getPathForFile?.(f) || (f as { path?: string }).path || f.name,
                  );
                  void attachments.addPaths(paths);
                }
              }}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <input
              data-testid="new-session-file-input"
              className={`${field} text-xs py-1`}
              value={manualFile}
              onChange={(e) => setManualFile(e.target.value)}
              onPaste={attachments.onPaste}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addManualFile();
                }
              }}
              placeholder="Or enter file path (e.g. src/index.ts or C:\data\schema.sql)…"
            />
            <button
              type="button"
              data-testid="new-session-add-file-btn"
              onClick={addManualFile}
              disabled={!manualFile.trim()}
              className="inline-flex items-center gap-0.5 rounded border border-line px-2 py-1 text-xs text-muted hover:text-fg disabled:opacity-40 shrink-0"
            >
              <Plus className="h-3 w-3" /> Add
            </button>
          </div>
          <AttachmentStrip
            items={attachments.items}
            onRemove={attachments.remove}
            busy={attachments.busy}
            error={attachments.error}
            onDismissError={attachments.clearError}
            compact
            listTestId="new-session-file-list"
            removeTestIdPrefix="new-session-remove-file-"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs text-muted">Title (optional)</span>
            <input data-testid="new-session-title" className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="From the first line" maxLength={120} />
          </label>
          {!isNonGit && (
            <label className="block space-y-1">
              <span className="text-xs text-muted">Start from branch</span>
              <input className={field} value={base} onChange={(e) => setBase(e.target.value)} placeholder={project?.defaultBranch ?? "default branch"} />
            </label>
          )}
          <label className="block space-y-1">
            <span className="text-xs text-muted">Profile</span>
            <select
              data-testid="new-session-profile"
              className={field}
              value={profileId}
              onChange={(e) => {
                setProfileId(e.target.value);
                const next = profiles.find((p) => p.id === e.target.value);
                if (next) {
                  setMode(next.mode);
                  if (!agentTouched) setAgent(next.agent ?? "");
                  if (!modelTouched) {
                    setModel(next.model);
                    setEffort(next.reasoningEffort ?? "");
                  }
                  if (!policyTouched) {
                    setPermissionPolicy(next.permissionPolicy ?? "standard");
                    setSandboxOverride(null);
                  }
                }
              }}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.model}
                  {p.reasoningEffort ? ` · ${p.reasoningEffort}` : ""}
                  {p.agent ? ` · ${p.agent}` : ""}
                  {p.budgetCredits ? ` · pauses at ${p.budgetCredits} credits` : " · no budget"}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted">Mode</span>
            <select data-testid="new-session-mode" className={field} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="autopilot">Autopilot: works until it's done</option>
              <option value="interactive">Interactive: stops after each reply</option>
              <option value="plan">Plan first: you approve its plan before it starts</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted">Model override</span>
            <select
              data-testid="new-session-model"
              className={field}
              value={model}
              onChange={(e) => {
                const nextId = e.target.value;
                const nextOption = models.find((m) => m.id === nextId);
                setModelTouched(true);
                setModel(nextId);
                setEffort(defaultEffortForModel(nextOption, effort));
              }}
            >
              {model && !models.some((m) => m.id === model && m.enabled) && <option value={model}>{model}</option>}
              {models
                .filter((m) => m.enabled)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted">Reasoning effort</span>
            <select
              data-testid="new-session-effort"
              className={field}
              value={effort}
              disabled={!models.find((m) => m.id === model)?.efforts.length}
              onChange={(e) => {
                setModelTouched(true);
                setEffort(e.target.value);
              }}
            >
              {!models.find((m) => m.id === model)?.efforts.length && <option value="">Not configurable</option>}
              {models
                .find((m) => m.id === model)
                ?.efforts.map((ef) => (
                  <option key={ef} value={ef}>
                    {ef}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="space-y-1">
          <span className="text-xs text-muted">Permissions</span>
          <PermissionPosturePicker
            permissionPolicy={permissionPolicy}
            sandboxOverride={sandboxOverride}
            testIdPrefix="new-session-permissions"
            onChange={(next) => {
              setPolicyTouched(true);
              setPermissionPolicy(next.permissionPolicy);
              setSandboxOverride(next.sandboxOverride);
            }}
          />
        </div>
        {mode === "plan" && (
          <details className="rounded-md border border-line bg-canvas/50 p-2.5 text-xs" data-testid="new-session-plan-exec">
            <summary className="cursor-pointer font-medium text-fg">
              After plan approval (optional defaults)
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-muted">Execution profile</span>
                <select
                  data-testid="new-session-plan-exec-profile"
                  className={field}
                  value={execProfileId}
                  onChange={(e) => setExecProfileId(e.target.value)}
                >
                  <option value="">Same as planning ({profile?.name ?? "Default"})</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-muted">Execution mode</span>
                <select
                  data-testid="new-session-plan-exec-mode"
                  className={field}
                  value={execMode}
                  onChange={(e) => setExecMode(e.target.value as typeof execMode)}
                >
                  <option value="">Choose on approval</option>
                  <option value="autopilot">Autopilot</option>
                  <option value="interactive">Interactive</option>
                </select>
              </label>
            </div>
            <div className="mt-2 space-y-1">
              <span className="text-muted">Execution permissions</span>
              <PermissionPosturePicker
                compact
                permissionPolicy={execPermissionPolicy || "standard"}
                sandboxOverride={execSandboxOverride}
                testIdPrefix="new-session-plan-exec-permissions"
                onChange={(next) => {
                  setExecPermissionPolicy(next.permissionPolicy);
                  setExecSandboxOverride(next.sandboxOverride);
                }}
              />
            </div>
          </details>
        )}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="new-session-agent-select" className="text-xs text-muted">
              Agent (optional)
            </label>
            <div className="flex items-center gap-2 text-xs">
              {invocableAgents.length > 5 && (
                <input
                  type="search"
                  data-testid="new-session-agent-filter"
                  aria-label="Filter agents"
                  value={agentFilter}
                  onChange={(e) => setAgentFilter(e.target.value)}
                  placeholder="Filter agents…"
                  className="w-36 rounded border border-line bg-canvas px-1.5 py-0.5 text-xs outline-none focus:border-accent"
                />
              )}
              {agentTouched && (profile?.agent ?? "") !== agent && (
                <button
                  type="button"
                  data-testid="new-session-agent-reset"
                  onClick={() => {
                    setAgentTouched(false);
                    setAgent(profile?.agent ?? "");
                  }}
                  className="text-accent hover:underline"
                >
                  {profile?.agent ? `Use profile default (${profile.agent})` : "Reset to default"}
                </button>
              )}
              <button
                type="button"
                data-testid="new-session-agent-refresh"
                disabled={refreshingIntegrations}
                onClick={() => void refreshIntegrations()}
                title="Refresh installed plugins and discovered agents"
                className="inline-flex items-center gap-1 text-muted hover:text-fg disabled:opacity-40"
              >
                <RefreshCw className={`h-3 w-3 ${refreshingIntegrations ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>
          </div>
          <select
            id="new-session-agent-select"
            data-testid="new-session-agent"
            className={field}
            value={agent}
            onChange={(e) => {
              setAgentTouched(true);
              setAgent(e.target.value);
            }}
          >
            <AgentSelectOptions agents={invocableAgents} currentAgent={agent} filterQuery={agentFilter} />
          </select>
          {selectedAgent?.description && (
            <span className="block text-xs text-muted" data-testid="new-session-agent-description">
              {selectedAgent.description}
            </span>
          )}
        </div>
        <label className="block space-y-1">
          <span className="text-xs text-muted">Where to run</span>
          <select
            data-testid="new-session-where"
            className={field}
            value={effectiveWhere}
            onChange={(e) => setWhere(e.target.value as TaskLocation)}
          >
            <option value="local">Local worktree (on this PC)</option>
            <option value="cloud" disabled={!canRunInCloud}>
              GitHub Cloud (Mission Control — keeps running when PC sleeps){!canRunInCloud ? " (requires GitHub remote)" : ""}
            </option>
          </select>
        </label>
        {effectiveWhere === "local" && (
          <label className="flex items-center gap-2 text-xs text-fg">
            <input
              type="checkbox"
              data-testid="new-session-remote"
              checked={remote}
              onChange={(e) => setRemote(e.target.checked)}
            />
            Share session to GitHub web & mobile (Mission Control)
          </label>
        )}
        {hasTracker && (
        <label className="block space-y-1">
          <span className="text-xs text-muted">{trackerLabel(tracker)} task (optional)</span>
          <input
            data-testid="new-session-tracker"
            className={field}
            value={trackerTask}
            onChange={(e) => setTrackerTask(e.target.value)}
            placeholder={trackerTaskRefPlaceholder(tracker)}
            maxLength={300}
          />
        </label>
        )}
        {profile?.description && <div className="text-xs text-muted">{profile.description}</div>}
        <div className="text-xs text-muted">
          {isChat
            ? "Runs as an interactive chat session under CHATS in the sidebar so general questions and notes stay organized outside the main ARIA chat."
            : isFolder
              ? "Runs directly in this local folder (non-git folder). What needs your approval, its questions and its plan show up in the chat and in its session."
              : "It runs in its own worktree and branch (in the sandbox when this PC can), commits its work and never pushes. What needs your approval, its questions and its plan show up in the chat and in its session."}
        </div>
        {actionError && <div className="text-xs text-bad">{actionError}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className="rounded-md px-3 py-1.5 text-sm text-muted hover:text-fg">
            Cancel
          </button>
          <button data-testid="new-session-start" type="submit" disabled={busy || attachments.busy || (!isChat && !project) || (!brief.trim() && !hasAttachments) || profiles.length === 0} className="rounded-md bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-40">
            {busy ? "Starting…" : "Start"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
