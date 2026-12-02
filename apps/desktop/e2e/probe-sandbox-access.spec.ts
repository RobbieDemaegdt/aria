/**
 * docs/sandbox-access-plan.md, Phase D: the two tasks the plan started from, against the real Copilot runtime, on
 * purpose only: it spends credits (ARIA's turns and two small tasks on the Quick profile), and it reads GitHub. Neither
 * `npm run e2e` nor `npm run e2e:real` runs it.
 *
 * 1. A pull request comment link (ARIA_PROBE_COMMENT, e.g. https://github.com/<owner>/<repo>/pull/<n>#issuecomment-<id>;
 *    skipped without it): the task reads the comment with GitHub's tools and asks you nothing.
 * 2. A branch link (ARIA_PROBE_BRANCH, by default `main` of this checkout's own GitHub repository): ARIA starts the
 *    task in the project with that repository, on the branch, which ARIA fetched first (the project has none of it).
 *
 * The tasks run on the Quick profile, pointed at the model ARIA itself answers with (or ARIA_E2E_MODEL), since the
 * runtime may refuse the one ARIA picks for Quick on a first start.
 *
 * The projects are empty repositories whose origin is the linked repository, so the branch has to be fetched over the
 * network with your git (a public repository needs no sign-in). Everything is deleted afterwards: the temp folders, the
 * data folder and the sessions. Nothing is written to GitHub.
 * Run after `npm run build`, from apps/desktop:
 *   $env:ARIA_PROBE_COMMENT = "https://github.com/<owner>/<repo>/pull/<n>#issuecomment-<id>"   (optional)
 *   npx playwright test probe-sandbox-access
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CopilotRuntime } from "@aria/core";
import type { AppState, AriaApi, TranscriptEntry } from "@aria/protocol";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR } from "./git-env.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let conductorId = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;
const taskIds: string[] = [];

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA Probe", "-c", "user.email=probe@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const state = (page: Page) => page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.getState()) as Promise<AppState>;
const transcript = (page: Page, taskId: string) =>
  page.evaluate(async (id) => (await (window as unknown as { aria: AriaApi }).aria.getTranscript({ taskId: id, last: 500 })).entries, taskId) as Promise<TranscriptEntry[]>;

/** This checkout's GitHub repository, from its origin remote. */
function ownRepository(): { owner: string; repo: string } {
  const url = git(appDir, "remote", "get-url", "origin");
  const match = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url);
  if (!match) throw new Error(`This checkout's origin isn't on github.com (${url}): set ARIA_PROBE_BRANCH.`);
  return { owner: match[1]!, repo: match[2]! };
}

const commentLink = process.env.ARIA_PROBE_COMMENT?.trim();
const branchLink = process.env.ARIA_PROBE_BRANCH?.trim() || (() => {
  const { owner, repo } = ownRepository();
  return `https://github.com/${owner}/${repo}/tree/main`;
})();
const COMMENT = commentLink ? /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/\d+#(?:issuecomment-|discussion_r)\d+$/.exec(commentLink) : null;
const BRANCH = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/(.+)$/.exec(branchLink);

/** An empty project whose origin is the repository: none of its branches is here. */
function project(owner: string, repo: string): string {
  const dir = path.join(base, "GitHub", repo);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "aria-probe");
  git(dir, "commit", "-q", "--allow-empty", "-m", "Probe");
  git(dir, "remote", "add", "origin", `https://github.com/${owner}/${repo}.git`);
  return dir;
}

async function ask(page: Page, text: string): Promise<string> {
  const before = await page.getByTestId("msg-assistant").count();
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("msg-assistant")).toHaveCount(before + 1, { timeout: 240_000 });
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");
  return (await page.getByTestId("msg-assistant").last().innerText()).trim();
}

/** Where a task stops on its own: finished, or waiting on you (which the probe counts as a failure). */
const SETTLED = new Set(["done", "failed", "cancelled", "interrupted", "waiting_input", "waiting_permission", "waiting_plan", "waiting_budget"]);

/** The tasks ARIA started since `known`, once each has settled. */
async function newTasks(page: Page, known: ReadonlySet<string>): Promise<AppState["tasks"]> {
  const fresh = async () => (await state(page)).tasks.filter((t) => !known.has(t.id));
  await expect.poll(async () => (await fresh()).length, { timeout: 240_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await fresh()).every((t) => SETTLED.has(t.state)), { timeout: 10 * 60_000 }).toBe(true);
  const tasks = await fresh();
  taskIds.push(...tasks.map((t) => t.id).filter((id) => !taskIds.includes(id)));
  return tasks;
}

const knownTasks = async (page: Page) => new Set((await state(page)).tasks.map((t) => t.id));

test.beforeAll(() => {
  if (COMMENT === null && commentLink) throw new Error(`ARIA_PROBE_COMMENT isn't a pull request comment's link: ${commentLink}`);
  if (!BRANCH) throw new Error(`ARIA_PROBE_BRANCH isn't a branch's link (…/tree/<branch>): ${branchLink}`);
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-probe-access-"));
  project(BRANCH[1]!, BRANCH[2]!);
  if (COMMENT && COMMENT[2]!.toLowerCase() !== BRANCH[2]!.toLowerCase()) project(COMMENT[1]!, COMMENT[2]!);
  conductorId = `aria-probe-${Date.now()}`;
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = {
    ...inherited,
    // fsmonitor off; no dead proxy here, unlike the scripted specs: ARIA fetches the branch over the network.
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.fsmonitor",
    GIT_CONFIG_VALUE_0: "false",
    ARIA_TEST_RUN: "1",
    ARIA_DATA_DIR: path.join(base, "data"),
    ARIA_PROJECT_ROOTS: path.join(base, "GitHub"),
    ARIA_WORKTREE_ROOT: path.join(base, "wt"),
    ARIA_CONDUCTOR_ID: conductorId,
    ...(process.env.ARIA_E2E_MODEL ? { ARIA_MODEL: process.env.ARIA_E2E_MODEL } : {}),
  };
});

test.afterAll(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  const runtime = new CopilotRuntime();
  try {
    await runtime.start();
    for (const id of [conductorId, ...taskIds.map((t) => `aria-task-${t}`)]) {
      await runtime.deleteSession(id).catch((e: unknown) => console.warn(`Couldn't delete probe session ${id}:`, e));
    }
  } finally {
    await runtime.stop().catch(() => {
      // Teardown: the sessions are deleted by now, and the test has its result.
    });
    if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
});

test("a pull request comment and a branch, linked to ARIA: read and fetched, nothing asked", async () => {
  test.setTimeout(30 * 60_000);
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 240_000 });
  // The tasks run on the model ARIA itself answers with (or ARIA_E2E_MODEL): the Quick profile ARIA makes on a first
  // start takes the runtime's cheapest light model, which the runtime may refuse to an SDK app (a 400 for the
  // integrator "copilot-sdk", seen on the bundled runtime 1.0.98), and that would say nothing about the sandbox.
  const first = await state(page);
  const model = process.env.ARIA_E2E_MODEL ?? first.status.model;
  const quick = first.profiles.find((p) => p.name === "Quick");
  expect(model, "ARIA reports no model of its own: set ARIA_E2E_MODEL").toBeTruthy();
  expect(quick, "ARIA made no Quick profile").toBeDefined();
  // With the Conductor's effort too, which the model takes; ARIA_E2E_MODEL's own default effort otherwise.
  const effort = model === first.status.model ? (first.status.reasoningEffort ?? "low") : undefined;
  await page.evaluate(
    ([profile, id, level]) =>
      (window as unknown as { aria: AriaApi }).aria.saveProfile({ id: profile.id, name: profile.name, model: id, reasoningEffort: level, mode: profile.mode }),
    [quick!, model!, effort] as const,
  );
  console.log(`Tasks run on ${model}${effort ? ` · ${effort}` : ""}.`);

  // 1. The comment: read with GitHub's tools, in the task, without asking you to paste it.
  if (COMMENT) {
    const before = await knownTasks(page);
    console.log(`ARIA: ${await ask(page, `In the ${COMMENT[2]} project, read this pull request comment and tell me in one sentence what it asks for: ${commentLink}. Use the Quick profile.`)}`);
    const [task] = await newTasks(page, before);
    expect(task, "ARIA started no task for the comment").toBeDefined();
    console.log(`Comment task: ${task!.state}, ${task!.repoName}: ${task!.summary ?? task!.error ?? "(no summary)"}`);
    expect(task).toMatchObject({ state: "done", repoName: COMMENT[2] });
    const tools = (await transcript(page, task!.id)).filter((e) => e.kind === "tool").map((e) => (e as { name: string }).name);
    console.log(`Its steps: ${tools.join(", ")}`);
    expect(tools.some((name) => /pull_request_read|issue_read/.test(name)), "it didn't read the comment with GitHub's tools").toBe(true);
    await expect(page.getByTestId("card-question")).toHaveCount(0);
    await expect(page.getByTestId("card-permission")).toHaveCount(0);
    await page.screenshot({ path: path.join(shots, "probe-access-1-comment.png") });
  } else {
    console.log("ARIA_PROBE_COMMENT isn't set: the comment half is skipped.");
  }

  // 2. The branch: in the project, on the branch ARIA fetched.
  const [, owner, repo, branch] = BRANCH!;
  const remoteSha = git(base, "ls-remote", `https://github.com/${owner}/${repo}.git`, `refs/heads/${branch}`).split(/\s+/)[0];
  expect(remoteSha, `github.com/${owner}/${repo} has no branch ${branch}`).toMatch(/^[0-9a-f]{40}$/);
  const before = await knownTasks(page);
  console.log(`ARIA: ${await ask(page, `Summarize in two sentences what the latest commit on this branch changes: ${branchLink}. Use the Quick profile.`)}`);
  const started = await newTasks(page, before);
  expect(started, "ARIA started no task for the branch").toHaveLength(1);
  const task = started[0]!;
  console.log(`Branch task: ${task.state}, ${task.repoName}, base ${task.baseBranch}: ${task.summary ?? task.error ?? "(no summary)"}`);
  // Where it started first: that's the sandbox access part, whatever the model did after.
  expect(task.repoName).toBe(repo);
  expect(task.kind, "it ran in Chats").toBeUndefined();
  expect(git(task.worktreePath!, "rev-parse", "HEAD"), "the worktree didn't start on the fetched branch").toBe(remoteSha);
  expect(task.state).toBe("done");
  await expect(page.getByTestId("card-question")).toHaveCount(0);
  await page.screenshot({ path: path.join(shots, "probe-access-2-branch.png") });

  await app.close();
  app = undefined;
});
