// Main chat terminal/CLI command approval and output cards (matching the Copilot App workflow).
import type { CardItem, ConductorPermissionDecision } from "@aria/protocol";
import { Check, ChevronDown, ChevronRight, CircleMinus, Copy, LoaderCircle, ShieldAlert, Square, Terminal } from "lucide-react";
import { useState } from "react";
import { useAria } from "../store";
import { AlwaysAllow } from "./Flow";
import { Button, oneLine, Receipt, Shell, ShortId, visibleJsonText } from "./CardParts";
import { duration } from "./tasks";

const DECISION_LABEL: Record<ConductorPermissionDecision | "expired", string> = {
  once: "Approved once",
  session: "Approved for this session",
  always: "Approved and added to Always allow",
  reject: "Rejected",
  expired: "No longer waiting",
};

function CopyOutputButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-testid="command-copy-output"
      title="Copy output"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-raised hover:text-fg"
    >
      {copied ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * Approval card (`C-n`) when ARIA's main chat wants to run a CLI command that isn't auto-approved.
 * Shows the exact command, working directory, policy reason, unsandboxed notice, and live/final output after approval.
 */
export function ConductorPermissionCard({ card }: { card: Extract<CardItem, { cardType: "conductor_permission" }> }) {
  const p = card.payload;
  const decide = useAria((s) => s.decideConductorPermission);
  const stopCommand = useAria((s) => s.stopConductorCommand);
  const [rejecting, setRejecting] = useState(false);
  const [allowingRule, setAllowingRule] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const pending = p.decision === undefined;
  const running = p.commandStatus === "running";
  const failed = p.commandStatus === "failed";

  const act = async (decision: ConductorPermissionDecision) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const err = await decide({
      cardId: card.id,
      permissionId: p.permissionId,
      decision,
      ...(decision === "reject" && note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (err) setError(err);
  };

  if (!pending && !running && !expanded) {
    const approved = p.decision !== "reject" && p.decision !== "expired";
    return (
      <Receipt
        testId="card-conductor-permission"
        cardId={card.id}
        icon={
          failed ? (
            <CircleMinus className="h-3.5 w-3.5 text-bad" />
          ) : approved ? (
            <Check className="h-3.5 w-3.5 text-ok" />
          ) : (
            <CircleMinus className="h-3.5 w-3.5" />
          )
        }
        shortId={p.shortId}
        title="ARIA command"
        summary={
          <>
            <span data-testid="conductor-permission-decision">
              {DECISION_LABEL[p.decision!]}
              {p.note ? `: ${p.note}` : ""}
            </span>
            {" · "}
            <span className="font-mono text-fg/80">{oneLine(p.what)}</span>
            {p.durationMs !== undefined && <span className="text-muted"> · {duration(p.durationMs)}</span>}
          </>
        }
        onExpand={() => setExpanded(true)}
      />
    );
  }

  return (
    <Shell
      testId="card-conductor-permission"
      cardId={card.id}
      onCollapse={!pending && !running ? () => setExpanded(false) : undefined}
      tone={pending ? "border-bad/60" : running ? "border-accent/60" : failed ? "border-bad/50" : "border-line"}
      icon={
        running ? (
          <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
        ) : (
          <ShieldAlert className={`h-4 w-4 ${pending ? "text-bad" : "text-muted"}`} />
        )
      }
      title={
        <span>
          <ShortId id={p.shortId} />
          {pending ? "ARIA wants to run a command" : running ? "Running command…" : "ARIA command"}
        </span>
      }
      right={
        running ? (
          <Button testId="conductor-command-stop" onClick={() => void stopCommand(card.id)} title="Stop running command">
            <Square className="h-3 w-3" /> Stop
          </Button>
        ) : p.durationMs !== undefined ? (
          <span className="text-xs text-muted">{duration(p.durationMs)}</span>
        ) : undefined
      }
    >
      <pre className="mt-1.5 max-h-44 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs" data-testid="conductor-permission-what">
        {visibleJsonText(p.what)}
      </pre>
      <div className="mt-1 space-y-0.5 text-xs text-muted">
        {p.why && <div>For: {p.why}</div>}
        {p.where && <div className="truncate">In: {p.where}</div>}
        <div data-testid="conductor-permission-reason">{p.reason}</div>
        <div className="text-warn">Runs unsandboxed with your user account and local environment.</div>
      </div>

      {!pending && (
        <div className="mt-1.5 text-xs text-muted" data-testid="conductor-permission-decision">
          {DECISION_LABEL[p.decision!]}
          {p.note ? `: ${p.note}` : ""}
        </div>
      )}

      {(p.output || p.error) && (
        <div className="mt-2 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span className={p.error ? "text-bad" : "text-ok"}>{p.error ? "Error / Output" : "Output"}</span>
            <CopyOutputButton text={p.error ? `${p.output ?? ""}\n${p.error}`.trim() : p.output!} />
          </div>
          {p.output && (
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs" data-testid="conductor-permission-output">
              {visibleJsonText(p.output)}
            </pre>
          )}
          {p.outputCut ? (
            <div className="text-[11px] text-warn">{p.outputCut.toLocaleString()} more characters not shown.</div>
          ) : null}
          {p.error && (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs text-bad" data-testid="conductor-permission-error">
              {visibleJsonText(p.error)}
            </pre>
          )}
        </div>
      )}

      {error && (
        <div className="mt-1.5 text-xs text-bad" data-testid="conductor-permission-action-error">
          {error}
        </div>
      )}

      {pending && (
        <div className="mt-2 space-y-1.5">
          <div className="flex flex-wrap gap-1.5 phone:flex-col phone:gap-2">
            <Button testId="conductor-permission-once" primary disabled={busy} onClick={() => void act("once")}>
              Approve once
            </Button>
            {!p.everyTime && (
              <Button
                testId="conductor-permission-session"
                disabled={busy}
                title={`Allow ${p.scope} for the rest of this chat session`}
                onClick={() => void act("session")}
              >
                Approve for this session
              </Button>
            )}
            {p.offer && !p.everyTime && !allowingRule && (
              <Button testId="conductor-permission-always" disabled={busy} onClick={() => setAllowingRule(true)}>
                Always allow…
              </Button>
            )}
            {!rejecting && (
              <span className="contents phone:mt-2 phone:flex phone:flex-col">
                <Button testId="conductor-permission-reject" disabled={busy} onClick={() => setRejecting(true)}>
                  Reject…
                </Button>
              </span>
            )}
          </div>

          {allowingRule && p.offer && (
            <AlwaysAllow
              offer={p.offer}
              permissionId={p.permissionId}
              initiallyOpen
              onCancel={() => setAllowingRule(false)}
              onSave={(rules, confirmOverride) =>
                decide({
                  cardId: card.id,
                  permissionId: p.permissionId,
                  decision: "always",
                  rules,
                  confirmOverride,
                })
              }
            />
          )}

          {rejecting && (
            <form
              className="flex items-center gap-1.5 phone:flex-col phone:items-stretch phone:gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void act("reject");
              }}
            >
              <input
                data-testid="conductor-permission-note"
                aria-label="What ARIA should do instead (optional)"
                autoFocus
                value={note}
                maxLength={2000}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setRejecting(false);
                  }
                }}
                placeholder="What ARIA should do instead (optional)"
                className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent"
              />
              <Button testId="conductor-permission-reject-confirm" type="submit" disabled={busy}>
                Reject
              </Button>
              <Button onClick={() => setRejecting(false)}>Back</Button>
            </form>
          )}

          {p.everyTime ? (
            <div className="text-[11px] text-warn" data-testid="conductor-permission-every-time">
              This command is destructive, sensitive, or dynamically computed, so it asks every time.
            </div>
          ) : (
            <div className="text-[11px] text-muted">
              Approve for this session lets ARIA {p.scope} again until a new session starts.
            </div>
          )}
        </div>
      )}
    </Shell>
  );
}

/**
 * Compact collapsible card for CLI commands auto-run by the Conductor (safe read-only or rule-allowed).
 */
export function ConductorCommandCard({ card }: { card: Extract<CardItem, { cardType: "conductor_command" }> }) {
  const p = card.payload;
  const stopCommand = useAria((s) => s.stopConductorCommand);
  const [open, setOpen] = useState(p.status === "failed");

  const running = p.status === "running";
  const failed = p.status === "failed";
  const hasOutput = Boolean(p.output || p.error);

  return (
    <div
      className={`group/card rounded-md border ${failed ? "border-bad/50" : running ? "border-accent/50" : "border-line/60"} bg-panel/50 px-3 py-1.5 text-xs`}
      data-testid="card-conductor-command"
      data-card-id={card.id}
      data-status={p.status}
    >
      <div className="flex min-h-5 items-center gap-2">
        <button
          type="button"
          data-testid="conductor-command-toggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-muted hover:text-fg"
        >
          {running ? (
            <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          ) : (
            <Terminal className={`h-3.5 w-3.5 shrink-0 ${failed ? "text-bad" : "text-ok"}`} />
          )}
          <span className="truncate font-mono text-fg/90">{oneLine(p.command, 140)}</span>
          {p.cwd && <span className="hidden truncate text-[11px] text-muted sm:inline">in {p.cwd}</span>}
          {open ? <ChevronDown className="h-3 w-3 shrink-0 opacity-60" /> : <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />}
        </button>
        {running ? (
          <Button testId="conductor-command-stop" onClick={() => void stopCommand(card.id)} title="Stop running command">
            <Square className="h-3 w-3" /> Stop
          </Button>
        ) : (
          <span className={`shrink-0 ${failed ? "text-bad" : "text-muted"}`}>
            {failed ? "failed" : p.durationMs !== undefined ? duration(p.durationMs) : "done"}
          </span>
        )}
      </div>

      {open && (
        <div className="mt-2 space-y-1.5 border-t border-line/50 pt-1.5">
          {p.description && <div className="text-[11px] text-muted">{p.description}</div>}
          {p.cwd && <div className="truncate font-mono text-[11px] text-muted">cwd: {p.cwd}</div>}
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-[11px] text-fg/90">
            {visibleJsonText(p.command)}
          </pre>
          {hasOutput && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>Output</span>
                <CopyOutputButton text={[p.output, p.error].filter(Boolean).join("\n")} />
              </div>
              {p.output && (
                <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-[11px]" data-testid="conductor-command-output">
                  {visibleJsonText(p.output)}
                </pre>
              )}
              {p.outputCut ? (
                <div className="text-[11px] text-warn">{p.outputCut.toLocaleString()} more characters not shown.</div>
              ) : null}
              {p.error && (
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-[11px] text-bad" data-testid="conductor-command-error">
                  {visibleJsonText(p.error)}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
