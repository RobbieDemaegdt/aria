/**
 * The projects in a message to ARIA (docs/chat-project-target-plan.md, D128), against a scripted runtime (ARIA_FAKE_RUNTIME=ui-cards): no
 * model calls, no credits. The marks behind the text, the `#` list, the line under the field, on a phone's width too.
 * Run after `npm run build`:  npx playwright test ui-project-refs   (from apps/desktop)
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
  for (const name of ["billing", "billing-web", "Garden Castle Defense", "Demo App"]) {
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

/** The layer with the marks has to be the field's own text, in the same place: the same size, scroll position and line breaks. */
async function expectAligned(testId: string): Promise<void> {
  const sizes = await page.getByTestId(testId).evaluate((el) => {
    const field = el as HTMLTextAreaElement;
    const layer = field.parentElement!.querySelector<HTMLElement>('[data-testid="project-marks"]')!;
    const of = (e: HTMLElement) => {
      const style = getComputedStyle(e);
      return { height: e.scrollHeight, top: e.scrollTop, left: Math.round(e.scrollLeft), font: style.font, spacing: style.letterSpacing, padding: style.paddingTop, x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y) };
    };
    return { field: of(field), layer: of(layer) };
  });
  expect(sizes.layer).toEqual(sizes.field);
}

test("a project's name is underlined, and one click makes it the reference", async () => {
  const composer = page.getByTestId("composer");
  const line = page.getByTestId("project-line");
  await composer.fill("What did I do yesterday?");
  await expect(line).toHaveCount(0);
  await expect(page.getByTestId("project-marks")).toHaveCount(0);

  await composer.fill("fix the failing invoice test in billing");
  await expect(page.getByTestId("project-words")).toHaveText("billing");
  await expect(line).toContainText("Looks like project billing");
  await expectAligned("composer");
  await page.screenshot({ path: path.join(shots, "project-words.png") });

  await page.getByTestId("project-use").click();
  await expect(composer).toHaveValue("fix the failing invoice test in #billing");
  await expect(composer).toBeFocused();
  await expect(page.getByTestId("project-ref")).toHaveText("#billing");
  await expect(page.getByTestId("project-option")).toHaveCount(0);
  await expect(line).toContainText("If this starts a session, it starts in billing with Default");
  await expectAligned("composer");
  await page.screenshot({ path: path.join(shots, "project-reference.png") });
});

test("the field stays where it is when a project is found, also where the tips under it take two lines", async () => {
  const composer = page.getByTestId("composer");
  const cdp = await page.context().newCDPSession(page);
  for (const width of [1280, 760]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await composer.fill("fix the test in bill");
    await expect(page.getByTestId("project-line")).toHaveCount(0);
    const place = await composer.boundingBox();
    await composer.fill("fix the test in billing");
    await expect(page.getByTestId("project-line")).toBeVisible();
    expect(await composer.boundingBox(), `${width} px wide`).toEqual(place);
  }
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await cdp.detach();
});

test("# opens the projects, in the middle of a message too", async () => {
  const composer = page.getByTestId("composer");
  const options = page.getByTestId("project-option");
  await composer.fill("compare  with the old one");
  await composer.press("Home");
  for (let i = 0; i < 8; i++) await composer.press("ArrowRight");
  await composer.pressSequentially("#");
  await expect(options).toHaveCount(4);
  await composer.pressSequentially("bil");
  await expect(options).toHaveCount(2);
  await page.screenshot({ path: path.join(shots, "project-list.png") });
  await composer.press("ArrowDown");
  await composer.press("Enter");
  await expect(composer).toHaveValue("compare #billing-web with the old one");
  await expect(options).toHaveCount(0);
  // The cursor is right after it.
  await composer.pressSequentially("and");
  await expect(composer).toHaveValue("compare #billing-web andwith the old one");

  // Esc closes it, a number doesn't open it, and @ at the start offers projects as well.
  await composer.fill("fix #gar");
  await expect(options).toHaveCount(1);
  await composer.press("Escape");
  await expect(options).toHaveCount(0);
  await composer.fill("fix #12");
  await expect(options).toHaveCount(0);
  await composer.fill("@gar");
  await options.first().click();
  await expect(composer).toHaveValue("#Garden-Castle-Defense ");
});

test("the marks stay under the text when it wraps and scrolls", async () => {
  const composer = page.getByTestId("composer");
  const long = Array.from({ length: 14 }, (_, i) => `${i} the castle defense game, and #billing for the invoices, on lines that are long enough to wrap to a second one`).join("\n");
  await composer.fill(long);
  await expect(page.getByTestId("project-ref")).toHaveCount(14);
  await expectAligned("composer");
  await composer.evaluate((el) => el.scrollTo(0, 60));
  await expect.poll(() => page.getByTestId("project-marks").evaluate((el) => el.scrollTop)).toBe(60);
  await composer.press("Control+End");
  await composer.press("Shift+Enter");
  await composer.press("Shift+Enter");
  await expectAligned("composer");
  await page.screenshot({ path: path.join(shots, "project-long.png") });
});

test("a sent message keeps its label, and Enter sends a reference typed out", async () => {
  const composer = page.getByTestId("composer");
  await composer.fill("");
  await composer.pressSequentially("What's new in #billing");
  await expect(page.getByTestId("project-option").first()).toBeVisible();
  await composer.press("Enter");
  await expect(page.getByTestId("msg-user").last()).toHaveText("What's new in #billing");
  await expect(page.getByTestId("msg-project")).toHaveText("#billing");
  await expect(page.getByTestId("project-line")).toHaveCount(0);
});

test("the quick prompt bar shows them too, on its one line", async () => {
  await page.getByTestId("open-quick-prompt").click();
  const field = page.getByTestId("quick-prompt-input");
  await field.pressSequentially("fix the header in #bil");
  await page.getByTestId("project-option").first().click();
  await expect(field).toHaveValue("fix the header in #billing ");
  await expect(page.getByTestId("quick-prompt").getByTestId("project-line")).toContainText("If this starts a session, it starts in billing with Default");
  await expectAligned("quick-prompt-input");
  await page.screenshot({ path: path.join(shots, "project-quick-prompt.png") });
  await field.pressSequentially("and make sure that the whole of this long line scrolls to the left, as far as castle defense");
  await expect.poll(() => page.getByTestId("quick-prompt").getByTestId("project-marks").evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expectAligned("quick-prompt-input");
  await page.screenshot({ path: path.join(shots, "project-quick-prompt-long.png") });
  await field.press("Escape");
});

test("on a phone: the line shows, a tap picks, and the marks fit its bigger text", async () => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await expect(page.getByTestId("phone")).toBeVisible();
  const composer = page.getByTestId("composer");
  await composer.fill("The same change in billing web and the castle defense game, please, and tell me when it's done");
  await expect(page.getByTestId("project-line")).toContainText("Which project?");
  await expectAligned("composer");
  await page.getByTestId("project-use").first().click();
  await expect(page.getByTestId("project-ref")).toHaveText("#billing-web");
  await expect(page.getByTestId("project-line")).toContainText("it starts in billing-web");
  await expectAligned("composer");
  await expect.poll(() => page.evaluate(phoneProblems), { timeout: 5_000 }).toEqual([]);
  await page.screenshot({ path: path.join(shots, "project-phone.png") });
});
