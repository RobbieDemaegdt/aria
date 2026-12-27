/**
 * The PC's folders, for picking one from another device (docs/lan-access-plan.md, D102), where Windows' own dialog can't open.
 * Only from your home folder and your project roots down, and without the places that hold credentials.
 */
import { existsSync, readdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PcFolders } from "@aria/protocol";
import { reachesSecrets } from "../policy/sandbox.ts";

/** More than a phone shows anyway. */
const FOLDERS_MAX = 500;

const inside = (dir: string, parent: string): boolean => {
  const rel = path.relative(parent, dir);
  return rel === "" || (!/^\.\.(?:[\\/]|$)/.test(rel) && !path.isAbsolute(rel));
};
const real = (dir: string): string | undefined => {
  try {
    return realpathSync.native(dir);
  } catch {
    return undefined;
  }
};

export interface FolderPlaces {
  roots: readonly string[];
  protectedDirs: readonly string[];
  home?: string;
}

/** The folder as it really is, when it's one that may be shown. Throws otherwise. */
export function pcFolder(folder: string, { roots, protectedDirs, home = os.homedir() }: FolderPlaces): string {
  const resolved = real(folder);
  const starts = [home, ...roots].flatMap((place) => real(place) ?? []);
  const ok = resolved !== undefined && path.isAbsolute(folder) && starts.some((start) => inside(resolved, start));
  // A start is there to go down from, also when it has something secret in it (the home folder does).
  if (!ok || (!starts.includes(resolved) && reachesSecrets(resolved, protectedDirs, home))) throw new Error("That folder can't be opened from another device.");
  return resolved;
}

/** What's in a folder, or without one, where you can start. */
export function listPcFolders(folder: string | undefined, places: FolderPlaces): PcFolders {
  const { roots, protectedDirs, home = os.homedir() } = places;
  const entry = (dir: string, name = path.basename(dir)) => ({ path: dir, name, repo: existsSync(path.join(dir, ".git")) });
  if (folder === undefined) {
    const starts = [...new Set([...roots, home].flatMap((place) => real(place) ?? []))];
    return { folders: starts.map((dir) => entry(dir, dir)) };
  }
  const here = pcFolder(folder, places);
  const starts = [home, ...roots].flatMap((place) => real(place) ?? []);
  const folders = readdirSync(here, { withFileTypes: true })
    // A link can lead anywhere: it isn't followed.
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("$") && e.name !== "node_modules")
    .map((e) => path.join(here, e.name))
    .filter((dir) => !reachesSecrets(dir, protectedDirs, home))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }))
    .slice(0, FOLDERS_MAX);
  const parent = path.dirname(here);
  return { path: here, ...(parent !== here && starts.some((start) => inside(parent, start)) ? { parent } : {}), folders: folders.map((dir) => entry(dir)) };
}
