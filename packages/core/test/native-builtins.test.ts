/**
 * Phase 3 of the standalone harness plan, the Conductor's built-in tools on ARIA's own runtime: `view`, `glob`, `grep`
 * and `skill`, with the arguments Copilot's tools of those names take. They only read, and every path they read is asked
 * of the policy (a link, also where it leads). Offline: real files in a temporary folder, and a scripted model.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TranscriptEntry } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { ConductorPolicy } from "../src/conductor/policy.ts";
import { AriaEngine, NativeRuntime, RoutingRuntime, ScriptedProvider } from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { builtinTools } from "../src/runtime/native/builtins.ts";
import { globTool, grepTool, viewTool } from "../src/runtime/native/files.ts";
import { skillTool } from "../src/runtime/native/skills.ts";
import type { BuiltinContext } from "../src/runtime/native/tools.ts";
import type { ConductorConfig, RuntimeEvent, SkillRef } from "../src/runtime/types.ts";
import { commitFile, git, makeRepo } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-native-builtins-"));
  temps.push(dir);
  return dir;
}

/** A repository with a file in a folder, an ignored build folder, a file not yet added, and a binary one. */
function project(): { base: string; repo: string } {
  const base = tempDir();
  const repo = makeRepo(path.join(base, "GitHub"), "Moonrise");
  commitFile(repo, ".gitignore", "dist/\n");
  commitFile(repo, "README.md", "# Moonrise\n\nShips on Friday.\n");
  mkdirSync(path.join(repo, "src", "app"), { recursive: true });
  writeFileSync(path.join(repo, "src", "app", "main.ts"), 'export const launch = "Friday";\n// TODO: check the date\nexport function ship() {\n  return launch;\n}\n');
  writeFileSync(path.join(repo, "src", "view.tsx"), "export const View = () => null; // todo later\n");
  git(repo, "add", "src");
  git(repo, "commit", "-q", "-m", "Add the app");
  writeFileSync(path.join(repo, "notes.md"), "Remember: Friday.\n");
  mkdirSync(path.join(repo, "dist"));
  writeFileSync(path.join(repo, "dist", "main.js"), 'const launch = "Friday";\n');
  writeFileSync(path.join(repo, "logo.bin"), Buffer.from([0x46, 0x72, 0x69, 0x00, 0x64, 0x61, 0x79]));
  return { base, repo };
}

/** A context that reads inside `roots` (ARIA's policy for the Conductor), keeping what it was asked. */
function reader(...roots: string[]): { context: BuiltinContext; asked: string[] } {
  const asked: string[] = [];
  const policy = new ConductorPolicy({ mcp: () => undefined, readableRoots: () => roots });
  const context: BuiltinContext = {
    signal: new AbortController().signal,
    mayRead: async (target) => {
      asked.push(target);
      const verdict = policy.decide({ kind: "read", path: target });
      return verdict.approve ? undefined : `Not allowed: ${verdict.reason}`;
    },
  };
  return { context, asked };
}

const lines = (text: string): string[] => text.split("\n");

/** `view`, for what it shows as text (a file, a folder): a picture would fail the test. */
function textView(cwd: string) {
  const view = viewTool(cwd);
  return {
    run: async (args: Parameters<typeof view.run>[0], context: BuiltinContext): Promise<string> => {
      const result = await view.run(args, context);
      if (typeof result !== "string") throw new Error(`view showed a picture: ${result.text}`);
      return result;
    },
  };
}

/** The smallest PNG: one transparent pixel. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

describe("view", () => {
  it("shows a file with its line numbers, a range of it, and refuses a range that isn't one", async () => {
    const { repo } = project();
    const { context, asked } = reader(repo);
    const view = textView(repo);
    writeFileSync(path.join(repo, "three.md"), "one\r\ntwo\nthree\n");
    expect(await view.run({ path: path.join(repo, "three.md") }, context)).toBe("1. one\n2. two\n3. three");
    // A path from the working directory, a range through the end, and one past it.
    expect(await view.run({ path: "three.md", view_range: [2, -1] }, context)).toBe("2. two\n3. three");
    expect(await view.run({ path: "three.md", view_range: [2, 9] }, context)).toBe("2. two\n3. three");
    await expect(view.run({ path: "three.md", view_range: [4, 5] }, context)).rejects.toThrow("past the end of the file, which has 3 lines");
    await expect(view.run({ path: "three.md", view_range: [0, 1] }, context)).rejects.toThrow("has to be 1 or more");
    await expect(view.run({ path: "three.md", view_range: [3, 2] }, context)).rejects.toThrow("or -1 for the end of the file");
    expect(asked).toContain(path.join(repo, "three.md"));
  });

  it("cuts a file over 20KB and says how to read on, unless asked for all of it", async () => {
    const { repo } = project();
    const { context } = reader(repo);
    const view = textView(repo);
    writeFileSync(path.join(repo, "big.txt"), Array.from({ length: 3_000 }, (_, i) => `line ${i + 1} ${"x".repeat(20)}`).join("\n"));
    const cut = await view.run({ path: "big.txt" }, context);
    expect(Buffer.byteLength(cut)).toBeLessThan(20_200);
    const [, at, next] = /\[Cut at line (\d+) of 3000\. Use view_range=\[(\d+), \.\.\.\] to read on\.\]$/.exec(cut)!;
    expect(Number(next)).toBe(Number(at) + 1);
    expect(lines(await view.run({ path: "big.txt", forceReadLargeFiles: true }, context))).toHaveLength(3_000);
    // One line longer than the limit (a minified file): its start, and where to look instead.
    writeFileSync(path.join(repo, "min.js"), `var a=${"1".repeat(30_000)};`);
    expect(await view.run({ path: "min.js" }, context)).toMatch(/^1\. var a=1+\n\[Line 1 is cut: it's longer than 20,000 bytes\. Use grep to search in it\.\]$/);
  });

  it("lists a folder, and says what it can't show", async () => {
    const { repo } = project();
    const { context } = reader(repo);
    const view = textView(repo);
    expect(lines(await view.run({ path: repo }, context))).toEqual([".git/", ".gitignore", "dist/", "logo.bin", "notes.md", "README.md", "src/"].sort((a, b) => a.localeCompare(b)));
    await expect(view.run({ path: "logo.bin" }, context)).rejects.toThrow("is a binary file (7 bytes)");
    writeFileSync(path.join(repo, "shot.bmp"), "BM not really");
    await expect(view.run({ path: "shot.bmp" }, context)).rejects.toThrow("it's a BMP picture, and the model sees PNG, JPEG, GIF and WebP only");
    writeFileSync(path.join(repo, "huge.png"), Buffer.alloc(4_000_000, 1));
    await expect(view.run({ path: "huge.png" }, context)).rejects.toThrow("it's 4.0 MB, over the 3.8 MB a picture may be");
    await expect(view.run({ path: "gone.md" }, context)).rejects.toThrow("doesn't exist");
    writeFileSync(path.join(repo, "empty.md"), "");
    expect(await view.run({ path: "empty.md" }, context)).toBe("(The file is empty.)");
  });

  it("shows a picture as a picture", async () => {
    const { repo } = project();
    const { context } = reader(repo);
    writeFileSync(path.join(repo, "pixel.png"), PIXEL);
    expect(await viewTool(repo).run({ path: "pixel.png" }, context)).toEqual({
      text: `${path.join(repo, "pixel.png")}: a picture, 1 KB.`,
      images: [{ mimeType: "image/png", data: PIXEL.toString("base64"), name: "pixel.png" }],
    });
  });

  it("reads only what the policy lets it: not outside your projects, also through a link that leads out", async () => {
    const { base, repo } = project();
    const outside = path.join(base, "private");
    mkdirSync(outside);
    writeFileSync(path.join(outside, "secret.txt"), "the secret");
    const { context, asked } = reader(repo);
    const view = textView(repo);
    await expect(view.run({ path: path.join(outside, "secret.txt") }, context)).rejects.toThrow("Not allowed: ARIA only reads files inside your registered projects.");
    // A link inside the project to the folder outside it (a junction: no rights needed on Windows).
    symlinkSync(outside, path.join(repo, "linked"), "junction");
    await expect(view.run({ path: path.join(repo, "linked", "secret.txt") }, context)).rejects.toThrow("Not allowed");
    expect(asked).toContain(path.join(repo, "linked", "secret.txt"));
  });
});

describe("glob", () => {
  it("finds files as git lists them: names in every folder, paths, braces, and not what git ignores", async () => {
    const { repo } = project();
    const { context, asked } = reader(repo);
    const glob = globTool(repo);
    const at = (...parts: string[]) => path.join(repo, ...parts);
    expect(lines(await glob.run({ pattern: "*.ts" }, context))).toEqual([at("src", "app", "main.ts")]);
    expect(lines(await glob.run({ pattern: "*.{ts,tsx}" }, context))).toEqual([at("src", "app", "main.ts"), at("src", "view.tsx")]);
    expect(lines(await glob.run({ pattern: "src/*" }, context))).toEqual([at("src", "view.tsx")]);
    // A file not yet added is found; the ignored build folder isn't.
    expect(await glob.run({ pattern: "**/*.md" }, context)).toBe([at("notes.md"), at("README.md")].sort().join("\n"));
    expect(await glob.run({ pattern: "*.js" }, context)).toBe("No files matched.");
    // In the folders asked for, each one asked to read.
    expect(lines(await glob.run({ pattern: "*", paths: [at("src", "app")] }, context))).toEqual([at("src", "app", "main.ts")]);
    expect(lines(await glob.run({ pattern: "*", paths: at("src", "app") }, context))).toEqual([at("src", "app", "main.ts")]);
    expect(asked).toEqual(expect.arrayContaining([repo, at("src", "app")]));
  });

  it("walks a folder that isn't a repository, without node_modules", async () => {
    const base = tempDir();
    mkdirSync(path.join(base, "notes", "node_modules", "dep"), { recursive: true });
    writeFileSync(path.join(base, "notes", "a.md"), "a");
    writeFileSync(path.join(base, "notes", "node_modules", "dep", "b.md"), "b");
    const { context } = reader(base);
    expect(await globTool(base).run({ pattern: "*.md", paths: "notes" }, context)).toBe(path.join(base, "notes", "a.md"));
  });

  it("refuses a folder outside your projects", async () => {
    const { base, repo } = project();
    const { context } = reader(repo);
    await expect(globTool(repo).run({ pattern: "*", paths: base }, context)).rejects.toThrow("Not allowed");
  });
});

describe("grep", () => {
  it("gives the matching files by default, leaving out ignored and binary ones", async () => {
    const { repo } = project();
    const { context } = reader(repo);
    const grep = grepTool(repo);
    expect(lines(await grep.run({ pattern: "Fri" }, context))).toEqual([path.join(repo, "notes.md"), path.join(repo, "README.md"), path.join(repo, "src", "app", "main.ts")].sort());
    expect(await grep.run({ pattern: "Saturday" }, context)).toBe("No matches found.");
    await expect(grep.run({ pattern: "(" }, context)).rejects.toThrow("isn't a regular expression ARIA can read");
  });

  it("shows lines with numbers and context as ripgrep does, counts, and filters by glob, type and case", async () => {
    const { repo } = project();
    const { context } = reader(repo);
    const grep = grepTool(repo);
    const main = path.join(repo, "src", "app", "main.ts");
    const view = path.join(repo, "src", "view.tsx");
    expect(await grep.run({ pattern: "TODO", output_mode: "content", "-n": true, "-C": 1 }, context)).toBe(
      [`${main}-1-export const launch = "Friday";`, `${main}:2:// TODO: check the date`, `${main}-3-export function ship() {`].join("\n"),
    );
    expect(await grep.run({ pattern: "todo", "-i": true, output_mode: "count" }, context)).toBe([`${main}:1`, `${view}:1`].join("\n"));
    expect(await grep.run({ pattern: "todo", "-i": true, type: "tsx" }, context)).toBe([main, view].join("\n"));
    expect(await grep.run({ pattern: "todo", "-i": true, glob: "*.tsx" }, context)).toBe(view);
    expect(await grep.run({ pattern: "launch", output_mode: "content" }, context)).toBe([`${main}:export const launch = "Friday";`, `${main}:  return launch;`].join("\n"));
    expect(await grep.run({ pattern: "launch", output_mode: "content", "-n": true, "-A": 1, head_limit: 2 }, context)).toBe(
      [`${main}:1:export const launch = "Friday";`, `${main}-2-// TODO: check the date`].join("\n"),
    );
  });

  it("matches across lines when asked", async () => {
    const { repo } = project();
    const { context } = reader(repo);
    const main = path.join(repo, "src", "app", "main.ts");
    expect(await grepTool(repo).run({ pattern: "ship\\(\\) \\{.*launch", multiline: true, output_mode: "content", "-n": true }, context)).toBe(
      [`${main}:3:export function ship() {`, `${main}:4:  return launch;`].join("\n"),
    );
    expect(await grepTool(repo).run({ pattern: "ship\\(\\) \\{.*launch" }, context)).toBe("No matches found.");
  });
});

describe("skill", () => {
  function skills(base: string): SkillRef[] {
    const dir = path.join(base, "skills", "release-notes");
    mkdirSync(path.join(dir, "references"), { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), "---\nname: release-notes\ndescription: Write release notes.\n---\n\n# Release notes\n\nRead references/style.md first.\n");
    return [
      { name: "release-notes", description: "Write release notes\nfrom the merged pull requests.", path: path.join(dir, "SKILL.md") },
      { name: "triage", description: "Sort new issues.", path: path.join(base, "skills", "triage") },
    ];
  }

  it("lists your skills, and gives the one asked for: its instructions and the folder its files are in", async () => {
    const base = tempDir();
    const tool = skillTool(skills(base))!;
    expect(tool.description).toContain("Skills:\n- release-notes: Write release notes from the merged pull requests.\n- triage: Sort new issues.");
    const { context, asked } = reader(base);
    const dir = path.join(base, "skills", "release-notes");
    expect(await tool.run({ skill: "Release-Notes" }, context)).toBe(`<skill name="release-notes">\nBase directory for this skill: ${dir}\n\n# Release notes\n\nRead references/style.md first.\n</skill>`);
    expect(asked).toEqual([path.join(dir, "SKILL.md")]);
    await expect(tool.run({ skill: "deploy" }, context)).rejects.toThrow("There's no skill named deploy. The skills: release-notes, triage.");
    await expect(tool.run({ skill: "triage" }, context)).rejects.toThrow(`ARIA couldn't read the skill triage (${path.join(base, "skills", "triage", "SKILL.md")})`);
    // Outside what ARIA may read.
    await expect(tool.run({ skill: "release-notes" }, reader(path.join(base, "elsewhere")).context)).rejects.toThrow("Not allowed");
  });

  it("isn't offered without skills, and the session gets only the built-in tools its scope names", () => {
    expect(skillTool([])).toBeUndefined();
    const all = ["builtin:view", "builtin:glob", "builtin:grep", "builtin:skill"];
    const names = (config: Pick<ConductorConfig, "availableTools" | "workingDirectory" | "skills">) => builtinTools(config).map((t) => t.name);
    expect(names({ availableTools: all, workingDirectory: os.tmpdir() })).toEqual(["view", "glob", "grep"]);
    expect(names({ availableTools: all, workingDirectory: os.tmpdir(), skills: () => [{ name: "a", description: "", path: "a" }] })).toEqual(["view", "glob", "grep", "skill"]);
    expect(names({ availableTools: ["builtin:grep", "custom:*", "mcp:github-get_me"], workingDirectory: os.tmpdir() })).toEqual(["grep"]);
  });
});

describe("the built-in tools in a native session", () => {
  it("are offered with Copilot's argument names, run, and only a refused read shows in the transcript", async () => {
    const { base, repo } = project();
    const provider = new ScriptedProvider();
    const runtime = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
    await runtime.start();
    const events: RuntimeEvent[] = [];
    const handle = await runtime.openConductor({
      sessionId: "aria-conductor",
      name: "ARIA",
      model: "anthropic/fake-light",
      workingDirectory: repo,
      systemPrompt: "You are ARIA.",
      tools: [],
      availableTools: ["builtin:view", "builtin:glob", "builtin:grep", "builtin:skill", "custom:*"],
      disabledMcpServers: [],
      policy: new ConductorPolicy({ mcp: () => undefined, readableRoots: () => [repo] }),
      onEvent: (event) => void events.push(event),
    });
    provider.script(
      { toolCalls: [{ name: "view", input: { path: "README.md" } }, { name: "view", input: { path: path.join(base, "elsewhere.md") } }] },
      { text: "It ships on Friday." },
    );
    await handle.send("When does Moonrise ship?");
    for (let i = 0; i < 400 && !events.some((e) => e.type === "idle"); i++) await new Promise((resolve) => setTimeout(resolve, 5));

    const tools = provider.requests[0]!.tools;
    expect(tools.map((t) => t.name)).toEqual(["view", "glob", "grep"]);
    expect(Object.keys((tools.find((t) => t.name === "grep")!.inputSchema as { properties: object }).properties)).toEqual(
      expect.arrayContaining(["pattern", "paths", "output_mode", "glob", "type", "-i", "-A", "-B", "-C", "-n", "head_limit", "multiline"]),
    );
    expect(provider.requests[1]!.messages[2]!.parts).toEqual([
      { type: "tool_result", callId: "call-1", content: "1. # Moonrise\n2. \n3. Ships on Friday." },
      { type: "tool_result", callId: "call-2", content: "Not allowed: ARIA only reads files inside your registered projects.", isError: true },
    ]);
    const transcript = await handle.getTranscript();
    const steps = transcript.filter((e): e is Extract<TranscriptEntry, { kind: "tool" }> => e.kind === "tool");
    expect(steps.map((s) => [s.name, s.success])).toEqual([
      ["view", true],
      ["view", false],
    ]);
    expect(transcript.filter((e) => e.kind === "permission")).toEqual([
      expect.objectContaining({ detail: `Read ${path.join(base, "elsewhere.md")}`, approved: false, toolCallId: "call-2" }),
    ]);
    await runtime.stop();
  });

  it("gets the engine's skills: yours that are on disk and on, as the window shows them", async () => {
    const { base, repo } = project();
    const dir = path.join(repo, ".github", "skills", "release-notes");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), "---\nname: release-notes\n---\nList the merged pull requests.\n");
    const copilot = new FakeRuntime();
    copilot.inventoryResult.skills = [
      { name: "release-notes", description: "Write release notes.", source: "project", userInvocable: true, enabled: true, path: path.join(dir, "SKILL.md") },
      { name: "turned-off", description: "Off.", source: "project", userInvocable: true, enabled: false, path: path.join(dir, "SKILL.md") },
      { name: "nowhere", description: "No files.", source: "builtin", userInvocable: true, enabled: true },
    ];
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
    const engine = new AriaEngine({
      dataDir: path.join(base, "data"),
      runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["conductor"] }),
      projectRoots: [path.join(base, "GitHub")],
      worktreeRoot: path.join(base, "wt"),
      resumeSettleMs: 10,
    });
    engines.push(engine);
    // Starting checks your setup, which lists your skills.
    await engine.start();
    provider.script({ toolCalls: [{ name: "skill", input: { skill: "release-notes" } }] }, { text: "Here are the notes." });
    await engine.sendMessage("Write the release notes.");
    for (let i = 0; i < 500; i++) {
      if (engine.getState().timeline.some((item) => item.kind === "chat" && item.role === "assistant" && item.content === "Here are the notes.") && engine.getState().status.state === "ready") break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const skill = provider.requests[0]!.tools.find((t) => t.name === "skill")!;
    expect(skill.description).toContain("Skills:\n- release-notes: Write release notes.");
    expect(skill.description).not.toMatch(/turned-off|nowhere/);
    expect(JSON.stringify(provider.requests[1]!.messages.at(-1))).toContain(`Base directory for this skill: ${dir.replace(/\\/g, "\\\\")}`);
    expect(JSON.stringify(provider.requests[1]!.messages.at(-1))).toContain("List the merged pull requests.");
  });
});
