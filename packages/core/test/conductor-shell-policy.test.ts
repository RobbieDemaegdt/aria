import path from "node:path";
import os from "node:os";
import { describe, expect, it } from "vitest";
import { evaluateConductorShell, type ConductorShellContext } from "../src/conductor/shell-policy.ts";
import { commandIdentity, parseCommand } from "../src/policy/command.ts";
import type { PermissionAsk } from "../src/runtime/types.ts";

const PROJECT = path.join(os.tmpdir(), "aria-conductor-proj");
const DATA_DIR = path.join(os.tmpdir(), "aria-conductor-data");

function shellAsk(command: string, over: Partial<Extract<PermissionAsk, { kind: "shell" }>> = {}): Extract<PermissionAsk, { kind: "shell" }> {
  return {
    kind: "shell",
    command,
    segments: [command],
    cwd: PROJECT,
    possiblePaths: [],
    possibleUrls: [],
    ...over,
  };
}

function makeCtx(over: Partial<ConductorShellContext> = {}): ConductorShellContext {
  return {
    readableRoots: [PROJECT],
    defaultCwd: PROJECT,
    protectedDirs: [DATA_DIR],
    rules: [],
    grants: [],
    ...over,
  };
}

describe("evaluateConductorShell", () => {
  it("auto-approves safe read-only commands inside registered projects", () => {
    for (const cmd of ["git status", "git log -n 5", "git diff --stat", "Get-ChildItem src", "ls", "git --version", "gh auth status", "node --version"]) {
      expect(evaluateConductorShell(shellAsk(cmd), makeCtx()).effect, cmd).toBe("auto");
    }
  });

  it("asks for mutating commands, tests, builds, and unlisted programs", () => {
    for (const cmd of ["npm test", "npm install lodash", "git commit -m 'msg'", "dotnet build", "node script.js"]) {
      const res = evaluateConductorShell(shellAsk(cmd), makeCtx());
      expect(res.effect, cmd).toBe("ask");
      if (res.effect === "ask") {
        expect(res.request.everyTime).toBeUndefined();
        expect(res.request.grants.length).toBeGreaterThan(0);
      }
    }
  });

  it("asks when a safe read command targets a folder outside registered projects", () => {
    const outside = path.join(os.tmpdir(), "outside-folder");
    const res = evaluateConductorShell(shellAsk("git status", { cwd: outside }), makeCtx());
    expect(res.effect).toBe("ask");
  });

  it("enforces everyTime=true on destructive and sensitive commands without session grants or offers", () => {
    for (const cmd of ["rm -rf dist", "Remove-Item -Recurse -Force build", "git reset --hard", "git push --force origin main", "git push origin main", "gh pr merge 12"]) {
      const res = evaluateConductorShell(shellAsk(cmd), makeCtx());
      expect(res.effect, cmd).toBe("ask");
      if (res.effect === "ask") {
        expect(res.request.everyTime).toBe(true);
        expect(res.request.grants).toEqual([]);
        expect(res.offer).toBeUndefined();
      }
    }
  });

  it("refuses commands with invisible/bidi characters or targeting ARIA data/credential dirs", () => {
    expect(evaluateConductorShell(shellAsk("git status\u202e"), makeCtx()).effect).toBe("never");
    expect(evaluateConductorShell(shellAsk(`Get-Content "${path.join(DATA_DIR, "aria.db")}"`), makeCtx()).effect).toBe("never");
    expect(evaluateConductorShell(shellAsk("cat", { possiblePaths: [path.join(os.homedir(), ".ssh", "id_rsa")] }), makeCtx()).effect).toBe("never");
  });

  it("honors PolicyStore Auto, Ask, and Never rules (ignoring sandboxed-only rules)", () => {
    const rules = [
      { id: "r1", match: "npm test", effect: "auto" as const },
      { id: "r2", match: "git status", effect: "ask" as const, note: "Always check status manually" },
      { id: "r3", match: "curl", effect: "never" as const, note: "No curl" },
      { id: "r4", match: "npm run lint", effect: "auto" as const, scope: "sandboxed" as const },
    ];
    expect(evaluateConductorShell(shellAsk("npm test"), makeCtx({ rules })).effect).toBe("auto");
    expect(evaluateConductorShell(shellAsk("git status"), makeCtx({ rules })).effect).toBe("ask");
    expect(evaluateConductorShell(shellAsk("curl https://example.com"), makeCtx({ rules })).effect).toBe("never");
    expect(evaluateConductorShell(shellAsk("npm run lint"), makeCtx({ rules })).effect).toBe("ask");
  });

  it("honors active session grants for non-destructive commands", () => {
    const parsed = parseCommand("npm test", "powershell")!;
    const id = commandIdentity(parsed, PROJECT);
    const grants = [{ id: "g1", ...id, label: "npm test", at: Date.now() }];
    expect(evaluateConductorShell(shellAsk("npm test"), makeCtx({ grants })).effect).toBe("auto");
    // Different cwd does not match the grant.
    expect(evaluateConductorShell(shellAsk("npm test", { cwd: path.join(PROJECT, "sub") }), makeCtx({ grants })).effect).toBe("ask");
  });

  it("handles POSIX bash commands and detects bash subshells/destructive flags", () => {
    const okBash = evaluateConductorShell(shellAsk("git status --short", { shell: "bash" }), makeCtx());
    expect(okBash.effect).toBe("auto");

    const subshell = evaluateConductorShell(shellAsk("echo $(whoami)", { shell: "bash" }), makeCtx());
    expect(subshell.effect).toBe("ask");
    if (subshell.effect === "ask") expect(subshell.request.everyTime).toBe(true);

    const rmBash = evaluateConductorShell(shellAsk("rm -rfv ./tmp", { shell: "bash" }), makeCtx());
    expect(rmBash.effect).toBe("ask");
    if (rmBash.effect === "ask") expect(rmBash.request.everyTime).toBe(true);
  });
});
