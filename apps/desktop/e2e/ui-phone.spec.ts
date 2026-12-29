/**
 * The phone layout (docs/lan-access-plan.md, "On a phone"), on the real app against the scripted runtime and a local mock
 * GitHub: the page is told it's a phone (Chromium's device emulation: its size, touch instead of a mouse), and every tap is a
 * touch. No server is involved yet. Covers: the everyday flow (start a task, answer it, approve its command, read its diff,
 * open its pull request), the back gesture, and the phone checks on every card and on the screens built for it, at three sizes.
 * Run after `npm run build`:  npx playwright test ui-phone   (from apps/desktop)
 */
import type { AriaApi } from "@aria/protocol";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { MockGitHub } from "../../../packages/core/test/mock-github.ts";
import { TEST_GITHUB_TOKEN } from "../src/main/github-options.ts";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { phoneCardEvents, phoneCards, phoneSuggestions } from "./phone-cards.ts";
import { phoneProblems } from "./phone-checks.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;
const mock = new MockGitHub();

const SIZES = { small: [360, 740], usual: [390, 844], sideways: [740, 360] } as const;

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();

/** The window's page as a phone of this size: touch, no hover, and the viewport tag counts. */
async function asPhone(page: Page, size: keyof typeof SIZES): Promise<void> {
  const [width, height] = SIZES[size];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true, screenOrientation: width > height ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 } });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
}

/** A tap: a touch in the middle of it, once it's there and nothing covers it. */
async function tap(target: Locator): Promise<void> {
  await target.click({ trial: true });
  const box = (await target.boundingBox())!;
  const page = target.page();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function launch(): Promise<Page> {
  app = await electron.launch({ args: [appDir, "--proxy-server=http://127.0.0.1:9"], env, timeout: 60_000 });
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  return page;
}

/** Nothing on the screen that a thumb can't use (phone-checks.ts). A moment first, for what's still opening. */
async function check(page: Page, what: string): Promise<void> {
  await expect.poll(() => page.evaluate(phoneProblems), { message: what, timeout: 5_000 }).toEqual([]);
}

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-phone-"));
  const repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  git(repo, "remote", "add", "origin", "https://github.com/demo/demo-app.git");
  // github.com's demo/demo-app, as a bare repository: ARIA pushes there, as in ui-pr.spec.ts.
  const remoteRoot = path.join(base, "remote");
  mkdirSync(path.join(remoteRoot, "demo"), { recursive: true });
  git(base, "clone", "-q", "--bare", repo, path.join(remoteRoot, "demo", "demo-app.git"));
  await mock.start();
  mock.token = TEST_GITHUB_TOKEN;
  mock.addRepo("demo", "demo-app");
  mock.gitRoot = remoteRoot;
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = {
    ...inherited,
    ...GIT_TEST_ENV,
    ARIA_FAKE_RUNTIME: "ui-cards",
    ARIA_E2E_HOOKS: "1",
    ARIA_FAKE_GITHUB: mock.baseUrl,
    ARIA_FAKE_PUSH_ROOT: remoteRoot,
    ARIA_PROJECT_ROOTS: path.join(base, "GitHub"),
    ARIA_WORKTREE_ROOT: path.join(base, "wt"),
  };
});

test.beforeEach(() => {
  env.ARIA_DATA_DIR = path.join(base, `data-${test.info().testId}`);
});

test.afterEach(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  app = undefined;
});

test.afterAll(async () => {
  await mock.stop();
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("the everyday flow, with a thumb: start, answer, approve, read the diff, open the pull request", async () => {
  test.setTimeout(4 * 60_000);
  const page = await launch();
  await asPhone(page, "small");
  await expect(page.getByTestId("phone")).toHaveAttribute("data-screen", "chat");
  await expect(page.getByTestId("sidebar")).toHaveCount(0);
  await check(page, "the chat");

  let tried = false;
  /** From the Tasks screen, through the form, to the session it opens. */
  const start = async (brief: string) => {
    await tap(page.getByTestId("phone-tab-tasks"));
    await check(page, "Tasks");
    await tap(page.getByTestId("phone-new-session"));
    const form = page.getByTestId("new-session");
    await form.getByTestId("new-session-project").selectOption({ label: "Demo App" });
    await form.getByTestId("new-session-brief").fill(brief);
    if (!tried) {
      tried = true;
      // Enter starts a new line here, and back keeps what you wrote.
      await form.getByTestId("new-session-brief").press("End");
      await form.getByTestId("new-session-brief").press("Enter");
      await expect(form.getByTestId("new-session-brief")).toHaveValue(`${brief}\n`);
      await page.goBack();
      await expect(form).toHaveCount(0);
      await tap(page.getByTestId("phone-new-session"));
      await expect(form.getByTestId("new-session-brief")).toHaveValue(`${brief}\n`);
      await form.getByTestId("new-session-brief").fill(brief);
      await tap(form.getByTestId("new-session-more"));
      await check(page, "New session, more options");
      await tap(form.getByTestId("new-session-more"));
      // The branches open under their field, as wide as the page.
      await tap(form.getByTestId("new-session-base"));
      const branches = form.getByTestId("new-session-base-list");
      await expect(branches.getByTestId("new-session-base-option")).toHaveText([/^main/]);
      await expect(branches.getByTestId("new-session-base-problem")).toContainText("as of the last fetch");
      await check(page, "New session, the branches");
      await page.screenshot({ path: path.join(shots, "phone-branches.png") });
      await tap(branches.getByTestId("new-session-base-option"));
      await expect(branches).toHaveCount(0);
    }
    await check(page, "New session");
    await tap(form.getByTestId("new-session-start"));
    await expect(form).toBeHidden();
    await expect(page.getByTestId("session-view")).toBeVisible();
    // One screen at a time: the bar is gone while a session is open.
    await expect(page.getByTestId("phone-bar")).toHaveCount(0);
  };

  // A question, answered in the session.
  await start("Question task: add a theme toggle");
  const session = page.getByTestId("session-view");
  await expect(session.getByTestId("session-question")).toBeVisible();
  await check(page, "a session that asks");
  await page.screenshot({ path: path.join(shots, "ui-phone-session.png") });
  await tap(session.getByTestId("question-choice").filter({ hasText: "Header" }));
  await expect(session.getByTestId("session-question")).toHaveCount(0);

  // What the window has under the title is a tab here.
  await tap(session.getByTestId("session-tab-details"));
  await expect(session.getByTestId("session-details")).toContainText("aria/question-task-add-a-theme-toggle");
  await check(page, "a session's details");

  // Its diff: the file from the list, on a screen of its own.
  await expect(session).toContainText("Done", { timeout: 30_000 });
  await tap(session.getByTestId("session-tab-diff"));
  await tap(session.getByTestId("diff-file-open"));
  await expect(page.getByTestId("diff-screen").getByTestId("diff-file")).toContainText("toggle: header");
  await check(page, "a file's diff");

  // Back, back, back: the file, the session, the Tasks screen; then the chat.
  await page.goBack();
  await expect(page.getByTestId("diff-screen")).toHaveCount(0);
  await expect(session).toBeVisible();
  await page.goBack();
  await expect(session).toHaveCount(0);
  await expect(page.getByTestId("phone")).toHaveAttribute("data-screen", "tasks");
  await page.goBack();
  await expect(page.getByTestId("phone")).toHaveAttribute("data-screen", "chat");

  // A command that needs a yes: the chat's header goes to its card.
  await start("Permission task: change the config");
  await tap(session.getByTestId("session-back"));
  await tap(page.getByTestId("phone-tab-chat"));
  await expect(page.getByTestId("phone-tab-chat-count")).toHaveText("1");
  await tap(page.getByTestId("needs-you"));
  const asked = page.getByTestId("card-permission").first();
  await expect(asked).toBeInViewport();
  await check(page, "the chat with a permission card");
  await page.screenshot({ path: path.join(shots, "ui-phone-permission.png") });
  await tap(asked.getByTestId("permission-once"));
  await expect(asked).toHaveAttribute("data-receipt", "true");
  // It asks once more: no, this time, with the button that's apart from the others.
  const again = page.getByTestId("card-permission").nth(1);
  await tap(again.getByTestId("permission-reject"));
  await check(page, "a permission card with its reject note");
  await tap(again.getByTestId("permission-reject-confirm"));
  await expect(again).toHaveAttribute("data-receipt", "true");

  // Its pull request, from the done card, through the card that shows what goes.
  await start("PR task: fix the login");
  await tap(session.getByTestId("session-back"));
  await tap(page.getByTestId("phone-tab-chat"));
  const done = page.getByTestId("card-done").filter({ hasText: "PR task" });
  await expect(done).toBeVisible({ timeout: 30_000 });
  await tap(done.getByTestId("done-open-pr"));
  const pr = page.getByTestId("card-pr-confirm");
  await expect(pr.getByTestId("pr-confirm-title")).toHaveAttribute("data-status", "pending");
  await check(page, "the chat with a pull request's card");
  await tap(pr.getByTestId("pr-confirm-workflows-checked"));
  await tap(pr.getByTestId("pr-confirm-push"));
  await expect(pr.getByTestId("pr-confirm-title")).toHaveAttribute("data-status", "done");
  expect(mock.opened).toHaveLength(1);
});

test("what you were writing is there again, Enter starts a new line, and a message is sent with its button", async () => {
  const page = await launch();
  await asPhone(page, "usual");
  const composer = page.getByTestId("composer");
  // Nothing brings the keyboard up by itself.
  await page.reload();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");
  await expect(composer).not.toBeFocused();
  const oneLine = (await composer.boundingBox())!.height;
  expect(oneLine).toBeLessThan(60);
  await composer.fill("first");
  await composer.press("Enter");
  await composer.pressSequentially("second");
  await expect(composer).toHaveValue("first\nsecond");
  await tap(page.getByTestId("phone-tab-more"));
  await check(page, "More");
  await tap(page.getByTestId("phone-more-search"));
  await page.goBack();
  await expect(page.getByTestId("phone")).toHaveAttribute("data-screen", "more");
  await tap(page.getByTestId("phone-tab-chat"));
  await expect(composer).toHaveValue("first\nsecond");
  await tap(page.getByTestId("send"));
  await expect(page.getByTestId("msg-user")).toHaveText("first\nsecond");
  await expect(composer).toHaveValue("");

  await tap(page.getByTestId("phone-chat-menu"));
  await expect(page.getByTestId("phone-chat-menu-screen")).toBeVisible();
  await check(page, "the chat's menu");
  await tap(page.getByTestId("focus-mode"));
  await page.goBack();
  await expect(page.getByTestId("phone-chat-menu-screen")).toHaveCount(0);
});

test("every card can be read and used, at each size; a long one is read before it's decided", async () => {
  const page = await launch();
  await app!.evaluate(({ BrowserWindow }, events) => {
    for (const event of events) BrowserWindow.getAllWindows()[0]!.webContents.send("aria:event", event);
  }, phoneCardEvents);
  // What the card with ARIA's suggestions shows is kept apart from it.
  const proactive = { ...(await page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.getState())).proactive, suggestions: phoneSuggestions };
  await app!.evaluate(({ BrowserWindow }, state) => BrowserWindow.getAllWindows()[0]!.webContents.send("aria:event", { type: "proactive", proactive: state }), proactive);
  for (const size of ["small", "usual", "sideways"] as const) {
    await asPhone(page, size);
    await expect(page.getByTestId("phone")).toBeVisible();
    for (const card of phoneCards) await expect(page.locator(`[data-card-id="${card.id}"]`)).toHaveCount(1);
    await check(page, `every card, ${size}`);
  }

  await asPhone(page, "small");
  const suggested = page.locator('[data-card-id="phone-suggestions-0"]').getByTestId("suggestion");
  await expect(suggested).toHaveCount(phoneSuggestions.length);
  // The one that failed has nothing to open.
  for (const id of ["ACME-123", "ACME-456", "Alice from the platform team"]) await tap(page.locator(`[data-card-id="phone-suggestions-0"] [data-task-id="${id}"]`).getByTestId("suggestion-open"));
  await expect(suggested.locator("[data-testid=suggestion-open][aria-expanded=true]")).toHaveCount(3);
  await check(page, "suggestions, opened");

  const long = page.locator('[data-card-id="phone-task_permission-1"]');
  await expect(long.getByTestId("permission-once")).toHaveCount(0);
  await tap(long.getByTestId("permission-read"));
  const reading = page.getByTestId("permission-screen");
  await expect(reading.getByTestId("permission-screen-what")).toContainText("backup/23/");
  await expect(reading.getByTestId("permission-once")).toBeVisible();
  await check(page, "a long command");
  // On its side there's little height: the whole screen scrolls, so the command can be read and the buttons reached.
  await asPhone(page, "sideways");
  await expect(reading.getByTestId("permission-screen-what")).toBeInViewport({ ratio: 0.1 });
  await reading.getByTestId("permission-reject").scrollIntoViewIfNeeded();
  await expect(reading.getByTestId("permission-reject")).toBeInViewport();
  await check(page, "a long command, sideways");
  await asPhone(page, "small");
  await page.goBack();
  await expect(reading).toHaveCount(0);

  const action = page.locator('[data-card-id="phone-action_request-1"]');
  await expect(action.getByTestId("action-send")).toHaveCount(0);
  await tap(action.getByTestId("action-read"));
  await expect(page.getByTestId("action-screen-args")).toContainText("backup/23/");
  await expect(page.getByTestId("action-screen").getByTestId("action-send")).toBeEnabled();
  await check(page, "a long payload");
});

test("ARIA's own window keeps its layout", async () => {
  const page = await launch();
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(760, 480));
  await expect(page.locator('nav[data-testid="sidebar"]')).toBeVisible();
  await expect(page.getByTestId("phone")).toHaveCount(0);
});
