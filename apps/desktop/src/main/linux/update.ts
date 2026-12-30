/**
 * Update now on Linux (docs/linux-plan.md, "Installing and updating"): which package this ARIA came from, and how the next one gets in its
 * place. A .deb or an .rpm belongs to root, so ARIA asks for a version, your desktop asks for a password, and a small program that came
 * with the package decides and installs (linux/aria-update.sh). An AppImage is a file of yours, and ARIA replaces it itself.
 */
import childProcess, { spawn } from "node:child_process";
import { accessSync, chmodSync, constants, copyFileSync, existsSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DownloadError, type ReleasePackage } from "@aria/core";
import type { Program } from "./launch.ts";

type Ask = (program: string, args: readonly string[]) => string | undefined;

/** What a program says, or nothing when it isn't there or doesn't know. */
const ask: Ask = (program, args) => {
  try {
    return childProcess.execFileSync(program, args, { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
};

/** What this ARIA was installed from, by asking who the program belongs to. Undefined: from source, unpacked, or in a way a release doesn't have. */
export function packageOf({ packaged, execPath, env }: Program, name: string, arch: string = process.arch, says: Ask = ask, exists = existsSync): ReleasePackage | undefined {
  if (!packaged || (arch !== "x64" && arch !== "arm64")) return undefined;
  if (env.APPIMAGE) return `appimage-${arch}`;
  // Fedora Silverblue and its like: the system is an image, and a package gets in it another way.
  if (exists("/run/ostree-booted")) return undefined;
  if (says("dpkg-query", ["--search", execPath])?.startsWith(`${name}:`)) return `deb-${arch}`;
  if (says("rpm", ["--query", "--file", "--queryformat", "%{NAME}", execPath]) === name) return `rpm-${arch}`;
  return undefined;
}

/** Whether ARIA may put another file in the place of its AppImage. */
export function canReplace(file: string): boolean {
  try {
    accessSync(file, constants.W_OK);
    accessSync(path.dirname(file), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * An AppImage's start script puts its own folders in front of these, for ARIA alone. The programs ARIA starts, your tasks' too, are the
 * system's own, and would load ARIA's libraries.
 */
export function leaveAppImage(env: NodeJS.ProcessEnv): void {
  const inside = env.APPDIR;
  if (!inside) return;
  for (const name of ["PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"]) {
    const kept = (env[name] ?? "").split(":").filter((dir) => dir && dir !== inside && !dir.startsWith(`${inside}/`));
    if (kept.length > 0) env[name] = kept.join(":");
    else delete env[name];
  }
  for (const name of ["APPDIR", "APPIMAGE", "ARGV0", "OWD"]) delete env[name];
}

export interface InstallOptions {
  package: ReleasePackage;
  /** The download, checked by ARIA. */
  file: string;
  version: string;
  /** How ARIA is started, for after it. */
  command: readonly string[];
  pid: number;
  /** The program that came with the package (`resources/aria-update`). */
  helper: string;
  /** Where GitHub is reached through, as Chromium says it: root's programs don't know your settings. */
  proxy?: string | undefined;
  env: NodeJS.ProcessEnv;
  quit(): void;
  log(text: string): void;
}

/** Said to the ARIA that starts after an update that didn't work: `--update-failed=21:0.8.0`. */
export const UPDATE_FAILED_SWITCH = "--update-failed=";

/** From here on ARIA has quit, and is started again whatever happened (aria-update.sh). */
const AFTER_ARIA = 20;

/** Why it wasn't installed, by what aria-update or pkexec ended with. */
export function whyNot(code: number, pkg: ReleasePackage, file?: string): string {
  switch (code) {
    case 126:
      return "The question for an administrator's password was closed, so nothing was installed.";
    case 127:
      return `This desktop couldn't ask for an administrator's password.${file ? ` In a terminal you can install it yourself: sudo ${pkg.startsWith("deb") ? "apt" : "dnf"} install '${file}'` : ""}`;
    case 11:
      return "That version isn't newer than the one that's installed.";
    case 12:
      return "GitHub's checksums for this version couldn't be read. Check your connection and try again.";
    case 13:
    case 14:
      return "The download isn't the package GitHub has for this version, so it wasn't installed.";
    case 15:
      return "There isn't enough room on the disk to install it.";
    case 20:
      return "ARIA didn't stop in time, so nothing was installed.";
    case 21:
      return "The system's package manager couldn't install it. /var/log/aria-update.log says why.";
    default:
      return `The update couldn't be installed (${code}).`;
  }
}

/** What `--update-failed=…` says, for the update bar. */
export function updateFailedIn(argv: readonly string[], pkg: ReleasePackage | undefined): { version: string; reason: string } | undefined {
  const said = argv.find((word) => word.startsWith(UPDATE_FAILED_SWITCH));
  const [, code, version] = /^(\d{1,3}):(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(said?.slice(UPDATE_FAILED_SWITCH.length) ?? "") ?? [];
  return version && pkg ? { version, reason: whyNot(Number(code), pkg) } : undefined;
}

/** `PROXY proxy.example:8080; DIRECT` as curl takes it. Only the kinds it can do without a word more. */
export function proxyFor(said: string): string | undefined {
  const [, kind, host] = /^(PROXY|HTTPS) ([0-9A-Za-z.-]+(?::\d{1,5})?)(?:;|$)/.exec(said.trim()) ?? [];
  return host && `${kind === "HTTPS" ? "https" : "http"}://${host}`;
}

/**
 * Outlives ARIA: it asks for the password, and starts ARIA again after it. With `sh -c`: helper, version, file, pid, proxy (or nothing), then
 * ARIA's own command. While ARIA still runs it only ends with what went wrong.
 */
const PACKAGE_SCRIPT = `helper=$1 version=$2 file=$3 pid=$4 proxy=$5; shift 5
pkexec "$helper" "$version" "$file" "$pid" \${proxy:+"$proxy"}
code=$?
if [ "$code" -ne 0 ]; then
  if [ "$code" -lt ${AFTER_ARIA} ] || [ "$code" -ge 100 ] || [ -d "/proc/$pid" ]; then exit "$code"; fi
  set -- "$@" "${UPDATE_FAILED_SWITCH}$code:$version"
fi
cd /
exec "$@" < /dev/null > /dev/null 2>&1`;

/** Starts ARIA again once this one is gone. */
const RESTART_SCRIPT = `pid=$1; shift
while [ -d "/proc/$pid" ]; do sleep 0.2; done
cd /
exec "$@" < /dev/null > /dev/null 2>&1`;

/** Has the package installed. Done when ARIA may quit for it; rejects, in words for you, when it isn't going to happen. */
export function installPackage(options: InstallOptions): Promise<void> {
  const { file, version, command, pid, helper, proxy, env, quit, log } = options;
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", ["-c", PACKAGE_SCRIPT, "aria-update", helper, version, file, String(pid), proxy ?? "", ...command], { detached: true, stdio: ["ignore", "pipe", "pipe"], env });
    let said = "";
    let ready = false;
    child.stdout.on("data", (chunk: Buffer) => {
      said += chunk.toString("utf8");
      if (ready || !/^READY$/m.test(said)) return;
      ready = true;
      child.unref();
      resolve();
      quit();
    });
    child.stderr.on("data", (chunk: Buffer) => log(chunk.toString("utf8").trim()));
    child.on("error", (error) => reject(error));
    // Not `exit`: that can come before the last of what it said, which is the reason.
    child.on("close", (code) => {
      if (!ready) reject(new DownloadError(whyNot(code ?? 0, options.package, file)));
    });
  });
}

/** Puts the new AppImage in the old one's place, whole or not at all, and starts it once this one is gone. */
export function replaceAppImage({ file, appImage, command, pid, env, quit }: Pick<InstallOptions, "file" | "command" | "pid" | "env" | "quit"> & { appImage: string }): void {
  const next = `${appImage}.new`;
  try {
    copyFileSync(file, next);
    chmodSync(next, (statSync(appImage).mode & 0o777) | 0o100);
    renameSync(next, appImage);
  } catch (error) {
    rmSync(next, { force: true });
    throw new DownloadError((error as NodeJS.ErrnoException).code === "ENOSPC" ? whyNot(15, "appimage-x64") : `ARIA couldn't replace ${appImage}.`);
  }
  spawn("/bin/sh", ["-c", RESTART_SCRIPT, "aria-restart", String(pid), ...command], { detached: true, stdio: "ignore", env }).unref();
  quit();
}
