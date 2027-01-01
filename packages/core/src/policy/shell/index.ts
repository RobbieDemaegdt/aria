/** Which shell a command is for, and that shell's reading of it. */
import type { PermissionAsk, ShellKind } from "../../runtime/types.ts";
import { isWindowsPlace } from "../../util/places.ts";
import { opaqueStatement, scanBash } from "./bash.ts";
import { scanPowerShell } from "./powershell.ts";
import type { ShellStatement } from "./types.ts";

export type { ShellStatement } from "./types.ts";

type ShellAsk = Extract<PermissionAsk, { kind: "shell" }>;

/** The shell of a request: the one the runtime names, else the one of the system the task's folder is on. */
export const shellOf = (ask: Pick<ShellAsk, "shell">, worktree: string): ShellKind => ask.shell ?? (isWindowsPlace(worktree) ? "powershell" : "bash");

/**
 * A line's commands, each with its arguments as the program gets them, read the way its shell reads it. A line for a shell ARIA doesn't
 * know is one command that can't be told.
 */
export function scanCommand(line: string, shell: ShellKind): ShellStatement[] {
  switch (shell) {
    case "powershell":
      return scanPowerShell(line);
    case "bash":
      return scanBash(line);
    default:
      return line.trim() ? [opaqueStatement(line, "it's for a shell ARIA doesn't know")] : [];
  }
}

/** Every argument of a line's commands as the programs get them (see scanCommand). */
export function shellArgs(segment: string, shell: ShellKind): string[] {
  return scanCommand(segment, shell).flatMap((statement) => statement.args);
}

/**
 * The commands a PowerShell request runs, each on its own: ARIA's reading of the whole line and the runtime's segments (split further
 * where one holds more than one command). Both count, so a command one of them misses is still seen.
 */
export function powerShellParts(ask: Pick<ShellAsk, "command" | "segments">): string[] {
  return [...new Set([ask.command, ...ask.segments].flatMap((text) => scanPowerShell(text).map((statement) => statement.text)))];
}

/**
 * The same for bash (or a shell ARIA doesn't know). The runtime leaves out redirections, variables and here-documents, so its segment is
 * a command ARIA has read already when their arguments are the same.
 */
export function bashStatements(ask: Pick<ShellAsk, "command" | "segments">, shell: ShellKind): ShellStatement[] {
  const found = scanCommand(ask.command, shell);
  const known = new Set(found.map((statement) => JSON.stringify(statement.args)));
  for (const segment of ask.segments) {
    for (const statement of scanCommand(segment, shell)) {
      const key = JSON.stringify(statement.args);
      if (known.has(key)) continue;
      known.add(key);
      found.push(statement);
    }
  }
  return found;
}
