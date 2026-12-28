/**
 * What ARIA prepared by itself (docs/proactive-plan.md, Part 2): a line per suggestion that opens to the whole thing, in My work and
 * on the card in the chat. Nothing happens to a tracker task or your code until you press a button here.
 */
import { MAX_BRIEF, type PlanSuggestion, type Suggestion } from "@aria/protocol";
import { ChevronDown, ChevronRight, CircleHelp, ClipboardList, ExternalLink, Hourglass, LoaderCircle, Mail, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { openPage } from "../openPage";
import { suggestionStatus } from "../proactive";
import { useAria } from "../store";
import { Button } from "./CardParts";
import { DraftReplyView } from "./DraftReply";
import { Markdown } from "./Markdown";
import { credits } from "./tasks";

function StateIcon({ state, kind }: Pick<Suggestion, "state" | "kind">) {
  const cls = "h-3.5 w-3.5 shrink-0";
  if (state === "working") return <LoaderCircle className={`${cls} animate-spin text-accent`} />;
  if (state === "queued") return <Hourglass className={`${cls} text-muted`} />;
  if (state === "needs_project") return <CircleHelp className={`${cls} text-warn`} />;
  if (state === "failed") return <TriangleAlert className={`${cls} text-bad`} />;
  return kind === "mail_draft" ? <Mail className={`${cls} text-accent`} /> : <ClipboardList className={`${cls} text-accent`} />;
}

/** ARIA doesn't know which project the task is about: asked once, and remembered if you like. */
function PickProject({ suggestion, onError }: { suggestion: PlanSuggestion; onError: (text: string | null) => void }) {
  const projects = useAria((s) => s.projects);
  const setProject = useAria((s) => s.setSuggestionProject);
  const [repoId, setRepoId] = useState("");
  const [remember, setRemember] = useState(true);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="suggestion-pick-project">
      <label className="flex items-center gap-1.5 phone:gap-2">
        Which project is it about?
        <select data-testid="suggestion-project" value={repoId} onChange={(e) => setRepoId(e.target.value)} className="rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent">
          <option value="" disabled>
            Pick one
          </option>
          {projects
            .filter((p) => !p.hidden)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          <option value="0">None: plan it without code</option>
        </select>
      </label>
      {suggestion.trackerProject && (
        <label className="flex items-center gap-1.5 phone:gap-2 text-muted">
          <input type="checkbox" data-testid="suggestion-remember" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Always for “{suggestion.trackerProject}”
        </label>
      )}
      <Button testId="suggestion-plan" primary disabled={repoId === ""} onClick={() => void setProject(suggestion.id, Number(repoId), remember && suggestion.trackerProject !== undefined).then(onError)}>
        Plan it
      </Button>
    </div>
  );
}

function PlanView({ suggestion, onError }: { suggestion: PlanSuggestion; onError: (text: string | null) => void }) {
  const start = useAria((s) => s.startSuggestion);
  const plan = useAria((s) => s.planTrackerTask);
  const setPrefill = useAria((s) => s.setPrefill);
  const profiles = useAria((s) => s.profiles);
  const [brief, setBrief] = useState<string | null>(null);
  const [profileId, setProfileId] = useState("");
  const [busy, setBusy] = useState(false);
  const p = suggestion.plan!;
  const run = async (call: () => Promise<string | null>) => {
    setBusy(true);
    onError(await call());
    setBusy(false);
  };
  return (
    <div className="space-y-2" data-testid="suggestion-plan-view">
      {suggestion.stale && (
        <div className="flex flex-wrap items-center gap-2 text-warn" data-testid="suggestion-stale">
          The task changed since this plan was made.
          <Button testId="suggestion-replan" disabled={busy} onClick={() => void run(() => plan(suggestion.trackerTaskId))}>
            Plan it again
          </Button>
        </div>
      )}
      {brief === null ? (
        <>
          <Part title="What is asked" text={p.asked} />
          <Part title="Approach" text={p.approach} />
          {p.files.length > 0 && (
            <div>
              <div className="font-medium">Files</div>
              <ul className="space-y-0.5">
                {p.files.map((f) => (
                  <li key={f.path}>
                    <span className="break-all font-mono">{f.path}</span>
                    {f.isNew && <span className="ml-1 rounded bg-raised px-1 text-[10px] text-muted">new</span>} <span className="text-muted">{f.why}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Part title="Testing" text={p.testing} />
          <Points title="Risks" items={p.risks} />
          <Points title="Open questions" items={p.questions} testId="suggestion-questions" />
        </>
      ) : (
        <label className="block space-y-1">
          <span className="font-medium">What the task is told</span>
          <textarea data-testid="suggestion-brief" value={brief} rows={14} maxLength={MAX_BRIEF} onChange={(e) => setBrief(e.target.value)} className="block w-full rounded border border-line bg-canvas p-2 font-mono text-fg outline-none focus:border-accent" />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-1.5 phone:gap-2">
        <Button testId="suggestion-start" primary disabled={busy || (brief !== null && !brief.trim())} onClick={() => void run(() => start(suggestion.id, brief ?? suggestion.brief ?? p.approach, profileId || undefined))}>
          Start with this plan
        </Button>
        {profiles.length > 1 && (
          <select aria-label="Worker profile" data-testid="suggestion-profile" value={profileId} onChange={(e) => setProfileId(e.target.value)} className="rounded border border-line bg-canvas px-1.5 py-1 text-xs text-fg outline-none focus:border-accent">
            <option value="">Default profile</option>
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </select>
        )}
        <Button testId="suggestion-edit" onClick={() => setBrief(brief === null ? (suggestion.brief ?? "") : null)}>
          {brief === null ? "Edit" : "Undo my edits"}
        </Button>
        <Button testId="suggestion-ask" onClick={() => setPrefill(`About your plan for ${suggestion.trackerTaskId} ("${suggestion.title}"): `)}>
          Ask ARIA
        </Button>
        {suggestion.credits !== undefined && <span className="text-muted">cost {credits(suggestion.credits)}</span>}
      </div>
    </div>
  );
}

function Part({ title, text }: { title: string; text: string }) {
  if (!text) return null;
  return (
    <div>
      <div className="font-medium">{title}</div>
      <Markdown text={text} />
    </div>
  );
}

function Points({ title, items, testId }: { title: string; items: string[]; testId?: string }) {
  if (items.length === 0) return null;
  return (
    <div data-testid={testId}>
      <div className="font-medium">{title}</div>
      <ul className="list-disc space-y-0.5 pl-4">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export function SuggestionItem({ suggestion, startOpen = false }: { suggestion: Suggestion; startOpen?: boolean }) {
  const dismiss = useAria((s) => s.dismissSuggestion);
  const retry = useAria((s) => s.retrySuggestion);
  const [open, setOpen] = useState(startOpen);
  const [error, setError] = useState<string | null>(null);
  const { state } = suggestion;
  const opens = state === "ready" || state === "needs_project" || (suggestion.kind === "mail_draft" && suggestion.draft !== undefined);
  const ref = suggestion.kind === "task_plan" ? suggestion.trackerTaskId : suggestion.from;
  return (
    <li data-testid="suggestion" data-state={state} data-kind={suggestion.kind} data-task-id={ref} className="rounded px-2 py-1 text-xs hover:bg-raised/50">
      <div className="flex items-center phone:flex-wrap gap-1.5 phone:gap-2">
        <StateIcon state={state} kind={suggestion.kind} />
        <button type="button" data-testid="suggestion-open" disabled={!opens} aria-expanded={opens ? open : undefined} onClick={() => setOpen(!open)} className="flex min-w-0 phone:min-w-[8rem] flex-1 items-center gap-1 text-left">
          <span className="min-w-0 flex-1 truncate phone:line-clamp-2 phone:whitespace-normal" title={suggestion.title}>
            <span className={suggestion.kind === "task_plan" ? "font-mono text-muted" : "text-muted"}>{ref}</span> <span className="font-medium text-fg">{suggestion.title}</span>
          </span>
          {opens && (open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />)}
        </button>
        {state === "failed" && (
          <span className="phone:order-last phone:w-full phone:pl-5">
            <Button testId="suggestion-retry" onClick={() => void retry(suggestion.id).then(setError)}>
              Try again
            </Button>
          </span>
        )}
        {suggestion.url && (
          <button type="button" aria-label={`Open ${ref}`} title={suggestion.kind === "task_plan" ? "Open the task" : "Open in Outlook"} onClick={() => openPage(suggestion.url!)} className="shrink-0 rounded p-0.5 text-muted hover:text-fg">
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        )}
        <button type="button" data-testid="suggestion-dismiss" aria-label={`Dismiss ${ref}`} title="Dismiss" onClick={() => void dismiss(suggestion.id).then(setError)} className="shrink-0 rounded p-0.5 text-muted hover:text-fg">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="pl-5 text-[11px] text-muted" data-testid="suggestion-status">
        {suggestionStatus(suggestion)}
      </div>
      {opens && open && (
        <div className="mt-1.5 border-l border-line pl-4">
          {suggestion.kind === "mail_draft" ? <DraftReplyView suggestion={suggestion} /> : state === "needs_project" ? <PickProject suggestion={suggestion} onError={setError} /> : suggestion.plan ? <PlanView suggestion={suggestion} onError={setError} /> : null}
        </div>
      )}
      {error && (
        <div className="pl-5 text-bad" role="alert">
          {error}
        </div>
      )}
    </li>
  );
}
