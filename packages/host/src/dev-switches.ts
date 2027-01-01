/**
 * What an installed ARIA takes from outside itself. Its development switches can point the window at another page, or ARIA at another
 * database or MCP config, so an installed one drops them before anything reads them.
 */
import { existsSync } from "node:fs";
import path from "node:path";

/** Settings a packaged build keeps: nothing a test or a development run is the only reason for. */
const KEPT_IN_PACKAGED = new Set(["ARIA_LOG_LEVEL", "ARIA_WHISPER_BIN", "ARIA_WHISPER_MODEL", "ARIA_PASS_ENV"]);

/** Removes the development switches from a packaged build's environment (so core and child processes never see them either). */
export function dropDevSwitches(packaged: boolean, env: NodeJS.ProcessEnv): void {
  if (!packaged) return;
  for (const name of Object.keys(env)) {
    const upper = name.toUpperCase();
    if (upper === "ELECTRON_RENDERER_URL" || (upper.startsWith("ARIA_") && !KEPT_IN_PACKAGED.has(upper))) delete env[name];
  }
}

/** ARIA's own repository, when `from` is in it (a development run): never a project. */
export function ownRepo(from: string): string[] {
  let dir = from;
  for (let i = 0; i < 5; i++) {
    if (existsSync(path.join(dir, "PLAN.md")) && existsSync(path.join(dir, "apps", "desktop"))) return [dir];
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return [];
}
