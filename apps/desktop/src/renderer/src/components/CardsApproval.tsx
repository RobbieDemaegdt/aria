// A worker's asks for your decision: something the policy doesn't allow on its own, and a plan to review.
import type { CardItem, PendingPermission, PendingPlan, PermissionDecision, PlanDecision, Task } from "@aria/protocol";
import { Check, CircleMinus, ClipboardList, ShieldAlert, Square } from "lucide-react";
import { useState } from "react";
import { useAria } from "../store";
import { AttachmentButton, AttachmentStrip, toWireAttachments, useAttachments } from "./AttachmentStrip";
import { AlwaysAllow } from "./Flow";
import { Markdown } from "./Markdown";
import { Button, oneLine, Receipt, Shell, ShortId, useTask } from "./CardParts";
import { FullScreen, ReadFirstButton, useReadFirst } from "./PhoneParts";
import { say } from "../pc";

const PERMISSION_DECIDED: Record<PermissionDecision | "expired", string> = {
  once: "Approved once",
  task: "Approved for the rest of the task",
  always: "Saved as an exact sandbox exception",
  reject: "Rejected",
  expired: "No longer waiting",
};

const decidedText = (decided: PermissionDecision | "expired", kind: PendingPermission["kind"]) =>
  decided === "always" && kind === "shell" ? "Approved and added to Always allow" : PERMISSION_DECIDED[decided];

/** Approve once, for the task, a persistent sandbox resource or command rule, or reject with a note. */
export function PermissionActions({ task, pending }: { task: Task; pending: PendingPermission }) {
  const decide = useAria((s) => s.decidePermission);
  // Chats isn't a project, and while "Sandbox per project" is off (Rolling out) an exception is for every project.
  const projectName = useAria((s) => (s.policy.sandbox.rollout?.projectSandbox === false ? undefined : s.projects.find((p) => p.id === task.repoId && p.id > 0)?.name));
  const [rejecting, setRejecting] = useState(false);
  const [confirmingAlways, setConfirmingAlways] = useState(false);
  const [allowingRule, setAllowingRule] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const attachments = useAttachments();
  const act = async (decision: PermissionDecision, project?: boolean) => {
    if (busy || attachments.busy) return;
    setBusy(true);
    const taken = decision === "reject" ? attachments.take() : [];
    const wire = decision === "reject" ? toWireAttachments(taken) : undefined;
    // On success the request goes away (and these buttons with it).
    const ok = await decide(task.id, pending.id, decision, decision === "reject" ? note : undefined, project, wire);
    if (!ok && taken.length > 0) attachments.restore(taken);
    setBusy(false);
  };
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap gap-1.5 phone:flex-col phone:gap-2">
        {/* Asked ahead through request_access (B4): nothing to approve once, it's for the task. */}
        {!pending.standing && (
          <Button testId="permission-once" primary disabled={busy} title="It may do this now, and asks again next time" onClick={() => void act("once")}>
            Approve once
          </Button>
        )}
        {/* A destructive command asks every time (D29): there's nothing to approve for the task. */}
        {!pending.everyTime && (
          <Button
            testId="permission-task"
            primary={pending.standing === true}
            disabled={busy}
            title={pending.standing ? "It's open to the task until the task ends" : `It may ${pending.scope} again without asking, until the task ends`}
            onClick={() => void act("task")}
          >
            Approve for this task
          </Button>
        )}
        {pending.offerId && !pending.everyTime && !allowingRule && (
          <Button testId="permission-always-offer" disabled={busy} title="Approve now and save a rule so matching commands run automatically" onClick={() => setAllowingRule(true)}>
            Always allow…
          </Button>
        )}
        {pending.sandbox?.persistent && !pending.everyTime && !confirmingAlways && (
          <Button testId="permission-always" disabled={busy} title="Save this exact sandbox resource, then confirm it" onClick={() => setConfirmingAlways(true)}>
            Always allow this…
          </Button>
        )}
        {!rejecting && (
          // Apart from the approve buttons on a phone, where a thumb is less exact.
          <span className="contents phone:mt-2 phone:flex phone:flex-col">
            <Button testId="permission-reject" disabled={busy} title="It carries on without it" onClick={() => setRejecting(true)}>
              Reject…
            </Button>
          </span>
        )}
      </div>
      {allowingRule && pending.offerId && (
        <AlwaysAllow taskId={task.id} offerId={pending.offerId} permissionId={pending.id} initiallyOpen onCancel={() => setAllowingRule(false)} />
      )}
      {confirmingAlways && pending.sandbox && (
        <div className="rounded-md border border-warn/40 bg-canvas p-2 text-xs text-muted" data-testid="permission-always-confirm">
          Save an exact exception for <span className="break-all font-mono text-fg">{pending.sandbox.target}</span>? It applies to future sandboxed tasks
          {projectName ? `, in ${projectName} only or in every project,` : " in every project,"} and can be removed in Customize › Permissions.
          <div className="mt-2 flex gap-1.5 phone:gap-2">
            {projectName && (
              <Button testId="permission-always-project" primary disabled={busy} onClick={() => void act("always", true)}>
                Save for {projectName}
              </Button>
            )}
            <Button testId="permission-always-confirm-button" primary={!projectName} disabled={busy} onClick={() => void act("always")}>
              Save for every project
            </Button>
            <Button onClick={() => setConfirmingAlways(false)}>Back</Button>
          </div>
        </div>
      )}
      {rejecting && (
        <form
          {...attachments.dragProps}
          className={`space-y-1.5 rounded-md transition-colors ${
            attachments.dragging ? "ring-2 ring-accent/40" : ""
          }`}
          onSubmit={(e) => {
            e.preventDefault();
            void act("reject");
          }}
        >
          <AttachmentStrip
            items={attachments.items}
            onRemove={attachments.remove}
            busy={attachments.busy}
            error={attachments.error}
            onDismissError={attachments.clearError}
            compact
          />
          <div className="flex items-center gap-1.5 phone:flex-wrap phone:gap-2">
            <AttachmentButton
              compact
              disabled={busy || attachments.busy}
              onClick={() => void attachments.pickFiles()}
            />
            <input
              data-testid="permission-note"
              aria-label="What it should do instead (optional)"
              autoFocus
              value={note}
              maxLength={2000}
              onPaste={attachments.onPaste}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setRejecting(false);
                }
              }}
              placeholder="What it should do instead (optional)"
              className="min-w-0 flex-1 phone:order-first phone:basis-full rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent"
            />
            <Button testId="permission-reject-confirm" type="submit" disabled={busy || attachments.busy}>
              Reject
            </Button>
            <Button onClick={() => setRejecting(false)}>Back</Button>
          </div>
        </form>
      )}
      {pending.everyTime ? (
        <div className="text-[11px] text-warn" data-testid="permission-every-time">
          {pending.sandbox ? "ARIA can't identify a stable resource for this sandbox block, so it asks every time: approve this exact attempt once, or reject it." : pending.kind === "mcp" ? "This tool changes things outside the task, so it asks every time: approve it once, or reject it." : "It's destructive, so it asks every time: approve it once, or reject it."}
        </div>
      ) : (
        <div className="text-[11px] text-muted">Approve for this task lets it {pending.scope} again without asking, until the task ends. You can undo that in the task's view.</div>
      )}
    </div>
  );
}

type PermissionAsk = Pick<PendingPermission, "what" | "why" | "where" | "reason" | "sandbox"> & { sandboxed?: boolean | undefined };

/** Why it asks, and what allowing it opens: under what it wants to do. */
function PermissionReasons({ ask }: { ask: PermissionAsk }) {
  return (
    <div className="mt-1 space-y-0.5 text-xs text-muted">
      {ask.why && <div>For: {ask.why}</div>}
      {ask.where && <div className="truncate phone:whitespace-normal phone:wrap-anywhere">In: {ask.where}</div>}
      <div data-testid="permission-reason">{ask.reason}</div>
      {ask.sandbox && <div className="text-warn" data-testid="permission-sandbox-risk">Allowing this exception would {ask.sandbox.label}.</div>}
      {ask.sandboxed === false && <div className="text-warn">{say("This task isn't sandboxed: what you approve runs with your own access to this PC.")}</div>}
    </div>
  );
}

/**
 * The decision on a request, under what it asks (`ask.what`, which the caller shows). When that's long, a phone shows it on a
 * screen of its own, with the buttons at its end.
 */
export function PermissionDecide({ task, pending, ask }: { task: Task; pending: PendingPermission; ask: PermissionAsk }) {
  const readFirst = useReadFirst(ask.what);
  const [reading, setReading] = useState(false);
  if (!readFirst) return <PermissionActions key={pending.id} task={task} pending={pending} />;
  return (
    <>
      <ReadFirstButton testId="permission-read" onClick={() => setReading(true)} />
      {reading && (
        <FullScreen
          testId="permission-screen"
          title={
            <>
              <ShortId id={pending.shortId} />
              {task.title}
            </>
          }
          onClose={() => setReading(false)}
          footer={<PermissionActions key={pending.id} task={task} pending={pending} />}
        >
          <pre className="whitespace-pre-wrap wrap-anywhere rounded bg-panel px-3 py-2 font-mono text-xs" data-testid="permission-screen-what">
            {ask.what}
          </pre>
          <PermissionReasons ask={ask} />
        </FullScreen>
      )}
    </>
  );
}

/** A worker wants to do something the policy doesn't allow on its own (§4.8): what, where, why, and your decision. */
export function PermissionCard({ card }: { card: Extract<CardItem, { cardType: "task_permission" }> }) {
  const task = useTask(card.payload.taskId);
  const openTaskGrants = useAria((s) => s.openTaskGrants);
  const p = card.payload;
  const readFirst = useReadFirst(p.what);
  const [expanded, setExpanded] = useState(false);
  const pending = task?.permissions?.find((x) => x.id === p.permissionId);
  const decided = p.decision ?? (pending ? undefined : "expired");
  const decision = decided && (
    <span data-testid="permission-decision">
      {decidedText(decided, p.kind)}
      {p.note ? `: ${p.note}` : ""}
    </span>
  );
  const undo =
    decided === "task" && task && !task.cleanedUp && task.grants?.length ? (
      <button data-testid="permission-undo" className="ml-2 shrink-0 text-accent hover:underline" onClick={() => openTaskGrants(task.id)}>
        Undo in the task's view
      </button>
    ) : null;
  // Offered only where ARIA worked out a rule (and not when already saved via Always allow): never for a fixed rule's refusal or a destructive command.
  const alwaysAllow = decided && decided !== "always" && p.offerId && task ? <AlwaysAllow taskId={task.id} offerId={p.offerId} /> : null;
  if (decided && !expanded) {
    return (
      <Receipt
        testId="card-permission"
        cardId={card.id}
        icon={decided === "once" || decided === "task" || decided === "always" ? <Check className="h-3.5 w-3.5 text-ok" /> : <CircleMinus className="h-3.5 w-3.5" />}
        shortId={p.shortId}
        title={task?.title ?? "A task"}
        summary={
          <>
            {decision} <span className="font-mono text-fg/80">{oneLine(p.what)}</span>
          </>
        }
        actions={undo}
        extras={alwaysAllow}
        onExpand={() => setExpanded(true)}
      />
    );
  }
  return (
    <Shell
      testId="card-permission"
      cardId={card.id}
      onCollapse={decided ? () => setExpanded(false) : undefined}
      tone={pending ? "border-bad/60" : "border-line"}
      icon={<ShieldAlert className={`h-4 w-4 ${pending ? "text-bad" : "text-muted"}`} />}
      title={
        <span>
          <ShortId id={p.shortId} />
          {task?.title ?? "A task"} {pending ? (p.sandbox ? "was blocked by the sandbox" : "needs your approval") : (p.sandbox ? "hit a sandbox block" : "asked for approval")}
          {task && <span className="font-normal text-muted"> · {task.repoName}</span>}
        </span>
      }
    >
      <pre className={`mt-1.5 whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs phone:wrap-anywhere ${readFirst && pending ? "" : "max-h-40 overflow-auto"}`} data-testid="permission-what">
        {readFirst && pending ? <span className="line-clamp-6">{p.what}</span> : p.what}
      </pre>
      <PermissionReasons ask={{ ...p, sandboxed: p.sandboxed === true }} />
      {decided && (
        <div className="mt-1.5 text-xs text-muted">
          {decision}
          {undo}
        </div>
      )}
      {alwaysAllow}
      {task && pending && <PermissionDecide task={task} pending={pending} ask={{ ...p, sandboxed: p.sandboxed === true }} />}
    </Shell>
  );
}

const PLAN_DECIDED: Record<PlanDecision | "expired", string> = {
  autopilot: "Approved: it carries it out on autopilot",
  interactive: "Approved: it carries it out step by step",
  revise: "You asked for a revision",
  cancel: "You stopped the task",
  expired: "No longer waiting",
};

/** Approve a plan (autopilot or step by step), ask for a revision, or cancel the task. */
export function PlanActions({ task, plan }: { task: Task; plan: PendingPlan }) {
  const review = useAria((s) => s.reviewPlan);
  const [revising, setRevising] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const attachments = useAttachments();
  const hasAttachments = attachments.items.length > 0;
  const canRevise = Boolean(feedback.trim()) || hasAttachments;
  const act = async (decision: PlanDecision) => {
    if (busy || attachments.busy) return;
    setBusy(true);
    const taken = decision === "revise" ? attachments.take() : [];
    const wire = decision === "revise" ? toWireAttachments(taken) : undefined;
    const ok = await review(task.id, plan.id, decision, decision === "revise" ? feedback : undefined, wire);
    if (!ok && taken.length > 0) attachments.restore(taken);
    setBusy(false);
  };
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap gap-1.5 phone:flex-col phone:gap-2">
        <Button testId="plan-autopilot" primary disabled={busy} title="It carries out the plan until it's done" onClick={() => void act("autopilot")}>
          Approve
        </Button>
        <Button testId="plan-interactive" disabled={busy} title="It carries out the plan and stops after each reply" onClick={() => void act("interactive")}>
          Approve, step by step
        </Button>
        {!revising && (
          <Button testId="plan-revise" disabled={busy} title="Ask the agent to revise the plan before implementation" onClick={() => setRevising(true)}>
            Revise…
          </Button>
        )}
        <span className="contents phone:mt-2 phone:flex phone:flex-col">
          <Button testId="plan-cancel" disabled={busy} title="Stop the task (you can continue it later from its view)" onClick={() => void act("cancel")}>
            <Square className="h-3 w-3" /> Stop
          </Button>
        </span>
      </div>
      {revising && (
        <form
          {...attachments.dragProps}
          className={`space-y-1.5 rounded-md transition-colors ${
            attachments.dragging ? "ring-2 ring-accent/40" : ""
          }`}
          onSubmit={(e) => {
            e.preventDefault();
            if (canRevise) void act("revise");
          }}
        >
          <AttachmentStrip
            items={attachments.items}
            onRemove={attachments.remove}
            busy={attachments.busy}
            error={attachments.error}
            onDismissError={attachments.clearError}
            compact
          />
          <textarea
            data-testid="plan-feedback"
            aria-label="What to change in the plan"
            autoFocus
            rows={2}
            value={feedback}
            maxLength={5000}
            onPaste={attachments.onPaste}
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setRevising(false);
              } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (canRevise) void act("revise");
              }
            }}
            placeholder="What to change in the plan (Enter to send, Shift+Enter for new line, or paste/drop files)"
            className="w-full resize-y rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent"
          />
          <div className="flex items-center gap-1.5 phone:gap-2">
            <AttachmentButton
              compact
              disabled={busy || attachments.busy}
              onClick={() => void attachments.pickFiles()}
            />
            <Button testId="plan-revise-send" type="submit" primary disabled={busy || attachments.busy || !canRevise}>
              Send for revision
            </Button>
            <Button onClick={() => setRevising(false)}>Back</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * A worker in plan mode wrote its plan. While it waits: a three-line preview, "Open plan" (the Plan tab, where you read
 * the whole plan) and your review (docs/chat-compact-cards-option-1-plan.md). Once handled: a receipt that opens to
 * the summary and the plan, so an older, revised plan stays readable.
 */
export function PlanCard({ card }: { card: Extract<CardItem, { cardType: "task_plan" }> }) {
  const task = useTask(card.payload.taskId);
  const openTask = useAria((s) => s.openTask);
  const p = card.payload;
  const [expanded, setExpanded] = useState(false);
  const pending = task?.plan?.id === p.planId ? task.plan : undefined;
  const decided = p.decision ?? (pending ? undefined : "expired");
  const hasSummary = p.summary.trim() !== "" && p.summary.trim() !== "(no summary)";
  if (decided && !expanded) {
    return (
      <Receipt
        testId="card-plan"
        cardId={card.id}
        icon={decided === "autopilot" || decided === "interactive" ? <Check className="h-3.5 w-3.5 text-ok" /> : <CircleMinus className="h-3.5 w-3.5" />}
        shortId={p.shortId}
        title={task?.title ?? "A task"}
        summary={
          <>
            <span data-testid="plan-decision">
              {PLAN_DECIDED[decided]}
              {p.feedback && decided === "revise" ? `: ${oneLine(p.feedback, 80)}` : ""}
            </span>
            <span> · </span>
            <span data-testid="plan-summary">{oneLine(p.summary)}</span>
          </>
        }
        onExpand={() => setExpanded(true)}
      />
    );
  }
  return (
    <Shell
      testId="card-plan"
      cardId={card.id}
      onCollapse={decided ? () => setExpanded(false) : undefined}
      tone={pending ? "border-bad/60" : "border-line"}
      icon={<ClipboardList className={`h-4 w-4 ${pending ? "text-bad" : "text-muted"}`} />}
      title={
        <span>
          <ShortId id={p.shortId} />
          {task?.title ?? "A task"} {pending ? "has a plan for you to review" : "made a plan"}
          {task && <span className="font-normal text-muted"> · {task.repoName}</span>}
        </span>
      }
      right={
        task && (
          <Button testId="plan-open-session" accent={Boolean(pending)} title="Read the whole plan in the session's Plan tab" onClick={() => openTask(task.id, "plan")}>
            Open plan
          </Button>
        )
      }
    >
      {pending ? (
        <div className="mt-1 line-clamp-3 wrap-anywhere text-sm text-muted" data-testid="plan-summary">
          {oneLine(hasSummary ? p.summary : (p.plan ?? p.summary), 400)}
        </div>
      ) : (
        <>
          <div className="mt-1 max-h-48 overflow-y-auto text-sm" data-testid="plan-summary">
            <Markdown text={p.summary} />
          </div>
          {p.plan && (
            <details className="mt-1.5 text-sm">
              <summary className="cursor-pointer text-xs text-muted">The plan</summary>
              <div className="mt-1 max-h-80 overflow-auto rounded bg-canvas px-2 py-1">
                <Markdown text={p.plan} />
              </div>
            </details>
          )}
        </>
      )}
      {decided && (
        <div className="mt-1.5 text-xs text-muted" data-testid="plan-decision">
          {PLAN_DECIDED[decided]}
          {p.feedback && decided === "revise" ? `: ${p.feedback}` : ""}
        </div>
      )}
      {task && pending && <PlanActions key={pending.id} task={task} plan={pending} />}
    </Shell>
  );
}
