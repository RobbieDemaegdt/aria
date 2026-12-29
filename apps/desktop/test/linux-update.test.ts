import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { installerNameFor } from "@aria/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appIdentity } from "../src/main/identity";
import { canReplace, installPackage, leaveAppImage, packageOf, proxyFor, replaceAppImage, updateFailedIn, whyNot } from "../src/main/linux/update";

const appDir = path.resolve(import.meta.dirname, "..");
let dir = "";
const others: ChildProcess[] = [];
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "aria-update-"));
});
afterEach(() => {
  for (const child of others.splice(0)) child.kill();
  rmSync(dir, { recursive: true, force: true });
});

const read = (...parts: string[]) => readFileSync(path.join(appDir, ...parts), "utf8").replace(/\r\n/g, "\n");
const stable = read("electron-builder.yml");
const preview = read("electron-builder.preview.yml");
/** What a section of the file says for a key: `section("deb", stable, "artifactName")`. */
const section = (name: string, yml: string, key: string) => {
  const body = new RegExp(`^${name}:\\n((?:[ #].*\\n|\\n)*)`, "m").exec(yml)?.[1] ?? "";
  return new RegExp(`^  ${key}:\\s*"?([^"\\n]*)"?$`, "m").exec(body)?.[1];
};

describe("the names of the Linux packages", () => {
  const files = [
    { yml: stable, version: "0.8.0" },
    { yml: preview, version: "0.8.0-beta.1" },
  ];
  it("are the ones ARIA looks for in a release", () => {
    for (const { yml, version } of files) {
      const named = (kind: string, arch: string, ext: string) => section(kind, yml, "artifactName")!.replace("${version}", version).replace("${arch}", arch).replace("${ext}", ext);
      expect(named("deb", "amd64", "deb")).toBe(installerNameFor(version, "deb-x64"));
      expect(named("deb", "arm64", "deb")).toBe(installerNameFor(version, "deb-arm64"));
      expect(named("rpm", "x86_64", "rpm")).toBe(installerNameFor(version, "rpm-x64"));
      expect(named("rpm", "aarch64", "rpm")).toBe(installerNameFor(version, "rpm-arm64"));
      expect(named("appImage", "x86_64", "AppImage")).toBe(installerNameFor(version, "appimage-x64"));
      expect(named("appImage", "arm64", "AppImage")).toBe(installerNameFor(version, "appimage-arm64"));
    }
  });

  it("are one with the program, the menu entry and the window", () => {
    for (const { yml, version } of files) {
      const { linuxId, linuxName } = appIdentity(version);
      expect(section("linux", yml, "executableName")).toBe(linuxName);
      expect(section("deb", yml, "packageName")).toBe(linuxName);
      expect(section("rpm", yml, "packageName")).toBe(linuxName);
      expect(section("extraMetadata", yml, "desktopName")).toBe(`${linuxId}.desktop`);
    }
    const dist = read("scripts", "dist.mjs");
    // Lists in the two files are added together: a file of ARIA's own in one would be in ARIA Preview's package too.
    for (const { yml } of files) expect(yml).not.toMatch(/=\/(?:usr|opt)\//);
    expect(dist).toContain("actions/${names.ID}.update.policy");
    for (const { version } of files) for (const name of Object.values(appIdentity(version)).filter((v) => /^(dev\.aria\.ARIA|aria-)/.test(String(v)))) expect(dist).toContain(`"${name}"`);
  });
});

describe("what ARIA was installed from", () => {
  const program = { packaged: true, execPath: "/opt/ARIA/aria-desktop", appPath: "/opt/ARIA/resources/app.asar", env: {} };
  const nobody = () => undefined;
  const never = () => false;
  it("is what its program belongs to", () => {
    const dpkg = (name: string) => (name === "dpkg-query" ? "aria-desktop: /opt/ARIA/aria-desktop" : undefined);
    const rpm = (name: string) => (name === "rpm" ? "aria-desktop" : undefined);
    expect(packageOf(program, "aria-desktop", "x64", dpkg, never)).toBe("deb-x64");
    expect(packageOf(program, "aria-desktop", "arm64", dpkg, never)).toBe("deb-arm64");
    expect(packageOf(program, "aria-desktop", "x64", rpm, never)).toBe("rpm-x64");
    expect(packageOf({ ...program, env: { APPIMAGE: "/home/me/ARIA.AppImage" } }, "aria-desktop", "x64", dpkg, never)).toBe("appimage-x64");
  });
  it("is nothing for a copy of one's own, another app's program, another machine, and a system that's an image", () => {
    expect(packageOf(program, "aria-desktop", "x64", nobody, never)).toBeUndefined();
    expect(packageOf({ ...program, packaged: false, env: { APPIMAGE: "/x" } }, "aria-desktop", "x64", nobody, never)).toBeUndefined();
    expect(packageOf(program, "aria-desktop", "x64", () => "aria-preview-desktop: /opt/x", never)).toBeUndefined();
    expect(packageOf(program, "aria-desktop", "ia32", () => "aria-desktop", never)).toBeUndefined();
    expect(packageOf(program, "aria-desktop", "x64", () => "aria-desktop", (file) => file === "/run/ostree-booted")).toBeUndefined();
  });
});

describe("an AppImage's environment", () => {
  it("stays with ARIA: what it starts gets the system's own", () => {
    const env: NodeJS.ProcessEnv = {
      APPDIR: "/tmp/.mount_ARIA1", APPIMAGE: "/home/me/ARIA.AppImage", ARGV0: "./ARIA.AppImage", OWD: "/home/me", HOME: "/home/me",
      PATH: "/tmp/.mount_ARIA1:/tmp/.mount_ARIA1/usr/sbin:/usr/bin:/bin", LD_LIBRARY_PATH: "/tmp/.mount_ARIA1/usr/lib",
      XDG_DATA_DIRS: "/tmp/.mount_ARIA1/usr/share/::/usr/share/gnome:/usr/share/", GSETTINGS_SCHEMA_DIR: "/tmp/.mount_ARIA1/usr/share/glib-2.0/schemas:/my/schemas",
    };
    leaveAppImage(env);
    expect(env).toEqual({ HOME: "/home/me", PATH: "/usr/bin:/bin", XDG_DATA_DIRS: "/usr/share/gnome:/usr/share/", GSETTINGS_SCHEMA_DIR: "/my/schemas" });
    const plain = { PATH: "/usr/bin", LD_LIBRARY_PATH: "/mine" };
    leaveAppImage(plain);
    expect(plain).toEqual({ PATH: "/usr/bin", LD_LIBRARY_PATH: "/mine" });
  });
});

describe("words and settings on the way", () => {
  it("passes on a proxy that curl can use, and nothing else", () => {
    expect(proxyFor("DIRECT")).toBeUndefined();
    expect(proxyFor("PROXY proxy.example:8080; DIRECT")).toBe("http://proxy.example:8080");
    expect(proxyFor("HTTPS proxy.example:443")).toBe("https://proxy.example:443");
    expect(proxyFor("SOCKS5 proxy.example:1080")).toBeUndefined();
    expect(proxyFor("PROXY a b")).toBeUndefined();
    expect(proxyFor("PROXY $(id):80")).toBeUndefined();
  });
  it("says why an update didn't happen, also after a restart", () => {
    expect(whyNot(126, "deb-x64")).toContain("was closed");
    expect(whyNot(127, "deb-x64", "/c/a.deb")).toContain("sudo apt install '/c/a.deb'");
    expect(whyNot(127, "rpm-x64", "/c/a.rpm")).toContain("sudo dnf install '/c/a.rpm'");
    expect(updateFailedIn(["/opt/ARIA/aria-desktop", "--update-failed=21:0.8.0-beta.2"], "deb-x64")).toEqual({ version: "0.8.0-beta.2", reason: whyNot(21, "deb-x64") });
    for (const word of ["--update-failed=", "--update-failed=x:0.8.0", "--update-failed=21:nope", "--startup"]) expect(updateFailedIn([word], "deb-x64"), word).toBeUndefined();
  });
});

describe.skipIf(process.platform === "win32")("installing", () => {
  const script = (name: string, text: string) => {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${text}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  /** Stands in for the ARIA that quits, and for the one that's started after it. */
  function aria() {
    const child = spawn("sleep", ["60"]);
    others.push(child);
    // It's gone for the others once it's been waited for, which Node does.
    return { pid: child.pid!, quit: vi.fn(() => void child.kill()) };
  }
  const said = () => (existsSync(path.join(dir, "said")) ? readFileSync(path.join(dir, "said"), "utf8") : "");
  /** pkexec as a program that just runs the other one, or ends as you say. */
  const options = (helper: string, pkexec = 'exec "$@"') => {
    mkdirSync(path.join(dir, "bin"), { recursive: true });
    const it = aria();
    const command = [script("aria again", `printf '%s|' again "$@" >> '${dir}/said'`), "/my app"];
    script("bin/pkexec", pkexec);
    return { ...it, package: "deb-x64" as const, file: "/c/a.deb", version: "0.8.0", command, helper: script("helper", helper), env: { PATH: `${dir}/bin:/usr/bin:/bin` }, log: vi.fn() };
  };

  it("asks for a version, quits when the package is right, and starts ARIA again after it", async () => {
    const run = options(`printf '%s|' "$@" >> '${dir}/said'; echo READY; while [ -d /proc/$3 ]; do sleep 0.05; done; echo installed >> '${dir}/said'`);
    await installPackage({ ...run, proxy: "http://p:1" });
    expect(run.quit).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(said()).toBe(`0.8.0|/c/a.deb|${run.pid}|http://p:1|installed\nagain|/my app|`), { timeout: 5_000 });
  });

  it("leaves ARIA running when you close the question, or the package isn't right", async () => {
    const closed = options("exit 0", "exit 126");
    await expect(installPackage(closed)).rejects.toThrow("was closed, so nothing was installed");
    const wrong = options("echo 'The download is not it.' >&2; exit 13");
    await expect(installPackage(wrong)).rejects.toThrow("isn't the package GitHub has");
    expect(wrong.log).toHaveBeenCalledWith("The download is not it.");
    const none = options("exit 0");
    rmSync(path.join(dir, "bin", "pkexec"));
    await expect(installPackage({ ...none, env: { PATH: path.join(dir, "bin") } })).rejects.toThrow("In a terminal you can install it yourself");
    for (const run of [closed, wrong, none]) expect(run.quit).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(said()).toBe("");
  });

  it("starts the old ARIA again when the package manager failed, and tells it", async () => {
    const run = options("echo READY; while [ -d /proc/$3 ]; do sleep 0.05; done; exit 21");
    await installPackage(run);
    await vi.waitFor(() => expect(said()).toBe("again|/my app|--update-failed=21:0.8.0|"), { timeout: 5_000 });
  });

  it("puts a new AppImage in the old one's place, and starts it once ARIA is gone", async () => {
    const appImage = script("ARIA.AppImage", "exit 1");
    chmodSync(appImage, 0o744);
    const file = path.join(dir, "download");
    writeFileSync(file, `#!/bin/sh\nprintf 'new|%s|' "$@" >> '${dir}/said'\n`);
    expect(canReplace(appImage)).toBe(true);
    const it = aria();
    replaceAppImage({ ...it, file, appImage, command: [appImage, "x"], env: process.env });
    expect(it.quit).toHaveBeenCalledOnce();
    expect(readFileSync(appImage, "utf8")).toContain("new|");
    expect(statSync(appImage).mode & 0o777).toBe(0o744);
    expect(readdirSync(dir).filter((name) => name.endsWith(".new"))).toEqual([]);
    await vi.waitFor(() => expect(said()).toBe("new|x|"), { timeout: 5_000 });
  });

  it("keeps the old AppImage when the new one can't be put there", () => {
    const appImage = script("ARIA.AppImage", "exit 1");
    const it = aria();
    expect(() => replaceAppImage({ ...it, file: path.join(dir, "missing"), appImage, command: [appImage], env: process.env })).toThrow("couldn't replace");
    expect(readFileSync(appImage, "utf8")).toContain("exit 1");
    expect(it.quit).not.toHaveBeenCalled();
    expect(canReplace(path.join(dir, "nope"))).toBe(false);
  });
});
