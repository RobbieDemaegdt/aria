import type {
  IntegrationScope,
  IntegrationServer,
  IntegrationTool,
  McpServerTransport,
  ToolRuleEffect,
} from "@aria/protocol";
import { Activity, ChevronDown, ChevronRight, Download, KeyRound, LogIn, Plus, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useFocusLater } from "../focus";
import { accessText, canRetry, inboxLines } from "../github";
import { canSignIn, effectLabel, filterTools, noteShown, orderedServers, runningTasks, shortDate, sourceLabel, statusLabel, workDataWarning, yourRules } from "../integrations";
import { useAria, useTracker } from "../store";
import { isRemote, isServer, onThePc, say } from "../pc";
import { SignInElsewhere } from "./SignInElsewhere";
import { stopChoice } from "../trackerSetup";
import { TrackerSection, UseAsTrackerDialog } from "./CustomizeTracker";
import { ServerValues, serverValues, valueChanges, type ServerValue } from "./ServerValues";
import { SettingsSection } from "./Settings";
import { useWords } from "../words";

const button = "inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-muted hover:border-accent hover:text-fg disabled:opacity-40";
const field = "rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent";
const CLASS_TONE: Record<IntegrationTool["cls"], string> = { read: "text-ok", write: "text-warn", destructive: "text-bad", unrestricted: "text-bad" };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** GitHub access (who ARIA reads it as: GitHub CLI's token, PLAN.md §4.6) and the inbox switch (D37). */
function GitHubSection() {
  const github = useAria((s) => s.github);
  const watches = useAria((s) => s.watches);
  const retry = useAria((s) => s.retryGitHub);
  const setInbox = useAria((s) => s.setInboxWatch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (call: () => Promise<string | null>) => {
    setBusy(true);
    setError(await call());
    setBusy(false);
  };
  const retryInbox = useAria((s) => s.retryInbox);
  const problem = canRetry(github.status);
  const inboxes = inboxLines(watches, github);
  return (
    <SettingsSection id="github" testId="github-section" className="space-y-1.5">
      <div className="font-medium">GitHub</div>
      <p className={`text-xs ${problem ? "text-warn" : "text-muted"}`} data-testid="github-access" data-status={github.status}>
        {accessText(github)}
      </p>
      {github.ignored?.length ? (
        <p className="text-xs text-muted" data-testid="github-ignored">
          {github.ignored.join(" and ")} {github.ignored.length === 1 ? "is" : "are"} {say("set in ARIA's environment but not used: ARIA reads GitHub with GitHub CLI's own sign-in (`gh auth login`), so a token meant for something else (a Copilot app shell sets one) can't stand in for yours.")}
        </p>
      ) : null}
      {problem && (
        <button data-testid="github-retry" disabled={busy} onClick={() => void run(retry)} className="rounded border border-line px-2 py-1 text-xs text-muted hover:border-accent hover:text-fg disabled:opacity-40">
          Try again
        </button>
      )}
      {github.status !== "off" && (
        <>
          <label className="flex items-center gap-2 pt-1 font-medium">
            <input type="checkbox" data-testid="github-inbox" checked={github.inbox} disabled={busy} onChange={(e) => void run(() => setInbox(e.target.checked))} />
            Watch my GitHub notifications
          </label>
          <p className="text-xs text-muted">
            A review request shows up as a card in the chat (and pops up while you're away); the rest doesn't interrupt you. Titles from your inbox (anyone can write them) are shown to you and never sent to ARIA.
          </p>
          {inboxes.map((line) => (
            <p key={line.account ?? ""} className={`text-xs ${line.problem ? "text-warn" : "text-muted"}`} data-testid="github-inbox-status" data-problem={line.problem}>
              {line.account ? `@${line.account}: ` : ""}
              {line.text}
            </p>
          ))}
          {/* The inbox's own Try again: only for its own wait (GitHub access is fine), and it asks only the inboxes again. */}
          {inboxes.some((line) => line.problem) && (
            <button
              data-testid="github-inbox-retry"
              disabled={busy}
              onClick={() => void run(retryInbox)}
              className="rounded border border-line px-2 py-1 text-xs text-muted hover:border-accent hover:text-fg disabled:opacity-40"
            >
              Try again
            </button>
          )}
        </>
      )}
      {error && <div className="text-xs text-bad">{error}</div>}
    </SettingsSection>
  );
}

function SignIn({ server }: { server: IntegrationServer }) {
  const state = useAria((s) => s.integrations.signIn);
  const runtimeUp = useAria((s) => s.integrations.runtimeUp);
  const signIn = useAria((s) => s.signIn);
  const cancelSignIn = useAria((s) => s.cancelSignIn);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Its own flag: Cancel works while the Sign in click is still on its way (the runtime is starting the sign-in).
  const [cancelling, setCancelling] = useState(false);
  // Copilot's sign-in; ARIA's own shows under the server (AriaSignIn).
  const mine = state?.server === server.name && !state.by ? state : undefined;
  const open = (s: typeof state) => s?.state === "starting" || s?.state === "waiting";
  const busyElsewhere = open(state) && !mine;
  const act = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(await action());
    setBusy(false);
  };
  const cancel = async () => {
    setCancelling(true);
    setError(await cancelSignIn());
    setCancelling(false);
  };
  if (open(mine)) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="sign-in-state" data-state={mine!.state}>
        <span className="text-muted">
          {mine!.state === "starting" ? "Starting the sign-in…" : `Finish signing in in your browser${isServer() ? "" : onThePc()}${mine!.host ? ` (${mine!.host})` : ""}.`}
        </span>
        <button data-testid="sign-in-cancel" className={button} disabled={cancelling} onClick={() => void cancel()}>
          Cancel
        </button>
        {error && <span className="text-bad">{error}</span>}
        {isServer() && mine!.state === "waiting" && <SignInElsewhere state={mine!} />}
      </div>
    );
  }
  if (mine?.state === "connected") {
    return (
      <span className="text-xs text-ok" data-testid="sign-in-state" data-state="connected">
        Signed in.
      </span>
    );
  }
  if (!canSignIn(server)) return null;
  const ended = mine ? { failed: "Sign-in failed", timed_out: "Sign-in timed out", cancelled: "Sign-in cancelled" }[mine.state as "failed" | "timed_out" | "cancelled"] : undefined;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {ended && (
        <span className="text-warn" data-testid="sign-in-state" data-state={mine!.state}>
          {ended}
          {mine!.message ? `: ${mine!.message}` : ""}
        </span>
      )}
      <button
        data-testid="sign-in"
        className={button}
        disabled={busy || busyElsewhere || !runtimeUp}
        title={busyElsewhere ? "Another sign-in is waiting" : isServer() ? "Gets the sign-in page, for you to open" : `Opens the sign-in page in your browser${onThePc()}`}
        onClick={() => void act(() => signIn(server.name))}
      >
        <LogIn className="h-3 w-3" /> {ended ? "Try again" : "Sign in"}
      </button>
      {isRemote() && !isServer() && <span className="text-muted">The sign-in page opens on the PC.</span>}
      {error && <span className="text-bad">{error}</span>}
    </div>
  );
}

/**
 * ARIA's own sign-in to a remote server (docs/standalone-harness-plan.md, Phase 2): as an app your organization registered
 * for ARIA, by its client ID. It's in addition to Copilot's: ARIA's own MCP client (Test, approved writes, the tracker's
 * direct reads) and sessions on ARIA's own runtime use it, and sessions on Copilot's runtime keep Copilot's sign-in.
 */
function AriaSignIn({ server }: { server: IntegrationServer }) {
  const own = server.ariaSignIn;
  const state = useAria((s) => s.integrations.signIn);
  const signIn = useAria((s) => s.signIn);
  const cancelSignIn = useAria((s) => s.cancelSignIn);
  const setApp = useAria((s) => s.setAriaSignInApp);
  const [editing, setEditing] = useState(false);
  const [clientId, setClientId] = useState(own?.clientId ?? "");
  const [tenant, setTenant] = useState(own?.tenant ?? "");
  const [useCode, setUseCode] = useState(own?.useCode ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!own) return null;
  const mine = state?.server === server.name && state.by === "aria" ? state : undefined;
  const isOpen = (s: typeof state) => s?.state === "starting" || s?.state === "waiting";
  const busyElsewhere = isOpen(state) && !mine;
  const act = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(await action());
    setBusy(false);
  };
  const edit = () => {
    setClientId(own.clientId ?? "");
    setTenant(own.tenant ?? "");
    setUseCode(own.useCode ?? false);
    setError(null);
    setEditing(true);
  };
  const saveAndSignIn = () =>
    act(async () => {
      const failed = await setApp(server.name, { clientId: clientId.trim(), ...(tenant.trim() ? { tenant: tenant.trim() } : {}), ...(useCode ? { useCode: true } : {}) });
      if (failed) return failed;
      setEditing(false);
      return signIn(server.name, "aria");
    });

  if (isOpen(mine)) {
    return (
      <div className="flex flex-wrap items-center gap-2 pl-3 text-xs" data-testid="aria-sign-in-state" data-state={mine!.state}>
        <span className="text-muted">
          {mine!.state === "starting" ? (
            "Starting ARIA's own sign-in…"
          ) : mine!.userCode ? (
            <>
              Enter the code <code className="rounded bg-canvas px-1 font-mono text-fg" data-testid="aria-sign-in-code">{mine!.userCode}</code> on the {isServer() ? "page below" : `page that opened in your browser${onThePc()}`}
              {mine!.host ? ` (${mine!.host})` : ""}.
            </>
          ) : (
            `Finish ARIA's own sign-in in your browser${isServer() ? "" : onThePc()}${mine!.host ? ` (${mine!.host})` : ""}.`
          )}
        </span>
        <button data-testid="aria-sign-in-cancel" className={button} disabled={busy} onClick={() => void act(cancelSignIn)}>
          Cancel
        </button>
        {error && <span className="text-bad">{error}</span>}
        {isServer() && mine!.state === "waiting" && <SignInElsewhere state={mine!} />}
      </div>
    );
  }

  if (!own.clientId && !editing) {
    return (
      <div className="flex flex-wrap items-center gap-2 pl-3 text-xs">
        <button
          data-testid="aria-sign-in-setup"
          className={button}
          title="Sign in as an app your organization registered for ARIA, so ARIA reaches this server itself"
          onClick={edit}
        >
          <KeyRound className="h-3 w-3" /> ARIA's own sign-in…
        </button>
      </div>
    );
  }

  if (editing) {
    return (
      <div className="space-y-1.5 rounded-md border border-line p-2 text-xs" data-testid="aria-sign-in-form">
        <p className="text-muted">
          ARIA signs in to {server.displayName ?? server.name} as an app your organization registered for it: a public client with the redirect address <code className="font-mono">http://localhost</code>,
          allowed to use this server. ARIA's own runtime and ARIA's direct calls use this sign-in; sessions on Copilot's runtime keep Copilot's. Without such an app, leave this off and use Copilot's sign-in.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span className="text-muted">Client ID</span>
            <input data-testid="aria-sign-in-client-id" className={`${field} w-72 font-mono`} value={clientId} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setClientId(e.target.value)} />
          </label>
          <label className="flex items-center gap-1" title="Microsoft Entra ID: the directory of an app registered for one organization only">
            <span className="text-muted">Directory (optional)</span>
            <input data-testid="aria-sign-in-tenant" className={`${field} w-72 font-mono`} value={tenant} placeholder="Tenant ID or contoso.onmicrosoft.com" onChange={(e) => setTenant(e.target.value)} />
          </label>
          <label className="flex items-center gap-1" title="For an app that allows the device code flow: a code you enter on the provider's page instead of a redirect back to ARIA">
            <input type="checkbox" data-testid="aria-sign-in-use-code" checked={useCode} onChange={(e) => setUseCode(e.target.checked)} />
            Sign in with a code
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button data-testid="aria-sign-in-save" className={button} disabled={busy || busyElsewhere || !clientId.trim()} onClick={() => void saveAndSignIn()}>
            <LogIn className="h-3 w-3" /> Save and sign in
          </button>
          <button data-testid="aria-sign-in-close" className={button} disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </button>
          {error && <span className="text-bad">{error}</span>}
        </div>
      </div>
    );
  }

  const ended = mine ? { failed: "ARIA's sign-in failed", timed_out: "ARIA's sign-in timed out", cancelled: "ARIA's sign-in was cancelled", connected: undefined }[mine.state as "failed" | "timed_out" | "cancelled" | "connected"] : undefined;
  return (
    <div className="flex flex-wrap items-center gap-2 pl-3 text-xs">
      <span className={own.signedIn ? "text-ok" : "text-muted"} data-testid="aria-sign-in-status" data-signed-in={own.signedIn}>
        {own.signedIn ? "ARIA signed in itself" : "ARIA isn't signed in itself"} (app <span className="font-mono">{own.clientId}</span>
        {own.tenant ? <>, directory <span className="font-mono">{own.tenant}</span></> : null})
      </span>
      {ended && (
        <span className="text-warn" data-testid="aria-sign-in-ended" data-state={mine!.state}>
          {ended}
          {mine!.message ? `: ${mine!.message}` : ""}
        </span>
      )}
      <button
        data-testid="aria-sign-in"
        className={button}
        disabled={busy || busyElsewhere}
        title={busyElsewhere ? "Another sign-in is waiting" : own.useCode ? "Shows a code to enter on the provider's page" : isServer() ? "Gets the sign-in page, for you to open" : `Opens the sign-in page in your browser${onThePc()}`}
        onClick={() => void act(() => signIn(server.name, "aria"))}
      >
        <LogIn className="h-3 w-3" /> {own.signedIn ? "Sign in again" : "Sign in as ARIA"}
      </button>
      <button data-testid="aria-sign-in-edit" className={button} disabled={busy} onClick={edit}>
        Change app
      </button>
      <button
        data-testid="aria-sign-in-remove"
        className={`${button} text-bad hover:border-bad`}
        disabled={busy}
        title="Forget the app and ARIA's tokens for this server: ARIA's own runtime can't reach it then, and Copilot's sign-in stays as it is"
        onClick={() => void act(() => setApp(server.name, null))}
      >
        Remove
      </button>
      {error && <span className="text-bad">{error}</span>}
    </div>
  );
}

const scopeName = (scope: IntegrationScope) => (scope === "aria" ? "ARIA" : "Tasks");

/**
 * A server that's no longer in your setup (renamed or removed in the CLI): your rules for it are kept until you move them
 * to another server or forget it. What a move did is said here, under the server.
 */
function GoneServer({ server, others }: { server: IntegrationServer; others: IntegrationServer[] }) {
  const tools = useAria((s) => s.integrations.tools);
  const moveIntegrationRules = useAria((s) => s.moveIntegrationRules);
  const forgetIntegrationServer = useAria((s) => s.forgetIntegrationServer);
  const [to, setTo] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keep, focusKeep] = useFocusLater<HTMLButtonElement>();
  const [forget, focusForget] = useFocusLater<HTMLButtonElement>();
  const mine = yourRules(tools, server.name);
  const move = async () => {
    const target = to;
    const before = yourRules(useAria.getState().integrations.tools, server.name).length;
    setBusy(true);
    setError(null);
    setMoved(null);
    const failed = await moveIntegrationRules(server.name, target);
    setBusy(false);
    if (failed) {
      setError(failed);
      return;
    }
    // The page's state is the engine's answer by now (its event comes before the reply).
    const left = yourRules(useAria.getState().integrations.tools, server.name);
    const count = before - left.length;
    const stayed = left.map((r) => `${r.tool} (${scopeName(r.scope)})`).join(", ");
    setMoved(`Moved ${count} of your rules to ${target}.${left.length ? ` Still here, because ${target} has no tool of that name: ${stayed}.` : ""}`);
    setTo("");
  };
  return (
    <div className="space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-warn">
          Renamed in the CLI? {mine.length ? "Your rules for it are kept: move them to its new name, or forget it." : "None of your rules are for it: you can forget it."}
        </span>
        {mine.length > 0 && (
          <>
            <select aria-label="Move its rules to" data-testid="move-rules-to" className={field} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Move its rules to…</option>
              {others.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.name}
                </option>
              ))}
            </select>
            <button data-testid="move-rules" className={button} disabled={!to || busy} onClick={() => void move()}>
              Move
            </button>
          </>
        )}
        {confirm ? (
          <>
            <button
              ref={keep}
              data-testid="forget-server-keep"
              className={button}
              onClick={() => {
                focusForget();
                setConfirm(false);
              }}
            >
              Keep
            </button>
            <button data-testid="forget-server-confirm" className={`${button} border-bad/60 text-bad hover:border-bad`} onClick={async () => setError(await forgetIntegrationServer(server.name))}>
              Forget it and its rules
            </button>
          </>
        ) : (
          <button
            ref={forget}
            data-testid="forget-server"
            className={button}
            onClick={() => {
              focusKeep();
              setConfirm(true);
            }}
          >
            Forget…
          </button>
        )}
      </div>
      {moved && (
        <div className="text-ok" data-testid="move-rules-result">
          {moved}
        </div>
      )}
      {error && <div className="text-bad">{error}</div>}
    </div>
  );
}

function RuleSelect({ tool, scope, onChanged }: { tool: IntegrationTool; scope: IntegrationScope; onChanged: (scope: IntegrationScope) => void }) {
  const setIntegrationRule = useAria((s) => s.setIntegrationRule);
  const [error, setError] = useState<string | null>(null);
  const [why, setWhy] = useState(false);
  const rule = tool.rules[scope];
  // The general rules are said once above the list; this row's own note shows when it's different here. Where the select
  // has no Auto, "Why?" opens it (D34: the page says why a tool can't be set to Auto).
  const shown = noteShown(scope, tool);
  const askWhy = Boolean(rule.note) && !shown && !rule.allowed.includes("auto");
  const change = async (effect: ToolRuleEffect | null) => {
    const failed = await setIntegrationRule(tool.server, tool.wireName, scope, effect);
    setError(failed);
    if (!failed) onChanged(scope);
  };
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="flex items-center gap-1">
        {/* Narrow: the column headings are gone, so each select says whose it is. */}
        <span className="w-12 shrink-0 text-muted @3xl:hidden">{scopeName(scope)}</span>
        <select
          aria-label={`${scopeName(scope)}: ${tool.tool}`}
          data-testid={`rule-${scope}`}
          className={`${field} min-w-0`}
          value={rule.effect}
          disabled={rule.allowed.length === 1}
          onChange={(e) => void change(e.target.value as ToolRuleEffect)}
        >
          {rule.allowed.map((effect) => (
            <option key={effect} value={effect}>
              {effectLabel(effect, scope, tool.cls)}
            </option>
          ))}
        </select>
        {rule.isDefault ? (
          <span className="shrink-0 text-[11px] text-muted">default</span>
        ) : (
          <button data-testid={`rule-${scope}-reset`} className="shrink-0 text-[11px] text-accent hover:underline" onClick={() => void change(null)}>
            Reset
          </button>
        )}
        {askWhy && (
          <button data-testid={`rule-${scope}-why`} aria-expanded={why} className="shrink-0 text-[11px] text-muted underline decoration-dotted hover:text-fg" onClick={() => setWhy(!why)}>
            Why?
          </button>
        )}
      </div>
      {rule.note && (shown || (askWhy && why)) && (
        <div className="text-[11px] text-muted" data-testid={`rule-${scope}-note`}>
          {rule.note}
        </div>
      )}
      {error && <div className="text-[11px] text-bad">{error}</div>}
    </div>
  );
}

function ToolRow({ tool, server, onChanged }: { tool: IntegrationTool; server: IntegrationServer; onChanged: (scope: IntegrationScope) => void }) {
  const tracker = useTracker();
  const warning = workDataWarning(tool, server, tracker);
  return (
    // Wide: a row of its group's grid, so the ARIA and Tasks columns line up down the list. Narrow: stacked.
    <div className="grid gap-y-1 border-t border-line/60 py-1.5 text-xs @3xl:col-span-3 @3xl:grid-cols-subgrid @3xl:items-start" data-testid="integration-tool" data-wire={tool.wireName}>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-mono" title={tool.wireName}>
            {tool.tool}
          </span>
          <span className={`shrink-0 ${CLASS_TONE[tool.cls]}`} data-testid="tool-class">
            {tool.cls}
          </span>
          {!tool.seen && <span className="shrink-0 text-warn">not seen since {shortDate(tool.lastSeen)}</span>}
        </div>
        {tool.description && <div className="line-clamp-2 text-[11px] text-muted">{tool.description}</div>}
        {warning && (
          <div className="mt-0.5 flex items-start gap-1 text-[11px] text-warn" data-testid="rule-warning">
            <TriangleAlert className="mt-px h-3 w-3 shrink-0" />
            {warning}
          </div>
        )}
      </div>
      <RuleSelect tool={tool} scope="aria" onChanged={onChanged} />
      <RuleSelect tool={tool} scope="tasks" onChanged={onChanged} />
    </div>
  );
}

/**
 * Customize › Integrations (PLAN.md §4.13, Phase 7A, D22, D30–D34, D81): GitHub access, the task tracker, ARIA's own
 * MCP configuration (Import from Copilot CLI, Keep in sync, Add/Edit server, and Test button via
 * @modelcontextprotocol/sdk), Sign in for servers that need it, and a rule per tool for ARIA and for tasks. Plugins,
 * agents and skills are on their own page (CustomizePlugins.tsx).
 */
/** Edit is further down than the form it opens. */
const intoView = (form: HTMLElement | null) => form?.scrollIntoView({ block: "nearest" });

export function CustomizeIntegrations() {
  const words = useWords();
  const integrations = useAria((s) => s.integrations);
  const tasks = useAria((s) => s.tasks);
  const refreshIntegrations = useAria((s) => s.refreshIntegrations);
  const importCliMcp = useAria((s) => s.importCliMcp);
  const setMcpKeepInSync = useAria((s) => s.setMcpKeepInSync);
  const testMcpServer = useAria((s) => s.testMcpServer);
  const saveMcpServer = useAria((s) => s.saveMcpServer);
  const removeMcpServer = useAria((s) => s.removeMcpServer);
  const setActiveTracker = useAria((s) => s.setActiveTracker);
  const draftTrackerConfig = useAria((s) => s.draftTrackerConfig);
  const setView = useAria((s) => s.setView);

  // The server whose "Use as task tracker" dialog is open.
  const [trackerDialog, setTrackerDialog] = useState<{ server: string; config?: string } | null>(null);
  const [query, setQuery] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [changedTasks, setChangedTasks] = useState(false);
  const [importingCli, setImportingCli] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [testingServer, setTestingServer] = useState<Record<string, boolean>>({});
  // Why Draft a config… couldn't start, by server.
  const [draftError, setDraftError] = useState<Record<string, string>>({});
  const [drafting, setDrafting] = useState<string | null>(null);

  /** Draft a config… (D83): starts the draft and opens the chat at its card, the newest item, which it follows as the card grows. */
  const handleDraft = async (serverName: string) => {
    if (drafting) return;
    setDrafting(serverName);
    const result = await draftTrackerConfig(serverName);
    setDrafting(null);
    if ("error" in result) {
      setDraftError((prev) => ({ ...prev, [serverName]: result.error }));
      return;
    }
    setDraftError((prev) => Object.fromEntries(Object.entries(prev).filter(([name]) => name !== serverName)));
    setView("chat");
  };

  // Add / Edit server form state
  const [showForm, setShowForm] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formTransport, setFormTransport] = useState<McpServerTransport>("http");
  const [formUrl, setFormUrl] = useState("");
  const [formToken, setFormToken] = useState("");
  const [formCommand, setFormCommand] = useState("");
  const [formArgs, setFormArgs] = useState("");
  const [formValues, setFormValues] = useState<readonly ServerValue[]>([]);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const servers = orderedServers(integrations.servers);
  const editing = servers.find((s) => s.name === editingName);
  const seen = servers.filter((s) => s.seen);
  const shown = filterTools(integrations.tools, query, onlyChanged);
  const running = runningTasks(tasks);
  const onChanged = (scope: IntegrationScope) => {
    if (scope === "tasks") setChangedTasks(true);
  };

  const handleImportCli = async () => {
    setImportingCli(true);
    setRefreshError(null);
    setImportMessage(null);
    const res = await importCliMcp();
    setImportingCli(false);
    if (res.error) {
      setRefreshError(res.error);
      return;
    }
    const imported = res.imported ?? 0;
    const updated = res.updated ?? 0;
    if (imported > 0 && updated > 0) {
      setImportMessage(`Imported ${plural(imported, "server")} and updated ${plural(updated, "server")} from Copilot CLI.`);
    } else if (imported > 0) {
      setImportMessage(`Imported ${plural(imported, "server")} from Copilot CLI.`);
    } else if (updated > 0) {
      setImportMessage(`Updated ${plural(updated, "server")} from Copilot CLI.`);
    } else {
      setImportMessage("All servers from Copilot CLI are up to date.");
    }
  };

  const handleKeepInSync = async (checked: boolean) => {
    setRefreshError(null);
    const err = await setMcpKeepInSync(checked);
    if (err) setRefreshError(err);
  };

  const handleTestServer = async (serverName: string) => {
    setTestingServer((prev) => ({ ...prev, [serverName]: true }));
    const res = await testMcpServer(serverName);
    setTestingServer((prev) => ({ ...prev, [serverName]: false }));
    if (res.error) setRefreshError(res.error);
  };

  const openAddForm = () => {
    setEditingName(null);
    setFormName("");
    setFormTransport("http");
    setFormUrl("");
    setFormToken("");
    setFormCommand("");
    setFormArgs("");
    setFormValues([]);
    setFormError(null);
    setShowForm(true);
  };

  const openEditForm = (server: IntegrationServer) => {
    setEditingName(server.name);
    setFormName(server.name);
    setFormTransport(server.transport ?? "http");
    setFormUrl("");
    setFormToken("");
    setFormCommand(server.command ?? "");
    setFormArgs("");
    setFormValues(serverValues(server));
    setFormError(null);
    setShowForm(true);
  };

  const handleSaveServer = async () => {
    setFormSaving(true);
    setFormError(null);
    const name = formName.trim();
    const existing = integrations.servers.find((s) => s.name === name);
    const argsList = formArgs
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const err = await saveMcpServer({
      name,
      transport: formTransport,
      enabled: existing ? existing.enabled !== false : true,
      ...(formTransport === "stdio"
        ? {
            ...(formCommand.trim() ? { command: formCommand.trim() } : {}),
            ...(formArgs.trim() ? { args: argsList } : {}),
            envChanges: valueChanges(formValues),
          }
        : {
            ...(formUrl.trim() ? { url: formUrl.trim() } : {}),
            ...(formToken.trim() ? { bearerToken: formToken.trim() } : {}),
            headerChanges: valueChanges(formValues),
          }),
    });
    setFormSaving(false);
    if (err) {
      setFormError(err);
      return;
    }
    setShowForm(false);
    setEditingName(null);
  };

  const handleToggleServer = async (server: IntegrationServer) => {
    const nextEnabled = server.enabled === false;
    const err = await saveMcpServer({
      name: server.name,
      transport: server.transport ?? "http",
      enabled: nextEnabled,
    });
    if (err) setRefreshError(err);
  };

  const handleRemoveServer = async (serverName: string) => {
    const err = await removeMcpServer(serverName);
    if (err) setRefreshError(err);
  };

  // Stop using: the tracker without this server, or none when it was the last.
  const handleStopUsing = async (serverName: string) => {
    if (!integrations.tracker) return;
    setRefreshError(null);
    const res = await setActiveTracker(stopChoice(integrations.tracker, serverName));
    if (!res.ok) setRefreshError(res.error);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-5 p-6 phone:p-3">
        <GitHubSection />

        <SettingsSection id="tracker" card={false}>
          <TrackerSection onUse={(config, server) => setTrackerDialog({ server, config })} />
        </SettingsSection>

        <SettingsSection id="servers" testId="integrations-servers" className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="font-medium">Servers in your Copilot CLI setup</div>
            <button
              data-testid="integrations-refresh"
              className={button}
              disabled={integrations.refreshing || !integrations.runtimeUp}
              onClick={async () => setRefreshError(await refreshIntegrations())}
            >
              <RefreshCw className={`h-3 w-3 ${integrations.refreshing ? "animate-spin" : ""}`} /> {integrations.refreshing ? "Checking…" : "Refresh"}
            </button>
            <button
              data-testid="mcp-import-cli"
              className={button}
              disabled={importingCli}
              title="Imports MCP servers from ~/.copilot/mcp-config.json into ARIA's own configuration"
              onClick={() => void handleImportCli()}
            >
              <Download className="h-3 w-3" /> {importingCli ? "Importing…" : "Import from Copilot CLI"}
            </button>
            <label className="inline-flex items-center gap-1.5 text-xs text-muted" title="Automatically re-import from Copilot CLI on startup and Refresh">
              <input
                type="checkbox"
                data-testid="mcp-keep-in-sync"
                checked={Boolean(integrations.keepInSync)}
                onChange={(e) => void handleKeepInSync(e.target.checked)}
              />
              Keep in sync
            </label>
            <button
              data-testid="mcp-add-server-toggle"
              className={button}
              onClick={() => (showForm && !editingName ? setShowForm(false) : openAddForm())}
            >
              <Plus className="h-3 w-3" /> Add server
            </button>
            <span className="text-xs text-muted" data-testid="integrations-checked">
              {integrations.checkedAt ? `Checked ${new Date(integrations.checkedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Not checked yet"}
              {!integrations.runtimeUp && " · ARIA's runtime isn't running, so this may be out of date"}
            </span>
          </div>
          <div className="text-xs text-muted">
            Import servers from the Copilot CLI (/mcp, /plugin) or add them directly in ARIA. Bearer tokens and secret headers are stored encrypted in {words.theKeychain}.
          </div>
          {importMessage && (
            <div className="text-xs text-ok" data-testid="mcp-import-result">
              {importMessage}
            </div>
          )}
          {(refreshError ?? integrations.refreshError) && <div className="text-xs text-bad">{refreshError ?? integrations.refreshError}</div>}

          {showForm && (
            <div key={editingName ?? ""} ref={intoView} className="space-y-2 rounded-md border border-line bg-canvas p-3 text-xs" data-testid="mcp-server-form">
              <div className="font-medium text-fg">{editingName ? `Edit MCP server: ${editingName}` : "Add MCP server"}</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-muted">Server name</span>
                  <input
                    data-testid="mcp-form-name"
                    className={`${field} w-full`}
                    placeholder="e.g. Work IQ Mail"
                    value={formName}
                    disabled={editingName !== null}
                    onChange={(e) => setFormName(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted">Transport</span>
                  <select
                    data-testid="mcp-form-transport"
                    className={`${field} w-full`}
                    value={formTransport}
                    onChange={(e) => {
                      setFormTransport(e.target.value as McpServerTransport);
                      // A variable isn't a header.
                      if ((e.target.value === "stdio") !== (formTransport === "stdio")) setFormValues([]);
                    }}
                  >
                    <option value="http">HTTP (Streamable)</option>
                    <option value="sse">SSE</option>
                    <option value="stdio">Stdio (local process)</option>
                  </select>
                </label>
                {formTransport === "stdio" ? (
                  <label className="space-y-1">
                    <span className="text-muted">Command</span>
                    <input
                      data-testid="mcp-form-command"
                      className={`${field} w-full`}
                      placeholder="e.g. node or npx"
                      value={formCommand}
                      onChange={(e) => setFormCommand(e.target.value)}
                    />
                  </label>
                ) : (
                  <label className="space-y-1">
                    <span className="text-muted">{editingName ? "New URL (leave blank to keep current)" : "Server URL (https:// or http://127.0.0.1)"}</span>
                    <input
                      data-testid="mcp-form-url"
                      className={`${field} w-full`}
                      placeholder="https://example.com/mcp"
                      value={formUrl}
                      onChange={(e) => setFormUrl(e.target.value)}
                    />
                  </label>
                )}
              </div>
              {formTransport === "stdio" ? (
                <label className="block space-y-1">
                  <span className="text-muted">{editing?.argCount ? `New arguments (space-separated; leave blank to keep the ${editing.argCount} it has)` : "Arguments (space-separated)"}</span>
                  <input
                    data-testid="mcp-form-args"
                    className={`${field} w-full`}
                    placeholder="e.g. server.js --port 3000"
                    value={formArgs}
                    onChange={(e) => setFormArgs(e.target.value)}
                  />
                </label>
              ) : (
                <label className="block space-y-1">
                  <span className="text-muted">Bearer token (optional, encrypted in {words.keychain})</span>
                  <input
                    type="password"
                    data-testid="mcp-form-token"
                    className={`${field} w-full`}
                    placeholder={editingName ? "Leave blank to keep existing token" : "Optional bearer token"}
                    value={formToken}
                    onChange={(e) => setFormToken(e.target.value)}
                  />
                </label>
              )}
              <ServerValues transport={formTransport} values={formValues} onChange={setFormValues} />
              {formError && <div className="text-bad" data-testid="mcp-form-error">{formError}</div>}
              <div className="flex items-center gap-2">
                <button
                  data-testid="mcp-form-save"
                  className={button}
                  disabled={formSaving || !formName.trim()}
                  onClick={() => void handleSaveServer()}
                >
                  {formSaving ? "Saving…" : "Save server"}
                </button>
                <button
                  data-testid="mcp-form-cancel"
                  className={button}
                  onClick={() => {
                    setShowForm(false);
                    setEditingName(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {servers.length === 0 && <div className="text-xs text-muted">No servers found.</div>}
          {servers.map((server) => {
            const isTesting = Boolean(testingServer[server.name]) || server.testResult?.status === "testing";
            return (
              <div key={server.name} className="space-y-1 border-t border-line/60 py-1.5" data-testid="integrations-server" data-server={server.name}>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                  <span className="font-medium">{server.displayName ?? server.name}</span>
                  <span className="text-xs text-muted" data-testid="server-source">
                    {sourceLabel(server)}
                  </span>
                  {server.transport && (
                    <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted" data-testid="server-transport">
                      {server.transport}
                      {server.transport === "stdio" && server.command ? `: ${server.command}` : ""}
                    </span>
                  )}
                  {server.hasAuthToken && (
                    <span className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-ok" data-testid="server-token-badge">
                      <KeyRound className="h-2.5 w-2.5" /> Token saved
                    </span>
                  )}
                  {server.tracker && server.seen && (
                    <span className="rounded border border-accent px-1.5 py-0.5 text-[11px] text-fg" data-testid="server-tracker-badge">
                      Task tracker
                    </span>
                  )}
                  {server.seen ? (
                    <>
                      <span className={`text-xs ${server.status === "connected" ? "text-ok" : server.status === "needs-auth" || server.status === "failed" ? "text-warn" : "text-muted"}`} data-testid="server-status">
                        {statusLabel(server)}
                      </span>
                      <span className="text-xs text-muted">
                        {server.toolCount} tool{server.toolCount === 1 ? "" : "s"}
                      </span>
                    </>
                  ) : (
                    // Gone from your setup: its last status would be stale, and its tools are the ones seen before.
                    <>
                      <span className="text-xs text-muted" data-testid="server-status">
                        Not in your setup since {shortDate(server.lastSeen)}
                      </span>
                      <span className="text-xs text-muted">{plural(integrations.tools.filter((t) => t.server === server.name).length, "tool")} from before</span>
                    </>
                  )}
                  {server.duplicateOf && <span className="text-xs text-muted">Same server as {server.duplicateOf}: ARIA uses that one's tools.</span>}
                </div>
                {server.needs && (
                  <div className="text-xs text-warn" data-testid="server-needs">
                    It came with your settings without its keys. Enter with Edit: {server.needs.join(", ")}.
                  </div>
                )}
                {server.seen ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <SignIn server={server} />
                    <button
                      data-testid="test-server"
                      className={button}
                      disabled={isTesting || server.enabled === false}
                      title="Connect directly to this MCP server and verify its tools"
                      onClick={() => void handleTestServer(server.name)}
                    >
                      <Activity className={`h-3 w-3 ${isTesting ? "animate-pulse" : ""}`} /> {isTesting ? "Testing…" : "Test"}
                    </button>
                    {!server.duplicateOf &&
                      (server.tracker ? (
                        <button data-testid="tracker-stop" className={button} title="ARIA stops reading tasks and registering time through this server" onClick={() => void handleStopUsing(server.name)}>
                          Stop using
                        </button>
                      ) : (
                        <>
                          <button data-testid="tracker-use" className={button} title="Read tasks and register time through this server" onClick={() => setTrackerDialog({ server: server.name })}>
                            Use as task tracker
                          </button>
                          <button
                            data-testid="tracker-draft"
                            className={button}
                            disabled={drafting !== null || server.enabled === false}
                            title="ARIA reads this server with its read tools and drafts a task tracker config from what it returns; nothing is written until you click Import on its card"
                            onClick={() => void handleDraft(server.name)}
                          >
                            {drafting === server.name ? "Starting…" : "Draft a config…"}
                          </button>
                        </>
                      ))}
                    {draftError[server.name] && (
                      <span data-testid="tracker-draft-error" className="text-bad">
                        {draftError[server.name]}
                      </span>
                    )}
                    {server.testResult && server.testResult.status !== "testing" && (
                      <span
                        data-testid="test-server-result"
                        data-status={server.testResult.status}
                        className={server.testResult.status === "ok" ? "text-ok" : "text-bad"}
                      >
                        {server.testResult.message ?? (server.testResult.status === "ok" ? "Connected" : "Test failed")}
                      </span>
                    )}
                    {server.configuredInAria && (
                      <>
                        <button
                          data-testid="toggle-server"
                          className={button}
                          onClick={() => void handleToggleServer(server)}
                        >
                          {server.enabled === false ? "Enable" : "Disable"}
                        </button>
                        <button
                          data-testid="edit-server"
                          className={button}
                          onClick={() => openEditForm(server)}
                        >
                          Edit
                        </button>
                        <button
                          data-testid="remove-server"
                          className={`${button} text-bad hover:border-bad`}
                          onClick={() => void handleRemoveServer(server.name)}
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <GoneServer server={server} others={seen} />
                )}
                {server.seen && <AriaSignIn server={server} />}
              </div>
            );
          })}
        </SettingsSection>

        {/* A container: the tool list lays out by its own width (columns when there's room, stacked when not). */}
        <SettingsSection id="tools" testId="integrations-tools" className="@container space-y-2">
          <div className="font-medium">Tools</div>
          <div className="space-y-1 text-xs text-muted">
            <div>
              Each tool's class comes from its name: <span className="text-ok">read</span>, <span className="text-warn">write</span>, <span className="text-bad">destructive</span> or{" "}
              <span className="text-bad">unrestricted</span> (a name that doesn't clearly read counts as a write). A rule can only make a tool stricter than its class allows, so a
              tool that changes things is never Auto.
            </div>
            <div>
              <b>ARIA</b> runs read tools on its own. Anything that changes things needs an action card (Ask), and runs only after your click on the card. <b>Tasks</b> get GitHub's read tools. For a tool that changes things, Ask shows a card every time (Approve once or Reject), and GitHub tools
              that merge or write branches, files, commits or tags are always refused.
            </div>
          </div>
          {changedTasks && running > 0 && (
            <div className="text-xs text-warn" data-testid="running-note">
              Applies to tasks that start from now on: {running} running task{running === 1 ? " keeps" : "s keep"} the tools {running === 1 ? "it has" : "they have"} until{" "}
              {running === 1 ? "it starts" : "they start"} again (a tool you turned off is refused for them at once).
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label="Filter tools" data-testid="integrations-filter" className={`${field} w-64`} placeholder="Filter by server or tool" value={query} onChange={(e) => setQuery(e.target.value)} />
            <label className="inline-flex items-center gap-1 text-xs text-muted">
              <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Only your rules
            </label>
          </div>
          {servers.map((server) => {
            const tools = shown.filter((t) => t.server === server.name);
            if (tools.length === 0) return null;
            const expanded = open[server.name] ?? (query.trim() !== "" || onlyChanged);
            return (
              <div key={server.name} data-testid="integrations-group" data-server={server.name}>
                <button className="flex items-center gap-1 py-1 text-sm font-medium" onClick={() => setOpen({ ...open, [server.name]: !expanded })} aria-expanded={expanded}>
                  {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  {server.name} <span className="text-xs font-normal text-muted">· {tools.length}</span>
                </button>
                {expanded && (
                  // One grid for the whole group: fixed ARIA and Tasks columns, so they line up from row to row.
                  <div className="grid grid-cols-1 @3xl:grid-cols-[minmax(10rem,1fr)_16rem_16rem] @3xl:gap-x-3" data-testid="integrations-table">
                    <div className="hidden text-[11px] text-muted @3xl:col-span-3 @3xl:grid @3xl:grid-cols-subgrid">
                      <span>Tool</span>
                      <span>ARIA</span>
                      <span>Tasks</span>
                    </div>
                    {tools.map((tool) => (
                      <ToolRow key={tool.wireName} tool={tool} server={server} onChanged={onChanged} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </SettingsSection>

      </div>
      {trackerDialog !== null && <UseAsTrackerDialog server={trackerDialog.server} config={trackerDialog.config} onClose={() => setTrackerDialog(null)} />}
    </div>
  );
}
