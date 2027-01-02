/** Other programs ARIA starts on a Linux desktop: a firewall's own, one that asks for an administrator, and a terminal to sign in with. */
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";

/** What a program said, and what it ended with. Rejects when it isn't there or doesn't end. */
export function runProgram(program: string, args: readonly string[], timeoutMs = 10_000): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    // Its own words, not your language's: ARIA reads them.
    execFile(program, args, { timeout: timeoutMs, encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }, (error, stdout) => {
      if (!error) resolve({ code: 0, stdout });
      else if (typeof error.code === "number") resolve({ code: error.code, stdout });
      else reject(new Error(`${program} didn't answer (${error.code ?? error.signal ?? "stopped"})`));
    });
  });
}

/** What `pkexec` ends with when you closed its question, and when it couldn't ask or you may not. */
const REFUSED = 126;
const NOT_ALLOWED = 127;

/** Runs a script as administrator: your desktop asks for the password, and shows what it's for. You have two minutes. */
export async function runAsAdministrator(script: string, pkexec = "pkexec"): Promise<void> {
  const byHand = `In a terminal you can do it yourself: sudo sh -c ${quote(script)}`;
  let code: number;
  try {
    ({ code } = await runProgram(pkexec, ["/bin/sh", "-c", script], 120_000));
  } catch {
    throw new Error(`Nothing changed: ARIA couldn't ask for an administrator's password here. ${byHand}`);
  }
  if (code === 0) return;
  if (code === REFUSED) throw new Error("Nothing changed: the question for an administrator's password was closed.");
  if (code === NOT_ALLOWED) throw new Error(`Nothing changed: this desktop didn't let ARIA ask for an administrator's password. ${byHand}`);
  throw new Error(`The firewall didn't take the rule. ${byHand}`);
}

const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** The terminals ARIA knows, and what stands between each and the program it runs. The first is your desktop's own choice. */
const TERMINALS: ReadonlyArray<[program: string, ...before: string[]]> = [
  ["xdg-terminal-exec"],
  ["ptyxis", "--"],
  ["gnome-terminal", "--"],
  ["kgx", "--"],
  ["konsole", "-e"],
  ["xfce4-terminal", "-x"],
  ["mate-terminal", "-x"],
  ["cosmic-term", "-e"],
  ["ghostty", "-e"],
  ["kitty"],
  ["foot"],
  ["alacritty", "-e"],
  ["wezterm", "start", "--"],
  ["lxterminal", "-e"],
  // Debian's own choice. Last, since it's often xterm where there's a better one too.
  ["x-terminal-emulator", "-e"],
  ["xterm", "-e"],
];

/** Where a program is on PATH. */
export function findProgram(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env.PATH ?? "").split(":")) {
    if (!dir) continue;
    const file = path.join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      // Not here.
    }
  }
  return undefined;
}

/** The command that opens a terminal with `command` in it, which stays open after that. Undefined without a terminal ARIA knows. */
export function terminalCommand(command: readonly string[], env: NodeJS.ProcessEnv = process.env): [string, ...string[]] | undefined {
  for (const [name, ...before] of TERMINALS) {
    const program = findProgram(name, env);
    // Your own shell goes on, so what was said stays there to read.
    if (program) return [program, ...before, "/bin/sh", "-c", '"$@"; exec "${SHELL:-/bin/sh}"', "sh", ...command];
  }
  return undefined;
}

/** Opens a terminal of its own, which stays when ARIA quits. False when there's none. */
export function openTerminal(command: readonly string[], env: NodeJS.ProcessEnv = process.env): boolean {
  const found = terminalCommand(command, env);
  if (!found) return false;
  const [program, ...args] = found;
  const child = spawn(program, args, { detached: true, stdio: "ignore", env });
  child.on("error", () => {
    // It was there a moment ago. The page says what to type as well.
  });
  child.unref();
  return true;
}
