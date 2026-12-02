/**
 * docs/sandbox-access-plan.md, Phase D: the two tasks the plan started from, against the scripted runtime
 * (ARIA_FAKE_RUNTIME=ui-cards). No model calls, no credits, no network; real git worktrees.
 * 1. A pull request comment link: the task reads the comment with GitHub's tool, and asks you nothing.
 * 2. A branch link in Chats: start_task is refused there and told which project; the task starts in it, on the branch,
 *    which ARIA fetched from the project's upstream (a local repository behind fake-ssh.mjs, a stand-in for ssh).
 * 3. A refusal that still refuses: request_access for GitHub's API and for ~/.ssh, and no card for either.
 * Also the Rolling out switches in Customize › Permissions.
 * Run after `npm run build`:  npx playwright test ui-sandbox-access   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppState, AriaApi, TranscriptEntry } from "@aria/protocol";
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let repo = "";
let featureSha = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;

const COMMENT = "https://github.com/demo/demo-app/pull/7#issuecomment-1001";
const BRANCH = "https://github.com/demo/demo-app/tree/feature-x";

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const state = (page: Page) => page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.getState()) as Promise<AppState>;
const transcript = (page: Page, taskId: string) =>
  page.evaluate(async (id) => (await (window as unknown as { aria: AriaApi }).aria.getTranscript({ taskId: id, last: 200 })).entries, taskId) as Promise<TranscriptEntry[]>;
const card = (page: Page, testId: string, text: string): Locator => page.getByTestId(testId).filter({ hasText: text });
const taskTitled = async (page: Page, title: string) => (await state(page)).tasks.filter((t) => t.title === title);

async function ask(page: Page, text: string): Promise<string> {
  const before = await page.getByTestId("msg-assistant").count();
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("msg-assistant")).toHaveCount(before + 1);
  return (await page.getByTestId("msg-assistant").last().innerText()).trim();
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-access-"));
  // "GitHub": demo/demo-app with a branch feature-x, served by fake-ssh.mjs.
  const github = path.join(base, "github");
  const seed = path.join(base, "seed");
  mkdirSync(seed, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(path.join(seed, "README.md"), "# Demo App\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "Initial commit");
  git(seed, "checkout", "-q", "-b", "feature-x");
  writeFileSync(path.join(seed, "export.txt"), "csv\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "Add a CSV export to the reports page");
  featureSha = git(seed, "rev-parse", "HEAD");
  git(seed, "checkout", "-q", "main");
  mkdirSync(path.join(github, "demo"), { recursive: true });
  git(base, "clone", "-q", "--bare", seed, path.join(github, "demo", "demo-app.git"));
  // The project: your fork of it, with main only. Its remotes are on github.com, as a real fork's are.
  repo = path.join(base, "GitHub", "Demo App");
  git(base, "clone", "-q", "--single-branch", "--branch", "main", seed, repo);
  git(repo, "remote", "set-url", "origin", "git@github.com:sam/demo-app.git");
  git(repo, "remote", "add", "upstream", "git@github.com:demo/demo-app.git");
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const slash = (p: string) => p.replace(/\\/g, "/");
  env = {
    ...inherited,
    ...GIT_TEST_ENV,
    GIT_SSH_COMMAND: `"${slash(process.execPath)}" "${slash(path.join(appDir, "e2e", "fake-ssh.mjs"))}"`,
    GIT_SSH_VARIANT: "simple",
    ARIA_E2E_GITHUB_ROOT: github,
    ARIA_FAKE_RUNTIME: "ui-cards",
    ARIA_DATA_DIR: path.join(base, "data"),
    ARIA_PROJECT_ROOTS: path.join(base, "GitHub"),
    ARIA_WORKTREE_ROOT: path.join(base, "wt"),
  };
});

test.afterAll(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("a comment link, a branch link from Chats, and a refusal that still refuses", async () => {
  test.setTimeout(5 * 60_000);
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await expect(page.locator('[data-testid="project"][data-project="Demo App"]')).toBeVisible();
  const project = (await state(page)).projects.find((p) => p.name === "Demo App")!;
  expect(project).toMatchObject({ owner: "sam", repo: "demo-app", upstream: "demo/demo-app" });

  // 1. A comment on a pull request upstream: the brief names GitHub's tool, and the task reads the comment with it.
  expect(await ask(page, `plan how to resolve ${COMMENT}`)).toBe("Started it.");
  await expect(card(page, "card-done", "Resolve the review comment")).toBeVisible();
  const [comment] = await taskTitled(page, "Resolve the review comment");
  expect(comment).toMatchObject({ state: "done", repoName: "Demo App" });
  await expect(page.getByTestId("card-question")).toHaveCount(0);
  await expect(page.getByTestId("card-permission")).toHaveCount(0);
  const read = (await transcript(page, comment!.id)).find((e) => e.kind === "tool" && e.name === "GitHub-pull_request_read");
  expect(read).toMatchObject({ success: true });
  expect(comment!.summary ?? "").toContain("rename the toggle to darkMode");
  await page.screenshot({ path: path.join(shots, "ui-sandbox-access-1-comment.png") });

  // 2. A branch upstream, linked in Chats: not started there (an empty folder), but in the fork, on the branch.
  const reply = await ask(page, `summarize the branch ${BRANCH}`);
  expect(reply).toContain('In Chats: Not started: the brief links github.com/demo/demo-app, which is the upstream of the project "Demo App" (a fork)');
  expect(reply).toContain('with base: "upstream/feature-x" (ARIA fetches it)');
  expect(reply).toContain("In Demo App: started");
  await expect(card(page, "card-done", "Summarize the branch")).toBeVisible();
  const branchTasks = await taskTitled(page, "Summarize the branch");
  expect(branchTasks).toHaveLength(1);
  const branch = branchTasks[0]!;
  expect(branch).toMatchObject({ state: "done", repoName: "Demo App", baseBranch: "feature-x" });
  expect(branch.kind).toBeUndefined();
  // ARIA fetched it (through the stand-in for ssh), and the task's worktree started there.
  expect(git(repo, "rev-parse", "refs/remotes/upstream/feature-x")).toBe(featureSha);
  expect(git(branch.worktreePath!, "rev-parse", "HEAD")).toBe(featureSha);
  const steps = await transcript(page, branch.id);
  expect(steps.find((e) => e.kind === "user")).toMatchObject({ text: expect.stringContaining("it starts from upstream/feature-x, which ARIA fetched") });
  expect(steps.find((e) => e.kind === "tool" && e.name === "powershell")).toMatchObject({ success: true, result: "Add a CSV export to the reports page" });
  await expect(page.getByTestId("card-question")).toHaveCount(0);
  await page.screenshot({ path: path.join(shots, "ui-sandbox-access-2-branch.png") });

  // 3. What ARIA never opens: request_access answers with the reason and what to do instead, and no card asks you.
  expect(await ask(page, "start a task that asks for what it can't reach")).toBe("Started it.");
  await expect(card(page, "card-done", "Ask for access")).toBeVisible();
  const [refusal] = await taskTitled(page, "Ask for access");
  expect(refusal).toMatchObject({ state: "done", sandboxed: true });
  await expect(page.getByTestId("card-permission")).toHaveCount(0);
  const answers = (await transcript(page, refusal!.id)).filter((e) => e.kind === "tool" && e.name === "request_access" && e.success !== undefined);
  expect(answers).toHaveLength(2);
  expect(answers[0]).toMatchObject({ result: expect.stringMatching(/^Not allowed: .*GitHub tools/) });
  expect(answers[1]).toMatchObject({ result: expect.stringMatching(/^Not allowed: ARIA never opens .*\.ssh to a task/) });
  expect((await state(page)).policy.sandbox.allowedHosts).not.toContain("api.github.com");

  // The Rolling out switches: Sandbox per project off makes the projects wait, and on again brings them back.
  await page.getByTestId("nav-customize").click();
  await page.getByTestId("customize-permissions").click();
  const perProject = page.locator('[data-testid="sandbox-rollout"][data-switch="projectSandbox"]').getByTestId("sandbox-rollout-switch");
  await expect(perProject).toBeChecked();
  await expect(page.getByTestId("project-sandbox-paused")).toHaveCount(0);
  await perProject.uncheck();
  await expect(page.getByTestId("project-sandbox-paused")).toBeVisible();
  await page.screenshot({ path: path.join(shots, "ui-sandbox-access-3-rollout.png") });
  await perProject.check();
  await expect(page.getByTestId("project-sandbox-paused")).toHaveCount(0);
  await page.getByTestId("nav-aria").click();

  await app.close();
  app = undefined;
});
