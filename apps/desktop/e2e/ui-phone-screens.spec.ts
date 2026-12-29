/**
 * Every other screen on a phone (docs/lan-access-plan.md, "On a phone"; ui-phone.spec.ts has the everyday flow and the cards): My
 * work, Time, Automations, Search, the inspector, the setup guide and each page of Customize, with something in them and their forms open, held
 * to the phone checks at three sizes. The scripted runtime, the fictional Acme Tracker and a local mock GitHub.
 * Run after `npm run build`:  npx playwright test ui-phone-screens   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AriaApi, CustomizePage } from "@aria/protocol";
import { _electron as electron, expect, test, type CDPSession, type ElectronApplication, type Page } from "@playwright/test";
import { MockGitHub } from "../../../packages/core/test/mock-github.ts";
import { TEST_GITHUB_TOKEN } from "../src/main/github-options.ts";
import { useAcmeTracker } from "./acme.ts";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { phoneProblems } from "./phone-checks.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let app: ElectronApplication;
let page: Page;
let cdp: CDPSession | undefined;
const mock = new MockGitHub();

const SIZES = { small: [360, 740], usual: [390, 844], sideways: [740, 360] } as const;
const PAGES: CustomizePage[] = ["general", "models", "permissions", "notifications", "proactive", "integrations", "plugins", "prompts", "memory", "data"];

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const aria = <T>(run: (api: AriaApi) => Promise<T>) => page.evaluate(`(${run.toString()})(window.aria)`) as Promise<T>;

async function resize(width: number, height: number): Promise<void> {
  // One session: the emulation ends with it.
  cdp ??= await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
}

/** The checks at each size, and a picture of the whole screen: as tall as it takes. */
async function look(what: string): Promise<void> {
  for (const [size, [width, height]] of Object.entries(SIZES)) {
    await resize(width, height);
    await expect.poll(() => page.evaluate(phoneProblems), { message: `${what}, ${size}`, timeout: 5_000 }).toEqual([]);
  }
  // Another width: a page that gets shorter at the same one has its keyboard up.
  await resize(361, 2400);
  await page.screenshot({ path: path.join(shots, `phone-${what.replace(/\W+/g, "-").toLowerCase()}.png`) });
  await resize(...SIZES.usual);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-screens-"));
  const repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "ARIA E2E");
  git(repo, "config", "user.email", "e2e@example.invalid");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "--date=2026-10-23T11:00:00Z", "-m", "Add dark mode toggle (task ACME-123)");
  git(repo, "remote", "add", "origin", "https://github.com/demo/demo-app.git");
  await mock.start();
  mock.token = TEST_GITHUB_TOKEN;
  mock.addRepo("demo", "demo-app");
  mock.addPull("demo", "demo-app", 12, { title: "Add dark mode to the customer settings page and its shared form", author: "sam-test" });
  mock.addPull("demo", "demo-app", 13, { title: "Fix login", author: "alice", reviewers: ["sam-test"] });
  mock.addIssue("demo", "demo-app", 20, { title: "Crash on start", assignees: ["sam-test"] });
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const data = path.join(base, "data");
  app = await electron.launch({
    args: [appDir, "--proxy-server=http://127.0.0.1:9"],
    env: {
      ...inherited,
      ...GIT_TEST_ENV,
      ARIA_FAKE_RUNTIME: "ui-cards",
      ARIA_E2E_HOOKS: "1",
      ARIA_FAKE_GITHUB: mock.baseUrl,
      ARIA_DATA_DIR: data,
      ...useAcmeTracker(data),
      ARIA_PROJECT_ROOTS: path.join(base, "GitHub"),
      ARIA_WORKTREE_ROOT: path.join(base, "wt"),
    },
    timeout: 60_000,
  });
  page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await resize(...SIZES.usual);
  await expect(page.getByTestId("phone")).toBeVisible();
});

test.afterAll(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  await mock.stop();
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("My work", async () => {
  await page.getByTestId("phone-tab-work").click();
  await expect(page.getByTestId("my-work-review_requested")).toContainText("Fix login");
  await look("My work");
});

test("Time", async () => {
  await page.getByTestId("phone-tab-chat").click();
  await page.getByTestId("composer").fill("prepare my timesheet for 2026-10-23");
  await page.getByTestId("send").click();
  await page.getByTestId("card-timesheet").getByTestId("timesheet-open-time-view").click();
  await expect(page.getByTestId("time-draft-edit").first()).toBeVisible();
  await look("Time");
  await page.getByTestId("time-draft-edit").first().click();
  await expect(page.getByTestId("time-entry-screen")).toBeVisible();
  await look("Time edit");
  // Back closes the form, and the day is still there.
  await page.goBack();
  await expect(page.getByTestId("time-entry-screen")).toHaveCount(0);
  await expect(page.getByTestId("time-submit-bar")).toBeInViewport();
  await page.getByTestId("time-rule-new").click();
  await look("Time rule");
});

test("Automations, Search and the inspector", async () => {
  await aria(async (api) => {
    await api.saveRoutine({ name: "Look at the open pull requests of the team", cron: "0 9 * * 1-5", prompt: "List what waits for a review." } as never);
    await api.createReminder({ text: "Ask Alice about the settings form", inMinutes: 90 } as never);
    await api.saveMemory({ scope: "global", text: "Release notes go to the platform team" } as never);
  });
  await page.getByTestId("phone-tab-more").click();
  await page.getByTestId("phone-more-automations").click();
  await look("Automations");
  await page.getByTestId("routine-edit").first().click();
  await look("Automations edit");
  await page.getByTestId("phone-tab-more").click();
  await page.getByTestId("phone-more-search").click();
  await page.locator("[data-testid=search-view] input").first().fill("timesheet");
  await look("Search");
  await page.getByTestId("phone-tab-more").click();
  await page.getByTestId("phone-more-inspect").click();
  await expect(page.getByTestId("inspector")).toBeVisible();
  await look("Inspect ARIA");
  await page.goBack();
});

test("the setup guide and what's new", async () => {
  await page.getByTestId("phone-tab-more").click();
  await look("More");
  await page.getByTestId("phone-more-setup").click();
  await look("Setup guide");
  await page.getByTestId("onboarding-tab-doctor").click();
  await expect(page.getByTestId("doctor-check-environment")).toBeVisible();
  await look("Doctor");
  // Its line about other devices leads to where they are.
  await expect(page.getByTestId("doctor-check-devices")).toContainText("is off (optional)");
  await page.getByTestId("doctor-act-devices").click();
  await expect(page.getByTestId("onboarding-modal")).toHaveCount(0);
  await expect(page.getByTestId("devices-section")).toBeInViewport();
  await page.getByTestId("phone-tab-more").click();
  await page.getByTestId("phone-more-news").click();
  await look("What's new");
  await page.goBack();
  await expect(page.getByTestId("whats-new-modal")).toHaveCount(0);
});

test("a tap shows what a mouse finds in a tooltip", async () => {
  await page.getByTestId("phone-tab-time").click();
  const uncertain = page.getByTestId("time-draft-row").first().getByText("uncertain");
  const box = (await uncertain.boundingBox())!;
  const why = (await uncertain.getAttribute("title"))!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2).catch(() => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2));
  await expect(page.getByTestId("tap-tip")).toHaveText(why);
  // Why a button is off, too.
  const submit = page.getByTestId("time-submit");
  await expect(submit).toBeDisabled();
  const at = (await submit.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.getByTestId("tap-tip")).toContainText("Confirm uncertain rows");
});

for (const name of PAGES)
  test(`Customize › ${name}`, async () => {
    await page.getByTestId("phone-tab-more").click();
    await page.getByTestId("phone-more-customize").click();
    if (name === "general") await look("Customize");
    await page.getByTestId(`customize-${name}`).click();
    await expect(page.getByTestId("customize-page-title")).toBeVisible();
    // What a page reads first (its prompts, the database's size) is there.
    await expect(page.getByText(/^(Loading…|Reading the database…)$/)).toHaveCount(0);
    // Whatever unfolds, unfolded.
    for (const closed of ["[data-testid=profile-edit]", "[data-testid=rule-add]", "[data-testid=mcp-add-server-toggle]", "[data-testid=integrations-group] > button[aria-expanded=false]", "[data-testid=integrations-group] > button[aria-expanded=false]"]) {
      const first = page.locator(closed).first();
      if ((await first.count()) > 0 && (await first.isEnabled())) await first.click();
    }
    await look(`Customize ${name}`);
    if (name === "integrations") {
      await page.getByTestId("tracker-use").first().click();
      await look("Use as tracker");
      await page.goBack();
      await expect(page.getByTestId("tracker-dialog")).toHaveCount(0);
    }
    // Back goes to the list of pages, then to More.
    await page.goBack();
    await expect(page.getByTestId("settings-search")).toBeVisible();
  });
