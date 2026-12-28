/**
 * The New session page (docs/new-session-page-plan.md), against a scripted runtime (ARIA_FAKE_RUNTIME=ui-cards): no model
 * calls, no credits. It opens in the session pane, keeps what you wrote when you leave, and turns into the session.
 * Run after `npm run build`:  npx playwright test ui-new-session   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let repo = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();

async function launch(): Promise<Page> {
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  return page;
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-"));
  repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  const second = path.join(base, "GitHub", "Other App");
  mkdirSync(second, { recursive: true });
  git(second, "init", "-q", "-b", "main");
  git(second, "commit", "-q", "--allow-empty", "-m", "Initial commit");
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = {
    ...inherited,
    ...GIT_TEST_ENV,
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

test("the New session page: a draft that stays, the chat's unsent message, and Start", async () => {
  test.setTimeout(3 * 60_000);
  const page = await launch();
  const form = page.getByTestId("new-session");
  const brief = page.getByTestId("new-session-brief");
  const composer = page.getByTestId("composer");
  const view = page.getByTestId("session-view");

  // It takes the chat's place, and what you hadn't sent there is back when you leave. Neither the sidebar nor a text box
  // changes size on the way.
  const size = async (testId: string, side: "width" | "height") => Math.round((await page.getByTestId(testId).first().boundingBox())![side]);
  await composer.fill("Half a question");
  const before = { sidebar: await size("sidebar", "width"), composer: await size("composer", "height") };
  await page.getByTestId("nav-new-session").click();
  await expect(brief).toBeFocused();
  await expect(composer).toHaveCount(0);
  await expect(page.getByTestId("new-session-start")).toBeDisabled();
  expect(await size("sidebar", "width")).toBe(before.sidebar);
  expect(await size("new-session-brief", "height")).toBeLessThan(120);
  await page.screenshot({ path: path.join(shots, "new-session-empty.png") });
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(composer).toHaveValue("Half a question");
  expect(await size("composer", "height")).toBe(before.composer);
  await composer.fill("");

  // What you wrote and set stays when you open something else. Escape doesn't leave while you're typing.
  await page.getByTestId("nav-new-session").click();
  await brief.fill("Docs task: write the docs");
  await brief.press("Shift+Enter");
  await brief.pressSequentially("and link them");
  await page.keyboard.press("Escape");
  await expect(form).toBeVisible();
  await page.getByTestId("new-session-mode").selectOption("interactive");
  // The model and effort come from the profile, until you pick others for this session.
  const model = page.getByTestId("new-session-model");
  const effort = page.getByTestId("new-session-effort");
  await expect(model).toHaveValue("fake-light");
  await model.selectOption("fake-strong");
  await effort.selectOption("xhigh");
  await page.getByTestId("new-session-model-reset").click();
  await expect(model).toHaveValue("fake-light");
  await expect(effort).toHaveValue("medium");
  await model.selectOption("fake-strong");
  await effort.selectOption("xhigh");
  await page.getByTestId("new-session-more").click();
  await page.getByTestId("new-session-title").fill("Write the docs");
  await page.getByTestId("new-session-file-input").fill(path.join(repo, "README.md"));
  await page.getByTestId("new-session-file-input").press("Enter");
  await expect(page.getByTestId("new-session-file-list")).toContainText("README.md");
  await page.screenshot({ path: path.join(shots, "new-session-options.png") });
  await page.getByTestId("new-session-more").click();
  await expect(page.getByTestId("new-session-set")).toHaveText("Title: Write the docs");
  const dot = page.getByTestId("nav-new-session-draft");
  await expect(dot).toHaveCount(0);
  await page.getByTestId("nav-my-work").click();
  await expect(form).toHaveCount(0);
  await expect(composer).toBeVisible();
  await expect(dot).toBeVisible();
  await page.screenshot({ path: path.join(shots, "new-session-dot.png") });
  // Ctrl+N, also from the quick prompt bar, which it closes.
  await page.keyboard.press("Control+Space");
  await expect(page.getByTestId("quick-prompt")).toBeVisible();
  await page.keyboard.press("Control+n");
  await expect(page.getByTestId("quick-prompt")).toBeHidden();
  await expect(brief).toBeFocused();
  await expect(dot).toHaveCount(0);
  await expect(brief).toHaveValue("Docs task: write the docs\nand link them");
  await expect(page.getByTestId("new-session-mode")).toHaveValue("interactive");
  await expect(model).toHaveValue("fake-strong");
  await expect(page.getByTestId("new-session-file-list")).toContainText("README.md");

  // Next to the chat it's the same page; going to the chat from the sidebar doesn't close it.
  await form.getByRole("button", { name: "Show the chat" }).click();
  await expect(composer).toBeVisible();
  await expect(brief).toHaveValue("Docs task: write the docs\nand link them");
  await page.screenshot({ path: path.join(shots, "new-session-beside.png") });
  await form.getByRole("button", { name: "Full width" }).click();

  // A start that fails says why, and keeps everything.
  await page.getByTestId("new-session-base").fill("no-such-branch");
  await brief.press("Enter");
  await expect(page.getByTestId("new-session-error")).toContainText("no-such-branch");
  await expect(brief).toHaveValue("Docs task: write the docs\nand link them");
  await page.getByTestId("new-session-base").fill("");

  // Enter starts it, and the page becomes the session at the same width.
  await brief.press("Enter");
  await expect(form).toHaveCount(0);
  await expect(view).toBeVisible();
  await expect(view.getByTestId("session-title")).toContainText("Write the docs");
  await expect(view.getByTestId("session-files-badge")).toContainText("1 file");
  await expect(composer).toHaveCount(0);
  await expect(view.getByTestId("task-model")).toHaveValue("fake-strong");
  await expect(view.getByTestId("task-effort")).toHaveValue("xhigh");
  await page.screenshot({ path: path.join(shots, "new-session-started.png") });

  // The next one starts empty, and ✕ goes back to the session you had open, with what you hadn't sent it.
  await view.getByTestId("session-composer").fill("One more thing");
  await page.getByTestId("nav-new-session").click();
  await expect(brief).toHaveValue("");
  await expect(page.getByTestId("new-session-clear")).toHaveCount(0);
  await page.getByTestId("new-session-close").click();
  await expect(view.getByTestId("session-title")).toContainText("Write the docs");
  await expect(view.getByTestId("session-composer")).toHaveValue("One more thing");

  // Rerun with… starts from the model it ran on; another profile brings its own.
  await view.getByTestId("session-rerun").click();
  await expect(page.getByTestId("new-session-heading")).toContainText("Rerun “Write the docs”");
  await expect(model).toHaveValue("fake-strong");
  await expect(effort).toHaveValue("xhigh");
  const profile = page.getByTestId("new-session-profile");
  await profile.selectOption((await profile.locator("option", { hasText: "Quick ·" }).getAttribute("value"))!);
  await expect(model).toHaveValue("fake-light");
  await expect(effort).toHaveValue("low");
  await page.getByTestId("new-session-close").click();

  // The + next to CHATS: a chat has no branch and runs here.
  await page.getByTestId("add-chat").click();
  await expect(page.getByTestId("new-session-heading")).toHaveText("New chat");
  await expect(page.getByTestId("new-session-base")).toHaveCount(0);
  await brief.fill("Something to clear");
  await page.getByTestId("new-session-clear").click();
  await expect(brief).toHaveValue("");
  await expect(page.getByTestId("new-session-heading")).toHaveText("New chat");

  // An empty page starts with the project of the session you have open, else the one you last started a session in.
  const project = page.getByTestId("new-session-project");
  const other = page.locator('[data-testid="project"][data-project="Other App"]');
  await page.keyboard.press("Escape");
  await other.hover();
  await other.getByTestId("project-new-session").click();
  await expect(project.locator("option:checked")).toHaveText("Other App");
  await page.getByTestId("new-session-close").click();
  await page.keyboard.press("Control+n");
  await expect(project.locator("option:checked")).toHaveText("Demo App");
  await project.selectOption({ label: "Other App" });
  await brief.fill("Docs task: the other one");
  await brief.press("Enter");
  await expect(view.getByTestId("session-title")).toContainText("Other App");
  await view.getByTestId("session-close").click();
  await page.keyboard.press("Control+n");
  await expect(project.locator("option:checked")).toHaveText("Other App");
});
