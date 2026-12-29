/**
 * Where a path leads, on the system it belongs to. A task's folder says which system that is: `C:\wt\…` is Windows', `/home/…` and a
 * cloud task's `/workspaces` aren't, whatever ARIA itself runs on. So one set of rules holds on both, and its tests run on either.
 */
import { lstatSync, readdirSync, readlinkSync, realpathSync, type Dirent } from "node:fs";
import path from "node:path";

/** Node's path functions for the system this folder is on. */
export function pathsOf(dir: string): typeof path.posix {
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(dir)) return path.win32;
  // Two slashes can be a Windows share, written the other way.
  if (dir.startsWith("/") && !(path === path.win32 && dir.startsWith("//"))) return path.posix;
  return path;
}

/**
 * The same for a path of ARIA's own machine (a setting, a project). `/Users/sam` is a folder of the current drive on Windows, not
 * another system's.
 */
export const hostPathsOf = (dir: string): typeof path.posix => (pathsOf(dir) === path.win32 ? path.win32 : path);

/** Whether paths of this folder's system can be looked at here: a cloud task's can't. */
export const isHere = (dir: string): boolean => pathsOf(dir) === path;

/** Windows' paths are the same in any letter case. */
export const isWindowsPlace = (dir: string): boolean => pathsOf(dir) === path.win32;

export function insideDir(target: string, root: string): boolean {
  const p = pathsOf(root);
  // A Windows path isn't a file by that name in a Linux folder.
  if (p === path.posix && pathsOf(target) === path.win32) return false;
  const rel = p.relative(p.resolve(root), p.resolve(root, target));
  // Only a real parent step leaves the folder: `...` or `..foo` are names inside it (Go's `./...` pattern).
  return rel === "" || (!/^\.\.(?:[\\/]|$)/.test(rel) && !p.isAbsolute(rel));
}

/** Links that lead to links: more than this is a loop. */
const MAX_LINKS = 40;

/**
 * Where a path really is: links followed, also in the folders above it, and a link to something that isn't there (yet), since writing
 * through one makes the file it names. What doesn't exist has its name under the deepest folder that does. Undefined for a loop.
 */
export function realPlace(target: string, links = 0): string | undefined {
  const full = path.resolve(target);
  try {
    return realpathSync.native(full);
  } catch {
    // Not there, or a link to nothing.
  }
  let link: string | undefined;
  try {
    if (lstatSync(full).isSymbolicLink()) link = readlinkSync(full);
  } catch {
    // Not there at all.
  }
  if (link !== undefined) return links >= MAX_LINKS ? undefined : realPlace(path.resolve(path.dirname(full), link), links + 1);
  const parent = path.dirname(full);
  if (parent === full) return full;
  const real = realPlace(parent, links);
  return real === undefined ? undefined : path.join(real, path.basename(full));
}

/**
 * Inside the worktree, but not its `.git` link: rewriting it would point git at another repository's history. Windows
 * names it in other ways too: with trailing dots or spaces (`.git.`), with a stream (`.git:x`), or by its short 8.3
 * name (`GIT~1`, or `GI` + a hash + `~1` once names collide), so those are refused for the first folder level as well.
 */
export function insideWorktree(target: string, worktree: string): boolean {
  if (!insideDir(target, worktree)) return false;
  const p = pathsOf(worktree);
  const first = p.relative(p.resolve(worktree), p.resolve(worktree, target)).split(/[\\/]/)[0] ?? "";
  const name = first.replace(/:.*$/, "").replace(/[. ]+$/, "").toLowerCase();
  return name !== ".git" && !/^gi[^.]*~\d/.test(name);
}

/**
 * The place this path of the worktree really is, when a link takes it out of there (or to its `.git`); undefined when it stays inside.
 * A repository can bring such a link, and a read of `notes` is then a read of your key. The worktree itself may be reached through a
 * link. A loop leads nowhere anyone can name, so it counts as outside, by the path itself.
 */
export function leadsOut(target: string, worktree: string): string | undefined {
  if (!isHere(worktree)) return undefined;
  const full = path.resolve(worktree, target);
  const real = realPlace(full);
  if (real === undefined) return full;
  const home = realPlace(worktree);
  return home !== undefined && insideWorktree(real, home) ? undefined : real;
}

/** More entries than this and a pattern isn't followed any further. */
const MAX_FOUND = 20_000;

/**
 * A place outside the worktree that a file pattern (`*.ts`, `src/*\/notes`) can find, by a link among what's there now. It looks at every
 * entry where the pattern has a wildcard, matching or not. The pattern itself when there's too much to look at.
 */
export function patternLeadsOut(pattern: string, folder: string, worktree: string): string | undefined {
  if (!isHere(worktree)) return undefined;
  const parts = pattern.split(path === path.win32 ? /[\\/]+/ : /\/+/);
  let dirs = [path.resolve(folder, pattern.startsWith("/") ? "/" : ".")];
  let seen = 0;
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    const next: string[] = [];
    for (const dir of dirs) {
      if (!/[*?[]/.test(part)) {
        const place = path.join(dir, part);
        if (leadsOut(place, worktree) !== undefined) return place;
        next.push(place);
        continue;
      }
      let entries: Dirent[];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        // Not a folder, or not there: nothing to find.
        continue;
      }
      seen += entries.length;
      if (seen > MAX_FOUND) return pattern;
      for (const entry of entries) {
        const place = path.join(dir, entry.name);
        // `.git` is no link, and `*` doesn't find it by itself.
        if (entry.isSymbolicLink() && leadsOut(place, worktree) !== undefined) return place;
        if (entry.isDirectory() || entry.isSymbolicLink()) next.push(place);
      }
    }
    dirs = next;
  }
  return undefined;
}
