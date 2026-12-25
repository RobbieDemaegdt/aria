/**
 * Customize › Proactive against the scripted runtime (ARIA_FAKE_RUNTIME=ui-proactive: a mailbox and a Utility model of
 * its own) with the test hooks: no network, no model, no credits.
 * 1. Email rules: the address ARIA doesn't know, a hard rule tried and then saved, the AI turned on and an AI rule, what
 *    was hidden and why, "This was for me", and "Not for me" in My work with the rule it offers. Kept over a restart.
 * Run after `npm run build`:  npx playwright test ui-proactive   (from apps/desktop)
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppState, AriaApi } from "@aria/protocol";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_TEST_ENV } from "./git-env.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;

test.describe.configure({ mode: "serial" });

const state = (page: Page) => page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.getState()) as Promise<AppState>;

async function launch(): Promise<Page> {
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  const page = await app.firstWindow();
  await page.getByTestId("nav-aria").click();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  return page;
}

async function openProactive(page: Page): Promise<void> {
  await page.getByTestId("nav-customize").click();
  await page.getByTestId("customize-proactive").click();
  await expect(page.getByTestId("customize-page-title")).toHaveText("Proactive");
}

const mail = (page: Page, id: string) => page.locator(`[data-testid="my-work-outlook-item"][data-message-id="${id}"]`);

test.beforeAll(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-proactive-"));
  mkdirSync(path.join(base, "GitHub"), { recursive: true });
  mkdirSync(shots, { recursive: true });
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = {
    ...inherited,
    ...GIT_TEST_ENV,
    ARIA_FAKE_RUNTIME: "ui-proactive",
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

test("Email rules: my address, hard rules, AI rules, Hidden and Not for me", async () => {
  test.setTimeout(3 * 60_000);
  let page = await launch();

  // ARIA doesn't know who you are: the survey to all staff looks like it's yours.
  await page.getByTestId("nav-my-work").click();
  await expect(mail(page, "mail-survey")).toBeVisible();
  await openProactive(page);
  await expect(page.getByTestId("mail-no-address")).toBeVisible();
  await page.getByTestId("mail-address-suggested").click();
  await expect(page.getByTestId("mail-address")).toHaveText("sam@example.com");
  await expect(page.getByTestId("mail-no-address")).toHaveCount(0);
  const hidden = page.getByTestId("mail-hidden-item");
  await expect(hidden.filter({ hasText: "Yearly survey" })).toContainText("Sent to a list, not to you by name.");

  // A hard rule: tried first, then saved.
  await page.getByTestId("mail-rule-add").click();
  await expect(page.getByTestId("rule-done")).toBeDisabled();
  await page.getByTestId("rule-value").fill("build.server");
  await page.getByTestId("rule-outcome").selectOption("hide");
  await page.getByTestId("rule-done").click();
  await expect(page.getByTestId("mail-rule")).toContainText("From contains “build.server” → Hide");
  await page.getByTestId("mail-rules-try").click();
  await expect(page.getByTestId("mail-try-row")).toHaveCount(1);
  await expect(page.getByTestId("mail-try-row")).toContainText("Build finished");
  expect((await state(page)).proactive?.settings.mail.rules).toEqual([]);
  await page.screenshot({ path: path.join(shots, "proactive-rules.png") });
  await page.getByTestId("mail-rules-save").click();
  await expect(page.getByTestId("proactive-saved")).toContainText("Rules saved");
  await expect(hidden.filter({ hasText: "Build finished" })).toContainText("Your rule 1.");

  // The AI is off and the page says so; on, a sentence of yours decides what no hard rule does.
  await expect(page.getByTestId("mail-ai-status")).toHaveAttribute("data-status", "utility_off");
  await page.getByTestId("mail-ai-turn-on").click();
  await expect(page.getByTestId("mail-ai-status")).toHaveCount(0);
  await page.getByTestId("mail-ai-rule-text").fill("Anything about coffee isn't for me.");
  await page.getByTestId("mail-ai-rule-add").click();
  await page.getByTestId("mail-rules-save").click();
  await expect(hidden.filter({ hasText: "Coffee machine" })).toContainText("It's about coffee. (your AI rule 1)");

  // Hidden by mistake: back in My work, and nothing else is saved with "Just this one".
  await hidden.filter({ hasText: "Coffee machine" }).getByTestId("mail-hidden-for-me").click();
  await expect(page.getByTestId("rule-offers")).toContainText("“Coffee machine” is shown.");
  await page.getByTestId("rule-offers-none").click();
  await expect(hidden.filter({ hasText: "Coffee machine" })).toHaveCount(0);
  await page.getByTestId("nav-my-work").click();
  await expect(mail(page, "mail-coffee")).toContainText("You said this was for you.");
  await expect(mail(page, "mail-survey")).toContainText("The AI thinks it's for you.");
  await expect(mail(page, "mail-build")).toHaveCount(0);

  // Not for me: gone at once, and the list it went to becomes a rule.
  await mail(page, "mail-survey").hover();
  await mail(page, "mail-survey").getByTestId("my-work-outlook-not-for-me").click();
  await expect(mail(page, "mail-survey")).toHaveCount(0);
  await page.getByTestId("rule-offer").filter({ hasText: "all-staff@example.com" }).click();
  await expect(page.getByTestId("rule-offers")).toHaveCount(0);
  expect((await state(page)).proactive?.settings.mail.rules.map((r) => r.conditions[0]?.value)).toEqual(["all-staff@example.com", "build.server"]);

  // After a restart the rules, the address and what you said are still there.
  await app!.close();
  page = await launch();
  await openProactive(page);
  await expect(page.getByTestId("mail-rule")).toHaveCount(2);
  await expect(page.getByTestId("mail-ai-rule")).toHaveCount(1);
  await expect(page.getByTestId("mail-address")).toHaveText("sam@example.com");
  await page.getByTestId("nav-my-work").click();
  await expect(mail(page, "mail-review")).toBeVisible();
  await expect(mail(page, "mail-survey")).toHaveCount(0);
});
