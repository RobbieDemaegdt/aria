import type { TaskLocation, TaskMode } from "@aria/protocol";
import { ChevronDown, ChevronRight, Maximize2, Minimize2, Paperclip, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { canStart, FILES_KEY, hasContent, resolveDraft, withProfile, withProject, type NewSessionKind, type SessionDraft } from "../newSession";
import { isPhone, usePhone } from "../phone";
import { selectAgents, useAria, useHasTracker, useTracker } from "../store";
import { trackerLabel, trackerTaskRefPlaceholder } from "../tracker";
import { AgentSelectOptions } from "./AgentOptions";
import { AttachmentStrip, useAttachments } from "./AttachmentStrip";
import { BackButton } from "./PhoneParts";

const field = "w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-sm outline-none focus:border-accent disabled:opacity-60";
const chipBase = "max-w-[18rem] phone:w-full phone:max-w-none truncate rounded-md border bg-panel px-2 py-1 text-xs text-fg outline-none hover:border-accent/60 focus:border-accent disabled:opacity-60";
const chip = `${chipBase} border-line`;
/** Your own pick over the profile's. */
const ownChip = `${chipBase} border-accent/60`;

/**
 * A session you haven't started yet (docs/new-session-page-plan.md): it opens where sessions open, and Start turns it into
 * the session. It skips ARIA but reports back into the chat (PLAN.md §5.2). What you fill in is in the store, so it's still
 * here when you come back.
 */
export function NewSessionPage() {
  const kind = useAria((s) => s.newSessionPage?.kind);
  // Keyed: your own draft and a rerun don't share a filter, a half-typed path or a drag.
  return kind ? <Page key={kind} kind={kind} /> : null;
}

function Page({ kind }: { kind: NewSessionKind }) {
  const page = useAria((s) => s.newSessionPage);
  const draft = useAria((s) => s.newSessions[kind]);
  const projects = useAria((s) => s.projects);
  const profiles = useAria((s) => s.profiles);
  const models = useAria((s) => s.models);
  const sourceTitle = useAria((s) => s.tasks.find((t) => t.id === draft.rerunTaskId)?.title);
  const full = useAria((s) => s.sessionFull);
  const setFull = useAria((s) => s.setSessionFull);
  const close = useAria((s) => s.closeNewSession);
  const editNewSession = useAria((s) => s.editNewSession);
  const clear = useAria((s) => s.clearNewSession);
  const start = useAria((s) => s.startNewSession);
  const attachments = useAttachments(FILES_KEY[kind]);
  const input = useRef<HTMLTextAreaElement>(null);
  const phone = usePhone();

  const files = attachments.items.length;
  const { starting } = draft;
  const context = { projects, profiles, models };
  const { isChat, isFolder, isGit, canRunInCloud, project, projectId, profile, where, mode, projects: visible, offered, model, efforts, effort, ownModel } = resolveDraft(draft, context);
  const ready = canStart(draft, files, context) && !attachments.busy;
  const edit = (patch: Partial<SessionDraft>) => editNewSession(kind, patch);
  const submit = () => {
    if (ready) void start(kind);
  };

  // Each time it's opened, also when it was open already (another project's +).
  useEffect(() => {
    // Not on a phone, where the focus brings the keyboard up over the rest.
    if (!isPhone()) input.current?.focus();
  }, [page]);

  return (
    <div className="flex h-full flex-col bg-canvas" data-testid="new-session" {...(starting ? {} : attachments.dragProps)}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3 phone:h-auto phone:min-h-14 phone:gap-1 phone:px-4">
        {phone && <BackButton label="Close: what you filled in stays" testId="new-session-back" onClick={close} />}
        <div className="min-w-0 flex-1 truncate font-semibold" data-testid="new-session-heading">
          {draft.rerunTaskId ? `Rerun “${sourceTitle ?? draft.title}”` : isChat ? "New chat" : "New session"}
        </div>
        {(draft.rerunTaskId || hasContent(draft, files)) && (
          <button
            type="button"
            data-testid="new-session-clear"
            disabled={starting}
            onClick={() => {
              clear(kind);
              attachments.clearError();
              input.current?.focus();
            }}
            title={draft.rerunTaskId ? "Back to what that session had" : "Empty this page"}
            className="rounded px-1.5 py-0.5 text-xs text-muted hover:bg-raised hover:text-fg disabled:opacity-40"
          >
            {draft.rerunTaskId ? "Reset" : "Clear"}
          </button>
        )}
        <button type="button" aria-label={full ? "Show the chat" : "Full width"} title={full ? "Show the chat" : "Full width"} onClick={() => setFull(!full)} className="phone:hidden rounded p-1 text-muted hover:bg-raised hover:text-fg">
          {full ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
        <button type="button" data-testid="new-session-close" aria-label="Close this page" title="Close (Esc): what you filled in stays" onClick={close} className="phone:hidden rounded p-1 text-muted hover:bg-raised hover:text-fg">
          <X className="h-3.5 w-3.5" />
        </button>
      </header>

      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-3 px-4 pb-8 pt-[max(1.5rem,14vh)] phone:pt-4">
          <h1 id="new-session-question" className="text-center text-lg font-semibold">
            {isChat ? "What do you want to talk about?" : "What should it do?"}
          </h1>
          {draft.rerunTaskId && (
            <div className="rounded-md border border-accent/30 bg-accent/5 px-3 py-1.5 text-xs text-muted" data-testid="new-session-rerun-note">
              Starts a fresh worktree off the same base commit so you can compare results side by side with another profile or prompt.
            </div>
          )}

          <div className={`rounded-xl border bg-panel p-3 transition-colors focus-within:border-accent ${attachments.dragging ? "border-accent bg-accent/10 ring-2 ring-accent/40" : "border-line"}`}>
            <textarea
              ref={input}
              data-testid="new-session-brief"
              aria-labelledby="new-session-question"
              value={draft.brief}
              disabled={starting}
              onChange={(e) => edit({ brief: e.target.value })}
              onPaste={attachments.onPaste}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !isPhone()) {
                  // On a phone, Enter starts a new line, as in the chat.
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={
                isChat
                  ? "Ask a general question, brainstorm an approach, or draft notes in a dedicated chat thread…"
                  : "Add a dark mode toggle to the settings page. Run the tests before finishing."
              }
              className="block field-sizing-content max-h-[45vh] min-h-20 w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted disabled:opacity-60"
            />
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
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="new-session-add-files"
                disabled={starting || attachments.busy}
                onClick={() => void attachments.pickFiles()}
                title="Or paste them, or drop them anywhere on this page"
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted hover:bg-raised hover:text-fg disabled:opacity-40"
              >
                <Paperclip className="h-3.5 w-3.5" /> Attach files…
              </button>
              <button data-testid="new-session-start" type="button" onClick={submit} disabled={!ready} title="Start (Enter)" className="rounded-md bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-40">
                {starting ? "Starting…" : "Start"}
              </button>
            </div>
          </div>
          {draft.error && (
            <div className="text-xs text-bad" data-testid="new-session-error">
              {draft.error}
            </div>
          )}

          <fieldset disabled={starting} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Project"
                data-testid="new-session-project"
                className={chip}
                disabled={Boolean(draft.rerunTaskId)}
                value={projectId}
                onChange={(e) => editNewSession(kind, (d) => withProject(d, Number(e.target.value)))}
              >
                {visible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.kind === "folder" ? " (folder)" : ""}
                  </option>
                ))}
                <option value={0}>Chats (general questions)</option>
              </select>
              {isGit && (
                <label className="inline-flex items-center gap-1 phone:w-full rounded-md border border-line bg-panel px-2 py-1 text-xs text-muted focus-within:border-accent hover:border-accent/60">
                  from
                  <input
                    aria-label="Start from branch"
                    data-testid="new-session-base"
                    className="w-36 phone:w-auto phone:flex-1 bg-transparent text-fg outline-none placeholder:text-fg/70"
                    value={draft.base}
                    onChange={(e) => edit({ base: e.target.value })}
                    placeholder={project?.defaultBranch ?? "default branch"}
                    title="A branch, a link to a branch or a pull request on GitHub, or pr:<number>"
                  />
                </label>
              )}
              {isGit && (
                <select aria-label="Where to run" data-testid="new-session-where" className={chip} value={where} onChange={(e) => edit({ where: e.target.value as TaskLocation })}>
                  <option value="local">Local worktree (on this PC)</option>
                  <option value="cloud" disabled={!canRunInCloud}>
                    GitHub Cloud (Mission Control — keeps running when PC sleeps){!canRunInCloud ? " (requires GitHub remote)" : ""}
                  </option>
                </select>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Profile" data-testid="new-session-profile" className={chip} value={profile?.id ?? ""} title={profile?.description} onChange={(e) => editNewSession(kind, (d) => withProfile(d, e.target.value))}>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.agent ? ` · ${p.agent}` : ""}
                    {p.budgetCredits ? ` · pauses at ${p.budgetCredits} credits` : " · no budget"}
                  </option>
                ))}
              </select>
              <select
                aria-label="Model"
                data-testid="new-session-model"
                className={ownModel ? ownChip : chip}
                value={model}
                title={ownModel ? "For this session only" : "From the profile: another one counts for this session only"}
                onChange={(e) => edit({ model: e.target.value })}
              >
                {!offered.some((m) => m.id === model) && (
                  <option value={model}>
                    {models.find((m) => m.id === model)?.name ?? model}
                    {offered.length > 0 ? " (not available)" : ""}
                  </option>
                )}
                {offered.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              {efforts.length > 0 && (
                <select aria-label="Reasoning effort" data-testid="new-session-effort" className={ownModel ? ownChip : chip} value={effort} onChange={(e) => edit({ effort: e.target.value })}>
                  {!efforts.includes(effort) && <option value={effort}>{effort || "default effort"}</option>}
                  {efforts.map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
              )}
              {ownModel && (
                <button type="button" data-testid="new-session-model-reset" onClick={() => edit({ model: null, effort: null })} className="text-xs text-accent hover:underline">
                  Use the profile&apos;s
                </button>
              )}
              <select aria-label="Mode" data-testid="new-session-mode" className={chip} value={mode} onChange={(e) => edit({ mode: e.target.value as TaskMode })}>
                <option value="autopilot">Autopilot: works until it&apos;s done</option>
                <option value="interactive">Interactive: stops after each reply</option>
                <option value="plan">Plan first: you approve its plan before it starts</option>
              </select>
            </div>
            <MoreOptions kind={kind} addPaths={attachments.addPaths} onPaste={attachments.onPaste} />
          </fieldset>

          <div className="text-xs text-muted">
            {profile?.description && <div className="mb-1">{profile.description}</div>}
            {isChat
              ? "Runs as an interactive chat session under CHATS in the sidebar so general questions and notes stay organized outside the main ARIA chat."
              : isFolder
                ? "Runs directly in this local folder (non-git folder). What needs your approval, its questions and its plan show up in the chat and in its session."
                : "It runs in its own worktree and branch (in the sandbox when this PC can), commits its work and never pushes. What needs your approval, its questions and its plan show up in the chat and in its session."}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The settings most sessions don't need. Closed, it names the ones that are set: nothing you can't see affects the start. */
function MoreOptions({ kind, addPaths, onPaste }: { kind: NewSessionKind; addPaths: (paths: string[]) => Promise<void>; onPaste: (e: ClipboardEvent) => void }) {
  const draft = useAria((s) => s.newSessions[kind]);
  const projects = useAria((s) => s.projects);
  const profiles = useAria((s) => s.profiles);
  const models = useAria((s) => s.models);
  const allAgents = useAria(selectAgents);
  const editNewSession = useAria((s) => s.editNewSession);
  const refreshing = useAria((s) => s.integrations.refreshing);
  const refreshIntegrations = useAria((s) => s.refreshIntegrations);
  const tracker = useTracker();
  const hasTracker = useHasTracker();
  const [agentFilter, setAgentFilter] = useState("");
  const [path, setPath] = useState("");
  const edit = (patch: Partial<SessionDraft>) => editNewSession(kind, patch);
  const { agent, profile, where, remote } = resolveDraft(draft, { projects, profiles, models });
  const agents = allAgents.filter((a) => a.userInvocable !== false);
  const selectedAgent = agents.find((a) => a.id === agent || a.name === agent);
  const addPath = () => {
    if (!path.trim()) return;
    void addPaths([path.trim()]);
    setPath("");
  };
  const set: Array<[name: string, value: string]> = [
    // Also the default one, when that's your pick over the profile's.
    ...(agent || profile?.agent ? [["Agent", agent || "default"] as [string, string]] : []),
    ...(draft.title.trim() ? [["Title", draft.title.trim()] as [string, string]] : []),
    ...(draft.extraContext.trim() ? [["Extra context", draft.extraContext.trim()] as [string, string]] : []),
    ...(hasTracker && draft.trackerTask.trim() ? [[`${trackerLabel(tracker)} task`, draft.trackerTask.trim()] as [string, string]] : []),
    ...(remote ? [["Shared to GitHub", ""] as [string, string]] : []),
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="new-session-more"
          aria-expanded={draft.more}
          onClick={() => edit({ more: !draft.more })}
          className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg"
        >
          {draft.more ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />} More options
        </button>
        {!draft.more &&
          set.map(([name, value]) => (
            <button
              key={name}
              type="button"
              data-testid="new-session-set"
              onClick={() => edit({ more: true })}
              className="max-w-[16rem] truncate rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] text-fg hover:border-accent"
            >
              {value ? `${name}: ${value}` : name}
            </button>
          ))}
      </div>
      {draft.more && (
        <div className="space-y-3 rounded-lg border border-line p-3" data-testid="new-session-options">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="new-session-agent-select" className="text-xs text-muted">
                Agent
              </label>
              <div className="flex items-center gap-2 text-xs">
                {agents.length > 5 && (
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
                {agent !== (profile?.agent ?? "") && (
                  <button type="button" data-testid="new-session-agent-reset" onClick={() => edit({ agent: null })} className="text-accent hover:underline">
                    {profile?.agent ? `Use profile default (${profile.agent})` : "Reset to default"}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="new-session-agent-refresh"
                  disabled={refreshing}
                  onClick={() => void refreshIntegrations()}
                  title="Refresh installed plugins and discovered agents"
                  className="inline-flex items-center gap-1 text-muted hover:text-fg disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>
            </div>
            <select id="new-session-agent-select" data-testid="new-session-agent" className={field} value={agent} onChange={(e) => edit({ agent: e.target.value })}>
              <AgentSelectOptions agents={agents} currentAgent={agent} filterQuery={agentFilter} />
            </select>
            {selectedAgent?.description && (
              <span className="block text-xs text-muted" data-testid="new-session-agent-description">
                {selectedAgent.description}
              </span>
            )}
          </div>
          <div className="grid gap-3 @md:grid-cols-2">
            <Labeled label="Title">
              <input data-testid="new-session-title" className={field} value={draft.title} onChange={(e) => edit({ title: e.target.value })} placeholder="From the first line" maxLength={120} />
            </Labeled>
            {hasTracker && (
              <Labeled label={`${trackerLabel(tracker)} task (optional)`}>
                <input data-testid="new-session-tracker" className={field} value={draft.trackerTask} onChange={(e) => edit({ trackerTask: e.target.value })} placeholder={trackerTaskRefPlaceholder(tracker)} maxLength={300} />
              </Labeled>
            )}
          </div>
          <Labeled label="Extra context (optional)">
            <textarea
              data-testid="new-session-extra-context"
              rows={3}
              className={`${field} resize-y text-xs`}
              value={draft.extraContext}
              onChange={(e) => edit({ extraContext: e.target.value })}
              onPaste={onPaste}
              placeholder="Additional background, constraints, API specs, logs, or reference notes…"
            />
          </Labeled>
          <Labeled label="Add a file by its path">
            <span className="flex items-center gap-1.5">
              <input
                data-testid="new-session-file-input"
                className={`${field} text-xs`}
                value={path}
                onChange={(e) => setPath(e.target.value)}
                onPaste={onPaste}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addPath();
                  }
                }}
                placeholder="src/index.ts or C:\data\schema.sql"
              />
              <button type="button" data-testid="new-session-add-file-btn" onClick={addPath} disabled={!path.trim()} className="inline-flex shrink-0 items-center gap-0.5 rounded border border-line px-2 py-1.5 text-xs text-muted hover:text-fg disabled:opacity-40">
                <Plus className="h-3 w-3" /> Add
              </button>
            </span>
          </Labeled>
          {where === "local" && (
            <label className="flex items-center gap-2 text-xs text-fg">
              <input type="checkbox" data-testid="new-session-remote" checked={draft.remote} onChange={(e) => edit({ remote: e.target.checked })} />
              Share session to GitHub web & mobile (Mission Control)
            </label>
          )}
        </div>
      )}
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted">{label}</span>
      {children}
    </label>
  );
}
