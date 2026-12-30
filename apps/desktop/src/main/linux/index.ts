/** The parts of a Linux desktop ARIA uses, put together for main (docs/linux-plan.md, "The desktop app"). Nothing here runs on Windows. */
import { chmodSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ReleasePackage, UpdateInstaller } from "@aria/core";
import type { KeyStoreState } from "@aria/protocol";
import { app, powerMonitor, safeStorage, session as sessions } from "electron";
import type { AppIdentity } from "../identity.ts";
import { IDLE_AWAY_SECONDS, type IdleState } from "@aria/host";
import { Bus, sessionAddress, systemAddress } from "./dbus.ts";
import { desktopKeyring, passwordStore } from "./desktop-keyring.ts";
import { KeyStore } from "./key-store.ts";
import { autostartDir, ownCommand, setAutostart, typedCommand, type Program } from "./launch.ts";
import { LinuxSession, trayShown } from "./session.ts";
import { canReplace, installPackage, leaveAppImage, packageOf, proxyFor, replaceAppImage, updateFailedIn } from "./update.ts";

/** Said to a running ARIA by a second start: open the quick prompt. */
export const QUICK_PROMPT_SWITCH = "--quick-prompt";

export interface LinuxDesktopOptions {
  identity: AppIdentity;
  dataDir: string;
  /** A test's run: nothing goes in your desktop's own folders. */
  testRun: boolean;
  keysChanged(state: KeyStoreState): void;
  idleKnown(known: boolean): void;
  warn(message: string): void;
}

export interface LinuxDesktop {
  keys: KeyStore;
  idle(): Promise<IdleState>;
  onLock(changed: () => void): Promise<void>;
  trayShown(): Promise<boolean>;
  setLoginItem(openAtLogin: boolean, args: readonly string[]): void;
  quickPromptCommand: string;
  /** What starts this app again. */
  command: readonly string[];
  /** What this ARIA was installed from, if that's something a release has. */
  package: ReleasePackage | undefined;
  /** How an update gets in its place. Undefined when it can't: then ARIA offers the download. */
  installer: Pick<UpdateInstaller, "dir" | "asks" | "launch"> | undefined;
  updateFailed: { version: string; reason: string } | undefined;
  close(): void;
}

/** Before Electron is ready: what it's called and which keyring it uses are settled by then. */
export function linuxDesktop({ identity, dataDir, testRun, keysChanged, idleKnown, warn }: LinuxDesktopOptions): LinuxDesktop {
  const { env } = process;
  // What started it, before an AppImage's own part of the environment goes.
  const program = { packaged: app.isPackaged, execPath: process.execPath, appPath: app.getAppPath(), env: { ...env } };
  leaveAppImage(env);
  const pkg = packageOf(program, identity.linuxName);
  app.setDesktopName(`${identity.linuxId}.desktop`);
  // Playwright starts Electron without any keyring; a test's desktop has the one the test is about.
  if (testRun) app.commandLine.removeSwitch("password-store");
  const store = passwordStore(env);
  if (store && !app.commandLine.hasSwitch("password-store")) app.commandLine.appendSwitch("password-store", store);
  // Chromium doesn't look for the system's voices on Linux without it.
  app.commandLine.appendSwitch("enable-speech-dispatcher");
  // Yours alone: the database, the logs and the key file are in it.
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);

  // Signing out, or a service manager that ends it: ARIA stops its tasks in order, as when you quit it.
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => app.quit());
  void app.whenReady().then(() =>
    // And the system waits for that before it goes off.
    powerMonitor.on("shutdown", (event?: { preventDefault(): void }) => {
      event?.preventDefault();
      app.quit();
    }),
  );

  const session = new Bus(() => sessionAddress(env));
  const system = new Bus(() => systemAddress(env));
  const keys = new KeyStore({
    file: path.join(dataDir, "secret.key"),
    desktop: desktopKeyring(session, env, identity.productName),
    seal: {
      seal: (text) => safeStorage.encryptStringAsync(text),
      open: async (sealed) => (await safeStorage.decryptStringAsync(sealed)).result,
      sealNow: (text) => safeStorage.encryptString(text),
      openNow: (sealed) => safeStorage.decryptString(sealed),
    },
    changed: keysChanged,
    warn,
  });
  const watch = new LinuxSession({ session, system, env, awaySeconds: IDLE_AWAY_SECONDS, xIdleSeconds: () => powerMonitor.getSystemIdleTime(), idleKnown });
  return {
    keys,
    idle: () => watch.idle(),
    onLock: (changed) => watch.onLock(changed),
    trayShown: () => trayShown(session),
    setLoginItem(openAtLogin, args) {
      const dir = testRun ? path.join(dataDir, "autostart") : autostartDir(env, os.homedir());
      setAutostart({ dir, id: identity.linuxId, name: identity.productName, icon: identity.linuxName, command: ownCommand(program), fromSource: !program.packaged }, openAtLogin, args);
    },
    quickPromptCommand: typedCommand(program, QUICK_PROMPT_SWITCH),
    command: ownCommand(program),
    package: pkg,
    installer: updateInstaller(program, pkg, identity, warn),
    updateFailed: updateFailedIn(process.argv, pkg),
    close() {
      keys.stop();
      session.close();
      system.close();
    },
  };
}

/** Where an update is downloaded: a folder of your own, not `/tmp`, where another user of this PC could wait with one of the same name. */
const downloadDir = (env: NodeJS.ProcessEnv, name: string): string =>
  path.join(env.XDG_CACHE_HOME?.startsWith("/") ? env.XDG_CACHE_HOME : path.join(os.homedir(), ".cache"), name, "update");

function updateInstaller(program: Program, pkg: ReleasePackage | undefined, identity: AppIdentity, log: (text: string) => void): LinuxDesktop["installer"] {
  if (!pkg) return undefined;
  const dir = downloadDir(program.env, identity.linuxName);
  const same = { command: ownCommand(program), pid: process.pid, env: process.env, quit: () => app.quit() };
  const appImage = program.env.APPIMAGE;
  if (appImage) return canReplace(appImage) ? { dir, launch: (file) => replaceAppImage({ ...same, file, appImage }) } : undefined;
  return {
    dir,
    asks: true,
    async launch(file, version) {
      const proxy = proxyFor(await sessions.defaultSession.resolveProxy("https://github.com"));
      await installPackage({ ...same, package: pkg, file, version, helper: path.join(process.resourcesPath, "aria-update"), proxy, log });
    },
  };
}
