/**
 * Which project ARIA started a session in (docs/chat-project-target-plan.md, solution A, D130), against a scripted runtime
 * (ARIA_FAKE_RUNTIME=ui-cards): no model calls, no credits. The line under your message, the project on the card, showing it in the
 * sidebar, and "Wrong project?".
 * Run after `npm run build`:  npx playwright test ui-session-project   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { phoneProblems } from "./phone-checks.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let app: ElectronApplication | undefined;
let page: Page;

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const card = (repo: string) => page.getByTestId("card-task").filter({ has: page.getByTestId("card-project").filter({ hasText: new RegExp(`^${repo}$`) }) });
const send = async (text: string) => {
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("send").click();
};

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-"));
  for (const name of ["billing", "billing-web", "Demo App"]) {
    const repo = path.join(base, "GitHub", name);
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "Initial commit");
  }
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  app = await electron.launch({
    args: [appDir],
    env: { ...inherited, ...GIT_TEST_ENV, ARIA_FAKE_RUNTIME: "ui-cards", ARIA_DATA_DIR: path.join(base, "data"), ARIA_PROJECT_ROOTS: path.join(base, "GitHub"), ARIA_WORKTREE_ROOT: path.join(base, "wt") },
    timeout: 60_000,
  });
  page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await expect(page.locator("#sidebar")).toContainText("billing-web", { timeout: 30_000 });
});

test.afterAll(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("the line under your message says where the session started, and opens it", async () => {
  await send("In billing: Question task: Fix the invoice test");
  const line = page.getByTestId("msg-started");
  await expect(line).toHaveText("New session in billing · Fix the invoice test");
  await expect(card("billing")).toContainText("Fix the invoice test");
  await line.getByRole("button").click();
  await expect(page.getByTestId("session-view")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("session-view")).toHaveCount(0);
});

test("the project on the card shows it in the sidebar, also when that's hidden", async () => {
  await page.keyboard.press("Control+b");
  await expect(page.locator('[data-testid="project"][data-project="billing"]')).not.toBeInViewport();
  await card("billing").getByTestId("card-project").click();
  await page.getByTestId("project-show").click();
  const row = page.locator('[data-testid="project"][data-project="billing"]');
  await expect(row).toBeInViewport();
  await expect(row.getByRole("button", { expanded: true }).first()).toBeVisible();
});

test("Wrong project? starts the same brief in the other one, and stops the first", async () => {
  await expect(card("billing").getByTestId("project-move")).toHaveCount(0);
  await expect(card("billing").getByTestId("project-move-to").locator("option")).toHaveText(["Choose a project…", "billing-web", "Demo App"]);
  await card("billing").getByTestId("project-move-to").selectOption({ label: "billing-web" });
  await expect(page.getByTestId("project-move-note")).toContainText("the session here stops");
  await page.screenshot({ path: path.join(shots, "session-project-move.png") });
  await page.getByTestId("project-move").click();
  await expect(card("billing-web")).toContainText("Fix the invoice test");
  await expect(card("billing").getByTestId("task-state")).toHaveAttribute("data-state", "cancelled");
  await expect(card("billing").getByTestId("task-moved")).toHaveText("Moved to billing-web, where the same brief started over.");
  await expect(card("billing").getByTestId("project-panel")).toHaveCount(0);
  await expect(page.getByTestId("msg-started")).toHaveText("New session in billing-web · Fix the invoice test");
  await page.screenshot({ path: path.join(shots, "session-project-moved.png") });
  // It can't be moved a second time, and the new one can.
  await card("billing").getByTestId("card-project").click();
  await expect(card("billing").getByTestId("project-move-to")).toHaveCount(0);
  await card("billing").getByTestId("card-project").click();
});

test("on a phone: the label and the panel fit, and the project shows among the tasks", async () => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await expect(page.getByTestId("phone")).toBeVisible();
  await card("billing-web").getByTestId("card-project").click();
  await page.getByTestId("project-move-to").selectOption({ label: "Demo App" });
  await expect(page.getByTestId("project-move")).toHaveText("Start in Demo App");
  await expect.poll(() => page.evaluate(phoneProblems), { timeout: 5_000 }).toEqual([]);
  await page.screenshot({ path: path.join(shots, "session-project-phone.png") });
  await page.getByTestId("project-show").click();
  await expect(page.getByTestId("phone-tasks").locator('[data-testid="project"][data-project="billing-web"]')).toBeInViewport();
});
