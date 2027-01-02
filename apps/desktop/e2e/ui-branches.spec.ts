/**
 * Picking the branch a session starts from (docs/branch-picker-plan.md), against a scripted runtime
 * (ARIA_FAKE_RUNTIME=ui-cards): no model calls, no credits, no network. origin is on "github.com": a local repository behind
 * fake-ssh.mjs, a stand-in for ssh.
 * Run after `npm run build`:  npx playwright test ui-branches   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppState, AriaApi } from "@aria/protocol";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let seed = "";
let repo = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const commit = (cwd: string, message: string) => git(cwd, "commit", "-q", "--allow-empty", "-m", message);
const state = (page: Page) => page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.getState()) as Promise<AppState>;

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-branches-"));
  const github = path.join(base, "github");
  seed = path.join(base, "seed");
  mkdirSync(seed, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  commit(seed, "Initial commit");
  git(seed, "branch", "feature/login");
  git(seed, "branch", "docs");
  const bare = path.join(github, "demo", "demo-app.git");
  git(base, "clone", "-q", "--bare", seed, bare);
  repo = path.join(base, "GitHub", "Demo App");
  git(base, "clone", "-q", bare, repo);
  git(repo, "remote", "set-url", "origin", "git@github.com:demo/demo-app.git");
  git(repo, "branch", "-q", "--track", "feature/login", "origin/feature/login");
  git(repo, "branch", "try/cache");
  git(repo, "branch", "fix/#12-toast");
  git(repo, "branch", "aria/add-dark-mode");
  // Since the project was last fetched: a commit on feature/login, and a new branch.
  git(seed, "checkout", "-q", "feature/login");
  commit(seed, "Remember me");
  git(seed, "push", "-q", bare, "feature/login", "feature/login:refs/heads/fix/toast");
  // A project whose origin doesn't answer.
  const other = path.join(base, "GitHub", "Other App");
  mkdirSync(other, { recursive: true });
  git(other, "init", "-q", "-b", "main");
  commit(other, "Initial commit");
  git(other, "remote", "add", "origin", "git@github.com:demo/missing.git");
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

test("the branch a session starts from: open, filter, pick with the mouse and the keys, and start there", async () => {
  test.setTimeout(3 * 60_000);
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  const form = page.getByTestId("new-session");
  const field = page.getByTestId("new-session-base");
  const list = page.getByTestId("new-session-base-list");
  const option = (name: string) => list.locator(`[data-testid="new-session-base-option"][data-base="${name}"]`);
  const bases = () => list.getByTestId("new-session-base-option").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-base")));
  const project = page.getByTestId("new-session-project");

  await page.getByTestId("nav-new-session").click();
  await project.selectOption({ label: "Demo App" });
  await expect(list).toHaveCount(0);
  await field.click();
  // What git has here, then what origin has now: fix/toast was never fetched, and feature/login moved.
  await expect(option("origin/fix/toast")).toContainText("not fetched yet");
  await expect(option("feature/login")).toContainText("changed on origin");
  expect((await bases()).sort()).toEqual(["", "aria/add-dark-mode", "feature/login", "fix/#12-toast", "origin/docs", "origin/feature/login", "origin/fix/toast", "try/cache"]);
  await expect(option("")).toHaveText(/^main.*project default$/);
  await expect(option("fix/#12-toast")).toHaveAttribute("aria-disabled", "true");
  const within = async () => {
    const [inner, outer] = [(await list.boundingBox())!, (await form.boundingBox())!];
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
  };
  await within();
  await page.screenshot({ path: path.join(shots, "branches-list.png") });

  // Also in the smallest window, next to the chat.
  await field.press("Escape");
  const size = (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())) as [number, number];
  const resize = (to: [number, number]) => app!.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setSize(w, h), to);
  await resize([760, 560]);
  await form.getByRole("button", { name: "Show the chat" }).click();
  await field.click();
  await expect(option("try/cache")).toBeAttached();
  await within();
  await page.screenshot({ path: path.join(shots, "branches-small.png") });
  await field.press("Escape");
  await form.getByRole("button", { name: "Full width" }).click();
  await resize(size);
  await field.click();

  // Escape closes the list, and only then the page.
  await field.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(form).toBeVisible();
  await field.press("Escape");
  await expect(form).toHaveCount(0);
  await page.getByTestId("nav-new-session").click();

  // One that can't be started from can't be picked; the chevron closes and opens it as well.
  await page.getByTestId("new-session-base-toggle").click();
  await option("fix/#12-toast").click({ force: true });
  await expect(list).toBeVisible();
  await expect(field).toHaveValue("");
  await page.getByTestId("new-session-base-toggle").click();
  await expect(list).toHaveCount(0);

  // Typing filters, the keys move and Enter picks.
  await field.pressSequentially("login");
  await expect.poll(bases).toEqual(["feature/login", "origin/feature/login"]);
  await expect(option("feature/login")).toHaveAttribute("aria-selected", "true");
  await field.press("ArrowDown");
  await expect(option("origin/feature/login")).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: path.join(shots, "branches-filter.png") });
  await field.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue("origin/feature/login");
  // Opened again with a branch in it, it shows them all, on that one.
  await field.press("ArrowDown");
  await expect(option("try/cache")).toBeVisible();
  await expect(option("origin/feature/login")).toHaveAttribute("aria-selected", "true");
  await field.press("Escape");

  // What isn't in the list stays as you typed it, also when you go on to something else.
  await field.fill("pr:7");
  await expect(list).toContainText("ARIA fetches this when the session starts.");
  await field.fill("release/9");
  await expect(page.getByTestId("new-session-base-none")).toBeVisible();
  await page.getByTestId("new-session-brief").click();
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue("release/9");

  // The session starts from origin's commit, not from the older local branch of that name.
  await field.fill("");
  await field.click();
  await option("origin/feature/login").click();
  await expect(field).toHaveValue("origin/feature/login");
  await page.getByTestId("new-session-brief").fill("Docs task: write the docs");
  await page.getByTestId("new-session-start").click();
  await expect(page.getByTestId("session-view")).toBeVisible();
  const started = async () => (await state(page)).tasks.find((t) => t.brief === "Docs task: write the docs");
  await expect.poll(async () => (await started())?.state).toBe("done");
  const task = (await started())!;
  expect(task.baseBranch).toBe("feature/login");
  const tip = git(seed, "rev-parse", "feature/login");
  expect(git(repo, "rev-parse", "feature/login")).not.toBe(tip);
  expect(git(task.worktreePath!, "merge-base", "HEAD", tip)).toBe(tip);

  // Rerun with…: that session's own branch comes first.
  await page.getByTestId("session-view").getByTestId("session-rerun").click();
  await field.click();
  await expect(list.getByTestId("new-session-base-option").first()).toContainText("same commit as that session");
  await field.press("Escape");
  await page.getByTestId("new-session-close").click();

  // Another project has its own branches; this one's origin doesn't answer.
  await page.getByTestId("nav-new-session").click();
  await project.selectOption({ label: "Other App" });
  await field.click();
  await expect(page.getByTestId("new-session-base-problem")).toContainText("origin: its branches are as of the last fetch.");
  expect(await bases()).toEqual([""]);
  await page.screenshot({ path: path.join(shots, "branches-problem.png") });
});
