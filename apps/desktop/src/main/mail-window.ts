/**
 * An email in an Edge window of its own, without tabs or an address bar (docs/outlook-app-plan.md, D127), on Windows and when you chose it. The new
 * Outlook has no way to be asked for one email. Nothing goes through a command line. No Electron import.
 */
import { spawn as spawnProgram } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { validateOutlookWebLink } from "@aria/core";
import type { OutlookOpenIn } from "@aria/protocol";

/** Whether this page goes in a window of its own: an email of Outlook's, on Windows, with that chosen. The setting is read only for an email. */
export const goesInMailWindow = (url: string, platform: NodeJS.Platform, openIn: () => OutlookOpenIn): boolean =>
  platform === "win32" && validateOutlookWebLink(url) !== undefined && openIn() === "window";

/** Edge, where its installer puts it: for everyone, or for you alone. */
export function findEdge(env: NodeJS.ProcessEnv = process.env, exists: (file: string) => boolean = existsSync): string | undefined {
  return [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA]
    .filter((folder): folder is string => !!folder)
    .map((folder) => path.win32.join(folder, "Microsoft", "Edge", "Application", "msedge.exe"))
    .find((file) => exists(file));
}

/** False when Edge isn't there or doesn't start: the page then goes to the browser. */
export function openMailWindow(url: string, edge: string | undefined = findEdge(), spawn: typeof spawnProgram = spawnProgram): Promise<boolean> {
  if (!edge) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const child = spawn(edge, [`--app=${url}`], { detached: true, stdio: "ignore" });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}
