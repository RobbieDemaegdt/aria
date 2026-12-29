/**
 * Electron main process: window, tray, toasts, IPC, and the ARIA engine (PLAN.md §4.1: the engine runs in the main
 * process at first; the window is only a view onto it). ARIA keeps running in the tray when the window is closed.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, Notification, powerMonitor, powerSaveBlocker, safeStorage, session, shell, Tray, type MenuItemConstructorOptions } from "electron";
import { AnthropicProvider, ariaActions, AriaSignIns, LanAccess, CopilotRuntime, encodeMonoWav, ghAccounts, ghToken, ghTokenForUser, AriaEngine, isInstallable, linuxFirewall, loginEnvironment, ManualClock, NATIVE_KINDS, NativeRuntime, nativeSwitch, OllamaProvider, OpenAIProvider, parseCreditsPerUsd, RoutingRuntime, type AnthropicKeyStore, type EngineOptions, type FetchLike, type LanCertificates, type McpSecretStore, type McpServerSecrets, type OpenAIKeyStore, type PhonePushSecrets, type PhoneSecretStore, type StoredAriaSignIn, type TelegramSecretStore, type VoiceSecretStore, windowsFirewall } from "@aria/core";
import { ACTION_NAMES, CHANNELS, type AttentionSettings, type AvailableUpdateInfo, type EngineEvent, type Task } from "@aria/protocol";
import { fakeRuntime } from "./fake-runtime.ts";
import { fakeUpdateFetch } from "./fake-update.ts";
import { chromiumFetch } from "./github-fetch.ts";
import { githubOptions, isTestRun } from "./github-options.ts";
import { allowsPermission, dropDevSwitches } from "./hardening.ts";
import { appIdentity, userDataDir } from "./identity.ts";
import { IMAGE_FILES } from "./image-files.ts";
import { createImages } from "./images.ts";
import { linuxDesktop, QUICK_PROMPT_SWITCH, type LinuxDesktop } from "./linux/index.ts";
import { runAsAdministrator, runProgram } from "./linux/programs.ts";
import { pcShell } from "./pc-shell.ts";
import { runElevated, runPowerShell } from "./powershell.ts";
import { IDLE_AWAY_SECONDS, PresenceController, type IdleState, type WindowState } from "./presence.ts";
import { needKeychain, secretRecord, secretValue, type SecretCipher, type SecretSlots } from "./secret-settings.ts";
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

/** ARIA's own repository (in dev) is never a project. */
function selfRepo(): string[] {
  let dir = app.getAppPath();
  for (let i = 0; i < 5; i++) {
    if (existsSync(path.join(dir, "PLAN.md")) && existsSync(path.join(dir, "apps", "desktop"))) return [dir];
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return [];
}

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

let engine!: AriaEngine;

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
          void lan.set({});
        },
        idleKnown: (idle) => engine.setPc({ idle }),
        warn: (message) => (engine.logger("shell") ?? console).warn(message),
      })
    : undefined;
/** What encrypts your keys and tokens: Windows itself, or on Linux a key of ARIA's own that the keyring keeps. */
const cipher: SecretCipher = linux?.keys.cipher ?? safeStorage;

const secretSlots: SecretSlots = {
  get: (key) => engine?.getEncryptedSetting(key),
  set: (key, value) => engine.setEncryptedSetting(key, value),
};
const voiceKey = secretValue(cipher, secretSlots, "voiceCloudApiKey", "the cloud voice API key");
const mcpSecrets = secretRecord<Record<string, McpServerSecrets>>(cipher, secretSlots, "mcpSecrets", "MCP secrets", console.warn);
/**
 * ARIA's own sign-ins to remote MCP servers, as apps your organization registered (docs/standalone-harness-plan.md,
 * Phase 2): kept in the OS keychain, and the same for the engine (its MCP client, Customize › Integrations) and the
 * native runtime's sessions.
 */
const ariaSignIns = new AriaSignIns({
  store: secretRecord<Record<string, StoredAriaSignIn>>(cipher, secretSlots, "ariaSignIns", "ARIA's own sign-ins", console.warn),
  log: (line) => console.warn(line),
});
const phoneSecrets = secretRecord<PhonePushSecrets>(cipher, secretSlots, "phonePushSecrets", "phone push credentials", console.warn);
const telegramToken = secretValue(cipher, secretSlots, "telegramBotToken", "the Telegram bot token");
/** The Anthropic API key ARIA Preview's own runtime signs in with (Customize › Models & budget, D96). */
const anthropicKey = secretValue(cipher, secretSlots, "anthropicApiKey", "the Anthropic API key");
const anthropicKeyStore: AnthropicKeyStore = {
  hasKey: () => anthropicKey.has(),
  getKey: () => anthropicKey.read(),
  setKey: (key) => anthropicKey.write(key),
};
/** The OpenAI API key ARIA Preview's own runtime signs in with (Customize › Models & budget, D92, D96). */
const openaiKey = secretValue(cipher, secretSlots, "openaiApiKey", "the OpenAI API key");
const openaiKeyStore: OpenAIKeyStore = {
  hasKey: () => openaiKey.has(),
  getKey: () => openaiKey.read(),
  setKey: (key) => openaiKey.write(key),
};

const lanCertificates = secretValue(cipher, secretSlots, "lanCertificates", "the certificate for other devices");

const voiceSecretStore: VoiceSecretStore = {
  hasKey: () => voiceKey.has(),
  getKey: () => voiceKey.read(),
  setKey: (key) => voiceKey.write(key),
};

const mcpSecretStore: McpSecretStore = {
  getServerSecrets(serverName: string): McpServerSecrets | undefined {
    // A locked keyring: the servers that need none work, and the others once it's open.
    if (linux && !cipher.isEncryptionAvailable()) return undefined;
    const secrets = mcpSecrets.read()[serverName];
    return secrets ? structuredClone(secrets) : undefined;
  },
  setServerSecrets(serverName: string, secrets: McpServerSecrets | null): void {
    mcpSecrets.update((all) => {
      const next = { ...all };
      if (!secrets || (!secrets.bearerToken && !secrets.fullUrl && !Object.keys(secrets.headers ?? {}).length && !Object.keys(secrets.env ?? {}).length)) {
        delete next[serverName];
      } else {
        next[serverName] = structuredClone(secrets);
      }
      return next;
    });
  },
  hasSecrets(serverName: string): boolean {
    const s = this.getServerSecrets(serverName);
    if (!s) return false;
    return Boolean(
      s.bearerToken?.trim() ||
        (s.headers && Object.keys(s.headers).length > 0) ||
        (s.env && Object.keys(s.env).length > 0) ||
        s.fullUrl,
    );
  },
};

const phoneSecretStore: PhoneSecretStore = {
  getSecrets: () => phoneSecrets.read(),
  setSecrets(patch): void {
    phoneSecrets.update((current) => {
      const next: PhonePushSecrets = { ...current };
      for (const field of ["ntfyToken", "pushoverAppToken", "pushoverUserKey"] as const) {
        const value = patch[field];
        if (value === undefined) continue;
        if (value && value.trim()) next[field] = value.trim();
        else delete next[field];
      }
      return next;
    });
  },
  hasNtfyToken(): boolean {
    return Boolean(this.getSecrets().ntfyToken?.trim());
  },
  hasPushoverCredentials(): boolean {
    const s = this.getSecrets();
    return Boolean(s.pushoverAppToken?.trim() && s.pushoverUserKey?.trim());
  },
};

const telegramSecretStore: TelegramSecretStore = {
  hasBotToken: () => telegramToken.has(),
  getBotToken: () => telegramToken.read(),
  setBotToken: (token) => telegramToken.write(token?.trim() || null),
};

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

const copilotRuntime = fakeScenario ? fakeRuntime(fakeScenario) : new CopilotRuntime();
// The UI tests reach the scripted runtime itself, not the routing in front of it.
if (hooks) hooks.runtime = copilotRuntime;
// ARIA_NATIVE_RUNTIME=utility: the kinds of session that start on ARIA's own runtime instead of Copilot's
// (docs/standalone-harness-plan.md, D92). It runs them on Anthropic's models, with the key ARIA Preview keeps in the OS
// keychain or else the credentials the Anthropic SDK finds itself (ANTHROPIC_API_KEY, or the profile `ant auth login`
// saved), on OpenAI's, with the key ARIA Preview keeps or else OPENAI_API_KEY (with neither, they aren't offered), and
// on local models from Ollama (OLLAMA_HOST, else 127.0.0.1:11434) once ARIA Preview's section turns them on;
// a scripted run keeps everything on its script. Its costs count in AI credits at ARIA_NATIVE_CREDITS_PER_USD,
// else the rate ARIA Preview's section sets, else the one Copilot's prices give. Both switches are for development: a
// packaged build drops them.
// ARIA Preview has a switch of its own for those kinds, in Customize › Models & budget (D96), so it always has ARIA's own
// runtime to move them to: that costs nothing until a session starts on it. ARIA_NATIVE_RUNTIME, when set, wins over it.
const nativeKinds = nativeSwitch(process.env.ARIA_NATIVE_RUNTIME, fakeScenario ? [] : NATIVE_KINDS);
for (const warning of nativeKinds.warnings) console.warn(warning);
const nativeFromEnvironment = Boolean(process.env.ARIA_NATIVE_RUNTIME?.trim());
const creditsPerUsd = parseCreditsPerUsd(process.env.ARIA_NATIVE_CREDITS_PER_USD);
// Off until ARIA Preview's section turns it on: until then ARIA doesn't connect to Ollama.
const ollama = new OllamaProvider();
const nativeRuntime =
  nativeKinds.kinds.length > 0 || identity.edition === "preview"
    ? new NativeRuntime({
        providers: [
          new AnthropicProvider(undefined, identity.edition === "preview" ? () => anthropicKeyStore.getKey() : undefined),
          new OpenAIProvider(undefined, identity.edition === "preview" ? openaiKeyStore : undefined),
          ollama,
        ],
        copilotModels: () => copilotRuntime.listModels(),
        ...(creditsPerUsd !== undefined ? { creditsPerUsd } : {}),
        log: (line) => console.warn(line),
        mcpAccessToken: (server, url) => ariaSignIns.tokenFor(server, url),
        // GitHub's own MCP server, read-only, with the account gh has active: none in a test run (github-options.ts).
        githubToken: () => engine.githubMcpToken(),
      })
    : undefined;
const activeRuntime = new RoutingRuntime({ copilot: copilotRuntime, ...(nativeRuntime ? { native: nativeRuntime } : {}), nativeKinds: nativeKinds.kinds });

engine = new AriaEngine({
  dataDir: app.getPath("userData"),
  runtime: activeRuntime,
  appVersion,
  ...(hooks ? { attentionClock: hooks.clock } : {}),
  heardElsewhere: () => lan.anyone(),
  devices: () => lan.view(),
  deviceLink: (target) => lan.link(target),
  ...(github ? { github } : {}),
  ...updateOpts,
  trackerLinkFetch,
  // The scripted runtime's spec moves the clock itself: no jitter, so intervals are exact.
  ...(fakeScenario ? { watchJitter: 0 } : {}),
  // ARIA_FAKE_TRACKER=<config id>: with the scripted runtime only, stands in for a missing tracker setting.
  ...(fakeScenario && process.env.ARIA_FAKE_TRACKER ? { trackerConfig: process.env.ARIA_FAKE_TRACKER } : {}),
  voiceSecretStore,
  mcpSecretStore,
  ariaSignIns,
  nativeRuntimeFromEnvironment: nativeFromEnvironment,
  ...(identity.edition === "preview" ? { anthropicKeyStore, openaiKeyStore, localModels: ollama } : {}),
  phoneSecretStore,
  telegramSecretStore,
  ...(devBuild && process.env.ARIA_FAKE_PUSHOVER_URL ? { pushoverEndpoint: process.env.ARIA_FAKE_PUSHOVER_URL } : {}),
  ...(devBuild && process.env.ARIA_FAKE_TELEGRAM_URL ? { telegramApiBaseUrl: process.env.ARIA_FAKE_TELEGRAM_URL } : {}),
  ...(process.env.ARIA_CLI_MCP_CONFIG ? { cliMcpConfigPath: path.resolve(process.env.ARIA_CLI_MCP_CONFIG) } : {}),
  ...(fakeScenario
    ? {
        voiceTranscriber: async () => hooks?.fakeTranscript ?? "Check the status of Moonrise",
        voiceSynthesizer: async () => ({
          audioBase64: encodeMonoWav(new Int16Array(1600), 16_000).toString("base64"),
          mimeType: "audio/wav",
        }),
      }
    : {}),
  excludePaths: selfRepo(),
  ...(process.env.ARIA_PROJECT_ROOTS ? { projectRoots: process.env.ARIA_PROJECT_ROOTS.split(path.delimiter).filter(Boolean) } : {}),
  ...(process.env.ARIA_CONDUCTOR_ID ? { conductorSessionId: process.env.ARIA_CONDUCTOR_ID } : {}),
  ...(process.env.ARIA_MODEL ? { defaultModel: process.env.ARIA_MODEL } : {}),
  ...(process.env.ARIA_WORKTREE_ROOT ? { worktreeRoot: path.resolve(process.env.ARIA_WORKTREE_ROOT) } : {}),
});

/**
 * Other devices on the network (D109): the same actions as the window's, over ARIA's own server. A test's server is on
 * loopback at a free port, and this PC may reach it.
 */
let lanWatched = false;
/** Where ARIA made its rule in ufw, on Linux: ARIA may not read it there. */
const firewallNetworks = {
  read: () => engine.lanSettings().read().firewallNetworks ?? [],
  write: (networks: readonly string[]) => engine.lanSettings().write({ ...engine.lanSettings().read(), firewallNetworks: [...networks] }),
};
/** The blocker that keeps the PC awake for them, while there is one. */
let awake: number | undefined;
const lan: LanAccess = new LanAccess({
  settings: engine.lanSettings(),
  secrets: {
    read() {
      // On Linux ARIA may not have its key yet: then it says so, and doesn't make another certificate, which devices wouldn't know.
      needKeychain(cipher, "store", "the certificate for other devices");
      try {
        const kept = lanCertificates.read();
        return kept ? (JSON.parse(kept) as LanCertificates) : undefined;
      } catch {
        // Not readable (another keychain) or not whole: ARIA makes a new one.
        return undefined;
      }
    },
    write: (certificates) => lanCertificates.write(JSON.stringify(certificates)),
  },
  actions: () => actions,
  webRoot: path.join(here, "../renderer"),
  appName: identity.productName,
  port: hooks ? 0 : identity.lanPort,
  emit: (event) => send(event),
  keepAwake(on) {
    if (awake !== undefined) powerSaveBlocker.stop(awake);
    // The screen may still go off.
    awake = on ? powerSaveBlocker.start("prevent-app-suspension") : undefined;
  },
  watched(watched) {
    lanWatched = watched;
    presence.recompute();
  },
  log: () => engine.logger("lan"),
  ...(hooks ? { addresses: () => [{ address: "127.0.0.1", adapter: "Wi-Fi" }], allowOwnAddress: true } : {}),
  ...(process.platform === "win32" && !hooks ? { firewall: windowsFirewall({ program: process.execPath, run: (script) => runPowerShell(script), runElevated }) } : {}),
  ...(linux && !hooks ? { firewall: linuxFirewall({ run: runProgram, runElevated: runAsAdministrator, allowed: firewallNetworks }) } : {}),
});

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
    // This can come before the engine is there to log it.
    const log = engine?.logger("shell");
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
  lan.publish(event);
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

const presence = new PresenceController({
  window: () =>
    hooks?.window ??
    (win && !win.isDestroyed() ? { exists: true, visible: win.isVisible(), minimized: win.isMinimized(), focused: win.isFocused() } : { exists: false, visible: false, minimized: false, focused: false }),
  idle: () => {
    if (hooks?.idle) return hooks.idle;
    if (linux) {
      void trayHere(linux);
      return linux.idle();
    }
    const state = powerMonitor.getSystemIdleState(IDLE_AWAY_SECONDS);
    return { state, seconds: state === "idle" ? powerMonitor.getSystemIdleTime() : 0 };
  },
  elsewhere: () => lanWatched,
  report: (present, since, locked) => engine.setPresence(present, since, locked),
  now: () => (hooks ? hooks.clock.now() : Date.now()),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
});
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

/** Everything a client can ask (core's api/actions.ts): the window over IPC, other devices through `lan`. */
const actions = ariaActions(engine, pcShell({ engine, window: () => win!, openExternal, openSignInPage, keys: linux?.keys, hooks }), lan);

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
  engine.onEvent(onEngineEvent);
  registerIpc();
  createTray();
  createWindow();
  presence.attachPower(powerMonitor);
  presence.start();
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
  const starting = engine.start();
  // Its first step opens the database, which the rest of the start can take a while after (the runtime, projects, models).
  syncDesktopShellSettings(engine.attentionSettings());
  starting.then(
    () => {
      for (const task of engine.getState().tasks) tasks.set(task.id, task);
      engine.logger("shell")?.info(images.describe());
      // The settings are known now that the database is open.
      shownFocusMode = undefined;
      updateAttention();
      void lan.start();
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
  presence.stop();
  void Promise.all([engine.stop(), lan.stop()]).finally(() => {
    tray?.destroy();
    tray = null;
    linux?.close();
    // Update now: the installer starts once the tasks and the runtime have stopped, so it finds ARIA gone (D80).
    if (installerOnQuit) startInstaller(installerOnQuit);
    app.quit();
  });
});
