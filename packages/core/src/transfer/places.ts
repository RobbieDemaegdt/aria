/**
 * What a setting points at on one computer, by names that travel (docs/settings-transfer-plan.md, "Numbers and folders that differ per
 * computer"): a project by its repository, a folder of your home by `~`.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import type { Project } from "@aria/protocol";
import { pathKey } from "../util/paths.ts";
import { insideDir, isHere } from "../util/places.ts";

/** A project here, or one that will be once the file's project folders are added (no id yet). */
export type PlacedProject = Pick<Project, "name" | "path" | "host" | "owner" | "repo"> & { id?: number; hidden?: boolean };

const plainRef = (project: PlacedProject): string =>
  project.owner && project.repo ? `${project.host ?? "github.com"}/${project.owner}/${project.repo}` : project.name;

/**
 * Projects by name. Two clones of one repository, or two folders of one name, get their folder's name added (`…/shop#shop-2`), so
 * each keeps its own settings; another computer that has only one of them takes it for that one.
 */
export class Projects {
  private readonly byRef = new Map<string, PlacedProject>();
  private readonly refs = new Map<PlacedProject, string>();
  private readonly plain = new Map<string, PlacedProject[]>();

  constructor(projects: readonly PlacedProject[]) {
    // One you removed from ARIA gives its name to one that's there.
    const sorted = [...projects].sort((a, b) => Number(a.hidden === true) - Number(b.hidden === true));
    for (const project of sorted) {
      const key = plainRef(project).toLowerCase();
      this.plain.set(key, [...(this.plain.get(key) ?? []), project]);
    }
    for (const same of this.plain.values()) {
      for (const project of same) {
        const shared = same.filter((other) => other.hidden === project.hidden).length > 1;
        let ref = shared ? `${plainRef(project)}#${path.basename(project.path)}` : plainRef(project);
        for (let n = 2; this.byRef.has(ref.toLowerCase()); n++) ref = `${plainRef(project)}#${path.basename(project.path)}-${n}`;
        this.byRef.set(ref.toLowerCase(), project);
        this.refs.set(project, ref);
      }
    }
  }

  /** What a project of this list is called in a file. */
  refOf(id: number): string | undefined {
    for (const [project, ref] of this.refs) if (project.id === id) return ref;
    return undefined;
  }

  /** The project a file means, if it's here. `hidden`: also one you removed from ARIA. */
  find(ref: string, { hidden = false } = {}): PlacedProject | undefined {
    const key = ref.toLowerCase();
    // Only a repository's: a folder can be called `c#`, and `c` is another one.
    const plain = key.includes("/") ? key.replace(/#[^#]*$/, "") : key;
    const found = this.byRef.get(key) ?? this.plain.get(key)?.[0] ?? (plain !== key && this.plain.get(plain)?.length === 1 ? this.plain.get(plain)![0] : undefined);
    return found && (hidden || found.hidden !== true) ? found : undefined;
  }
}

/** A folder or file of this computer, as a file names it. */
export function placeOut(target: string, home: string): string {
  if (!isHere(target) || !path.isAbsolute(target) || !insideDir(target, home)) return target;
  const rest = path.relative(path.resolve(home), path.resolve(target));
  return rest === "" ? "~" : `~/${rest.split(path.sep).join("/")}`;
}

/** A folder of another computer, `\\server\share`, in either spelling. */
export const isNetwork = (place: string): boolean => /^\s*[\\/]{2}/.test(place);

/** The place a file names, on this computer; undefined for another system's (`C:\…` on Linux) and for one that isn't a whole path. */
export function placeIn(place: string, home: string): string | undefined {
  if (/[\0\r\n]/.test(place)) return undefined;
  if (place === "~" || place.startsWith("~/")) return path.join(home, ...place.slice(1).split("/"));
  return isHere(place) && path.isAbsolute(place) ? path.resolve(place) : undefined;
}

/** Two names for the same place here. */
export function placeKey(place: string, home: string): string {
  const here = placeIn(place, home);
  return here === undefined ? place : pathKey(here);
}

/** Whether this computer has the program a server starts: a file, or a name on the PATH. One on another computer isn't looked for. */
export function hasProgram(command: string, env: NodeJS.ProcessEnv = process.env, exists: (file: string) => boolean = existsSync): boolean {
  if (isNetwork(command)) return true;
  if (/[\\/]/.test(command)) return !path.isAbsolute(command) || exists(command);
  const folders = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  const endings = process.platform === "win32" ? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";")] : [""];
  return folders.some((folder) => endings.some((ending) => exists(path.join(folder, command + ending))));
}
