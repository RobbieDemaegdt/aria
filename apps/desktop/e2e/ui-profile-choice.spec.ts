/**
 * The worker profile in a message to ARIA (docs/chat-profile-choice-plan.md, D131, D132), against a scripted runtime
 * (ARIA_FAKE_RUNTIME=ui-cards): no model calls, no credits. The `!` list, the label, the line under the field, what a session
 * then runs on, and a phone's width.
 * Run after `npm run build`:  npx playwright test ui-profile-choice   (from apps/desktop)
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

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-"));
  const repo = path.join(base, "GitHub", "billing");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "Initial commit");
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  app = await electron.launch({
    args: [appDir],
    env: { ...inherited, ...GIT_TEST_ENV, ARIA_FAKE_RUNTIME: "ui-cards", ARIA_DATA_DIR: path.join(base, "data"), ARIA_PROJECT_ROOTS: path.join(base, "GitHub"), ARIA_WORKTREE_ROOT: path.join(base, "wt") },
    timeout: 60_000,
  });
  page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await expect(page.locator("#sidebar")).toContainText("billing", { timeout: 30_000 });
});

test.afterAll(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

/** The layer with the marks is the field's own text, in the same place. */
async function expectAligned(testId: string): Promise<void> {
  const sizes = await page.getByTestId(testId).evaluate((el) => {
    const field = el as HTMLTextAreaElement;
    const layer = field.parentElement!.querySelector<HTMLElement>('[data-testid="project-marks"]')!;
    const of = (e: HTMLElement) => {
      const style = getComputedStyle(e);
      return { height: e.scrollHeight, top: e.scrollTop, font: style.font, padding: style.paddingTop, x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y) };
    };
    return { field: of(field), layer: of(layer) };
  });
  expect(sizes.layer).toEqual(sizes.field);
}

test("! lists the profiles, and a lone ! still sends with Enter", async () => {
  const composer = page.getByTestId("composer");
  const options = page.getByTestId("profile-option");
  await composer.pressSequentially("Merci !");
  await expect(options).toHaveCount(4);
  await expect(page.locator('[data-testid="profile-option"][aria-selected="true"]')).toHaveCount(0);
  await composer.press("Enter");
  await expect(page.getByTestId("msg-user").last()).toHaveText("Merci !");

  await composer.pressSequentially("fix the invoices !de");
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText("!deep");
  await expect(page.locator('[data-testid="profile-option"][aria-selected="true"]')).toContainText("!deep");
  await page.screenshot({ path: path.join(shots, "profile-list.png") });
  await composer.press("Enter");
  await expect(composer).toHaveValue("fix the invoices !deep ");
  await expect(options).toHaveCount(0);
  await expect(page.getByTestId("profile-ref")).toHaveText("!deep");
  await expect(page.getByTestId("project-line")).toHaveText("If this starts a session, it starts with Deep");
  await expectAligned("composer");
  await composer.fill("Done! And !important too");
  await expect(page.getByTestId("project-marks")).toHaveCount(0);
  await expect(page.getByTestId("project-line")).toHaveCount(0);
  await composer.fill("");
});

test("the line says which profile runs, and a click takes another", async () => {
  const composer = page.getByTestId("composer");
  const line = page.getByTestId("project-line");
  await composer.fill("fix the failing invoice test in #billing");
  await expect(line).toContainText("it starts in billing with Default");
  await expect(page.getByTestId("profile-use")).toHaveText(["!quick", "!deep", "!ci-fix"]);
  await page.screenshot({ path: path.join(shots, "profile-offers.png") });
  await page.getByTestId("profile-use").filter({ hasText: "!deep" }).click();
  await expect(composer).toHaveValue("!deep fix the failing invoice test in #billing");
  await expect(composer).toBeFocused();
  await expect(line).toHaveText("If this starts a session, it starts in billing with Deep");
  await expect(page.getByTestId("profile-ref")).toHaveText("!deep");
  await expect(page.getByTestId("project-ref")).toHaveText("#billing");
  await expect(page.getByTestId("profile-option")).toHaveCount(0);
  await expectAligned("composer");
  await page.screenshot({ path: path.join(shots, "profile-reference.png") });

  // A word that only sounds like a profile is offered, and not taken.
  await composer.fill("the deep copy in #billing loses the dates, fix it");
  await expect(line).toContainText("with Default");
  await expect(line).toContainText("Sounds like Deep:");
  await expect(page.getByTestId("profile-use")).toHaveText(["!deep"]);
  await page.screenshot({ path: path.join(shots, "profile-guess.png") });
  await composer.fill("");
});

test("a sent !deep keeps its label, and the session runs on Deep", async () => {
  const composer = page.getByTestId("composer");
  await composer.fill("!deep");
  await composer.press("Shift+Enter");
  await composer.pressSequentially("In billing: write the docs");
  await composer.press("Enter");
  await expect(page.getByTestId("msg-profile").last()).toHaveText("!deep");
  await expect(page.getByTestId("msg-started").last()).toContainText("New session in billing");
  const card = page.getByTestId("card-task").filter({ hasText: "write the docs" });
  await expect(card).toContainText("Deep ·");
  await expect(card).toContainText("You asked for Deep.");
  await page.screenshot({ path: path.join(shots, "profile-session.png") });
});

test("the quick prompt bar has the list and the line too", async () => {
  await page.getByTestId("open-quick-prompt").click();
  const bar = page.getByTestId("quick-prompt");
  const field = page.getByTestId("quick-prompt-input");
  await field.pressSequentially("fix the header in #billing !qu");
  await bar.getByTestId("profile-option").first().click();
  await expect(field).toHaveValue("fix the header in #billing !quick ");
  await expect(bar.getByTestId("project-line")).toHaveText("If this starts a session, it starts in billing with Quick");
  await expectAligned("quick-prompt-input");
  await page.screenshot({ path: path.join(shots, "profile-quick-prompt.png") });
  await field.press("Escape");
});

test("on a phone: the line wraps, a tap picks, and nothing overlaps", async () => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await expect(page.getByTestId("phone")).toBeVisible();
  const composer = page.getByTestId("composer");
  await composer.fill("fix the failing invoice test in #billing");
  await expect(page.getByTestId("profile-use")).toHaveCount(3);
  await expect.poll(() => page.evaluate(phoneProblems), { timeout: 5_000 }).toEqual([]);
  await page.screenshot({ path: path.join(shots, "profile-phone-offers.png") });
  await page.getByTestId("profile-use").filter({ hasText: "!quick" }).click();
  await expect(page.getByTestId("project-line")).toContainText("with Quick");
  await expectAligned("composer");
  await composer.fill("fix it in #billing !");
  await expect(page.getByTestId("profile-option")).toHaveCount(4);
  await expect.poll(() => page.evaluate(phoneProblems), { timeout: 5_000 }).toEqual([]);
  await page.screenshot({ path: path.join(shots, "profile-phone-list.png") });
});
