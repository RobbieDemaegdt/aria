import { existsSync } from "node:fs";
import path from "node:path";
import type {
  ConductorSettings,
  ConductorStatus,
  DoctorCheck,
  DoctorReport,
  GitHubState,
  IntegrationsState,
  KeyStoreState,
  LanCheckItem,
  ModelOption,
  MyWorkTrackerState,
  SandboxStatus,
} from "@aria/protocol";
import { forHost } from "@aria/protocol";
import { findGh } from "../github/access.ts";
import type { NameTrouble } from "../policy/sandbox-names.ts";
import { howToInstall } from "../util/install.ts";
import { findCopilotCli } from "../runtime/copilot.ts";
import { describeRuntimeFallback } from "../runtime/fallback.ts";
import type { RuntimeFallback } from "../runtime/types.ts";
import { isNoTracker } from "../trackers/none.ts";
import type { TaskTracker } from "../trackers/types.ts";

const STRIPPED_ENV_KEYS = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_HOST",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
  "COPILOT_GITHUB_TOKEN",
];

export interface DoctorDeps {
  /** The task tracker the integrations check names. */
  tracker: () => TaskTracker;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  exists?: (file: string) => boolean;
  platform?: NodeJS.Platform;
  resourcesPath?: string | undefined;
  arch?: string;
  status: () => ConductorStatus;
  conductorSettings: () => ConductorSettings;
  models: () => ModelOption[];
  runtimeAlive: () => Promise<boolean>;
  /** Set while the runtime runs the bundled runtime instead of the CLI found first (a protocol the SDK doesn't speak). */
  runtimeFallback?: () => RuntimeFallback | undefined;
  worktreeRoot: () => { path?: string; error?: string };
  projectsCount: () => number;
  sandbox: () => SandboxStatus;
  /** Linux: why a sandboxed task can't look up names, when it can't. */
  sandboxNames?: () => NameTrouble | undefined;
  github: () => GitHubState;
  integrations: () => IntegrationsState;
  /** The watcher's view of the tracker in use: how its last read of your tasks went (D82). */
  trackerRead?: () => MyWorkTrackerState | undefined;
  /** Using ARIA from other devices, and what Check says about it (D109). */
  devices?: () => Promise<DevicesView>;
  /** Linux: where your keys are kept. */
  keys?: () => KeyStoreState | undefined;
  /** False when ARIA's window has no sandbox of its own (an AppImage where the system doesn't allow it). */
  windowSandbox?: () => boolean | undefined;
  logDir?: string;
  /** ARIA is a service: its own command (`aria`). There's no window there to click in, and signing in is done with that. */
  command?: string | undefined;
}

export function classifyCliSource(
  cliPath: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): "env" | "path" | "bundled" | "missing" {
  if (!cliPath) return "missing";
  if (env.COPILOT_CLI_PATH && path.normalize(cliPath).toLowerCase() === path.normalize(env.COPILOT_CLI_PATH).toLowerCase()) {
    return "env";
  }
  if (/app\.asar\.unpacked/i.test(cliPath) || /copilot-runtime(?:\.exe)?$/i.test(cliPath)) {
    return "bundled";
  }
  return "path";
}

function classifyRuntimeError(detail: string | undefined, command?: string): {
  summary: string;
  remediation: string;
  action: NonNullable<DoctorCheck["action"]>;
} {
  const text = (detail ?? "").trim();
  const signIn = command && `Run \`sudo ${command} sign-in\` on the server, then click Reconnect.`;
  if (/not logged in|sign[\s-]?in|auth|unauthorized|401|403|entitlement|subscription|login/i.test(text)) {
    return {
      summary: "Copilot CLI needs you to sign in with your GitHub Copilot account.",
      remediation: signIn || "Open a terminal and run `copilot` once to finish signing in, then click Reconnect.",
      action: "open_copilot_login",
    };
  }
  if (/no model is available/i.test(text)) {
    return {
      summary: "Connected to the Copilot runtime, but no enabled models were returned for your account.",
      remediation: "Verify your GitHub Copilot subscription and sign-in in the `copilot` CLI, then click Reconnect.",
      action: "open_copilot_login",
    };
  }
  return {
    summary: text ? `Copilot runtime connection failed: ${text}` : "ARIA couldn't connect to the Copilot runtime.",
    remediation: signIn || "Run `copilot` in a terminal to verify it starts and is signed in, then click Reconnect.",
    action: "open_copilot_login",
  };
}

/** What the doctor needs to know about access from other devices. */
export interface DevicesView {
  enabled: boolean;
  added: number;
  hasPin: boolean;
  /** Check's lines (Customize › General › Devices); none while it's off. */
  items: LanCheckItem[];
}

/** Where your keys are kept on Linux (`KeyStoreState`). Without the file's place: that has your name in it. */
export function keysCheck({ state }: KeyStoreState): DoctorCheck {
  const check = { id: "keys", title: "Your keys", category: "optional", action: "open_keys" } as const;
  const change = "Open Customize › General › Your keys.";
  switch (state) {
    case "keyring":
      return { ...check, status: "ok", summary: "Your desktop's keyring keeps the key to your saved keys and tokens." };
    case "file":
      return { ...check, status: "info", summary: "A file that only you can read keeps the key to your saved keys and tokens." };
    case "none":
      return { ...check, status: "warning", summary: "This desktop has no keyring, so ARIA keeps no keys or tokens, and other devices can't use it.", remediation: change };
    case "refused":
      return { ...check, status: "warning", summary: "Your keyring stayed locked, so ARIA can't reach its keys.", remediation: change };
    default:
      return { ...check, status: "warning", summary: "Your keyring is locked: ARIA can't reach its keys yet.", remediation: "Answer your desktop's question for its password." };
  }
}

/** Without addresses: `/doctor` in the chat can go on to Telegram. */
export function devicesCheck({ enabled, added, hasPin, items }: DevicesView): DoctorCheck {
  const check = { id: "devices", title: "Other devices", category: "optional", action: "open_devices" } as const;
  if (!enabled) return { ...check, status: "info", summary: "Using ARIA from a phone or another PC is off (optional)." };
  const wrong = items.filter((item) => !item.ok);
  if (wrong.length > 0) {
    return { ...check, status: "warning", summary: `Other devices may not reach this PC. ${wrong.map((item) => item.text).join(" ")}`, remediation: "Open Customize › General › Devices and click Check." };
  }
  const devices = added === 0 ? "On, with no device added yet." : `On, with ${plural(added, "device")} added.`;
  return { ...check, status: "ok", summary: `${devices}${hasPin ? "" : " Without a PIN, devices can't make sensitive changes."}` };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The Task tracker check with a tracker in use (D82): whether its config is the one the setting names, and how the
 * watcher's last read of your tasks went, so a config that reads nothing or leaves tasks out shows here too.
 */
export function trackerCheck(label: string, setupError: string | undefined, watcher: MyWorkTrackerState | undefined): DoctorCheck {
  const check = { id: "task_tracker", title: `Task tracker (${label})`, category: "optional", action: "open_integrations" } as const;
  const tryIt = "Open Customize › Integrations and click Try it under the task tracker to see what ARIA reads.";
  if (setupError) {
    return { ...check, status: "warning", summary: setupError, remediation: "Open Customize › Integrations to fix the config or pick another." };
  }
  if (!watcher) return { ...check, status: "info", summary: `${label} is in use; ARIA hasn't read your tasks yet.`, remediation: tryIt };
  if (watcher.status === "needs_auth") {
    return { ...check, status: "warning", summary: watcher.message ?? `${watcher.server ?? label} needs signing in.`, remediation: "Open Customize › Integrations and click Sign in next to the server." };
  }
  if (watcher.status === "off") {
    return {
      ...check,
      status: "warning",
      summary: `${label} is in use, but ARIA has no server of yours to read your tasks from, or its task list is set to Ask or Never.`,
      remediation: "Open Customize › Integrations: check the tracker's servers and that its task list is on Auto.",
    };
  }
  if (watcher.status === "error") {
    return { ...check, status: "warning", summary: `ARIA's last read of your tasks failed: ${watcher.message ?? "no reason given"}`, remediation: tryIt };
  }
  const read = watcher.read;
  if (!read) {
    return {
      ...check,
      status: "info",
      summary: watcher.status === "loading" ? `Reading your ${label} tasks now.` : `${label} is in use; ARIA hasn't read your tasks since it started.`,
      remediation: tryIt,
    };
  }
  const from = watcher.server ? ` from ${watcher.server}` : "";
  if (read.dropped > 0) {
    return {
      ...check,
      status: "warning",
      summary: `The last read${from} got ${plural(read.tasks, "task")} and left ${read.dropped} of ${plural(read.items, "item")} out.`,
      remediation: tryIt,
    };
  }
  if (read.missing.length > 0) {
    return {
      ...check,
      status: "warning",
      summary: `The last read${from} got ${plural(read.tasks, "task")}, but found nothing at ${read.missing.join(", ")} on any of them.`,
      remediation: tryIt,
    };
  }
  return { ...check, status: "ok", summary: `The last read${from} got ${plural(read.tasks, "task")}.` };
}

/**
 * Runs deterministic, zero-cost checks across Copilot CLI, the SDK runtime, environment variables,
 * git worktrees, the Windows sandbox, GitHub CLI, and MCP integrations.
 */
/**
 * Whether tasks can read github.com (docs/sandbox-access-plan.md, A5): GitHub's read tools from the latest check of your
 * setup, on a server that isn't turned off, whose rule for Tasks isn't Never. In the sandbox they're the only way a task
 * reads a pull request, a comment or a file there: gh isn't signed in and git can't fetch.
 */
export function taskGithubCheck(integrations: IntegrationsState): DoctorCheck {
  const check = { id: "task_github", title: "GitHub for tasks", category: "recommended", action: "open_integrations" } as const;
  const off = new Set(integrations.servers.filter((s) => s.status === "disabled").map((s) => s.name));
  const reads = integrations.tools.filter((t) => t.seen && t.github && t.cls === "read" && !off.has(t.server));
  const usable = reads.filter((t) => t.rules.tasks.effect !== "never");
  if (usable.length > 0) {
    const servers = [...new Set(usable.map((t) => t.server))].join(", ");
    return {
      ...check,
      status: "ok",
      summary: `Tasks read pull requests, comments, issues and files on GitHub with ${usable.length} tool${usable.length === 1 ? "" : "s"} of ${servers}, also in the sandbox.`,
    };
  }
  if (reads.length > 0) {
    return {
      ...check,
      status: "warning",
      summary: "GitHub's read tools are set to Never for Tasks, so tasks can't read pull requests, comments or files on github.com.",
      remediation: "Open Customize › Integrations and set GitHub's read tools to Auto or Ask for Tasks.",
    };
  }
  if (!integrations.runtimeUp && integrations.tools.length === 0) {
    return { ...check, status: "info", summary: "Not checked yet: ARIA lists the tools tasks get once the Copilot runtime runs." };
  }
  return {
    ...check,
    status: "warning",
    summary: "Tasks have no GitHub read tools, so they can't read pull requests, comments or files on github.com.",
    remediation: "Open Customize › Integrations and press Refresh: GitHub's MCP server comes with the Copilot runtime. If it's turned off there, turn it on.",
  };
}

export async function runDoctor(deps: DoctorDeps): Promise<DoctorReport> {
  const now = deps.now ? deps.now() : Date.now();
  const env = deps.env ?? process.env;
  const exists = deps.exists ?? existsSync;
  const platform = deps.platform ?? process.platform;
  const resourcesPath =
    deps.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const arch = deps.arch ?? process.arch;

  // The program that runs: the bundled runtime when the CLI found first speaks a protocol the SDK doesn't.
  const fallback = deps.runtimeFallback?.();
  const cliPath = fallback?.to ?? findCopilotCli(env, exists, platform, resourcesPath, arch);
  const cliSource = classifyCliSource(cliPath, env);
  const status = deps.status();
  const alive = await deps.runtimeAlive().catch(() => false);
  const models = deps.models();
  const conductor = deps.conductorSettings();
  const wt = deps.worktreeRoot();
  const projectsCount = deps.projectsCount();
  const sandbox = deps.sandbox();
  const github = deps.github();
  const integrations = deps.integrations();

  const checks: DoctorCheck[] = [];

  // 1. Copilot CLI binary
  if (fallback) {
    const { why, next } = describeRuntimeFallback(fallback);
    const skipped = classifyCliSource(fallback.from, env) === "env" ? "from COPILOT_CLI_PATH" : "found on PATH";
    checks.push({
      id: "copilot_cli",
      title: "Copilot CLI binary",
      category: "required",
      status: "warning",
      summary: `Using the Copilot runtime bundled with ARIA${fallback.version ? ` (${fallback.version})` : ""}: the Copilot CLI ${skipped} ${why}.`,
      detail: `${fallback.to} (instead of ${fallback.from})`,
      remediation: next,
    });
  } else if (cliPath) {
    const sourceLabel =
      cliSource === "env"
        ? "from COPILOT_CLI_PATH"
        : cliSource === "bundled"
          ? "bundled with ARIA"
          : "found on PATH";
    checks.push({
      id: "copilot_cli",
      title: "Copilot CLI binary",
      category: "required",
      status: "ok",
      summary: `Copilot executable ${sourceLabel}.`,
      detail: cliPath,
    });
  } else {
    checks.push({
      id: "copilot_cli",
      title: "Copilot CLI binary",
      category: "required",
      status: status.state === "ready" || alive ? "ok" : "error",
      summary:
        status.state === "ready" || alive
          ? "Using the embedded Copilot SDK runtime."
          : "Copilot CLI executable was not found on PATH or in the packaged runtime.",
      ...(status.state === "ready" || alive
        ? {}
        : {
            remediation:
              `Install GitHub Copilot CLI (${howToInstall("copilot", platform, exists)}), then click Reconnect.`,
            action: "open_copilot_login" as const,
          }),
    });
  }

  // 2. Copilot Runtime & Models
  if ((status.state === "ready" || status.state === "busy") && alive && models.length > 0) {
    const modelName = conductor.model ?? status.model ?? models[0]?.id ?? "default";
    const effort = conductor.reasoningEffort ?? status.reasoningEffort;
    checks.push({
      id: "copilot_runtime",
      title: "Copilot runtime & models",
      category: "required",
      status: "ok",
      summary: `Connected (${models.length} model${models.length === 1 ? "" : "s"} available · ARIA uses ${modelName}${effort ? ` · ${effort}` : ""}).`,
      action: "open_models",
    });
  } else if (status.state === "starting") {
    checks.push({
      id: "copilot_runtime",
      title: "Copilot runtime & models",
      category: "required",
      status: "warning",
      summary: `${status.detail ?? "Starting the Copilot runtime"}…`,
      remediation: "Wait a moment for startup to finish, or click Reconnect if it stays stuck.",
      action: "reconnect",
    });
  } else {
    const diag = classifyRuntimeError(status.detail, deps.command);
    checks.push({
      id: "copilot_runtime",
      title: "Copilot runtime & models",
      category: "required",
      status: "error",
      summary: diag.summary,
      ...(status.detail ? { detail: status.detail } : {}),
      remediation: diag.remediation,
      action: diag.action,
    });
  }

  // 3. Environment hygiene
  const strippedPresent = Object.keys(env).filter((k) => {
    const upper = k.toUpperCase();
    return (
      (STRIPPED_ENV_KEYS.includes(upper) || upper.startsWith("COPILOT_")) &&
      upper !== "COPILOT_CLI_PATH" &&
      Boolean(env[k]?.trim())
    );
  });
  if (strippedPresent.length > 0) {
    checks.push({
      id: "environment",
      title: "Environment variables",
      category: "optional",
      status: "info",
      summary: `Ignored ${strippedPresent.join(", ")} from the launch environment so ARIA uses your personal CLI sign-in.`,
    });
  } else {
    checks.push({
      id: "environment",
      title: "Environment variables",
      category: "optional",
      status: "ok",
      summary: "No conflicting token variables in the environment.",
    });
  }

  // 4. Git worktree root & Projects
  if (wt.error || !wt.path) {
    checks.push({
      id: "git_worktree",
      title: "Projects & git worktree folder",
      category: "required",
      status: "error",
      summary: "ARIA couldn't create the folder for task worktrees.",
      ...(wt.error ? { detail: wt.error } : {}),
      remediation: platform === "win32" ? "Ensure C:\\wt or your user home directory is writable." : deps.command ? "Ensure ARIA's user can write in its folder on the server." : "Ensure ~/.aria-wt, or the folder it would be in, is writable.",
    });
  } else if (projectsCount === 0) {
    checks.push({
      id: "git_worktree",
      title: "Projects & git worktree folder",
      category: "required",
      status: "warning",
      summary: `Worktree root ready (${wt.path}), but no git repositories are registered yet.`,
      remediation: "Add a local repository folder or clone one from the + button next to PROJECTS in the sidebar.",
    });
  } else {
    checks.push({
      id: "git_worktree",
      title: "Projects & git worktree folder",
      category: "required",
      status: "ok",
      summary: `${projectsCount} project${projectsCount === 1 ? "" : "s"} registered · worktrees in ${wt.path}.`,
    });
  }

  // 5. Sandbox
  if (sandbox.supported && sandbox.enabled) {
    checks.push({
      id: "sandbox",
      title: "Task sandbox",
      category: "recommended",
      status: "ok",
      summary: "Enabled — background tasks can only modify their own worktree and reach allowed package hosts.",
      action: "open_permissions",
    });
  } else if (sandbox.supported && !sandbox.enabled) {
    checks.push({
      id: "sandbox",
      title: "Task sandbox",
      category: "recommended",
      status: "warning",
      summary: "Supported by this PC, but currently turned off.",
      remediation: "Turn on 'Run tasks in the sandbox' in Customize › Permissions for stronger isolation.",
      action: "open_permissions",
    });
  } else if (sandbox.required && sandbox.enabled) {
    checks.push({
      id: "sandbox",
      title: "Task sandbox",
      category: "required",
      status: "error",
      summary: `Tasks don't start: on a server they only run in the sandbox, which doesn't work here${sandbox.reason ? ` (${sandbox.reason})` : ""}.`,
      ...(sandbox.fix ? { remediation: sandbox.fix } : {}),
      action: "open_permissions",
    });
  } else {
    checks.push({
      id: "sandbox",
      title: "Task sandbox",
      category: "recommended",
      status: sandbox.fix ? "warning" : "info",
      summary: `Host sandbox unavailable${sandbox.reason ? ` (${sandbox.reason})` : ""}; tasks use ARIA's safe-list command policy.`,
      ...(sandbox.fix ? { remediation: sandbox.fix } : {}),
      action: "open_permissions",
    });
  }

  // 5b. Names in the sandbox: a task that has the internet and finds nothing there
  const names = sandbox.supported && sandbox.enabled ? deps.sandboxNames?.() : undefined;
  if (names) {
    checks.push({
      id: "sandbox_names",
      title: "Names in the sandbox",
      category: "recommended",
      status: "warning",
      summary: `Tasks have the internet in the sandbox but can't look up an address there, so npm install and other downloads fail: ${names.reason}.`,
      remediation: names.fix,
    });
  }

  // 6. GitHub CLI (gh)
  const ghCandidates = findGh(env, exists, platform);
  if (github.status === "ok") {
    checks.push({
      id: "github_cli",
      title: "GitHub CLI (gh)",
      category: "recommended",
      status: "ok",
      summary: `Signed in${github.login ? ` as @${github.login}` : ""} · My Work, PR creation, and CI watches are active.`,
    });
  } else if (github.status === "off") {
    checks.push({
      id: "github_cli",
      title: "GitHub CLI (gh)",
      category: "recommended",
      status: ghCandidates.length > 0 ? "info" : "warning",
      summary:
        ghCandidates.length > 0
          ? `GitHub CLI found (${ghCandidates[0]}), not active in this mode.`
          : "GitHub CLI (gh) not found on PATH.",
      ...(ghCandidates.length === 0
        ? {
            remediation: `Install GitHub CLI (${howToInstall("gh", platform, exists)}) and run \`gh auth login\`.`,
            action: "open_gh_login" as const,
          }
        : {}),
    });
  } else if (github.status === "no_cli") {
    checks.push({
      id: "github_cli",
      title: "GitHub CLI (gh)",
      category: "recommended",
      status: "warning",
      summary: "GitHub CLI (gh) was not found on PATH or in its usual install folders.",
      remediation: `Install GitHub CLI (${howToInstall("gh", platform, exists)}) and run \`gh auth login\` to unlock My Work and PR/CI watches.`,
      action: "open_gh_login",
    });
  } else {
    checks.push({
      id: "github_cli",
      title: "GitHub CLI (gh)",
      category: "recommended",
      status: "warning",
      summary: github.message ?? `GitHub CLI status: ${github.status}.`,
      remediation: "Run `gh auth login` in a terminal, then click Try again.",
      action: "open_gh_login",
    });
  }

  // 6b. GitHub for tasks: their reads of github.com go through GitHub's MCP tools, since gh isn't signed in in the sandbox
  checks.push(taskGithubCheck(integrations));

  // 7. MCP Integrations (the task tracker & Work IQ); with no tracker, Work IQ's, and a line that the tracker is optional
  const noTracker = isNoTracker(deps.tracker());
  const integrationsTitle = noTracker ? "MCP integrations (Work IQ)" : `MCP integrations (${deps.tracker().label} & Work IQ)`;
  const seenServers = integrations.servers.filter((s) => s.seen && s.status !== "disabled");
  const needsAuthServers = seenServers.filter((s) => s.status === "needs-auth");
  const connectedServers = seenServers.filter((s) => s.status === "connected");
  if (needsAuthServers.length > 0) {
    const names = needsAuthServers.map((s) => s.displayName ?? s.name).join(", ");
    checks.push({
      id: "mcp_integrations",
      title: integrationsTitle,
      category: "recommended",
      status: "warning",
      summary: `${needsAuthServers.length} server${needsAuthServers.length === 1 ? " needs" : "s need"} sign-in: ${names}.`,
      remediation: "Open Customize › Integrations and click Sign in next to each server.",
      action: "open_integrations",
    });
  } else if (seenServers.length === 0) {
    checks.push({
      id: "mcp_integrations",
      title: integrationsTitle,
      category: "recommended",
      status: "info",
      summary: "No MCP servers loaded yet.",
      remediation: noTracker
        ? "Open Customize › Integrations to import servers from Copilot CLI (Work IQ Mail/Calendar/Teams, or your task tracker's server)."
        : `Open Customize › Integrations to import servers from Copilot CLI (${deps.tracker().info.serverHint ?? deps.tracker().label}, Work IQ Mail/Calendar/Teams).`,
      action: "open_integrations",
    });
  } else {
    checks.push({
      id: "mcp_integrations",
      title: integrationsTitle,
      category: "recommended",
      status: "ok",
      summary: `${connectedServers.length} of ${seenServers.length} MCP server${seenServers.length === 1 ? "" : "s"} connected (${integrations.tools.filter((t) => t.seen).length} tools).`,
      action: "open_integrations",
    });
  }

  if (noTracker) {
    checks.push({
      id: "task_tracker",
      title: "Task tracker",
      category: "optional",
      status: "info",
      summary: "No task tracker (optional).",
      remediation: "Pick one in Customize › Integrations to read your tasks and register time.",
      action: "open_integrations",
    });
  } else {
    checks.push(trackerCheck(deps.tracker().label, integrations.tracker?.error, deps.trackerRead?.()));
  }

  if (deps.devices) {
    const view = await deps.devices().catch(() => undefined);
    if (view) checks.push(devicesCheck(view));
  }

  // 10. Where your keys are kept: only Linux has more than one answer
  const keys = deps.keys?.();
  if (keys && keys.state !== "asking") checks.push(keysCheck(keys));

  if (deps.windowSandbox?.() === false) {
    checks.push({
      id: "window_sandbox",
      title: "The window's sandbox",
      category: "recommended",
      status: "warning",
      summary: "ARIA's window runs without Chromium's sandbox, because this system doesn't let an AppImage make one. Your tasks' sandbox is another one, above.",
      remediation: "Install ARIA's .deb or .rpm instead: it brings what the system asks for.",
    });
  }

  const hasError = checks.some((c) => c.status === "error");
  const hasWarning = checks.some((c) => c.status === "warning");

  return {
    checkedAt: now,
    overallStatus: hasError ? "error" : hasWarning ? "warning" : "ok",
    ...(cliPath ? { cliPath } : {}),
    cliSource,
    ...(wt.path ? { worktreeRoot: wt.path } : {}),
    ...(deps.logDir ? { logDir: deps.logDir } : {}),
    checks: deps.command ? checks.map((check) => onServer(check, deps.command!)) : checks,
  };
}

/** What only a click at a PC does, a server's terminal does. */
function onServer({ action, ...check }: DoctorCheck, command: string): DoctorCheck {
  const remediation = check.id === "devices" && check.status === "warning" ? `Run \`sudo ${command} devices on\` on the server: it says what's in the way.` : check.remediation;
  return {
    ...check,
    summary: forHost(command, check.summary),
    ...(remediation ? { remediation: forHost(command, remediation) } : {}),
    ...(action && action !== "open_copilot_login" && action !== "open_gh_login" ? { action } : {}),
  };
}

export function formatDoctorMarkdown(report: DoctorReport): string {
  const icon = (status: DoctorCheck["status"]) =>
    status === "ok" ? "✓" : status === "warning" ? "⚠" : status === "error" ? "✗" : "ℹ";
  const headline =
    report.overallStatus === "ok"
      ? "**System & Copilot CLI Doctor: All required checks passed**"
      : report.overallStatus === "warning"
        ? "**System & Copilot CLI Doctor: Ready with recommendations**"
        : "**System & Copilot CLI Doctor: Action required**";

  const lines = [headline, ""];
  for (const check of report.checks) {
    lines.push(`- ${icon(check.status)} **${check.title}**: ${check.summary}`);
    if (check.detail) lines.push(`  - Detail: \`${check.detail}\``);
    if (check.remediation) lines.push(`  - Fix: ${check.remediation}`);
  }
  return lines.join("\n");
}
