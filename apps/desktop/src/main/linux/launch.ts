/** How this ARIA is started on Linux: by you, by your desktop when you sign in, and for the quick prompt. */
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface Program {
  packaged: boolean;
  execPath: string;
  /** The app's own folder, which Electron is told when ARIA runs from its source. */
  appPath: string;
  env: NodeJS.ProcessEnv;
}

/** The program and what it needs to be told. An AppImage is started by its own file: what it runs from is gone when it stops. */
export function ownCommand({ packaged, execPath, appPath, env }: Program): string[] {
  if (!packaged) return [execPath, appPath];
  return [env.APPIMAGE || execPath];
}

/** The same as you'd type it: by its name alone when that finds it. */
export function typedCommand(program: Program, ...args: string[]): string {
  const [first = "", ...rest] = ownCommand(program);
  const name = path.basename(first);
  const byName = (program.env.PATH ?? "").split(":").find((dir) => dir && existsSync(path.join(dir, name)));
  const short = program.packaged && byName && samePlace(path.join(byName, name), first) ? name : first;
  return [short, ...rest, ...args].map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)).join(" ");
}

const samePlace = (a: string, b: string): boolean => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
};

/** One word of a desktop file's `Exec`: in double quotes, with what has a meaning there taken off it. */
const execWord = (word: string): string => {
  const plain = word.replaceAll("%", "%%");
  if (/^[\w@+=:,./%-]+$/.test(plain)) return plain;
  // Once for the quotes, and once more because it's a value in a desktop file.
  return `"${plain.replace(/["`$\\]/g, "\\$&").replaceAll("\\", "\\\\")}"`;
};

export interface Autostart {
  /** The folder of your desktop's own (`~/.config/autostart`). */
  dir: string;
  /** The name of the menu entry, without `.desktop`. */
  id: string;
  name: string;
  icon: string;
  command: readonly string[];
  /** Runs from its source: it leaves the entry of an installed ARIA alone. */
  fromSource: boolean;
}

export const autostartDir = (env: NodeJS.ProcessEnv, home: string): string => path.join(env.XDG_CONFIG_HOME?.startsWith("/") ? env.XDG_CONFIG_HOME : path.join(home, ".config"), "autostart");

export function autostartEntry({ icon, name, command }: Pick<Autostart, "icon" | "name" | "command">, args: readonly string[]): string {
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name}`,
    `Comment=Starts ${name} when you sign in`,
    `Exec=${[...command, ...args].map(execWord).join(" ")}`,
    // Once ARIA is gone, your desktop skips this.
    `TryExec=${command[0]!.replaceAll("\\", "\\\\")}`,
    `Icon=${icon}`,
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");
}

/** Writes the entry that starts ARIA when you sign in, or takes it away. */
export function setAutostart(autostart: Autostart, on: boolean, args: readonly string[]): void {
  const file = path.join(autostart.dir, `${autostart.id}.desktop`);
  if (autostart.fromSource && existsSync(file)) {
    const other = /^TryExec=(.*)$/m.exec(readFileSync(file, "utf8"))?.[1];
    if (other && other !== autostart.command[0] && existsSync(other)) return;
  }
  if (!on) {
    rmSync(file, { force: true });
    return;
  }
  const entry = autostartEntry(autostart, args);
  if (existsSync(file) && readFileSync(file, "utf8") === entry) return;
  mkdirSync(autostart.dir, { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.new`, entry);
  renameSync(`${file}.new`, file);
}
