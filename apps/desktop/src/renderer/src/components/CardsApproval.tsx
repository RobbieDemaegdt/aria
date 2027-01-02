// A worker's asks for your decision: something the policy doesn't allow on its own, and a plan to review.
import type { CardItem, PendingPermission, PendingPlan, PermissionDecision, PlanCardPayload, PlanDecision, PlanExecutionOverrides, SandboxProfile, Task, TaskPermissionPolicy } from "@aria/protocol";
import { Check, CircleMinus, ClipboardList, ShieldAlert, SlidersHorizontal, Square } from "lucide-react";
import { useState } from "react";
import { selectAgents, useAria } from "../store";
import { AgentSelectOptions } from "./AgentOptions";
import { AttachmentButton, AttachmentStrip, toWireAttachments, useAttachments } from "./AttachmentStrip";
import { AlwaysAllow } from "./Flow";
import { Markdown } from "./Markdown";
import { Button, oneLine, Receipt, Shell, ShortId, useTask } from "./CardParts";
import { defaultEffortForModel, PermissionPosturePicker, permissionSummaryLabel } from "./TaskOverrideControls";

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
      <div className="flex flex-wrap gap-1.5">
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
          <Button testId="permission-reject" disabled={busy} title="It carries on without it" onClick={() => setRejecting(true)}>
            Reject…
          </Button>
        )}
      </div>
      {allowingRule && pending.offerId && (
        <AlwaysAllow taskId={task.id} offerId={pending.offerId} permissionId={pending.id} initiallyOpen onCancel={() => setAllowingRule(false)} />
      )}
      {confirmingAlways && pending.sandbox && (
        <div className="rounded-md border border-warn/40 bg-canvas p-2 text-xs text-muted" data-testid="permission-always-confirm">
          Save an exact exception for <span className="break-all font-mono text-fg">{pending.sandbox.target}</span>? It applies to future sandboxed tasks
          {projectName ? `, in ${projectName} only or in every project,` : " in every project,"} and can be removed in Customize › Permissions.
          <div className="mt-2 flex gap-1.5">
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
          <div className="flex items-center gap-1.5">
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
              className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent"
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

/** A worker wants to do something the policy doesn't allow on its own (§4.8): what, where, why, and your decision. */
export function PermissionCard({ card }: { card: Extract<CardItem, { cardType: "task_permission" }> }) {
  const task = useTask(card.payload.taskId);
  const openTaskGrants = useAria((s) => s.openTaskGrants);
  const p = card.payload;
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
      <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-canvas px-2 py-1 font-mono text-xs" data-testid="permission-what">
        {p.what}
      </pre>
      <div className="mt-1 space-y-0.5 text-xs text-muted">
        {p.why && <div>For: {p.why}</div>}
        {p.where && <div className="truncate">In: {p.where}</div>}
        <div data-testid="permission-reason">{p.reason}</div>
        {p.sandbox && <div className="text-warn" data-testid="permission-sandbox-risk">Allowing this exception would {p.sandbox.label}.</div>}
        {!p.sandboxed && <div className="text-warn">This task isn't sandboxed: what you approve runs with your own access to this PC.</div>}
      </div>
      {decided && (
        <div className="mt-1.5 text-xs text-muted">
          {decision}
          {undo}
        </div>
      )}
      {alwaysAllow}
      {task && pending && <PermissionActions key={pending.id} task={task} pending={pending} />}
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

function planAppliedParts(p: PlanCardPayload): string[] {
  const parts: string[] = [];
  if (p.appliedProfileName) parts.push(p.appliedProfileName);
  if (p.appliedModel) parts.push(`${p.appliedModel}${p.appliedReasoningEffort ? ` · ${p.appliedReasoningEffort}` : ""}`);
  if (p.appliedAgent) parts.push(`agent ${p.appliedAgent}`);
  if (p.appliedPermissionPolicy || p.appliedSandboxOverride) {
    parts.push(permissionSummaryLabel(p.appliedPermissionPolicy, p.appliedSandboxOverride));
  }
  if (p.handoffSession) parts.push("fresh session from saved plan");
  return parts;
}

/** Approve a plan (autopilot or step by step) with optional profile/model/permission switching, ask for a revision, or cancel. */
export function PlanActions({ task, plan }: { task: Task; plan: PendingPlan }) {
  const review = useAria((s) => s.reviewPlan);
  const profiles = useAria((s) => s.profiles);
  const models = useAria((s) => s.models);
  const agents = useAria(selectAgents);
  const pre = task.planExecution;
  const initialProfile = profiles.find((x) => x.id === (pre?.profileId ?? task.profileId));
  const [profileId, setProfileId] = useState(pre?.profileId ?? task.profileId ?? "");
  const [model, setModel] = useState(pre?.model ?? (pre?.profileId && initialProfile ? initialProfile.model : task.model));
  const [effort, setEffort] = useState(
    pre?.reasoningEffort ??
      (pre?.profileId && initialProfile ? (initialProfile.reasoningEffort ?? "") : (task.reasoningEffort ?? "")),
  );
  const [modelTouched, setModelTouched] = useState(Boolean(pre?.model || pre?.reasoningEffort));
  const [agent, setAgent] = useState(pre?.agent !== undefined ? (pre.agent ?? "") : (task.agent ?? ""));
  const [agentTouched, setAgentTouched] = useState(pre?.agent !== undefined);
  const [permissionPolicy, setPermissionPolicy] = useState<TaskPermissionPolicy>(
    pre?.permissionPolicy ?? (pre?.profileId && initialProfile?.permissionPolicy ? initialProfile.permissionPolicy : (task.permissionPolicy ?? "standard")),
  );
  const [sandboxOverride, setSandboxOverride] = useState<SandboxProfile | null>(
    pre?.sandboxOverride !== undefined ? pre.sandboxOverride : (task.sandboxOverride ?? null),
  );
  const [policyTouched, setPolicyTouched] = useState(Boolean(pre?.permissionPolicy || pre?.sandboxOverride !== undefined));
  const [freshTouched, setFreshTouched] = useState(pre?.freshSession !== undefined);
  const [freshSession, setFreshSession] = useState(
    pre?.freshSession ?? ((pre?.model ?? (pre?.profileId && initialProfile ? initialProfile.model : task.model)) !== task.model),
  );
  const [showAdvanced, setShowAdvanced] = useState(Boolean(pre?.model || pre?.agent !== undefined || pre?.freshSession));
  const [revising, setRevising] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const attachments = useAttachments();
  const hasAttachments = attachments.items.length > 0;
  const canRevise = Boolean(feedback.trim()) || hasAttachments;

  const modelChanged = model !== task.model;
  const effectiveFreshSession = freshTouched ? freshSession : modelChanged;
  const selectedModelOption = models.find((m) => m.id === model);

  const buildOverrides = (): PlanExecutionOverrides | undefined => {
    const profileChanged = Boolean(profileId && profileId !== (task.profileId ?? ""));
    const effortChanged = effort !== (task.reasoningEffort ?? "");
    const agentChanged = agent !== (task.agent ?? "");
    const policyChanged = permissionPolicy !== (task.permissionPolicy ?? "standard");
    const sandboxChanged = sandboxOverride !== (task.sandboxOverride ?? null);
    if (!profileChanged && !modelChanged && !effortChanged && !agentChanged && !policyChanged && !sandboxChanged && !freshTouched) {
      return undefined;
    }
    return {
      ...(profileChanged && profileId ? { profileId } : {}),
      ...(modelChanged || effortChanged ? { model, ...(effort ? { reasoningEffort: effort } : {}) } : {}),
      ...(agentChanged ? { agent: agent.trim() ? agent.trim() : null } : {}),
      ...(policyChanged ? { permissionPolicy } : {}),
      ...(sandboxChanged ? { sandboxOverride } : {}),
      ...(freshTouched ? { freshSession } : {}),
    };
  };

  const act = async (decision: PlanDecision) => {
    if (busy || attachments.busy) return;
    setBusy(true);
    const taken = decision === "revise" ? attachments.take() : [];
    const wire = decision === "revise" ? toWireAttachments(taken) : undefined;
    const overrides = decision === "autopilot" || decision === "interactive" ? buildOverrides() : undefined;
    const ok = await review(task.id, plan.id, decision, decision === "revise" ? feedback : undefined, wire, overrides);
    if (!ok && taken.length > 0) attachments.restore(taken);
    setBusy(false);
  };

  const preferredMode = pre?.mode ?? "autopilot";

  return (
    <div className="mt-2 space-y-2">
      <div className="rounded-md border border-line bg-canvas/60 p-2 text-xs" data-testid="plan-execution-controls">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-muted">Execute with:</span>
          {profiles.length > 0 && (
            <label className="flex items-center gap-1 text-muted">
              Profile
              <select
                aria-label="Execution profile"
                data-testid="plan-exec-profile"
                disabled={busy}
                value={profileId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setProfileId(nextId);
                  const nextProfile = profiles.find((x) => x.id === nextId);
                  if (nextProfile) {
                    if (!modelTouched) {
                      setModel(nextProfile.model);
                      setEffort(nextProfile.reasoningEffort ?? "");
                      if (!freshTouched) setFreshSession(nextProfile.model !== task.model);
                    }
                    if (!agentTouched) setAgent(nextProfile.agent ?? "");
                    if (!policyTouched) {
                      setPermissionPolicy(nextProfile.permissionPolicy ?? "standard");
                      setSandboxOverride(null);
                    }
                  }
                }}
                className="rounded border border-line bg-canvas px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent"
              >
                {!profiles.some((x) => x.id === profileId) && task.profileName && (
                  <option value={profileId}>{task.profileName}</option>
                )}
                {profiles.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} · {x.model}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex items-center gap-1 text-muted">
            <span>Permissions</span>
            <PermissionPosturePicker
              compact
              permissionPolicy={permissionPolicy}
              sandboxOverride={sandboxOverride}
              testIdPrefix="plan-exec-permissions"
              onChange={(next) => {
                setPolicyTouched(true);
                setPermissionPolicy(next.permissionPolicy);
                setSandboxOverride(next.sandboxOverride);
              }}
            />
          </div>
          <button
            type="button"
            data-testid="plan-exec-advanced-toggle"
            onClick={() => setShowAdvanced((v) => !v)}
            className="ml-auto inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
          >
            <SlidersHorizontal className="h-3 w-3" />
            {showAdvanced ? "Less" : "Model / Agent"}
          </button>
        </div>
        {showAdvanced && (
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line/70 pt-2">
            {models.length > 0 && (
              <>
                <label className="flex items-center gap-1 text-muted">
                  Model
                  <select
                    aria-label="Execution model"
                    data-testid="plan-exec-model"
                    disabled={busy}
                    value={model}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const opt = models.find((m) => m.id === nextId);
                      setModelTouched(true);
                      setModel(nextId);
                      setEffort(defaultEffortForModel(opt, effort));
                      if (!freshTouched) setFreshSession(nextId !== task.model);
                    }}
                    className="rounded border border-line bg-canvas px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent"
                  >
                    {!models.some((m) => m.id === model && m.enabled) && <option value={model}>{model}</option>}
                    {models
                      .filter((m) => m.enabled)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </select>
                </label>
                {selectedModelOption && selectedModelOption.efforts.length > 0 && (
                  <label className="flex items-center gap-1 text-muted">
                    Effort
                    <select
                      aria-label="Execution effort"
                      data-testid="plan-exec-effort"
                      disabled={busy}
                      value={effort}
                      onChange={(e) => {
                        setModelTouched(true);
                        setEffort(e.target.value);
                      }}
                      className="rounded border border-line bg-canvas px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent"
                    >
                      {selectedModelOption.efforts.map((ef) => (
                        <option key={ef} value={ef}>
                          {ef}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            <label className="flex items-center gap-1 text-muted">
              Agent
              <select
                aria-label="Execution agent"
                data-testid="plan-exec-agent"
                disabled={busy}
                value={agent}
                onChange={(e) => {
                  setAgentTouched(true);
                  setAgent(e.target.value);
                }}
                className="max-w-[14rem] truncate rounded border border-line bg-canvas px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent"
              >
                <AgentSelectOptions agents={agents} currentAgent={agent} />
              </select>
            </label>
          </div>
        )}
        {(modelChanged || showAdvanced) && (
          <label
            className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted"
            data-testid="plan-exec-fresh-session-row"
            title="Saves plan.md and opens a fresh execution session so the new model doesn't re-ingest uncached planning history"
          >
            <input
              type="checkbox"
              data-testid="plan-exec-fresh-session"
              checked={effectiveFreshSession}
              onChange={(e) => {
                setFreshTouched(true);
                setFreshSession(e.target.checked);
              }}
            />
            <span>
              {modelChanged
                ? "Save plan.md and start a fresh session for the new model (avoids re-caching planning history)"
                : "Save plan.md and start a fresh execution session"}
            </span>
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button
          testId="plan-autopilot"
          primary={preferredMode === "autopilot"}
          disabled={busy}
          title="It carries out the plan until it's done"
          onClick={() => void act("autopilot")}
        >
          Approve
        </Button>
        <Button
          testId="plan-interactive"
          primary={preferredMode === "interactive"}
          disabled={busy}
          title="It carries out the plan and stops after each reply"
          onClick={() => void act("interactive")}
        >
          Approve, step by step
        </Button>
        {!revising && (
          <Button testId="plan-revise" disabled={busy} title="Ask the agent to revise the plan before implementation" onClick={() => setRevising(true)}>
            Revise…
          </Button>
        )}
        <Button testId="plan-cancel" disabled={busy} title="Stop the task (you can continue it later from its view)" onClick={() => void act("cancel")}>
          <Square className="h-3 w-3" /> Stop
        </Button>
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
          <div className="flex items-center gap-1.5">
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
              {planAppliedParts(p).length > 0 ? ` (${planAppliedParts(p).join(" · ")})` : ""}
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
          {planAppliedParts(p).length > 0 ? ` (${planAppliedParts(p).join(" · ")})` : ""}
          {p.feedback && decided === "revise" ? `: ${p.feedback}` : ""}
        </div>
      )}
      {task && pending && <PlanActions key={pending.id} task={task} plan={pending} />}
    </Shell>
  );
}
