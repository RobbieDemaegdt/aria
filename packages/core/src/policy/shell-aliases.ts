/**
 * Resolves git/gh aliases and repository branch/push metadata for a shell permission check so both worker tasks and
 * the Conductor chat evaluate commands with full alias expansion.
 */
import type { PermissionAsk } from "../runtime/types.ts";
import { commandParts } from "../tasks/policy.ts";
import { checkedOutBranch, gitAliases, gitExternals, pushSettings } from "../tasks/worktrees.ts";
import { GIT_COMMANDS, readGhAliases } from "./aliases.ts";
import { parseCommand } from "./command.ts";
import type { WorkerPolicyContext } from "./worker.ts";

export async function aliasesFor(
  ask: Extract<PermissionAsk, { kind: "shell" }>,
  worktree: string,
): Promise<Pick<WorkerPolicyContext, "gitAliases" | "gitExternals" | "ghAliases" | "checkedOut" | "pushSettings">> {
  const parsed = commandParts(ask).flatMap((part) => {
    const command = parseCommand(part, ask.shellType);
    return [command, command?.withEmpty];
  });
  const where = ask.cwd ?? worktree;
  const unknownGit = parsed.some((p) => p?.program === "git" && p.words[0] !== undefined && !GIT_COMMANDS.has(p.words[0]));
  const pushing = unknownGit || parsed.some((p) => p?.program === "git" && p.words[0] === "push");
  const gh = parsed.some((p) => p?.program === "gh");
  const [aliases, externals, branch, settings] = await Promise.all([
    unknownGit ? gitAliases(where) : undefined,
    unknownGit ? gitExternals(where).then((read) => read ?? null) : undefined,
    pushing ? checkedOutBranch(where) : undefined,
    pushing ? pushSettings(where).then((read) => read ?? null) : undefined,
  ]);
  return {
    ...(aliases ? { gitAliases: aliases } : {}),
    ...(externals !== undefined ? { gitExternals: externals } : {}),
    ...(branch ? { checkedOut: branch } : {}),
    ...(settings !== undefined ? { pushSettings: settings } : {}),
    ...(gh ? { ghAliases: readGhAliases() } : {}),
  };
}
