/**
 * Electron main process: window, tray, toasts and IPC. ARIA itself runs in here too, put together by packages/host (PLAN.md §4.1);
 * the window is only a view onto it. ARIA keeps running in the tray when the window is closed.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, Notification, powerMonitor, powerSaveBlocker, safeStorage, session, shell, Tray, type MenuItemConstructorOptions } from "electron";
import { encodeMonoWav, ghAccounts, ghToken, ghTokenForUser, isInstallable, linuxFirewall, loginEnvironment, ManualClock, type EngineOptions, type FetchLike, windowsFirewall } from "@aria/core";
import { createHost, dropDevSwitches, githubOptions, IDLE_AWAY_SECONDS, isTestRun, ownRepo, type IdleState, type PresenceController, type WindowState } from "@aria/host";
import { ACTION_NAMES, CHANNELS, type AttentionSettings, type AvailableUpdateInfo, type EngineEvent, type Task } from "@aria/protocol";
import { fakeRuntime } from "./fake-runtime.ts";
import { fakeUpdateFetch } from "./fake-update.ts";
import { chromiumFetch } from "./github-fetch.ts";
import { allowsPermission } from "./hardening.ts";
import { appIdentity, userDataDir } from "./identity.ts";
import { IMAGE_FILES } from "./image-files.ts";
import { createImages } from "./images.ts";
import { linuxDesktop, QUICK_PROMPT_SWITCH, type LinuxDesktop } from "./linux/index.ts";
import { runAsAdministrator, runProgram } from "./linux/programs.ts";
import { pcShell } from "./pc-shell.ts";
import { runElevated, runPowerShell } from "./powershell.ts";
import { ShellSync } from "./shell-sync.ts";
import { ToastShower, type ToastEvent } from "./toasts.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

// First: nothing below may read a development switch in a packaged build.
dropDevSwitches(app.isPackaged, process.env);

// The version says which app this is (D94): a pre-release is ARIA Preview, with a name, an id and a data folder of its own,
// next to ARIA. A development build can play another version (ARIA_APP_VERSION).
const appVersion = (!app.isPackaged && process.env.ARIA_APP_VERSION?.trim()) || app.getVersion();
const identity = appIdentity(appVersion);

// The data folder is pinned on every start (`<appData>\<product name>`), not left to Electron's own choice of a name. Tests and dev
// runs can isolate everything ARIA stores: ARIA_DATA_DIR, or ARIA_APPDATA_DIR for the folder it goes under (identity.ts).
app.setName(identity.productName);
app.setPath("userData", userDataDir(app.getPath("appData"), identity.productName, process.env));
app.setAppUserModelId(identity.appId);

const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();

// Test switches work only in a development build: a stray value in a packaged one changes nothing.
const devBuild = !app.isPackaged;
// ARIA_FAKE_RUNTIME: a scripted runtime for UI tests and demos (no model calls); never set in normal use.
const fakeScenario = devBuild ? process.env.ARIA_FAKE_RUNTIME : undefined;
// ARIA_FAKE_UPDATE=<version>[,<version>…][:bad-checksum]: made-up releases for UI tests and demos (fake-update.ts); a
// pre-release version (99.1.0-beta.1) is a pre-release, which only ARIA Preview offers (D94; ARIA_APP_VERSION plays one).
const fakeUpdate = devBuild ? process.env.ARIA_FAKE_UPDATE?.trim() : undefined;

/**
 * ARIA_E2E_HOOKS=1 (the UI tests): toasts are recorded instead of shown, the attention engine's clock moves only when
 * a test advances it, and a test can set what the window and the system report about you. Reached through
 * Playwright's `app.evaluate` as `globalThis.__ariaE2E`.
 */
interface E2EHooks {
  clock: ManualClock;
  toasts: Array<Extract<EngineEvent, { type: "toast" }>>;
  spoken: Array<Extract<EngineEvent, { type: "speak" }>>;
  /** Sign-in pages ARIA would have opened in the browser (none is opened under the hooks). */
  opened: string[];
  /** Pages the window asked to open (a card's Open on GitHub): recorded, never opened under the hooks. */
  external: string[];
  /** The task tracker config file Import config… picks, instead of a file dialog (none set: the import is canceled). */
  trackerImportFile?: string;
  /** What the question "replace the config that is there?" is answered, instead of a message box (default: yes). */
  trackerReplace?: boolean;
  /** From link…'s answers by URL, instead of the network (a URL not here answers 404). */
  trackerLinks: Record<string, { status?: number; body?: string; contentType?: string; location?: string }>;
  /** The fetch ARIA's GitHub code goes through (Chromium's), for the spec's canary. */
  githubFetch: FetchLike;
  /** What the GitHub session's proxy is for a URL ("DIRECT" under the hooks). */
  githubProxy(url: string): Promise<string>;
  /** Which GitHub this run reads: "test" (a test's server) or "none"; never "github.com" under the hooks. */
  githubKind: "github.com" | "test" | "none";
  window?: WindowState;
  idle?: IdleState;
  presence: PresenceController;
  startAtLogin?: boolean;
  startMinimized?: boolean;
  loginItemArgs?: string[];
  launchedAtStartup?: boolean;
  quickPromptHotkeyRegistered?: boolean;
  /** Linux: whether the desktop shows a tray (true unless a test says otherwise), and what closing the window without one is answered. */
  trayShown?: boolean;
  closeAnswer?: "keep" | "quit" | "cancel";
  fakeTranscript?: string;
  runtime?: unknown;
  /** The installer Update now would have started (ARIA_FAKE_UPDATE): never started under the hooks. */
  updateInstaller?: string;
  /** The tray menu's items as they are now, and a click on one (by its id). */
  trayItems(): Array<{ id?: string; label?: string; enabled: boolean }>;
  clickTrayItem(id: string): void;
  clickToast(id: string): void;
  openQuickPrompt(): void;
}
const launchedAtStartup = process.argv.includes("--startup") || process.argv.includes("--hidden");
const launchedHidden = process.argv.includes("--hidden");
// Every launch starts with you there and active, whatever the machine running the test does (idle, locked), unless launched with --hidden.
const hooks: E2EHooks | undefined =
  devBuild && process.env.ARIA_E2E_HOOKS === "1"
    ? ({
        clock: new ManualClock(),
        toasts: [],
        spoken: [],
        opened: [],
        external: [],
        trackerLinks: {},
        window: { exists: true, visible: !launchedHidden, minimized: false, focused: !launchedHidden },
        idle: { state: "active", seconds: 0 },
        launchedAtStartup,
      } as unknown as E2EHooks)
    : undefined;
if (hooks) (globalThis as { __ariaE2E?: E2EHooks }).__ariaE2E = hooks;
// Under the hooks no host name resolves in Chromium's network stack (a test's servers are on 127.0.0.1), and no proxy
// is used (a proxy on this PC would resolve the names itself): nothing a spec does can reach a real host, GitHub's
// included.
if (hooks) {
  app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
  app.commandLine.appendSwitch("no-proxy-server");
}

/**
 * GitHub's requests go through Chromium's network stack (Windows' proxy settings and certificate store, as in the
 * browser), in a session of their own that keeps nothing on disk and shares no cookies (github-fetch.ts: no cache,
 * no credentials, redirects handed back to core's guard). The session is made at the first request (the app is ready);
 * under the hooks it's set to connect directly, without a proxy, before that request goes.
 */
let githubSession: Promise<Electron.Session> | undefined;
const githubSessionOf = () =>
  (githubSession ??= (async () => {
    const made = session.fromPartition("aria-github");
    if (hooks) await made.setProxy({ mode: "direct" });
    return made;
  })());
const githubFetch: FetchLike = chromiumFetch(githubSessionOf);

/**
 * From link… (D84) reads a tracker config's file through Chromium's network stack too (Windows' proxy settings and
 * certificate store), in a session of its own that keeps nothing on disk and shares no cookies; core checks each
 * redirect. Under the hooks, the spec's answers instead.
 */
let linkSession: Promise<Electron.Session> | undefined;
const trackerLinkFetch: FetchLike = hooks
  ? async (url) => {
      const answer = hooks.trackerLinks[url];
      if (!answer) return new Response("Not found", { status: 404 });
      const headers = new Headers();
      if (answer.contentType) headers.set("content-type", answer.contentType);
      if (answer.location) headers.set("location", answer.location);
      return new Response(answer.body ?? null, { status: answer.status ?? 200, headers });
    }
  : chromiumFetch(() => (linkSession ??= Promise.resolve(session.fromPartition("aria-tracker-links"))));
if (hooks) {
  hooks.githubFetch = githubFetch;
  hooks.githubProxy = async (url) => (await githubSessionOf()).resolveProxy(url);
}

// github.com with GitHub CLI's token; in a test run (the scripted runtime, the hooks, or ARIA_TEST_RUN: the
// real-runtime specs) only a test's server, or none (github-options.ts).
const testRun = isTestRun({ packaged: app.isPackaged, env: process.env });
const github = githubOptions({
  testRun,
  testServer: devBuild ? process.env.ARIA_FAKE_GITHUB : undefined,
  testPushRoot: devBuild ? process.env.ARIA_FAKE_PUSH_ROOT : undefined,
  testLogHost: devBuild ? process.env.ARIA_FAKE_LOG_HOST : undefined,
  ghToken: () => ghToken(),
  ghAccounts: () => ghAccounts(),
  ghTokenForUser: () => ghTokenForUser(),
  fetch: githubFetch,
});
if (hooks) hooks.githubKind = github?.kind ?? "none";

/** Said in the window's title and the log, so test switches left in a shell don't go unnoticed. */
const testModes = [fakeScenario ? "fake runtime" : "", hooks ? "test hooks" : "", testRun && !fakeScenario && !hooks ? "test run" : ""].filter(Boolean);
const windowTitle = testModes.length ? `${identity.productName} (${testModes.join(", ")})` : identity.productName;
if (testModes.length) console.warn(`ARIA is running with ${testModes.join(" and ")} (ARIA_FAKE_RUNTIME, ARIA_E2E_HOOKS, ARIA_TEST_RUN): not for normal use.`);

/** What a Linux desktop does its own way: its keyring, its tray, whether you're there, and starting with you. */
const linux: LinuxDesktop | undefined =
  process.platform === "linux"
    ? linuxDesktop({
        identity,
        dataDir: app.getPath("userData"),
        testRun,
        keysChanged(keys) {
          engine.setPc({ keys });
          if ((keys.state !== "keyring" && keys.state !== "file") || !engine.isOpen()) return;
          engine.keysReadable();
          // Its certificate is one of the things that wait for the key.
          void host.lan.set({});
        },
        idleKnown: (idle) => engine.setPc({ idle }),
        warn: (message) => (engine.logger("shell") ?? console).warn(message),
      })
    : undefined;
/**
 * Update now (D80): the installer to start once ARIA has stopped (before-quit, below). Set when the engine has
 * downloaded and checked it.
 */
let installerOnQuit: string | undefined;

/**
 * Silently, into the folder ARIA is installed in (the installer finds it in the registry: a per-user install, no UAC
 * prompt), and ARIA starts again when it's done. %APPDATA%\ARIA isn't touched.
 */
function startInstaller(file: string): void {
  try {
    const child = spawn(file, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore" });
    child.on("error", (error) => console.error(`ARIA couldn't start the update's installer: ${error.message}`));
    child.unref();
  } catch (error) {
    console.error(`ARIA couldn't start the update's installer: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * The check for updates and Update now: GitHub's real release in a normal run, and Update now only in an installed
 * build (a development one has no installed ARIA to update). No check at all in a test run, unless it asks for the
 * made-up release (ARIA_FAKE_UPDATE), whose installer is only recorded.
 */
function updateOptions(): Pick<EngineOptions, "updateCheckFetch" | "updateInstaller" | "updatePackage" | "updateFailed"> {
  if (fakeUpdate) {
    const [list = "99.0.0", mode] = fakeUpdate.split(":");
    const versions = list.split(",").map((v) => v.trim()).filter(Boolean);
    const fetch = fakeUpdateFetch(versions.length > 0 ? versions : ["99.0.0"], mode);
    return {
      updateCheckFetch: fetch,
      updateInstaller: {
        fetch,
        dir: path.join(app.getPath("userData"), "update-downloads"),
        launch: (file) => {
          if (hooks) hooks.updateInstaller = file;
          console.log(`ARIA_FAKE_UPDATE: Update now would start ${file}`);
        },
      },
    };
  }
  if (testRun) return {};
  if (linux) {
    return {
      updateCheckFetch: githubFetch,
      updatePackage: linux.package ?? null,
      ...(linux.installer ? { updateInstaller: { ...linux.installer, fetch: githubFetch } } : {}),
      ...(linux.updateFailed ? { updateFailed: linux.updateFailed } : {}),
    };
  }
  if (!app.isPackaged) return { updateCheckFetch: githubFetch };
  return {
    updateCheckFetch: githubFetch,
    updateInstaller: {
      fetch: githubFetch,
      dir: path.join(app.getPath("temp"), identity.downloadFolder),
      launch: (file) => {
        installerOnQuit = file;
        app.quit();
      },
    },
  };
}

const updateOpts = updateOptions();
/** Update now installs in the app (an installed build, or the made-up release): the tray offers it too. */
const canInstallUpdates = updateOpts.updateInstaller !== undefined;

/** The blocker that keeps the PC awake for your other devices, while there is one. */
let awake: number | undefined;

const host = createHost({
  kind: "desktop",
  appVersion,
  edition: identity.edition,
  productName: identity.productName,
  dataDir: app.getPath("userData"),
  // Windows itself, or on Linux a key of ARIA's own that the keyring keeps.
  cipher: linux?.keys.cipher ?? safeStorage,
  github,
  scripted: fakeScenario ? fakeRuntime(fakeScenario) : undefined,
  shell: (engine) => pcShell({ engine, window: () => win!, openExternal, openSignInPage, keys: linux?.keys, hooks }),
  onEvent: onEngineEvent,
  screen: { window: windowNow, idle: idleNow },
  lan: {
    webRoot: path.join(here, "../renderer"),
    // A test's server is on loopback at a free port, and this PC may reach it.
    port: hooks ? 0 : identity.lanPort,
    ...(hooks ? { addresses: () => [{ address: "127.0.0.1", adapter: "Wi-Fi" }], allowOwnAddress: true } : {}),
    keepAwake(on) {
      if (awake !== undefined) powerSaveBlocker.stop(awake);
      // The screen may still go off.
      awake = on ? powerSaveBlocker.start("prevent-app-suspension") : undefined;
    },
    ...(process.platform === "win32" && !hooks ? { firewall: () => windowsFirewall({ program: process.execPath, run: (script) => runPowerShell(script), runElevated }) } : {}),
    ...(linux && !hooks ? { firewall: (allowed) => linuxFirewall({ run: runProgram, runElevated: runAsAdministrator, allowed }) } : {}),
  },
  engine: {
    ...updateOpts,
    trackerLinkFetch,
    excludePaths: ownRepo(app.getAppPath()),
    ...(hooks ? { attentionClock: hooks.clock } : {}),
    ...(devBuild && process.env.ARIA_FAKE_PUSHOVER_URL ? { pushoverEndpoint: process.env.ARIA_FAKE_PUSHOVER_URL } : {}),
    ...(devBuild && process.env.ARIA_FAKE_TELEGRAM_URL ? { telegramApiBaseUrl: process.env.ARIA_FAKE_TELEGRAM_URL } : {}),
    ...(fakeScenario
      ? {
          // The scripted runtime's spec moves the clock itself: no jitter, so intervals are exact.
          watchJitter: 0,
          // ARIA_FAKE_TRACKER=<config id>: with the scripted runtime only, stands in for a missing tracker setting.
          ...(process.env.ARIA_FAKE_TRACKER ? { trackerConfig: process.env.ARIA_FAKE_TRACKER } : {}),
          voiceTranscriber: async () => hooks?.fakeTranscript ?? "Check the status of Moonrise",
          voiceSynthesizer: async () => ({
            audioBase64: encodeMonoWav(new Int16Array(1600), 16_000).toString("base64"),
            mimeType: "audio/wav",
          }),
        }
      : {}),
  },
  env: process.env,
  now: () => (hooks ? hooks.clock.now() : Date.now()),
  warn: (message) => console.warn(message),
});
const { engine, presence, actions } = host;
// The UI tests reach the scripted runtime itself, not the routing in front of it.
if (hooks) hooks.runtime = host.copilot;

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
/** The window icon, the tray icon and the taskbar dot (images.ts). */
const images = createImages(IMAGE_FILES);
/** Set once you really quit (tray menu, or the OS), so closing the window doesn't just hide it. */
let quitting = false;

function openExternal(raw: string): void {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    // A spec never starts a browser (at github.com or anywhere): the page is recorded.
    if (hooks) hooks.external.push(url.toString());
    else void shell.openExternal(url.toString());
  } catch {
    // Not an address: there's nothing to open.
  }
}

/**
 * A sign-in page from Customize › Integrations (the engine checked it: https, no user name in it). It goes to the
 * browser and nowhere else: not to the window, not to the log. Under the test hooks it's only recorded.
 */
function openSignInPage(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return;
  }
  if (url.protocol !== "https:" || url.username || url.password) return;
  if (hooks) hooks.opened.push(url.toString());
  else void shell.openExternal(url.toString());
}

function showWindow(): void {
  if (!win) {
    createWindow({ showOnReady: true });
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (hooks?.window && !hooks.window.visible) {
    hooks.window = { ...hooks.window, visible: true, minimized: false, focused: true };
    presence.recompute();
  }
}

function send(event: EngineEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.event, event);
}

/** Global hotkey (`Ctrl+Alt+Space`, Phase 6C, PLAN.md §4.1, §5.5): brings the window up and opens the Quick prompt bar. In-window shortcut remains `Ctrl+Space`. */
function openQuickPrompt(): void {
  showWindowWith({ type: "quick_prompt" });
}

/** Brings the window up and sends it an event once its page has loaded. */
function showWindowWith(event: EngineEvent): void {
  showWindow();
  if (!win || win.isDestroyed()) return;
  if (win.webContents.isLoading()) {
    win.webContents.once("did-finish-load", () => send(event));
  } else {
    send(event);
  }
}

const QUICK_PROMPT_ACCELERATOR = "CommandOrControl+Alt+Space";
const shellSync = new ShellSync({
  setLoginItem(openAtLogin, args) {
    if (linux) linux.setLoginItem(openAtLogin, args);
    else if (app.isPackaged) app.setLoginItemSettings({ openAtLogin, path: process.execPath, args: [...args] });
  },
  registerHotkey() {
    const held = globalShortcut.register(QUICK_PROMPT_ACCELERATOR, openQuickPrompt);
    if (linux) engine.setPc({ hotkey: held });
    return held;
  },
  unregisterHotkey: () => globalShortcut.unregister(QUICK_PROMPT_ACCELERATOR),
  now: () => Date.now(),
  warn(message) {
    // This can come before the engine has its log.
    const log = engine.logger("shell");
    if (log) log.warn(message);
    else console.warn(message);
  },
});

function syncDesktopShellSettings(settings: AttentionSettings): void {
  const startAtLogin = settings.startAtLogin === true;
  const startMinimized = settings.startMinimized !== false;
  const loginItemArgs = startAtLogin ? (startMinimized ? ["--startup", "--hidden"] : ["--startup"]) : [];
  const hotkeyEnabled = settings.quickPromptHotkey !== false;
  if (hooks) {
    hooks.startAtLogin = startAtLogin;
    hooks.startMinimized = startMinimized;
    hooks.loginItemArgs = loginItemArgs;
    hooks.launchedAtStartup = launchedAtStartup;
    hooks.quickPromptHotkeyRegistered = hotkeyEnabled;
  }
  // Until the database is open these are only the defaults: applied, they'd take ARIA out of start at login on every launch.
  if (!engine.isOpen()) return;
  shellSync.apply({ startAtLogin, loginItemArgs, hotkey: hotkeyEnabled && !testRun && app.isReady() });
}

function createWindow(options: { showOnReady?: boolean } = {}): void {
  const showOnReady = options.showOnReady ?? !launchedHidden;
  const windowIcon = images.appIcon();
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 480,
    title: windowTitle,
    ...(windowIcon ? { icon: windowIcon } : {}),
    backgroundColor: "#0d1117",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
      additionalArguments: fakeScenario || hooks ? ["--aria-fake-mic"] : [],
    },
  });
  if (showOnReady) {
    win.once("ready-to-show", () => win?.show());
  }
  // The page's own <title> ("ARIA") would replace the app's name (ARIA Preview, D94) and the test switches that are on.
  if (windowTitle !== "ARIA") win.on("page-title-updated", (event) => event.preventDefault());
  // Closing the window keeps ARIA running in the tray; Quit in the tray menu really quits.
  win.on("close", (event) => {
    if (quitting || !tray) return;
    event.preventDefault();
    if (linux) void closeOnLinux(linux);
    else win?.hide();
  });
  win.on("closed", () => {
    win = null;
  });
  presence.attachWindow(win);
  // Links from chat open in the browser; the window itself never navigates away or opens popups.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url !== win?.webContents.getURL()) {
      event.preventDefault();
      openExternal(url);
    }
  });
  if (devBuild && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(here, "../renderer/index.html"));
  updateAttention();
}

let trayWasShown: boolean | undefined;
/** Whether the desktop shows ARIA's icon now, told to Customize too. */
async function trayHere(desktop: LinuxDesktop): Promise<boolean> {
  const shown = hooks ? hooks.trayShown !== false : await desktop.trayShown();
  if (shown !== trayWasShown) engine.setPc({ tray: shown });
  trayWasShown = shown;
  return shown;
}

let closing = false;
/** Closing the window on Linux: into the tray, or, on a desktop that shows none, what you chose. It asks once. */
async function closeOnLinux(desktop: LinuxDesktop): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    let answer = (await trayHere(desktop)) ? "keep" : engine.attentionSettings().closeWithoutTray;
    if (!answer) {
      const name = identity.productName;
      const said = hooks
        ? (hooks.closeAnswer ?? "cancel")
        : (["keep", "quit", "cancel"] as const)[
            (
              await dialog.showMessageBox(win!, {
                type: "question",
                title: name,
                message: `Keep ${name} running?`,
                detail: `This desktop shows no tray icons. ${name} can go on with its tasks without a window: start it again to get the window back. You can change your answer in Customize › General.`,
                buttons: ["Keep running", `Quit ${name}`, "Cancel"],
                defaultId: 0,
                cancelId: 2,
              })
            ).response
          ];
      if (said === undefined || said === "cancel") return;
      answer = said;
      // Closed before ARIA opened its database, the answer counts this once.
      if (engine.isOpen()) engine.setAttention({ closeWithoutTray: said });
    }
    if (answer === "keep") {
      win?.hide();
      return;
    }
    quitting = true;
    app.quit();
  } finally {
    closing = false;
  }
}

// ── tray, taskbar dot and toasts ────────────────────────────────────────────────────────────────────────────────

/** What needs you: a question, a permission request or a plan waiting for you, a budget pause, or an interrupted task. */
const tasks = new Map<string, Task>();
const NEEDS_YOU = new Set<Task["state"]>(["waiting_input", "waiting_permission", "waiting_plan", "waiting_budget", "interrupted"]);
const needsYou = (task: Task) => NEEDS_YOU.has(task.state);
let shownCount = -1;

let shownFocusMode: boolean | undefined;
let shownStartAtLogin: boolean | undefined;
let shownUpdateItem: string | undefined;
/** The update the engine found, and where Update now stands (D80): the tray's update item. */
let availableUpdate: AvailableUpdateInfo | null = null;
let updateStatus: Extract<EngineEvent, { type: "update_status" }>["updateStatus"] = { phase: "idle" };
/** The tray menu as it was last built (the test hooks read it). */
let trayTemplate: MenuItemConstructorOptions[] = [];

function updateAttention(): void {
  const count = [...tasks.values()].filter(needsYou).length;
  const att = engine.attentionSettings();
  const focusMode = att.focusMode;
  const startAtLogin = att.startAtLogin === true;
  syncDesktopShellSettings(att);
  const updateItem = trayUpdateItem();
  const updateKey = updateItem ? `${updateItem.label ?? ""}|${updateItem.enabled !== false}` : "";
  if (count === shownCount && focusMode === shownFocusMode && startAtLogin === shownStartAtLogin && updateKey === shownUpdateItem && win) return;
  shownCount = count;
  const name = identity.productName;
  const label = `${count === 0 ? name : `${name} · ${count} need${count === 1 ? "s" : ""} you`}${focusMode ? " · focus mode" : ""}`;
  tray?.setImage(images.trayIcon(count > 0));
  tray?.setToolTip(label);
  if (tray && (focusMode !== shownFocusMode || startAtLogin !== shownStartAtLogin || updateKey !== shownUpdateItem)) {
    tray.setContextMenu(trayMenu(focusMode, startAtLogin, updateItem));
  }
  shownFocusMode = focusMode;
  shownStartAtLogin = startAtLogin;
  shownUpdateItem = updateKey;
  if (linux) app.setBadgeCount(count);
  else if (win && !win.isDestroyed()) win.setOverlayIcon(count > 0 ? images.overlayDot() : null, count > 0 ? label : "");
}

/**
 * The tray's update item (D80), while an update is available: Update to v… brings the window up with the update
 * bar's question (Later on the bar doesn't hide it). A build that can't install itself offers the download instead.
 */
function trayUpdateItem(): MenuItemConstructorOptions | undefined {
  const update = availableUpdate;
  if (!update) return undefined;
  const v = update.version;
  const name = identity.productName;
  const status = updateStatus.phase !== "idle" && updateStatus.version === v ? updateStatus.phase : "idle";
  if (status === "downloading") return { id: "update", label: `Downloading ${name} v${v}…`, enabled: false };
  if (status === "installing") return { id: "update", label: `Restarting to install ${name} v${v}…`, enabled: false };
  if (status === "waiting") return { id: "update", label: `${name} v${v} installs when the tasks are done`, click: showWindow };
  if (!canInstallUpdates || !isInstallable(update, engine.appVersion(), updateOpts.updatePackage ?? undefined)) {
    return { id: "update", label: `Download ${name} v${v}…`, click: () => openExternal(update.installerUrl ?? update.releaseUrl) };
  }
  return { id: "update", label: `Update to ${name} v${v}…`, click: () => showWindowWith({ type: "update_prompt" }) };
}

function trayMenu(focusMode: boolean, startAtLogin: boolean, updateItem: MenuItemConstructorOptions | undefined): Menu {
  trayTemplate = [
    ...(updateItem ? [updateItem, { type: "separator" as const }] : []),
    { label: "Open ARIA", click: showWindow },
    { label: "Quick prompt (Ctrl+Alt+Space)", click: openQuickPrompt },
    {
      label: "Focus mode",
      type: "checkbox",
      checked: focusMode,
      click: (item) => {
        try {
          engine.setAttention({ focusMode: item.checked });
        } catch {
          // ARIA hasn't opened its database yet: the menu goes back to the setting as it is.
          shownFocusMode = undefined;
          updateAttention();
        }
      },
    },
    {
      label: "Start at login",
      type: "checkbox",
      checked: startAtLogin,
      click: (item) => {
        try {
          engine.setAttention({ startAtLogin: item.checked });
        } catch {
          shownStartAtLogin = undefined;
          updateAttention();
        }
      },
    },
    { type: "separator" },
    {
      label: "Quit ARIA",
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ];
  return Menu.buildFromTemplate(trayTemplate);
}

function createTray(): void {
  try {
    tray = new Tray(images.trayIcon(false));
  } catch (error) {
    // The tray's images are files of the install. Without a tray nothing could bring a hidden window back, so closing the window quits.
    console.warn(`ARIA has no tray icon: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  tray.setToolTip(identity.productName);
  tray.on("click", showWindow);
  updateAttention();
}

// ── toasts: the engine decides (D25, Focus mode, coalescing); this shows them (PLAN.md §4.7) ────────────────────────


/** Clicking a toast brings the window up at that card. */
function onToastClick(event: ToastEvent): void {
  showWindow();
  send({ type: "focus", ...(event.taskId ? { taskId: event.taskId } : {}), ...(event.cardId ? { cardId: event.cardId } : {}) });
}

const toasts = new ToastShower({
  create: (options) => (Notification.isSupported() ? new Notification(options) : undefined),
  onClick: onToastClick,
  log: (text) => console.warn(text),
});

function toast(event: ToastEvent): void {
  if (hooks) hooks.toasts.push(event);
  else toasts.show(event);
}

function onEngineEvent(event: EngineEvent): void {
  send(event);
  if (event.type === "task") {
    tasks.set(event.task.id, event.task);
    updateAttention();
  } else if (event.type === "task_removed") {
    tasks.delete(event.taskId);
    updateAttention();
  } else if (event.type === "toast") {
    toast(event);
  } else if (event.type === "speak") {
    if (hooks && !event.elsewhere) hooks.spoken.push(event);
  } else if (event.type === "attention") {
    updateAttention();
  } else if (event.type === "available_update") {
    availableUpdate = event.availableUpdate;
    updateAttention();
  } else if (event.type === "update_status") {
    updateStatus = event.updateStatus;
    updateAttention();
  }
}

// ── whether you're there (PLAN.md §4.5, D25) ──────────────────────────────────────────────────────────────────────

function windowNow(): WindowState {
  if (hooks?.window) return hooks.window;
  if (!win || win.isDestroyed()) return { exists: false, visible: false, minimized: false, focused: false };
  return { exists: true, visible: win.isVisible(), minimized: win.isMinimized(), focused: win.isFocused() };
}

function idleNow(): IdleState | Promise<IdleState> {
  if (hooks?.idle) return hooks.idle;
  if (linux) {
    void trayHere(linux);
    return linux.idle();
  }
  const state = powerMonitor.getSystemIdleState(IDLE_AWAY_SECONDS);
  return { state, seconds: state === "idle" ? powerMonitor.getSystemIdleTime() : 0 };
}

if (hooks) {
  hooks.presence = presence;
  hooks.clickToast = (id) => {
    const event = hooks.toasts.find((t) => t.id === id);
    if (event) onToastClick(event);
  };
  hooks.openQuickPrompt = () => openQuickPrompt();
  hooks.trayItems = () =>
    trayTemplate.filter((item) => item.type !== "separator").map((item) => ({ id: item.id, label: item.label, enabled: item.enabled !== false }));
  hooks.clickTrayItem = (id) => {
    const click = trayTemplate.find((item) => item.id === id && item.enabled !== false)?.click as (() => void) | undefined;
    click?.();
  };
}

// ── IPC ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** For our own window only: nobody else may call the engine this way. */
function registerIpc(): void {
  for (const name of ACTION_NAMES) {
    ipcMain.handle(CHANNELS[name], async (event, arg: unknown) => {
      if (!win || event.sender !== win.webContents) throw new Error("Unknown sender");
      return actions[name].run(arg);
    });
  }
}

app.on("second-instance", (_event, argv) => {
  if (argv.includes(QUICK_PROMPT_SWITCH)) openQuickPrompt();
  else showWindow();
});

app.whenReady().then(() => {
  // A second launch has told the first to show itself ("second-instance"), and is on its way out: quitting doesn't stop this from running.
  if (!firstInstance) return;
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(allowsPermission(permission, "mediaTypes" in details ? details.mediaTypes : undefined));
  });
  registerIpc();
  createTray();
  createWindow();
  presence.attachPower(powerMonitor);
  // Timers drift across a sleep: GitHub's watchers look at what's due as soon as the PC is back.
  powerMonitor.on("resume", () => engine.systemResumed());
  powerMonitor.on("unlock-screen", () => engine.systemResumed());
  if (!linux) {
    startEngine();
    return;
  }
  // An AppImage's start script leaves the window's sandbox out where the system doesn't let it make one.
  const unprotected = app.isPackaged && app.commandLine.hasSwitch("no-sandbox");
  engine.setPc({ quickPromptCommand: linux.quickPromptCommand, ...(unprotected ? { windowSandbox: false } : {}) });
  void linux.onLock(() => presence.poll());
  // The keyring first, which takes no time when it's open. ARIA doesn't wait for one that's locked.
  void Promise.all([linux.keys.start(), findPrograms()]).then(startEngine);
});

/** Started from the desktop's menu, ARIA doesn't have your shell's PATH, where `gh`, `git` and Copilot may be. */
async function findPrograms(): Promise<void> {
  if (testRun) return;
  const found = loginEnvironment().then((env) => {
    if (env.PATH) process.env.PATH = env.PATH;
  });
  // A slow one still counts, once it's there.
  await Promise.race([found, new Promise((resolve) => setTimeout(resolve, 3_000))]);
}

function startEngine(): void {
  const starting = host.start();
  // Its first step opens the database, which the rest of the start can take a while after (the runtime, projects, models).
  syncDesktopShellSettings(engine.attentionSettings());
  starting.then(
    () => {
      for (const task of engine.getState().tasks) tasks.set(task.id, task);
      engine.logger("shell")?.info(images.describe());
      // The settings are known now that the database is open.
      shownFocusMode = undefined;
      updateAttention();
    },
    (error: unknown) => {
      // No database, no ARIA: a window that stays empty wouldn't say why.
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`ARIA couldn't start: ${detail}`);
      if (!testRun) dialog.showErrorBox("ARIA couldn't start", detail);
      app.quit();
    },
  );
  if (process.argv.includes(QUICK_PROMPT_SWITCH)) openQuickPrompt();
}

app.on("window-all-closed", () => {
  // The tray keeps ARIA running without a window (with no tray, the window's closing is the end).
  if (!tray) app.quit();
});
app.on("will-quit", () => {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ARIA is quitting: its shortcuts go with it.
  }
});

let stopping = false;
app.on("before-quit", (event) => {
  quitting = true;
  if (stopping || !firstInstance) return;
  stopping = true;
  event.preventDefault();
  void host.stop().finally(() => {
    tray?.destroy();
    tray = null;
    linux?.close();
    // Update now: the installer starts once the tasks and the runtime have stopped, so it finds ARIA gone (D80).
    if (installerOnQuit) startInstaller(installerOnQuit);
    app.quit();
  });
});
