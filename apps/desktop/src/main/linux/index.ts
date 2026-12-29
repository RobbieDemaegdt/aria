/** The parts of a Linux desktop ARIA uses, put together for main (docs/linux-plan.md, "The desktop app"). Nothing here runs on Windows. */
import { chmodSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KeyStoreState } from "@aria/protocol";
import { app, powerMonitor, safeStorage } from "electron";
import type { AppIdentity } from "../identity.ts";
import { IDLE_AWAY_SECONDS, type IdleState } from "../presence.ts";
import { Bus, sessionAddress, systemAddress } from "./dbus.ts";
import { desktopKeyring, passwordStore } from "./desktop-keyring.ts";
import { KeyStore } from "./key-store.ts";
import { autostartDir, ownCommand, setAutostart, typedCommand } from "./launch.ts";
import { LinuxSession, trayShown } from "./session.ts";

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
  close(): void;
}

/** Before Electron is ready: what it's called and which keyring it uses are settled by then. */
export function linuxDesktop({ identity, dataDir, testRun, keysChanged, idleKnown, warn }: LinuxDesktopOptions): LinuxDesktop {
  const { env } = process;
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
  const program = { packaged: app.isPackaged, execPath: process.execPath, appPath: app.getAppPath(), env };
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
      setAutostart({ dir, id: identity.linuxId, name: identity.productName, command: ownCommand(program), fromSource: !program.packaged }, openAtLogin, args);
    },
    quickPromptCommand: typedCommand(program, QUICK_PROMPT_SWITCH),
    close() {
      keys.stop();
      session.close();
      system.close();
    },
  };
}
