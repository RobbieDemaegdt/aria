/** A home of its own, a repository with a worktree in it, and the real runtime, for the tests with a real sandbox. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";
import { ariaDirs, prepareAriaDirs, sandboxSpec, type AriaDirs } from "../src/policy/sandbox.ts";
import { CopilotRuntime, findBundledCopilotRuntime } from "../src/runtime/copilot.ts";
import { loginEnvironment, runtimeEnv } from "../src/runtime/environment.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { RuntimeModel, SandboxedResult, WorkerSandbox } from "../src/runtime/types.ts";

export const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The real runtime, whose sessions ask the scripted model. */
export class RealRuntime extends CopilotRuntime {
  constructor(modelUrl?: string) {
    super(
      (env) => {
      const client = new CopilotClient({
        mode: "coding-agent",
        runtime: RuntimeConnection.forSpawnedStdio({ env: { ...runtimeEnv(), ...env } }),
        observability: { logLevel: "warning" },
        github: { useLoggedInUser: false },
      });
      if (!modelUrl) return client;
      const create = client.createSession.bind(client);
      client.createSession = ((config: { model?: string; inference?: Record<string, unknown>; policy?: { allowedModels?: readonly string[] } }) => {
        const modelId = config.model ?? "fake-light";
        const qualified = `scripted/${modelId}`;
        return create({
          ...config,
          model: qualified,
          ...(config.policy?.allowedModels ? { policy: { ...config.policy, allowedModels: [qualified] } } : {}),
          inference: {
            ...config.inference,
            providers: [{ name: "scripted", type: "openai", baseUrl: modelUrl, apiKey: "none" }],
            models: [{ id: modelId, provider: "scripted", wireModel: modelId }],
          },
        } as never);
      }) as never;
      return client;
      },
      { bundled: () => findBundledCopilotRuntime() },
    );
  }

  /** As the engine starts it: with the known part of the environment. */
  async startFor(dirs: AriaDirs): Promise<void> {
    this.environment = runtimeEnv(await loginEnvironment());
    await this.start({ tempDir: dirs.tmp, environment: this.environment });
  }
  environment: Record<string, string> | undefined;

  /** Nobody is signed in, so Copilot has no models to list. These are only names: the scripted model answers for all of them. */
  override async listModels(): Promise<RuntimeModel[]> {
    return new FakeRuntime().models;
  }
}

export interface Place {
  /** Its folder in your real home: `/tmp` is empty in the sandbox, whatever is granted. */
  base: string;
  home: string;
  repo: string;
  worktree: string;
  outside: string;
  dirs: AriaDirs;
  /** The sandbox of a task in the worktree. */
  sandbox(options?: { strict?: boolean; allowedHosts?: string[] }): Promise<WorkerSandbox>;
  /** One command in it, as a task's shell runs it. */
  run(command: string, options?: { strict?: boolean; allowedHosts?: string[] }): Promise<SandboxedResult>;
  remove(): void;
}

export const KEY = "-----BEGIN A MADE-UP KEY-----";

export function place(runtime: RealRuntime): Place {
  const base = realpathSync(mkdtempSync(path.join(os.homedir(), "aria-real-")));
  const home = os.homedir();
  const repo = path.join(base, "projects", "moonrise");
  const outside = path.join(base, "projects", "other");
  const dirs = ariaDirs(path.join(base, "wt"));
  prepareAriaDirs(dirs);
  for (const dir of [repo, outside]) mkdirSync(dir, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Sam");
  git(repo, "config", "user.email", "sam@example.com");
  git(repo, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(repo, "README.md"), "# Moonrise\n");
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "moonrise", version: "1.0.0", private: true, scripts: { test: "node --test", serve: "node -e 'setInterval(() => {}, 1000)'", environment: "env" } }));
  writeFileSync(path.join(repo, "add.js"), "exports.add = (a, b) => a + b;\n");
  writeFileSync(path.join(repo, "add.test.js"), 'const { test } = require("node:test"); const assert = require("node:assert"); const { add } = require("./add.js");\ntest("adds", () => assert.equal(add(1, 2), 3));\n');
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Start");
  const worktree = path.join(base, "wt", "moonrise", "fix");
  git(repo, "worktree", "add", "-q", "-b", "aria/fix", worktree);
  writeFileSync(path.join(outside, "notes.txt"), "someone else's notes\n");
  const sandbox: Place["sandbox"] = ({ strict, allowedHosts } = {}) =>
    sandboxSpec({ repoPath: repo, worktree, dirs, allowedHosts: allowedHosts ?? [], workspace: !strict, runtimeTools: runtime.sandboxToolPaths(), protectedDirs: [path.join(base, "data")], env: runtime.environment });
  return {
    base, home, repo, worktree, outside, dirs, sandbox,
    run: async (command, options) => runtime.runSandboxed({ sandbox: await sandbox(options), workingDirectory: worktree, command }),
    remove: () => rmSync(base, { recursive: true, force: true }),
  };
}
