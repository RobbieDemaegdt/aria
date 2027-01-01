/**
 * A Linux desktop of a test's own, as far as ARIA asks it anything: a session bus, with GNOME's keyring on it or without one. It has its
 * own home folder, so your keyring and your settings aren't touched. Needs `dbus-daemon`, and `gnome-keyring-daemon` for a keyring.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DBus, Variant } from "../src/main/linux/dbus.ts";

const PASSWORD = "secret";
const SECRETS = "org.freedesktop.secrets";
const LOGIN_KEYRING = "/org/freedesktop/secrets/collection/login";

export interface TestDesktop {
  /** For the app: this bus, this home. */
  env: Record<string, string>;
  lock(): Promise<void>;
  /** As another program's question does, once you answer it: ARIA's own stays on the screen. */
  unlock(): Promise<void>;
  /** Closes the keyring's question, as Cancel does. */
  refuse(): void;
  stop(): void;
}

export async function testDesktop(base: string, { keyring, desktop = "GNOME" }: { keyring: boolean; desktop?: string }): Promise<TestDesktop> {
  const home = path.join(base, "home");
  const runtime = path.join(base, "run");
  mkdirSync(home, { recursive: true });
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  const config = path.join(base, "bus.conf");
  // Without the system's services nothing starts by itself, so there's really no keyring.
  writeFileSync(
    config,
    `<busconfig><type>session</type><listen>unix:path=${runtime}/bus</listen>${keyring ? "<standard_session_servicedirs/>" : ""}
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`,
  );
  const env = {
    ...(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)) as Record<string, string>),
    HOME: home,
    XDG_RUNTIME_DIR: runtime,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_CURRENT_DESKTOP: desktop,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtime}/bus`,
  };
  const started: ChildProcess[] = [];
  const daemon = spawn("dbus-daemon", [`--config-file=${config}`, "--nofork", "--print-address=1"], { env, stdio: ["ignore", "pipe", "ignore"] });
  started.push(daemon);
  await new Promise<void>((resolve, reject) => {
    daemon.stdout!.once("data", () => resolve());
    daemon.once("error", reject);
    daemon.once("exit", (code) => reject(new Error(`dbus-daemon stopped with ${code}`)));
  });
  const bus = await DBus.connect(env.DBUS_SESSION_BUS_ADDRESS);
  if (keyring) {
    const ring = spawn("gnome-keyring-daemon", ["--unlock", "--foreground", "--components=secrets"], { env, stdio: ["pipe", "ignore", "ignore"] });
    ring.stdin!.end(PASSWORD);
    started.push(ring);
    for (let i = 0; !(await bus.has(SECRETS)); i++) {
      if (i > 100) throw new Error("The keyring didn't start");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  return {
    env,
    async lock() {
      await bus.call({ destination: SECRETS, path: "/org/freedesktop/secrets", interface: "org.freedesktop.Secret.Service", member: "Lock", signature: "ao", body: [[LOGIN_KEYRING]] });
    },
    async unlock() {
      const [, session] = await bus.call({
        destination: SECRETS,
        path: "/org/freedesktop/secrets",
        interface: "org.freedesktop.Secret.Service",
        member: "OpenSession",
        signature: "sv",
        body: ["plain", new Variant("s", "")],
      });
      await bus.call({
        destination: SECRETS,
        path: "/org/freedesktop/secrets",
        interface: "org.gnome.keyring.InternalUnsupportedGuiltRiddenInterface",
        member: "UnlockWithMasterPassword",
        signature: "o(oayays)",
        body: [LOGIN_KEYRING, [session, [], [...Buffer.from(PASSWORD)], "text/plain"]],
      });
    },
    refuse() {
      // The program that shows the question, of this bus alone: the bus knows its process.
      void bus
        .call({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member: "GetConnectionUnixProcessID", signature: "s", body: ["org.gnome.keyring.SystemPrompter"] })
        .then(([pid]) => process.kill(pid as number));
    },
    stop() {
      bus.close();
      for (const child of started.reverse()) child.kill();
    },
  };
}
