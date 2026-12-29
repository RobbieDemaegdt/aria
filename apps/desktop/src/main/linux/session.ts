/**
 * What a Linux desktop says about you being there, and about its tray (docs/linux-plan.md). The lock comes from systemd's `logind`, or the
 * desktop's screen saver where it doesn't tell `logind`. How long you've been idle only some desktops say: any on X11, and GNOME.
 */
import type { IdleState } from "../presence.ts";
import type { Bus } from "./dbus.ts";

const LOGIND = "org.freedesktop.login1";
const LOGIND_SESSION = "org.freedesktop.login1.Session";
const MUTTER = "org.gnome.Mutter.IdleMonitor";
const WATCHER = "org.kde.StatusNotifierWatcher";

/** The screen savers desktops lock with, where they answer. */
const SCREEN_SAVERS: ReadonlyArray<[name: string, path: string]> = [
  ["org.gnome.ScreenSaver", "/org/gnome/ScreenSaver"],
  ["org.freedesktop.ScreenSaver", "/org/freedesktop/ScreenSaver"],
  ["org.cinnamon.ScreenSaver", "/org/cinnamon/ScreenSaver"],
  ["org.mate.ScreenSaver", "/org/mate/ScreenSaver"],
  ["org.xfce.ScreenSaver", "/org/xfce/ScreenSaver"],
];

export interface SessionOptions {
  session: Bus;
  system: Bus;
  env: NodeJS.ProcessEnv;
  /** What X11 says (Electron's `powerMonitor`): seconds since your last input. Never asked on Wayland, where it says 0. */
  xIdleSeconds(): number;
  /** Idle this long is away. */
  awaySeconds: number;
  /** Whether idleness can be known here, once that's clear. */
  idleKnown?(known: boolean): void;
}

export const onWayland = (env: NodeJS.ProcessEnv): boolean => env.XDG_SESSION_TYPE === "wayland" || (env.XDG_SESSION_TYPE !== "x11" && Boolean(env.WAYLAND_DISPLAY));

export class LinuxSession {
  private path: Promise<string> | undefined;
  private known: boolean | undefined;
  constructor(private readonly options: SessionOptions) {}

  /** As `powerMonitor` says it on Windows. */
  async idle(): Promise<IdleState> {
    const { awaySeconds } = this.options;
    const [locked, seconds] = await Promise.all([this.locked(), this.idleSeconds()]);
    if (this.known !== (seconds !== undefined)) {
      this.known = seconds !== undefined;
      this.options.idleKnown?.(this.known);
    }
    if (locked) return { state: "locked", seconds: 0 };
    return seconds !== undefined && seconds >= awaySeconds ? { state: "idle", seconds } : { state: "active", seconds: 0 };
  }

  /** Calls `changed` when the screen locks or unlocks, so nobody waits for the next look. */
  async onLock(changed: () => void): Promise<void> {
    try {
      const path = await this.logindSession();
      const bus = await this.options.system.connect();
      await bus.on(
        `type='signal',sender='${LOGIND}',interface='org.freedesktop.DBus.Properties',path_namespace='/org/freedesktop/login1/session'`,
        (signal) => signal.member === "PropertiesChanged" && signal.body[0] === LOGIND_SESSION && (path.endsWith("/auto") || signal.path === path),
        changed,
      );
    } catch {
      // No systemd: it's looked at now and then.
    }
  }

  private async locked(): Promise<boolean> {
    try {
      const bus = await this.options.system.connect();
      if ((await bus.get(LOGIND, await this.logindSession(), LOGIND_SESSION, "LockedHint")) === true) return true;
    } catch {
      this.path = undefined;
    }
    // Not every desktop tells logind.
    try {
      const bus = await this.options.session.connect();
      for (const [name, path] of SCREEN_SAVERS) {
        if (!(await bus.has(name))) continue;
        const active = await bus.call({ destination: name, path, interface: name, member: "GetActive" }).catch(() => [false]);
        if (active[0] === true) return true;
      }
    } catch {
      // Nothing to ask.
    }
    return false;
  }

  private async idleSeconds(): Promise<number | undefined> {
    if (!onWayland(this.options.env)) return this.options.xIdleSeconds();
    try {
      const bus = await this.options.session.connect();
      if (await bus.has(MUTTER)) {
        const [ms] = await bus.call({ destination: MUTTER, path: "/org/gnome/Mutter/IdleMonitor/Core", interface: MUTTER, member: "GetIdletime" });
        return Number(ms) / 1000;
      }
    } catch {
      // Not GNOME, or one that doesn't say it.
    }
    try {
      // Set by `swayidle` and the like, if you set them up for it. Off says nothing: most desktops never set it.
      const bus = await this.options.system.connect();
      const path = await this.logindSession();
      if ((await bus.get(LOGIND, path, LOGIND_SESSION, "IdleHint")) !== true) return this.known === true ? 0 : undefined;
      const since = Number(await bus.get(LOGIND, path, LOGIND_SESSION, "IdleSinceHint")) / 1000;
      return Math.max(0, (Date.now() - since) / 1000);
    } catch {
      return undefined;
    }
  }

  /** This desktop's session in logind. */
  private logindSession(): Promise<string> {
    return (this.path ??= (async () => {
      const id = this.options.env.XDG_SESSION_ID;
      // Its own word for the session you're in, also for a program that systemd started for you.
      if (!id) return "/org/freedesktop/login1/session/auto";
      const bus = await this.options.system.connect();
      return (await bus.call({ destination: LOGIND, path: "/org/freedesktop/login1", interface: "org.freedesktop.login1.Manager", member: "GetSession", signature: "s", body: [id] }))[0] as string;
    })());
  }
}

/** Whether this desktop shows icons in a tray now. GNOME does only with an extension. */
export async function trayShown(session: Bus): Promise<boolean> {
  try {
    const bus = await session.connect();
    return (await bus.has(WATCHER)) && (await bus.get(WATCHER, "/StatusNotifierWatcher", WATCHER, "IsStatusNotifierHostRegistered")) === true;
  } catch {
    return false;
  }
}
