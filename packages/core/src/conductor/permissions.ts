/**
 * Manages Conductor-level shell command permissions (`conductor_permission` cards, C-n short IDs, session grants)
 * and inline command output capture/streaming (`conductor_command` cards and post-approval execution output).
 */
import { randomUUID } from "node:crypto";
import type {
  CardItem,
  ConductorGrant,
  ConductorPermissionDecision,
  EngineEvent,
  PolicyRule,
  RuleOffer,
} from "@aria/protocol";
import type { AttentionEvent } from "../attention/attention.ts";
import { DISGUISE_CHARS } from "../integrations/actions.ts";
import type { Identity } from "../policy/command.ts";
import { applyOffer } from "../policy/offers.ts";
import type { PermissionAsk, PermissionVerdict } from "../runtime/types.ts";
import { cleanText } from "../tasks/pr.ts";
import { evaluateConductorShell, type ConductorShellContext } from "./shell-policy.ts";

export const MAX_COMMAND_OUTPUT = 20_000;
const STREAM_THROTTLE_MS = 180;
const SHELL_EXEC_TOOLS = new Set(["powershell", "bash"]);

type ConductorPermissionCard = Extract<CardItem, { cardType: "conductor_permission" }>;
type ConductorCommandCard = Extract<CardItem, { cardType: "conductor_command" }>;

interface PendingConductorPermission {
  permissionId: string;
  cardId: string;
  shortId: string;
  grants: Array<Identity & { label: string }>;
  everyTime: boolean;
  offer?: RuleOffer;
  toolCallId?: string;
  what: string;
  resolve: (verdict: PermissionVerdict) => void;
}

interface ActiveRun {
  toolCallId: string;
  toolName: string;
  command: string;
  cwd?: string;
  description?: string;
  cardId?: string;
  cardType?: "conductor_permission" | "conductor_command";
  startedAt: number;
  output: string;
  outputCut: number;
  dirty: boolean;
  timer?: NodeJS.Timeout;
}

export interface ConductorPermissionsDeps {
  saveCard: (card: CardItem) => void;
  cards: <T extends CardItem["cardType"]>(...types: T[]) => Array<Extract<CardItem, { cardType: T }>>;
  card: (cardId: string) => CardItem | undefined;
  emit: (event: EngineEvent) => void;
  attention: (event: AttentionEvent) => void;
  policyRules: () => readonly PolicyRule[];
  savePolicyRules: (rules: PolicyRule[]) => void;
  readableRoots: () => string[];
  defaultCwd: () => string;
  protectedDirs: () => readonly string[];
  aliasesFor: (
    ask: Extract<PermissionAsk, { kind: "shell" }>,
    fallbackCwd: string,
  ) => Promise<Pick<ConductorShellContext, "gitAliases" | "gitExternals" | "ghAliases">>;
  abortConductor?: () => Promise<void>;
}

function sanitizeOutput(raw: string): { text: string; cut: number } {
  const cleaned = cleanText(raw).replace(DISGUISE_CHARS, "");
  if (cleaned.length <= MAX_COMMAND_OUTPUT) return { text: cleaned, cut: 0 };
  return {
    text: cleaned.slice(0, MAX_COMMAND_OUTPUT),
    cut: cleaned.length - MAX_COMMAND_OUTPUT,
  };
}

function extractCommandArgs(args: unknown): { command: string; cwd?: string; description?: string } {
  let obj: Record<string, unknown> | undefined;
  if (typeof args === "string") {
    try {
      const parsed = JSON.parse(args) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>;
    } catch {
      return { command: args.trim() };
    }
  } else if (args && typeof args === "object" && !Array.isArray(args)) {
    obj = args as Record<string, unknown>;
  }
  if (!obj) return { command: "(shell command)" };
  const command =
    typeof obj.command === "string"
      ? obj.command
      : typeof obj.script === "string"
        ? obj.script
        : typeof obj.input === "string"
          ? obj.input
          : "(shell command)";
  const cwd =
    typeof obj.workingDirectory === "string" && obj.workingDirectory.trim()
      ? obj.workingDirectory.trim()
      : typeof obj.cwd === "string" && obj.cwd.trim()
        ? obj.cwd.trim()
        : undefined;
  const description = typeof obj.description === "string" && obj.description.trim() ? obj.description.trim() : undefined;
  return { command, ...(cwd ? { cwd } : {}), ...(description ? { description } : {}) };
}

export class ConductorPermissions {
  private nextNumber = 1;
  private stopped = false;
  private readonly pending = new Map<string, PendingConductorPermission>();
  private readonly activeRuns = new Map<string, ActiveRun>();
  private sessionGrants: ConductorGrant[] = [];

  constructor(private readonly deps: ConductorPermissionsDeps) {}

  /** Startup recovery: expires unresolved permission cards and marks interrupted commands as failed. */
  markInterrupted(): void {
    let highest = 0;
    for (const card of this.deps.cards("conductor_permission")) {
      const m = /^C-(\d+)$/.exec(card.payload.shortId);
      if (m) highest = Math.max(highest, Number(m[1]));
      const needsExpire = card.payload.decision === undefined;
      const needsCommandFail = card.payload.commandStatus === "running";
      if (needsExpire || needsCommandFail) {
        this.deps.saveCard({
          ...card,
          payload: {
            ...card.payload,
            ...(needsExpire ? { decision: "expired" as const } : {}),
            ...(needsCommandFail
              ? {
                  commandStatus: "failed" as const,
                  error: "ARIA closed while this command was running.",
                }
              : {}),
            revision: card.payload.revision + 1,
          },
          updatedAt: Date.now(),
        });
      }
    }
    this.nextNumber = highest + 1;

    for (const card of this.deps.cards("conductor_command")) {
      if (card.payload.status === "running") {
        this.deps.saveCard({
          ...card,
          payload: {
            ...card.payload,
            status: "failed",
            error: "ARIA closed while this command was running.",
            finishedAt: Date.now(),
          },
          updatedAt: Date.now(),
        });
      }
    }
  }

  grants(): ConductorGrant[] {
    return [...this.sessionGrants];
  }

  clearGrants(): void {
    if (this.sessionGrants.length === 0) return;
    this.sessionGrants = [];
    this.deps.emit({ type: "conductor_grants", grants: [] });
  }

  revokeGrant(grantId: string): void {
    const next = this.sessionGrants.filter((g) => g.id !== grantId);
    if (next.length === this.sessionGrants.length) return;
    this.sessionGrants = next;
    this.deps.emit({ type: "conductor_grants", grants: [...this.sessionGrants] });
  }

  async evaluateAndRequest(ask: Extract<PermissionAsk, { kind: "shell" }>): Promise<PermissionVerdict> {
    if (this.stopped) return { approve: false, reason: "ARIA is shutting down.", unavailable: true };
    const aliases = await this.deps.aliasesFor(ask, this.deps.defaultCwd());
    if (this.stopped) return { approve: false, reason: "ARIA is shutting down.", unavailable: true };

    const decision = evaluateConductorShell(ask, {
      readableRoots: this.deps.readableRoots(),
      defaultCwd: this.deps.defaultCwd(),
      protectedDirs: this.deps.protectedDirs(),
      rules: this.deps.policyRules(),
      grants: this.sessionGrants,
      ...aliases,
    });

    if (decision.effect === "auto") {
      const run = this.findRun(ask.toolCallId, ask.command);
      if (run && !run.cardId) this.bindCommandCard(run);
      return { approve: true };
    }
    if (decision.effect === "never") {
      const run = this.findRun(ask.toolCallId, ask.command);
      if (run) {
        if (run.timer) clearTimeout(run.timer);
        this.activeRuns.delete(run.toolCallId);
      }
      return { approve: false, reason: decision.reason };
    }

    return new Promise<PermissionVerdict>((resolve) => {
      const permissionId = randomUUID();
      const shortId = `C-${this.nextNumber++}`;
      const cardId = `conductor-perm-${permissionId}`;
      const now = Date.now();
      const req = decision.request;

      const run = this.findRun(ask.toolCallId, ask.command);
      if (run) {
        run.cardId = cardId;
        run.cardType = "conductor_permission";
      }

      const card: ConductorPermissionCard = {
        kind: "card",
        id: cardId,
        cardType: "conductor_permission",
        payload: {
          permissionId,
          shortId,
          kind: req.kind,
          what: req.what,
          ...(req.where ? { where: req.where } : {}),
          ...(req.why ? { why: req.why } : {}),
          reason: req.reason,
          scope: req.scope,
          ...(req.everyTime ? { everyTime: true } : {}),
          ...(ask.toolCallId ? { toolCallId: ask.toolCallId } : {}),
          ...(decision.offer ? { offer: decision.offer } : {}),
          revision: 1,
        },
        createdAt: now,
      };

      this.pending.set(permissionId, {
        permissionId,
        cardId,
        shortId,
        grants: req.grants,
        everyTime: req.everyTime === true,
        ...(decision.offer ? { offer: decision.offer } : {}),
        ...(ask.toolCallId ? { toolCallId: ask.toolCallId } : {}),
        what: req.what,
        resolve: (verdict) => {
          this.pending.delete(permissionId);
          resolve(verdict);
        },
      });

      this.deps.saveCard(card);
      this.deps.attention({
        kind: "permission",
        title: "ARIA needs approval to run a command",
        body: req.what,
        cardId,
      });
    });
  }

  decide(input: {
    cardId: string;
    permissionId: string;
    decision: ConductorPermissionDecision;
    note?: string;
    rules?: Array<{ match: string; exact: boolean }>;
    confirmOverride?: boolean;
  }): void {
    const open = this.pending.get(input.permissionId);
    if (!open || open.cardId !== input.cardId) {
      throw new Error("That command approval request is no longer waiting.");
    }
    const existing = this.deps.card(open.cardId);
    if (!existing || existing.kind !== "card" || existing.cardType !== "conductor_permission") {
      throw new Error("That command approval card doesn't exist anymore.");
    }
    if (existing.payload.decision !== undefined) {
      throw new Error("That command approval was already decided.");
    }

    if (input.decision === "session") {
      if (open.everyTime || open.grants.length === 0) {
        throw new Error("This command asks every time and cannot be approved for the session.");
      }
      const now = Date.now();
      let changed = false;
      for (const g of open.grants) {
        if (!this.sessionGrants.some((s) => s.key === g.key && s.target === g.target)) {
          this.sessionGrants.push({ id: randomUUID(), key: g.key, target: g.target, label: g.label, at: now });
          changed = true;
        }
      }
      if (changed) this.deps.emit({ type: "conductor_grants", grants: [...this.sessionGrants] });
    } else if (input.decision === "always") {
      if (open.everyTime || !open.offer) {
        throw new Error("This command asks every time and cannot be saved as an Always allow rule.");
      }
      if (open.offer.overrides?.length && !input.confirmOverride) {
        throw new Error("Confirm overriding your Never rule before saving.");
      }
      const selected = input.rules?.length ? input.rules : open.offer.rules;
      const nextRules = applyOffer(this.deps.policyRules(), open.offer, selected, {
        note: `Allowed from ARIA chat (${open.shortId})`,
      });
      this.deps.savePolicyRules(nextRules);
    }

    const approved = input.decision !== "reject";
    if (!approved) {
      const run = this.findRun(open.toolCallId, open.what, open.cardId);
      if (run) {
        if (run.timer) clearTimeout(run.timer);
        this.activeRuns.delete(run.toolCallId);
      }
    }
    const note = input.note?.trim() || undefined;
    const now = Date.now();
    this.deps.saveCard({
      ...existing,
      payload: {
        ...existing.payload,
        decision: input.decision,
        ...(note ? { note } : {}),
        ...(approved ? { commandStatus: "running" as const } : {}),
        revision: existing.payload.revision + 1,
      },
      updatedAt: now,
    });

    open.resolve(
      approved
        ? { approve: true }
        : {
            approve: false,
            reason: note ? `User rejected the command: ${note}` : "User rejected the command.",
          },
    );
  }

  async stopCommand(cardId?: string): Promise<void> {
    if (cardId) {
      const card = this.deps.card(cardId);
      if (card?.kind === "card" && card.cardType === "conductor_permission" && card.payload.decision === undefined) {
        this.decide({ cardId, permissionId: card.payload.permissionId, decision: "reject", note: "Stopped by user." });
        return;
      }
    }
    await this.deps.abortConductor?.();
    this.finalizeRunningCards("Stopped by user.");
  }

  releasePending(why: "shutdown" | "abort"): void {
    if (why === "shutdown") this.stopped = true;
    for (const open of [...this.pending.values()]) {
      const card = this.deps.card(open.cardId);
      if (card?.kind === "card" && card.cardType === "conductor_permission" && card.payload.decision === undefined) {
        this.deps.saveCard({
          ...card,
          payload: {
            ...card.payload,
            decision: "expired",
            revision: card.payload.revision + 1,
          },
          updatedAt: Date.now(),
        });
      }
      open.resolve(
        why === "shutdown"
          ? { approve: false, reason: "ARIA is shutting down.", unavailable: true }
          : { approve: false, reason: "Cancelled." },
      );
    }
    this.finalizeRunningCards(why === "shutdown" ? "ARIA closed while this command was running." : "Stopped by user.");
  }

  private finalizeRunningCards(errorText: string): void {
    for (const run of [...this.activeRuns.values()]) {
      if (run.timer) clearTimeout(run.timer);
      this.activeRuns.delete(run.toolCallId);
      this.flushRunEnd(run, false, undefined, errorText);
    }
  }

  private findRun(toolCallId: string | undefined, command: string, cardId?: string): ActiveRun | undefined {
    if (toolCallId) {
      const byId = this.activeRuns.get(toolCallId);
      if (byId) return byId;
    }
    if (cardId) {
      for (const run of this.activeRuns.values()) {
        if (run.cardId === cardId) return run;
      }
    }
    const trimmed = command.trim();
    for (const run of this.activeRuns.values()) {
      if (!run.cardId && run.command.trim() === trimmed) return run;
    }
    return undefined;
  }

  private bindCommandCard(run: ActiveRun): void {
    const cardId = `conductor-cmd-${run.toolCallId}`;
    const card: ConductorCommandCard = {
      kind: "card",
      id: cardId,
      cardType: "conductor_command",
      payload: {
        toolCallId: run.toolCallId,
        toolName: run.toolName,
        command: run.command,
        ...(run.cwd ? { cwd: run.cwd } : {}),
        ...(run.description ? { description: run.description } : {}),
        status: "running",
        startedAt: run.startedAt,
      },
      createdAt: run.startedAt,
    };
    run.cardId = cardId;
    run.cardType = "conductor_command";
    this.deps.saveCard(card);
  }

  onToolStart(toolCallId: string, toolName: string, args?: unknown): void {
    if (!SHELL_EXEC_TOOLS.has(toolName)) return;
    const { command, cwd, description } = extractCommandArgs(args);
    const now = Date.now();

    // Correlate if a conductor_permission card was already created for this call.
    const permCards = this.deps.cards("conductor_permission");
    const matchedPerm =
      permCards.find((c) => c.payload.toolCallId === toolCallId) ??
      permCards
        .slice()
        .reverse()
        .find((c) => c.payload.commandStatus === "running" && !c.payload.toolCallId && c.payload.what.trim() === command.trim());

    if (matchedPerm) {
      this.deps.saveCard({
        ...matchedPerm,
        payload: {
          ...matchedPerm.payload,
          toolCallId,
          commandStatus: "running",
          revision: matchedPerm.payload.revision + 1,
        },
        updatedAt: now,
      });
      this.activeRuns.set(toolCallId, {
        toolCallId,
        toolName,
        command,
        ...(cwd ? { cwd } : {}),
        ...(description ? { description } : {}),
        cardId: matchedPerm.id,
        cardType: "conductor_permission",
        startedAt: now,
        output: "",
        outputCut: 0,
        dirty: false,
      });
      return;
    }

    // Defer card creation until evaluateAndRequest decides auto vs ask (or first output/end arrives).
    this.activeRuns.set(toolCallId, {
      toolCallId,
      toolName,
      command,
      ...(cwd ? { cwd } : {}),
      ...(description ? { description } : {}),
      startedAt: now,
      output: "",
      outputCut: 0,
      dirty: false,
    });
  }

  onToolOutput(toolCallId: string, chunk: string): void {
    const run = this.activeRuns.get(toolCallId);
    if (!run || !chunk) return;
    if (!run.cardId) this.bindCommandCard(run);
    const cleaned = cleanText(chunk).replace(DISGUISE_CHARS, "");
    if (!cleaned) return;
    const room = Math.max(0, MAX_COMMAND_OUTPUT - run.output.length);
    if (room > 0) {
      run.output += cleaned.slice(0, room);
      if (cleaned.length > room) run.outputCut += cleaned.length - room;
    } else {
      run.outputCut += cleaned.length;
    }
    run.dirty = true;
    if (!run.timer) {
      run.timer = setTimeout(() => {
        run.timer = undefined;
        if (!run.dirty) return;
        run.dirty = false;
        this.writeRunProgress(run);
      }, STREAM_THROTTLE_MS);
      run.timer.unref();
    }
  }

  onToolEnd(toolCallId: string, success: boolean, result?: string, error?: string): void {
    const run = this.activeRuns.get(toolCallId);
    if (!run) return;
    if (run.timer) clearTimeout(run.timer);
    this.activeRuns.delete(toolCallId);
    if (!run.cardId) {
      const permCards = this.deps.cards("conductor_permission");
      const matchedPerm =
        permCards.find((c) => c.payload.toolCallId === toolCallId) ??
        permCards
          .slice()
          .reverse()
          .find((c) => c.payload.commandStatus === "running" && c.payload.what.trim() === run.command.trim());
      if (matchedPerm) {
        run.cardId = matchedPerm.id;
        run.cardType = "conductor_permission";
      } else {
        this.bindCommandCard(run);
      }
    }
    this.flushRunEnd(run, success, result, error);
  }

  private writeRunProgress(run: ActiveRun): void {
    if (!run.cardId) return;
    const item = this.deps.card(run.cardId);
    if (!item || item.kind !== "card") return;
    const now = Date.now();
    if (item.cardType === "conductor_permission") {
      this.deps.saveCard({
        ...item,
        payload: {
          ...item.payload,
          output: run.output,
          ...(run.outputCut > 0 ? { outputCut: run.outputCut } : {}),
          revision: item.payload.revision + 1,
        },
        updatedAt: now,
      });
    } else if (item.cardType === "conductor_command") {
      this.deps.saveCard({
        ...item,
        payload: {
          ...item.payload,
          output: run.output,
          ...(run.outputCut > 0 ? { outputCut: run.outputCut } : {}),
        },
        updatedAt: now,
      });
    }
  }

  private flushRunEnd(run: ActiveRun, success: boolean, result?: string, error?: string): void {
    if (!run.cardId) return;
    const item = this.deps.card(run.cardId);
    if (!item || item.kind !== "card") return;
    const now = Date.now();
    const durationMs = Math.max(0, now - run.startedAt);
    const finalOut = result && result.trim() ? sanitizeOutput(result) : { text: run.output, cut: run.outputCut };
    const finalErr = !success && error?.trim() ? sanitizeOutput(error) : undefined;

    if (item.cardType === "conductor_permission") {
      this.deps.saveCard({
        ...item,
        payload: {
          ...item.payload,
          commandStatus: success ? "done" : "failed",
          ...(finalOut.text ? { output: finalOut.text } : {}),
          ...(finalOut.cut > 0 ? { outputCut: finalOut.cut } : {}),
          ...(finalErr?.text ? { error: finalErr.text } : {}),
          durationMs,
          revision: item.payload.revision + 1,
        },
        updatedAt: now,
      });
    } else if (item.cardType === "conductor_command") {
      this.deps.saveCard({
        ...item,
        payload: {
          ...item.payload,
          status: success ? "done" : "failed",
          ...(finalOut.text ? { output: finalOut.text } : {}),
          ...(finalOut.cut > 0 ? { outputCut: finalOut.cut } : {}),
          ...(finalErr?.text ? { error: finalErr.text } : {}),
          durationMs,
          finishedAt: now,
        },
        updatedAt: now,
      });
    }
  }
}
