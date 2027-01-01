/**
 * Customize's layout (D81), against the scripted runtime (`ARIA_FAKE_RUNTIME=ui-cards` and `ARIA_E2E_HOOKS=1`):
 * - The side menu: Customize opens on General the first time, and the page you're on lists its sections, which scroll
 *   into view and light up.
 * - The settings search (`settings-search`, also Ctrl+F): "startup" finds Start at login, "github" Integrations' GitHub
 *   section, "budget" the daily budget, "routines" the Automations view, and nonsense finds nothing.
 * - A change's "Saved" line shows in the section you changed, not at the bottom of the page.
 * - In a narrow window the menu goes above the page.
 * Run after `npm run build`:  npx playwright test ui-customize   (from apps/desktop)
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_TEST_ENV } from "./git-env.ts";

const appDir = path.resolve(import.meta.dirname, "..");
let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;

async function launch(): Promise<Page> {
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  return page;
}

test.beforeAll(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-customize-"));
  mkdirSync(path.join(base, "GitHub"), { recursive: true });
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = {
    ...inherited,
    ...GIT_TEST_ENV,
    ARIA_FAKE_RUNTIME: "ui-cards",
    ARIA_E2E_HOOKS: "1",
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

const section = (page: Page, id: string) => page.locator(`[data-setting-section="${id}"]`);

test("Customize: the side menu, its sections, the settings search and the Saved line in its section", async () => {
  const page = await launch();
  await page.getByTestId("nav-customize").click();

  // The first time, Customize opens on General, with its sections under it in the menu.
  await expect(page.getByTestId("customize-page-title")).toHaveText("General");
  await expect(page.getByTestId("customize-general")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("start-at-login")).toBeVisible();
  await expect(page.getByTestId("customize-section-desktop")).toBeVisible();
  await page.getByTestId("customize-section-updates").click();
  await expect(section(page, "updates")).toHaveAttribute("data-highlighted", "true");
  await expect(page.getByTestId("updates-section")).toBeInViewport();
  // The highlight goes after a moment.
  await expect(section(page, "updates")).not.toHaveAttribute("data-highlighted", "true", { timeout: 5_000 });

  // Another page lists its own sections.
  await page.getByTestId("customize-models").click();
  await expect(page.getByTestId("customize-page-title")).toHaveText("Models & budget");
  await expect(page.getByTestId("customize-section-desktop")).toHaveCount(0);
  await page.getByTestId("customize-section-utility-model").click();
  await expect(page.getByTestId("utility-model")).toBeInViewport();
  await expect(section(page, "utility-model")).toHaveAttribute("data-highlighted", "true");

  // The search: "startup" finds Start at login, and Enter opens it.
  const search = page.getByTestId("settings-search");
  await search.fill("startup");
  const results = page.getByTestId("settings-result");
  await expect(results.first()).toContainText(process.platform === "win32" ? "Start ARIA when I sign in to Windows" : "Start ARIA when I sign in");
  await expect(results.first()).toContainText("General › Desktop & shortcuts");
  // While it searches, the menu shows the results instead of the pages.
  await expect(page.getByTestId("customize-data")).toHaveCount(0);
  await search.press("Enter");
  await expect(page.getByTestId("customize-page-title")).toHaveText("General");
  await expect(section(page, "desktop")).toHaveAttribute("data-highlighted", "true");
  await expect(page.getByTestId("start-at-login")).toBeInViewport();

  // GitHub is under Integrations now.
  await search.fill("github");
  await expect(results.first()).toContainText("Integrations › GitHub");
  await results.first().click();
  await expect(page.getByTestId("customize-page-title")).toHaveText("Integrations");
  await expect(page.getByTestId("github-section")).toBeInViewport();
  await expect(section(page, "github")).toHaveAttribute("data-highlighted", "true");

  // Two words: both must match. Arrow keys pick another result.
  await search.fill("daily budget");
  await expect(results.first()).toContainText("Daily AI-credit budget");
  await expect(results.first()).toContainText("Models & budget › Daily budget & alerts");
  await search.press("ArrowDown");
  await expect(results.nth(1)).toHaveAttribute("aria-selected", "true");
  await search.press("ArrowUp");
  await results.first().click();
  await expect(page.getByTestId("daily-budget")).toBeInViewport();

  await search.fill("qwxyz");
  await expect(page.getByTestId("settings-no-result")).toContainText("No setting matches “qwxyz”.");
  await expect(results).toHaveCount(0);

  // Escape clears the search, and the pages come back.
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(page.getByTestId("customize-data")).toBeVisible();
  await expect(page.getByTestId("customize-page-title")).toHaveText("Models & budget");

  // Ctrl+F goes to the search.
  await page.getByTestId("customize-page-title").click();
  await page.keyboard.press("Control+F");
  await expect(search).toBeFocused();

  // A setting in another view opens that view.
  await search.fill("routines");
  await expect(results.first()).toContainText("Automations");
  await results.first().click();
  await expect(page.getByTestId("automations-view")).toBeVisible();

  // Customize opens again where you were, the search cleared.
  await page.getByTestId("nav-customize").click();
  await expect(page.getByTestId("customize-page-title")).toHaveText("Models & budget");
  await expect(search).toHaveValue("");

  // The Saved line is in the section you changed: Focus mode is at the top of Notifications, the line next to it.
  await page.getByTestId("customize-notifications").click();
  await page.getByTestId("notifications-focus").check();
  await expect(section(page, "focus-mode").getByTestId("notifications-saved")).toHaveText("Focus mode is on.");
  await page.getByTestId("away-enabled").uncheck();
  await expect(section(page, "away-summary").getByTestId("notifications-saved")).toContainText("The summary is off");
  await expect(page.getByTestId("notifications-saved")).toHaveCount(1);
  await page.getByTestId("away-enabled").check();
  await page.getByTestId("notifications-focus").uncheck();
  await expect(section(page, "focus-mode").getByTestId("notifications-saved")).toHaveText("Focus mode is off.");

  // A narrow window: the menu goes above the page, without the section list.
  await app!.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(780, 700);
  });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(780);
  await expect(page.getByTestId("customize-section-focus-mode")).toBeHidden();
  const menu = await page.getByTestId("customize-notifications").boundingBox();
  const title = await page.getByTestId("customize-page-title").boundingBox();
  expect(menu && title && menu.y + menu.height <= title.y).toBe(true);
  await page.getByTestId("customize-general").click();
  await expect(page.getByTestId("start-at-login")).toBeVisible();
});
