import path from "node:path";
import { hostPathsOf } from "./places.ts";

/**
 * How ARIA compares folders: resolved, and on Windows case-insensitive, like Windows. JavaScript's lowercasing covers non-ASCII letters
 * too ("Café" and "CAFÉ"), which SQLite's NOCASE doesn't. On Linux `App` and `app` are two folders. (macOS' disks mostly don't tell them
 * apart either.)
 */
export const pathKey = (p: string): string => {
  const system = hostPathsOf(p);
  const full = system.resolve(p);
  return system === path.win32 || process.platform === "darwin" ? full.toLowerCase() : full;
};

export const samePath = (a: string, b: string): boolean => pathKey(a) === pathKey(b);
