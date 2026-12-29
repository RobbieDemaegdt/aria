import { execa } from "execa";

/**
 * How a program is started that `endTree` ends with everything it started. On Linux that needs a process group of its own; Windows finds
 * a program's children by itself.
 */
export const OWN_GROUP = { detached: process.platform !== "win32" } as const;

/** Ends a program and what it started (git's `git-remote-https` outlives git otherwise). `kill`: only the program, when that can't be done. */
export function endTree(pid: number | undefined, kill: () => void): void {
  if (!pid) return kill();
  if (process.platform === "win32") {
    void execa("taskkill", ["/PID", String(pid), "/T", "/F"], { reject: false, windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // It has no group of its own, or it's gone already.
    kill();
  }
}
