// Calls ARIA proposes and you send: an MCP tool with its exact payload, and a GitHub workflow to dispatch.
import type { CardItem } from "@aria/protocol";
import { Check, ExternalLink, GitBranch, Workflow, ShieldAlert, Sparkles, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useAria } from "../store";
import { openPage } from "../openPage";
import { Button, Shell, ShortId, visibleJsonText } from "./CardParts";
import { FullScreen, ReadFirstButton, useReadFirst } from "./PhoneParts";
import { Markdown } from "./Markdown";

/** Decodes any top-level `*Json` string fields (such as a `tasksJson` argument) for readable inspection on the card. */
function decodedJsonFields(argsJson: string): Array<{ key: string; formatted: string }> {
  try {
    const parsed = JSON.parse(argsJson) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const out: Array<{ key: string; formatted: string }> = [];
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (/json$/i.test(key) && typeof val === "string") {
        try {
          out.push({ key, formatted: visibleJsonText(JSON.stringify(JSON.parse(val), null, 2)) });
        } catch {
          // Invalid inner JSON is shown raw in the payload box.
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

const ACTION_CLASS_TONE: Record<"read" | "write" | "destructive" | "unrestricted", string> = {
  read: "text-ok",
  write: "text-warn",
  destructive: "text-bad",
  unrestricted: "text-bad",
};

const ACTION_STATUS_LABEL: Record<"pending" | "running" | "done" | "failed" | "cancelled", string> = {
  pending: "Needs your click",
  running: "Running…",
  done: "Sent",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** Says that what the card shows is your edit, which hasn't gone anywhere yet, with the way back to the card's own text. */
function UnsentEdit({ prefix, onDiscard }: { prefix: "action" | "workflow-dispatch"; onDiscard: () => void }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-warn" data-testid={`${prefix}-unsent-edit`}>
      <span>Edited by you, not sent yet</span>
      <Button testId={`${prefix}-discard-edit`} onClick={onDiscard}>
        Discard edits
      </Button>
    </div>
  );
}

/**
 * Action-request card (Phase 5A, PLAN.md §4.3, §4.13, §5.4, D19, D22): shows the exact MCP tool and payload ARIA
 * proposes. Nothing runs until you click Send; the short-lived session checks the exact payload before the call runs.
 * While it waits for your click, `draftJson` is what the card shows, previews, binds the tick to and sends, whether or
 * not the editor is open.
 */
export function ActionRequestCard({ card }: { card: Extract<CardItem, { cardType: "action_request" }> }) {
  const p = card.payload;
  const confirmAction = useAria((s) => s.confirmAction);
  const cancelAction = useAria((s) => s.cancelAction);
  const [editing, setEditing] = useState(false);
  const [draftJson, setDraftJson] = useState(p.argsJson);
  const [lastSyncedJson, setLastSyncedJson] = useState(p.argsJson);
  /** Binds the confirmation tick to the exact JSON text: editing the JSON automatically clears the tick. */
  const [tickedForJson, setTickedForJson] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  if (p.argsJson !== lastSyncedJson) {
    setLastSyncedJson(p.argsJson);
    if (!editing) setDraftJson(p.argsJson);
  }

  const actionable = p.status === "pending" || p.status === "failed";
  const activeJson = actionable ? draftJson : p.argsJson;
  const edited = activeJson !== p.argsJson;
  const ticked = tickedForJson === activeJson;
  const needsTick = p.cls === "destructive" || p.requiresConfirmTick === true;
  const decoded = decodedJsonFields(activeJson);
  const tone =
    p.status === "done"
      ? "border-ok/50"
      : p.status === "failed"
        ? "border-bad/50"
        : p.status === "cancelled"
          ? "border-line"
          : p.cls === "destructive"
            ? "border-bad/60"
            : "border-accent/60";

  /** Ends the edit. After a send, `p` is the card from before it, so the check above then takes over the text that was sent. */
  const resetDraft = () => {
    setEditing(false);
    setDraftJson(p.argsJson);
    setLastSyncedJson(p.argsJson);
  };

  const submit = async () => {
    if (busy || p.status === "running" || (needsTick && !ticked)) return;
    setBusy(true);
    setError(null);
    const failed = await confirmAction({
      cardId: card.id,
      revision: p.revision,
      ...(edited ? { argsJson: activeJson } : {}),
      ...(needsTick ? { confirmedDestructive: ticked } : {}),
    });
    setBusy(false);
    if (failed) setError(failed);
    else resetDraft();
  };

  const cancel = async () => {
    if (busy || p.status === "running") return;
    setBusy(true);
    setError(await cancelAction(card.id));
    setBusy(false);
  };

  // On a phone, long arguments are read on a screen of their own, and sent from there: what it shows is what's sent.
  const readFirst = useReadFirst(draftJson) && actionable && !editing;
  const confirmTick = needsTick && actionable && (
      <label className="mt-2 flex items-center gap-1.5 text-xs text-warn">
        <input
          type="checkbox"
          data-testid="action-confirm-tick"
          checked={ticked}
          onChange={(e) => setTickedForJson(e.target.checked ? activeJson : null)}
        />
        I confirm this permanent action and the exact arguments above
      </label>
  );
  const decide = actionable && (
      <div className="mt-2 flex flex-wrap gap-1.5 phone:flex-col phone:gap-2">
        <Button
          testId="action-send"
          primary
          disabled={busy || (needsTick && !ticked)}
          onClick={() => void submit()}
        >
          {busy ? "Running…" : p.status === "failed" ? "Try again" : p.cls === "destructive" ? "Confirm and run" : "Send"}
        </Button>
        <Button
          testId="action-edit"
          disabled={busy}
          onClick={() => {
            // Goes on from what's there: an edit that isn't sent yet is dropped by Discard edits only.
            setEditing(!editing);
            setReading(false);
          }}
        >
          {editing ? "Done editing" : "Edit"}
        </Button>
        <Button testId="action-cancel" disabled={busy} onClick={() => void cancel()}>
          Cancel
        </Button>
      </div>
  );

  return (
    <Shell
      testId="card-action-request"
      cardId={card.id}
      tone={tone}
      icon={
        p.status === "done" ? (
          <Check className="h-4 w-4 text-ok" />
        ) : p.cls === "destructive" ? (
          <ShieldAlert className="h-4 w-4 text-bad" />
        ) : (
          <Sparkles className="h-4 w-4 text-accent" />
        )
      }
      title={
        <span data-testid="action-title" data-status={p.status}>
          <ShortId id={p.shortId} />
          {p.title}{" "}
          <span className="font-normal text-muted" data-testid="action-tool">
            · {p.server} · {p.tool}
          </span>{" "}
          <span className={`font-mono text-xs font-normal ${ACTION_CLASS_TONE[p.cls]}`} data-testid="action-class">
            ({p.cls})
          </span>
        </span>
      }
      right={
        <span className="shrink-0 text-xs text-muted" data-testid="action-status">
          {ACTION_STATUS_LABEL[p.status]}
          {p.edited ? " · edited" : ""}
        </span>
      }
    >
      {p.note && (
        <div className="mt-1 wrap-anywhere text-xs text-muted" data-testid="action-note">
          <Markdown text={p.note} />
        </div>
      )}
      {decoded.map((item) => (
        <div key={item.key} className="mt-1.5" data-testid="action-json-preview">
          <div className="text-[11px] text-muted">{item.key} (decoded preview)</div>
          <pre className="mt-0.5 max-h-52 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs">{item.formatted}</pre>
        </div>
      ))}
      {edited && !busy && <UnsentEdit prefix="action" onDiscard={resetDraft} />}
      <div className="mt-1.5">
        <div className="text-[11px] text-muted">Exact payload sent to {p.wireName}</div>
        {editing && actionable ? (
          <textarea
            aria-label="Action arguments JSON"
            data-testid="action-args-input"
            value={draftJson}
            onChange={(e) => setDraftJson(e.target.value)}
            rows={Math.min(14, Math.max(4, draftJson.split("\n").length + 1))}
            className="mt-0.5 w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-xs outline-none focus:border-accent"
          />
        ) : (
          <pre className={`mt-0.5 whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs phone:wrap-anywhere ${readFirst ? "" : "max-h-60 overflow-auto"}`} data-testid="action-args">
            {readFirst ? <span className="line-clamp-6">{visibleJsonText(activeJson)}</span> : visibleJsonText(activeJson)}
          </pre>
        )}
      </div>
      {!readFirst && confirmTick}
      {p.result !== undefined && (
        <div className="mt-2">
          <div className="text-[11px] text-ok">Server response</div>
          <pre className="mt-0.5 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs" data-testid="action-result">
            {p.result}
          </pre>
        </div>
      )}
      {(error ?? p.error) && (
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs text-bad" data-testid="action-error">
          {error ?? p.error}
        </pre>
      )}
      {readFirst ? <ReadFirstButton testId="action-read" onClick={() => setReading(true)} /> : decide}
      {readFirst && reading && (
        <FullScreen
          testId="action-screen"
          title={p.title}
          onClose={() => setReading(false)}
          footer={
            <>
              {confirmTick}
              {decide}
            </>
          }
        >
          <div className="text-xs text-muted">Exact payload sent to {p.wireName}</div>
          <pre className="mt-1 whitespace-pre-wrap wrap-anywhere rounded bg-panel px-3 py-2 font-mono text-xs" data-testid="action-screen-args">
            {visibleJsonText(activeJson)}
          </pre>
        </FullScreen>
      )}
    </Shell>
  );
}

const WORKFLOW_DISPATCH_STATUS_LABEL: Record<"pending" | "dispatching" | "done" | "failed" | "cancelled", string> = {
  pending: "Needs your click",
  dispatching: "Dispatching…",
  done: "Dispatched",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** The inputs in the card's JSON text as GitHub gets them (every value a string), or what's wrong with the text. */
function parseWorkflowInputs(json: string): { inputs: Record<string, string> } | { problem: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { problem: "Workflow inputs must be valid JSON." };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { problem: "Workflow inputs must be a JSON object of key-value pairs." };
  const inputs: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return { problem: `Input "${k}" must be a string, number, or boolean.` };
    inputs[k] = String(v);
  }
  return { inputs };
}

/** Workflow card (D19, D22): like the action card, it shows the branch and inputs it sends, your unsent edits included. */
export function WorkflowDispatchCard({ card }: { card: Extract<CardItem, { cardType: "workflow_dispatch" }> }) {
  const p = card.payload;
  const confirmWorkflowDispatch = useAria((s) => s.confirmWorkflowDispatch);
  const setWorkflowDispatchAccount = useAria((s) => s.setWorkflowDispatchAccount);
  const dismissWorkflowDispatch = useAria((s) => s.dismissWorkflowDispatch);
  const watch = useAria((s) => (p.watchId !== undefined ? s.watches.find((w) => w.id === p.watchId) : undefined));
  const [editing, setEditing] = useState(false);
  const [draftRef, setDraftRef] = useState(p.ref);
  const savedInputsJson = JSON.stringify(p.inputs, null, 2);
  const [draftInputsJson, setDraftInputsJson] = useState(savedInputsJson);
  const [lastSyncedRef, setLastSyncedRef] = useState(p.ref);
  const [lastSyncedInputsJson, setLastSyncedInputsJson] = useState(savedInputsJson);
  const [rememberAccount, setRememberAccount] = useState(Boolean(p.accountPrompt));
  const [lastSyncedRev, setLastSyncedRev] = useState(p.revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (p.revision !== lastSyncedRev) {
    setLastSyncedRev(p.revision);
    setRememberAccount(Boolean(p.accountPrompt));
  }
  if (p.ref !== lastSyncedRef) {
    setLastSyncedRef(p.ref);
    if (!editing) setDraftRef(p.ref);
  }
  if (savedInputsJson !== lastSyncedInputsJson) {
    setLastSyncedInputsJson(savedInputsJson);
    if (!editing) setDraftInputsJson(savedInputsJson);
  }

  const actionable = p.status === "pending" || p.status === "failed";
  const activeRef = actionable ? draftRef.trim() : p.ref;
  const parsed = parseWorkflowInputs(actionable ? draftInputsJson : savedInputsJson);
  /** The inputs as they'd be sent; text that can't be sent is shown as you wrote it. */
  const activeInputsJson = "inputs" in parsed ? JSON.stringify(parsed.inputs, null, 2) : draftInputsJson;
  const inputsEdited = activeInputsJson !== savedInputsJson;
  const edited = activeRef !== p.ref || inputsEdited;
  const tone =
    p.status === "done"
      ? "border-ok/50"
      : p.status === "failed"
        ? "border-bad/50"
        : p.status === "cancelled"
          ? "border-line"
          : "border-accent/60";

  /** Ends the edit. After a run, `p` is the card from before it, so the checks above then take over what was sent. */
  const resetDraft = () => {
    setEditing(false);
    setDraftRef(p.ref);
    setLastSyncedRef(p.ref);
    setDraftInputsJson(savedInputsJson);
    setLastSyncedInputsJson(savedInputsJson);
  };

  const submit = async () => {
    if (busy || p.status === "dispatching") return;
    setError(null);
    if (!activeRef) {
      setError("Give a branch or tag name.");
      return;
    }
    if ("problem" in parsed) {
      setError(parsed.problem);
      return;
    }
    setBusy(true);
    const failed = await confirmWorkflowDispatch({
      cardId: card.id,
      revision: p.revision,
      ...(activeRef !== p.ref ? { ref: activeRef } : {}),
      ...(inputsEdited ? { inputs: parsed.inputs } : {}),
    });
    setBusy(false);
    if (failed) setError(failed);
    else resetDraft();
  };

  const cancel = async () => {
    if (busy || p.status === "dispatching") return;
    setBusy(true);
    setError(await dismissWorkflowDispatch(card.id));
    setBusy(false);
  };

  const switchAccount = async (account: string, remember = rememberAccount) => {
    if (busy || p.status === "dispatching" || !account || account.toLowerCase() === p.login.toLowerCase()) return;
    setError(null);
    setBusy(true);
    const failed = await setWorkflowDispatchAccount({
      cardId: card.id,
      revision: p.revision,
      account,
      ...(p.repoId !== undefined ? { rememberProject: remember } : {}),
      // A draft that can't be sent yet stays on the card as a draft.
      ...(activeRef && activeRef !== p.ref ? { ref: activeRef } : {}),
      ...(inputsEdited && "inputs" in parsed ? { inputs: parsed.inputs } : {}),
    });
    setBusy(false);
    if (failed) setError(failed);
  };
  const availableAccounts = p.availableAccounts ?? [];

  return (
    <Shell
      testId="card-workflow-dispatch"
      cardId={card.id}
      tone={tone}
      icon={p.status === "done" ? <Check className="h-4 w-4 text-ok" /> : <Workflow className="h-4 w-4 text-accent" />}
      title={
        <span data-testid="workflow-dispatch-title" data-status={p.status}>
          <ShortId id={p.shortId} />
          Run workflow: {p.workflowName} <span className="font-normal text-muted">· {p.repoName}</span>
        </span>
      }
      right={
        <span className="shrink-0 text-xs text-muted" data-testid="workflow-dispatch-status">
          {WORKFLOW_DISPATCH_STATUS_LABEL[p.status]}
          {p.edited ? " · edited" : ""}
        </span>
      }
    >
      {p.note && (
        <div className="mt-1 wrap-anywhere text-xs text-muted" data-testid="workflow-dispatch-note">
          <Markdown text={p.note} />
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted" data-testid="workflow-dispatch-meta">
        <span className="font-mono text-[11px]">{p.workflowPath}</span>
        <span>
          {p.owner}/{p.repo}
        </span>
        <span className="inline-flex items-center gap-1" data-testid="workflow-dispatch-ref">
          <GitBranch className="h-3 w-3" />
          {activeRef ? visibleJsonText(activeRef) : "(no branch or tag)"}
        </span>
        {actionable && availableAccounts.length > 1 && !p.accountPrompt ? (
          <label className="inline-flex items-center gap-1.5 phone:gap-2" data-testid="workflow-dispatch-account-picker">
            <span>as</span>
            <select
              data-testid="workflow-dispatch-account-select"
              disabled={busy}
              value={p.login}
              onChange={(e) => void switchAccount(e.target.value, rememberAccount)}
              className="rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-xs text-fg outline-none focus:border-accent"
            >
              {availableAccounts.map((acct) => (
                <option key={acct} value={acct}>
                  @{acct}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>as @{p.login}</span>
        )}
      </div>
      {actionable && p.accountPrompt && p.accountPrompt.candidates.length > 0 && (
        <div className="mt-2 space-y-1.5 rounded-md border border-warn/60 bg-canvas/60 px-2.5 py-2 text-xs" data-testid="workflow-dispatch-account-prompt">
          <div className="flex items-start gap-1.5 text-warn">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              @{p.accountPrompt.tried}{" "}
              {p.accountPrompt.reason === "sso"
                ? "needs single sign-on authorization for this repository."
                : p.accountPrompt.reason === "not_found"
                  ? "couldn't see this repository or workflow on GitHub."
                  : "didn't have permission to trigger this workflow."}{" "}
              Switch GitHub account?
            </span>
          </div>
          {p.repoId !== undefined && (
            <label className="inline-flex items-center gap-1.5 text-muted">
              <input
                type="checkbox"
                data-testid="workflow-dispatch-remember-account"
                checked={rememberAccount}
                onChange={(e) => setRememberAccount(e.target.checked)}
              />
              Always use the selected account for {p.repoName}
            </label>
          )}
          <div className="flex flex-wrap gap-1.5 phone:gap-2">
            {p.accountPrompt.candidates.map((candidate) => (
              <Button
                key={candidate}
                testId={`workflow-dispatch-use-account-${candidate}`}
                primary
                disabled={busy}
                onClick={() => void switchAccount(candidate, rememberAccount)}
              >
                Use @{candidate}
              </Button>
            ))}
          </div>
        </div>
      )}
      {edited && !busy && <UnsentEdit prefix="workflow-dispatch" onDiscard={resetDraft} />}
      {editing && actionable ? (
        <div className="mt-2 space-y-1.5">
          <label className="block text-xs">
            <span className="text-muted">Branch or tag (ref)</span>
            <input
              aria-label="Workflow branch or tag"
              data-testid="workflow-dispatch-ref-input"
              value={draftRef}
              maxLength={250}
              onChange={(e) => setDraftRef(e.target.value)}
              className="mt-0.5 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-xs outline-none focus:border-accent"
            />
          </label>
          <label className="block text-xs">
            <span className="text-muted">Workflow inputs JSON (key-value pairs, or {"{}"} for default settings)</span>
            <textarea
              aria-label="Workflow inputs JSON"
              data-testid="workflow-dispatch-inputs-input"
              value={draftInputsJson}
              onChange={(e) => setDraftInputsJson(e.target.value)}
              rows={Math.min(10, Math.max(3, draftInputsJson.split("\n").length + 1))}
              className="mt-0.5 block w-full rounded border border-line bg-canvas px-2 py-1 font-mono text-xs outline-none focus:border-accent"
            />
          </label>
        </div>
      ) : (
        <div className="mt-1.5">
          {activeInputsJson === "{}" ? (
            <div className="text-xs text-muted" data-testid="workflow-dispatch-inputs-default">
              Inputs: default settings (no custom inputs)
            </div>
          ) : (
            <div>
              <div className="text-[11px] text-muted">Workflow inputs</div>
              <pre
                className="mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs"
                data-testid="workflow-dispatch-inputs"
              >
                {visibleJsonText(activeInputsJson)}
              </pre>
            </div>
          )}
        </div>
      )}
      {p.status === "done" && (
        <div className="mt-1.5 text-xs text-ok" data-testid="workflow-dispatch-result">
          Dispatched on <span className="font-mono">{p.ref}</span>
          {watch
            ? ` · ARIA watches for the run (${watch.shortId}: ${watch.status}).`
            : p.watchId !== undefined
              ? ` · ARIA watches for the run (W-${p.watchId}).`
              : "."}
        </div>
      )}
      {p.watchNote && (
        <div className="mt-1 text-xs text-warn" data-testid="workflow-dispatch-watch-note">
          {p.watchNote}
        </div>
      )}
      {(error ?? p.error) && (
        <div className="mt-1.5 text-xs text-bad" data-testid="workflow-dispatch-error">
          {error ?? p.error}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5 phone:gap-2">
        {actionable && (
          <>
            <Button
              testId="workflow-dispatch-run"
              primary
              disabled={busy}
              onClick={() => void submit()}
            >
              <Workflow className="h-3 w-3" /> {busy ? "Dispatching…" : p.status === "failed" ? "Try again" : "Run workflow"}
            </Button>
            <Button testId="workflow-dispatch-edit" disabled={busy} onClick={() => setEditing(!editing)}>
              {editing ? "Done editing" : "Edit"}
            </Button>
            <Button testId="workflow-dispatch-cancel" disabled={busy} onClick={() => void cancel()}>
              Cancel
            </Button>
          </>
        )}
        <Button testId="workflow-dispatch-open" onClick={() => openPage(p.url)}>
          <ExternalLink className="h-3 w-3" /> Open on GitHub
        </Button>
      </div>
    </Shell>
  );
}
