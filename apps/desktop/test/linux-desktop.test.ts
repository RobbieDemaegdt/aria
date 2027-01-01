import { execFile, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Bus, DBus, decodeMessage, encodeCall, socketsOf, Variant, type Signal } from "../src/main/linux/dbus";
import { desktopKeyring, passwordStore } from "../src/main/linux/desktop-keyring";
import { autostartDir, autostartEntry, ownCommand, setAutostart, typedCommand } from "../src/main/linux/launch";
import { openTerminal, runAsAdministrator, terminalCommand } from "../src/main/linux/programs";
import { LinuxSession, onWayland, trayShown } from "../src/main/linux/session";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "aria-linux-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const onLinux = process.platform === "linux";
const installed = (program: string) => onLinux && ["/usr/bin", "/bin", "/usr/local/bin"].some((folder) => existsSync(path.join(folder, program)));

describe("D-Bus messages", () => {
  it("writes and reads back every type ARIA sends, each at its place", () => {
    const body = ["name", true, 7, -7, 5_000_000_000, "/a/b", ["x", "yy"], [["k", new Variant("s", "v")], ["n", new Variant("u", 3)]], ["/s", [], [1, 2, 3], "text/plain"]];
    const bytes = encodeCall(9, { destination: "a.b", path: "/p", interface: "i.f", member: "M", signature: "sbuixoasa{sv}(oayays)", body });
    // In two halves, as a socket may give them.
    expect(decodeMessage(bytes.subarray(0, 40))).toBeUndefined();
    const { message, rest } = decodeMessage(Buffer.concat([bytes, Buffer.from("next")]))!;
    expect(rest.toString()).toBe("next");
    expect(message.type).toBe(1);
    expect(message.fields.get(3)).toBe("M");
    expect(message.body).toEqual(["name", true, 7, -7, 5_000_000_000, "/a/b", ["x", "yy"], [["k", "v"], ["n", 3]], ["/s", [], [1, 2, 3], "text/plain"]]);
  });

  it("reads the sockets an address names", () => {
    expect(socketsOf("unix:path=/run/user/1000/bus")).toEqual(["/run/user/1000/bus"]);
    expect(socketsOf("tcp:host=x;unix:abstract=/tmp/dbus-a%20b,guid=1;unix:path=/b,guid=2")).toEqual(["\0/tmp/dbus-a b", "/b"]);
    expect(socketsOf("")).toEqual([]);
  });
});

describe.skipIf(!installed("dbus-daemon"))("a real bus", () => {
  let base = "";
  let daemon: ChildProcess;
  let address = "";
  beforeAll(async () => {
    base = mkdtempSync(path.join(os.tmpdir(), "aria-bus-"));
    address = `unix:path=${base}/bus`;
    writeFileSync(
      path.join(base, "bus.conf"),
      `<busconfig><type>session</type><listen>${address}</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`,
    );
    daemon = spawn("dbus-daemon", [`--config-file=${base}/bus.conf`, "--nofork", "--print-address=1"], { stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((resolve) => daemon.stdout!.once("data", resolve));
  });
  afterAll(() => {
    daemon.kill();
    rmSync(base, { recursive: true, force: true });
  });

  it("answers, says what went wrong by name, and tells what changes", async () => {
    const bus = await DBus.connect(address);
    expect(await bus.has("org.freedesktop.DBus")).toBe(true);
    expect(await bus.has("org.nope", { startable: true })).toBe(false);
    await expect(bus.get("org.nope", "/", "a.b", "c")).rejects.toMatchObject({ name: "org.freedesktop.DBus.Error.ServiceUnknown" });
    const names: string[] = [];
    const wanted = (signal: Signal) => signal.member === "NameOwnerChanged";
    const stop = await bus.on("type='signal',member='NameOwnerChanged'", wanted, (signal) => names.push(signal.body[0] as string));
    const other = await DBus.connect(address);
    await vi.waitFor(() => expect(names.length).toBe(1));
    stop();
    other.close();
    await bus.has("org.freedesktop.DBus");
    expect(names.length).toBe(1);
    bus.close();
    await expect(bus.has("x")).rejects.toThrow("closed");
  });

  it("has no keyring, no tray, and nobody who knows about locks", async () => {
    const bus = new Bus(() => address);
    expect(await desktopKeyring(bus, {}, "ARIA").look()).toBe("none");
    expect(await desktopKeyring(bus, { XDG_CURRENT_DESKTOP: "KDE" }, "ARIA").look()).toBe("none");
    expect(await trayShown(bus)).toBe(false);
    bus.close();
  });

  it("connects again after the connection was lost", async () => {
    const bus = new Bus(() => address);
    const first = await bus.connect();
    first.close();
    const second = await bus.connect();
    expect(second).not.toBe(first);
    expect(await second.has("org.freedesktop.DBus")).toBe(true);
    bus.close();
  });

  it("without a bus nothing is there, and nothing breaks", async () => {
    const none = new Bus(() => `unix:path=${base}/nope`);
    expect(await desktopKeyring(none, {}, "ARIA").look()).toBe("none");
    expect(await trayShown(none)).toBe(false);
    await expect(none.connect()).rejects.toThrow();
  });
});

/** A bus whose programs answer from a list: `name member` or `name interface.property`. */
function fakeBus(answers: Record<string, unknown>): Bus {
  const answer = (key: string) => {
    if (!(key in answers)) throw new Error(`nobody answers ${key}`);
    const found = answers[key];
    return typeof found === "function" ? (found as () => unknown)() : found;
  };
  const names = new Set(Object.keys(answers).map((key) => key.split(" ")[0]));
  const bus = {
    has: async (name: string) => names.has(name),
    get: async (name: string, _path: string, _iface: string, property: string) => answer(`${name} ${property}`),
    call: async ({ destination, member }: { destination: string; member: string }) => [answer(`${destination} ${member}`)],
    on: async () => () => {},
  };
  return { connect: async () => bus as unknown as DBus, close() {} } as unknown as Bus;
}

describe("whether you're there, on Linux", () => {
  const known: boolean[] = [];
  const session = (env: NodeJS.ProcessEnv, desktop: Record<string, unknown>, system: Record<string, unknown>, xIdle = 0) => {
    known.length = 0;
    return new LinuxSession({ session: fakeBus(desktop), system: fakeBus(system), env, awaySeconds: 300, xIdleSeconds: () => xIdle, idleKnown: (now) => known.push(now) });
  };
  const wayland = { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-0" };
  const x11 = { XDG_SESSION_TYPE: "x11", DISPLAY: ":0" };
  const logind = { "org.freedesktop.login1 LockedHint": false, "org.freedesktop.login1 IdleHint": false };

  it("knows the lock from logind, or else from the screen saver", async () => {
    expect(await session(x11, {}, { ...logind, "org.freedesktop.login1 LockedHint": true }).idle()).toEqual({ state: "locked", seconds: 0 });
    expect(await session(x11, { "org.cinnamon.ScreenSaver GetActive": true }, logind).idle()).toEqual({ state: "locked", seconds: 0 });
    expect(await session(x11, { "org.gnome.ScreenSaver GetActive": false }, logind).idle()).toEqual({ state: "active", seconds: 0 });
    // No systemd at all.
    expect(await session(x11, { "org.xfce.ScreenSaver GetActive": true }, {}).idle()).toEqual({ state: "locked", seconds: 0 });
  });

  it("knows how long you've been idle on X11 and in GNOME", async () => {
    expect(await session(x11, {}, logind, 299).idle()).toEqual({ state: "active", seconds: 0 });
    expect(await session(x11, {}, logind, 301).idle()).toEqual({ state: "idle", seconds: 301 });
    expect(await session(wayland, { "org.gnome.Mutter.IdleMonitor GetIdletime": 400_000 }, logind).idle()).toEqual({ state: "idle", seconds: 400 });
    expect(known).toEqual([true]);
  });

  it("says when a desktop doesn't tell, and goes by the window then", async () => {
    const watch = session(wayland, {}, logind, 9_999);
    expect(await watch.idle()).toEqual({ state: "active", seconds: 0 });
    await watch.idle();
    expect(known).toEqual([false]);
  });

  it("believes what you had `swayidle` tell logind", async () => {
    let idle = true;
    const since = (Date.now() - 600_000) * 1000;
    const watch = session(wayland, {}, { ...logind, "org.freedesktop.login1 IdleHint": () => idle, "org.freedesktop.login1 IdleSinceHint": since });
    const said = await watch.idle();
    expect(said.state).toBe("idle");
    expect(Math.round(said.seconds)).toBe(600);
    idle = false;
    expect(await watch.idle()).toEqual({ state: "active", seconds: 0 });
    expect(known).toEqual([true]);
  });

  it("tells Wayland from X11", () => {
    expect(onWayland(wayland)).toBe(true);
    expect(onWayland(x11)).toBe(false);
    expect(onWayland({ ...x11, WAYLAND_DISPLAY: "wayland-0" })).toBe(false);
    expect(onWayland({ WAYLAND_DISPLAY: "wayland-0" })).toBe(true);
    expect(onWayland({})).toBe(false);
  });

  it("sees a tray only where a panel shows its icons", async () => {
    expect(await trayShown(fakeBus({ "org.kde.StatusNotifierWatcher IsStatusNotifierHostRegistered": true }))).toBe(true);
    expect(await trayShown(fakeBus({ "org.kde.StatusNotifierWatcher IsStatusNotifierHostRegistered": false }))).toBe(false);
    expect(await trayShown(fakeBus({}))).toBe(false);
  });
});

describe("the keyring Electron is told to use", () => {
  it("only on a desktop it doesn't know", () => {
    for (const known of ["GNOME", "ubuntu:GNOME", "KDE", "XFCE", "X-Cinnamon", "Pantheon"]) expect(passwordStore({ XDG_CURRENT_DESKTOP: known }), known).toBeUndefined();
    for (const other of ["sway", "Hyprland", "LXQt", "i3", "COSMIC", ""]) expect(passwordStore({ XDG_CURRENT_DESKTOP: other }), other).toBe("gnome-libsecret");
    expect(passwordStore({})).toBe("gnome-libsecret");
  });
});

describe.skipIf(process.platform === "win32")("starting with you", () => {
  const source = { packaged: false, execPath: "/r/electron", appPath: "/r/my apps/desktop", env: {} };

  it("is how this ARIA was started", () => {
    expect(ownCommand(source)).toEqual(["/r/electron", "/r/my apps/desktop"]);
    expect(ownCommand({ ...source, packaged: true, execPath: "/opt/ARIA/aria-desktop" })).toEqual(["/opt/ARIA/aria-desktop"]);
    expect(ownCommand({ ...source, packaged: true, execPath: "/tmp/.mount_x/aria-desktop", env: { APPIMAGE: "/home/me/ARIA.AppImage" } })).toEqual(["/home/me/ARIA.AppImage"]);
  });

  it("is typed by its name when that finds it", () => {
    const program = path.join(dir, "aria-desktop");
    writeFileSync(program, "");
    expect(typedCommand({ ...source, packaged: true, execPath: program, env: { PATH: `/nope:${dir}` } }, "--quick-prompt")).toBe("aria-desktop --quick-prompt");
    expect(typedCommand({ ...source, packaged: true, execPath: program, env: { PATH: "/nope" } }, "--quick-prompt")).toBe(`${program} --quick-prompt`);
    expect(typedCommand(source, "--quick-prompt")).toBe("/r/electron '/r/my apps/desktop' --quick-prompt");
  });

  it("puts one entry in the desktop's own folder, and takes it away", () => {
    expect(autostartDir({}, "/home/me")).toBe("/home/me/.config/autostart");
    expect(autostartDir({ XDG_CONFIG_HOME: "/c" }, "/home/me")).toBe("/c/autostart");
    const autostart = { dir: path.join(dir, "autostart"), id: "dev.aria.ARIA", icon: "aria-desktop", name: "ARIA", command: ["/opt/ARIA/aria-desktop"], fromSource: false };
    const file = path.join(autostart.dir, "dev.aria.ARIA.desktop");
    setAutostart(autostart, false, []);
    expect(existsSync(file)).toBe(false);
    setAutostart(autostart, true, ["--startup", "--hidden"]);
    expect(readFileSync(file, "utf8")).toContain("\nExec=/opt/ARIA/aria-desktop --startup --hidden\n");
    setAutostart(autostart, true, ["--startup"]);
    expect(readFileSync(file, "utf8")).toContain("\nExec=/opt/ARIA/aria-desktop --startup\n");
    setAutostart(autostart, false, []);
    expect(existsSync(file)).toBe(false);
  });

  it("from its source, leaves the entry of an installed ARIA alone while that's there", () => {
    const program = path.join(dir, "aria-desktop");
    writeFileSync(program, "");
    const autostart = { dir, id: "dev.aria.ARIA", icon: "aria-desktop", name: "ARIA", command: [program], fromSource: false };
    setAutostart(autostart, true, []);
    const file = path.join(dir, "dev.aria.ARIA.desktop");
    const before = readFileSync(file, "utf8");
    const fromSource = { ...autostart, command: ["/r/electron", "/r/app"], fromSource: true };
    setAutostart(fromSource, true, []);
    setAutostart(fromSource, false, []);
    expect(readFileSync(file, "utf8")).toBe(before);
    rmSync(program);
    setAutostart(fromSource, true, []);
    expect(readFileSync(file, "utf8")).toContain("Exec=/r/electron /r/app\n");
  });

  // GNOME's own reading of the file: what the program gets is exactly what ARIA meant.
  it.skipIf(!installed("gio"))("survives a folder with every odd character", async () => {
    // (Not a `%` in the program's own folder: GNOME looks for the program before it reads that.)
    const odd = path.join(dir, `my "apps" $HOME \`x\` a\\b it's`);
    mkdirSync(odd);
    const program = path.join(odd, "aria desktop");
    const said = path.join(dir, "said");
    writeFileSync(program, `#!/bin/sh\nprintf '%s\\n' "$0" "$@" > '${said}'\n`);
    chmodSync(program, 0o755);
    const file = path.join(dir, "x.desktop");
    writeFileSync(file, autostartEntry({ icon: "x", name: "ARIA", command: [program, odd, "100% %u"] }, ["--startup", "--hidden"]));
    await promisify(execFile)("gio", ["launch", file]);
    await vi.waitFor(() => expect(existsSync(said) && readFileSync(said, "utf8")).toBe(`${[program, odd, "100% %u", "--startup", "--hidden"].join("\n")}\n`), { timeout: 5_000 });
  });
});

describe.skipIf(process.platform === "win32")("other programs", () => {
  const program = (name: string, script: string) => {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
    return file;
  };

  it("opens the terminal your desktop chose, else one it finds, with the command in it", () => {
    expect(terminalCommand(["gh", "auth", "login"], { PATH: dir })).toBeUndefined();
    const before = (name: string) => {
      program(name, "");
      const command = terminalCommand(["/opt/my tools/gh", "auth", "login"], { PATH: dir })!;
      expect(command.slice(-6)).toEqual(["-c", '"$@"; exec "${SHELL:-/bin/sh}"', "sh", "/opt/my tools/gh", "auth", "login"]);
      return command.slice(0, command.indexOf("/bin/sh"));
    };
    expect(before("xterm")).toEqual([path.join(dir, "xterm"), "-e"]);
    expect(before("konsole")).toEqual([path.join(dir, "konsole"), "-e"]);
    expect(before("gnome-terminal")).toEqual([path.join(dir, "gnome-terminal"), "--"]);
    expect(before("xdg-terminal-exec")).toEqual([path.join(dir, "xdg-terminal-exec")]);
  });

  it("runs the command in it, and leaves your shell there", async () => {
    const said = path.join(dir, "said");
    program("xterm", 'shift; exec "$@"');
    const login = program("my login", `echo "login $1" >> '${said}'`);
    const shell = program("shell", `echo shell >> '${said}'`);
    expect(openTerminal([login, "now"], { PATH: `${dir}:/usr/bin:/bin`, SHELL: shell })).toBe(true);
    await vi.waitFor(() => expect(existsSync(said) && readFileSync(said, "utf8")).toBe("login now\nshell\n"), { timeout: 5_000 });
  });

  it("changes something as administrator only after a yes, and says what a no was", async () => {
    const said = path.join(dir, "said");
    await runAsAdministrator(`echo 'it'"'"'s done' > '${said}'`, program("yes", 'exec "$@"'));
    expect(readFileSync(said, "utf8")).toBe("it's done\n");
    await expect(runAsAdministrator("true", program("closed", "exit 126"))).rejects.toThrow("Nothing changed: the question for an administrator's password was closed.");
    await expect(runAsAdministrator("ufw 'x'", program("nobody", "exit 127"))).rejects.toThrow(`In a terminal you can do it yourself: sudo sh -c 'ufw '\\''x'\\'''`);
    await expect(runAsAdministrator("true", path.join(dir, "missing"))).rejects.toThrow("couldn't ask for an administrator's password");
    await expect(runAsAdministrator("exit 3", program("yes", 'exec "$@"'))).rejects.toThrow("The firewall didn't take the rule.");
  });
});
