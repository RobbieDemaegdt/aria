/**
 * Update now on a server (docs/linux-plan.md, "Installing and updating"). ARIA downloads the version and checks it, as the app does, and then
 * leaves a note that says which one. systemd sees the note and starts `aria-update` as `root`, which decides, installs it, and puts the
 * old one back when the new one doesn't come up. What went wrong comes back in a note as well: while this ARIA still runs, or when it
 * starts again.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cleanUntrustedText, DownloadError, type EngineOptions, type FetchLike, type ReleasePackage, type UpdateInstaller } from "@aria/core";

/** Why it wasn't installed, by the number `aria-update` (install/aria-update.sh) left, and what a program said about it. */
export function whyNot(code: number, said: string, command: string): string {
  // The installer says it on lines of its own, for a terminal.
  const words = cleanUntrustedText(said.replace(/\n\s*Then run this again.*$/s, "").replace(/\s*\n\s*/g, " "), 400).trim();
  const logs = `sudo ${command} logs, on the server, says more.`;
  switch (code) {
    case 11:
      return "That version isn't newer than the one on the server.";
    case 12:
      return "The server couldn't read GitHub's checksums for this version. Check its connection, and try again.";
    case 13:
    case 14:
      return "The download isn't what GitHub has for this version, so it wasn't installed.";
    case 15:
      return "There isn't enough room on the server's disk to install it.";
    case 16:
      return `This version needs something the server doesn't have yet. ${words}`;
    case 21:
      return `Its installer stopped, so nothing was changed. ${logs}`;
    case 22:
      return `It didn't keep running, so the server went back to the version before, with your data as it was.${words ? ` What it said: ${words.replace(/\.?$/, ".")}` : ""} ${logs}`;
    case 23:
      return "The server stopped in the middle of it, so nothing was changed. Try again.";
    default:
      return `The update couldn't be installed (${code}). ${logs}`;
  }
}

/** The note back, once: why the last update isn't here. */
export function takeAnswer(dir: string, command: string): { version: string; reason: string } | undefined {
  const file = path.join(dir, "result");
  let note: string;
  try {
    note = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  rmSync(file, { force: true });
  const [, version, code, said = ""] = /^(\S{1,100}) (\d{1,3})\n?([\s\S]*)$/.exec(note) ?? [];
  return version && code ? { version, reason: whyNot(Number(code), said, command) } : undefined;
}

export interface Asking {
  /** ARIA's own folder for it, which the systemd unit looks in (install/aria-update.path). */
  dir: string;
  command: string;
  /** Between two looks for the answer. */
  everyMs?: number;
  /** How long systemd may take to see the note. */
  seenMs?: number;
}

/** Leaves the note. An update that goes well stops this ARIA, so only what went wrong is ever heard. */
export async function askForUpdate({ dir, command, everyMs = 500, seenMs = 20_000 }: Asking, version: string): Promise<void> {
  const request = path.join(dir, "request");
  rmSync(path.join(dir, "result"), { force: true });
  // Whole or not at all: it's read as soon as it's there.
  writeFileSync(`${request}.new`, version, { mode: 0o600 });
  renameSync(`${request}.new`, request);
  const asked = Date.now();
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, everyMs).unref());
    const answer = takeAnswer(dir, command);
    if (answer) throw new DownloadError(answer.reason);
    if (Date.now() - asked > seenMs && existsSync(request)) {
      rmSync(request, { force: true });
      throw new DownloadError(`Nothing on the server took it up. This has it look again: sudo systemctl restart ${command}-update.path`);
    }
  }
}

/** What the engine needs for it. Only for a service that `install.sh` put there: another one has nobody to ask. */
export function updateOptions({ dir, command, fetch, arch = process.arch, unit = `/etc/systemd/system/${command}-update.path` }: Asking & { fetch: FetchLike; arch?: string; unit?: string }): Pick<
  EngineOptions,
  "updateCheckFetch" | "updateInstaller" | "updatePackage" | "updateFailed"
> {
  const pkg: ReleasePackage | null = arch === "x64" || arch === "arm64" ? `server-${arch}` : null;
  if (!pkg || !existsSync(unit)) return { updateCheckFetch: fetch, updatePackage: pkg };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const failed = takeAnswer(dir, command);
  const updateInstaller: UpdateInstaller = { fetch, dir, launch: (_file, version) => askForUpdate({ dir, command }, version) };
  return { updateCheckFetch: fetch, updatePackage: pkg, updateInstaller, ...(failed ? { updateFailed: failed } : {}) };
}
