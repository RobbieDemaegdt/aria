/**
 * Customize › Proactive against the scripted runtime (ARIA_FAKE_RUNTIME=ui-proactive: a mailbox and a Utility model of
 * its own) with the test hooks: no network, no model, no credits.
 * 1. Email rules: the address ARIA doesn't know, a hard rule tried and then saved, the AI turned on and an AI rule, what
 *    was hidden and why, "This was for me", and "Not for me" in My work with the rule it offers. Kept over a restart.
 * 2. The GitHub inbox, against the local mock GitHub: the card from the starter rules, a tick taken off, a rule turned on
 *    that then marks by itself (never a mention), what was marked and why, and "Mark as read" in My work.
 * 3. Task plans, with the fictional Acme Tracker and a planner that is scripted: Plan on a task, its project already known,
 *    the plan read and started; a task that is new to you planned by itself, its project asked once and remembered; the
 *    limits page.
 * 4. Email drafts: Draft reply on an email, a gap that has to be filled in, written again on your wish, sent with exactly
 *    what's in the box, and an email that arrives getting its draft by itself on its card.
 * 5. Learning: the third "Not for me" about one sender proposes a rule, one asked for in the chat comes on a card, and the
 *    morning brief says what is prepared.
 * 6. Open in Outlook: the browser until you choose a window of its own, which only Windows has, and only for emails.
 * Run after `npm run build`:  npx playwright test ui-proactive   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppState, AriaApi } from "@aria/protocol";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { useAcmeTracker } from "./acme.ts";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { MockGitHub } from "../../../packages/core/test/mock-github.ts";
import { TEST_GITHUB_TOKEN } from "@aria/host";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;
const mock = new MockGitHub();

type Hooks = { clock: { advance(ms: number): void }; runtime: { mcpResults: Record<string, unknown>; actionCalls: Array<{ tool: string; args: Record<string, unknown> }> } };
/** What the tracker answers from now on. */
const trackerTasks = (issues: unknown[]) =>
  app!.evaluate((_electron, next) => {
    (globalThis as unknown as { __ariaE2E: Hooks }).__ariaE2E.runtime.mcpResults["Acme-list_my_issues"] = { issues: next };
  }, issues);
const advance = (ms: number) => app!.evaluate((_electron, by) => (globalThis as unknown as { __ariaE2E: Hooks }).__ariaE2E.clock.advance(by), ms);

test.describe.configure({ mode: "serial" });

const state = (page: Page) => page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.getState()) as Promise<AppState>;

/** `folder`: each test's own data. */
async function launch(folder: string, more: Record<string, string> = {}): Promise<Page> {
  await app?.close();
  app = await electron.launch({ args: [appDir], env: { ...env, ARIA_DATA_DIR: path.join(base, folder), ...more }, timeout: 60_000 });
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
    ARIA_PROJECT_ROOTS: path.join(base, "GitHub"),
    ARIA_WORKTREE_ROOT: path.join(base, "wt"),
  };
});

test.afterAll(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  await mock.stop();
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("Email rules: my address, hard rules, AI rules, Hidden and Not for me", async () => {
  test.setTimeout(3 * 60_000);
  let page = await launch("mail");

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
  page = await launch("mail");
  await openProactive(page);
  await expect(page.getByTestId("mail-rule")).toHaveCount(2);
  await expect(page.getByTestId("mail-ai-rule")).toHaveCount(1);
  await expect(page.getByTestId("mail-address")).toHaveText("sam@example.com");
  await page.getByTestId("nav-my-work").click();
  await expect(mail(page, "mail-review")).toBeVisible();
  await expect(mail(page, "mail-survey")).toHaveCount(0);
});

/** A project with one commit, as a rescan finds it. */
function demoProject(): void {
  const repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git("add", "-A");
  git("commit", "-q", "-m", "Initial commit");
  git("remote", "add", "origin", "https://github.com/demo/demo-app.git");
}

test("GitHub inbox: the card, a rule turned on, the log, and Mark as read", async () => {
  test.setTimeout(3 * 60_000);
  demoProject();
  await mock.start();
  mock.token = TEST_GITHUB_TOKEN;
  mock.addRepo("demo", "demo-app");
  Object.assign(mock.addPull("demo", "demo-app", 5, { title: "Old work", author: "alice" }), { state: "closed", merged_at: "2026-10-20T10:00:00Z" });
  mock.addPull("demo", "demo-app", 6, { title: "Open work", author: "alice" });
  const note = (title: string, reason: string, number?: number) => mock.addNotification({ repo: "demo/demo-app", title, reason, ...(number ? { number } : { type: "CheckSuite" }) });
  const old = note("Old work", "subscribed", 5);
  const green = note("CI workflow run succeeded for main branch", "ci_activity");
  note("Open work", "mention", 6);

  const page = await launch("github", { ARIA_FAKE_GITHUB: mock.baseUrl });
  // The starter rules only propose: one card, and nothing is marked yet.
  const card = page.getByTestId("card-inbox-batch");
  await expect(page.getByTestId("inbox-batch-title")).toHaveText("2 GitHub notifications look unimportant");
  await expect(card.locator(`[data-thread-id="${old}"]`)).toContainText("You got it because you're subscribed and the PR or issue is merged or closed");
  expect(mock.markedRead).toEqual([]);
  await card.locator(`[data-thread-id="${green}"]`).getByRole("checkbox").uncheck();
  await page.screenshot({ path: path.join(shots, "proactive-inbox-card.png") });
  await page.getByTestId("inbox-batch-mark").click();
  await expect(page.getByTestId("inbox-batch-title")).toHaveText("1 notification marked as read");
  expect(mock.markedRead).toEqual([old]);

  // My work: what needs you first. The one left out is still there; Mark as read is your click, with a rule offered.
  await page.getByTestId("nav-my-work").click();
  await expect(page.locator('[data-testid="my-work-inbox-group"][data-group="Needs you"]')).toContainText("Open work");
  const other = page.locator('[data-testid="my-work-inbox-group"][data-group="Other"]');
  await expect(other).toContainText("CI workflow run succeeded");
  await other.getByTestId("my-work-inbox-item").hover();
  await other.getByTestId("my-work-inbox-read").click();
  await expect(other).toHaveCount(0);
  expect(mock.markedRead).toEqual([old, green]);
  await page.getByTestId("rule-offers-none").click();

  // A rule turned on marks by itself, but never a mention, even one it matches.
  await openProactive(page);
  const rules = page.getByTestId("github-rules-section");
  await expect(rules.getByTestId("github-rule")).toHaveCount(3);
  await page.getByTestId("github-rule-add").click();
  await rules.getByTestId("rule-value").fill("demo/");
  await rules.getByTestId("rule-done").click();
  await expect(rules.getByTestId("rule-live-toggle").last()).toBeDisabled();
  await page.getByTestId("github-rules-save").click();
  await expect(rules.getByTestId("rule-live").last()).toHaveText("Preview");
  await rules.getByTestId("rule-live-toggle").last().click();
  await expect(rules.getByTestId("rule-live").last()).toHaveText("On");
  const chatter = note("Chatter", "comment", 6);
  await advance(130_000);
  await expect.poll(() => mock.markedRead).toEqual([old, green, chatter]);
  const read = page.getByTestId("github-read-item");
  await expect(read).toHaveCount(3);
  await expect(read.filter({ hasText: "Chatter" })).toContainText("Your rule 4: Repository contains “demo/”.");
  await expect(read.filter({ hasText: "Old work" })).toContainText("Your click.");
  await page.getByTestId("github-read-section").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, "proactive-github-rules.png") });
  await page.getByTestId("nav-aria").click();
  await expect(card.filter({ hasText: "Open work" })).toContainText("1 GitHub notification looks unimportant");
  expect(mock.requests.filter((r) => r.method !== "GET").map((r) => r.method)).toEqual(["PATCH", "PATCH", "PATCH"]);
});

test("Task plans: Plan on a task, start from it; a new task planned by itself, its project asked once", async () => {
  test.setTimeout(3 * 60_000);
  const page = await launch("plans", useAcmeTracker(path.join(base, "plans")));
  // Any time of the day: this test doesn't know when it runs.
  await openProactive(page);
  await page.getByTestId("proactive-hours").uncheck();
  await expect(page.getByTestId("proactive-saved")).toHaveText("At any time.");
  // Off until you turn it on (D114).
  await expect(page.getByTestId("plans-mode")).toHaveValue("manual");
  await page.getByTestId("plans-mode").selectOption("auto");
  await expect(page.getByTestId("proactive-saved")).toHaveText("New and changed tasks get a plan.");

  await page.getByTestId("nav-my-work").click();
  const task = (id: string) => page.locator(`[data-testid="my-work-tracker-item"][data-task-id="${id}"]`);
  const prepared = page.getByTestId("my-work-prepared");
  const suggestion = (id: string) => prepared.locator(`[data-testid="suggestion"][data-task-id="${id}"]`);
  await expect(task("ACME-123")).toBeVisible();
  // What was there already gets no plan by itself.
  await expect(prepared).toHaveCount(0);
  await task("ACME-123").getByTestId("my-work-tracker-plan").click();
  await expect(suggestion("ACME-123")).toHaveAttribute("data-state", "ready");
  await expect(task("ACME-123").getByTestId("my-work-tracker-planned")).toHaveText("Plan ready");
  await expect(suggestion("ACME-123").getByTestId("suggestion-status")).toHaveText("Plan ready · Demo App · small · 1 open question");
  await suggestion("ACME-123").getByTestId("suggestion-open").click();
  const plan = suggestion("ACME-123").getByTestId("suggestion-plan-view");
  await expect(plan).toContainText("exports the invoices as CSV");
  await expect(plan).toContainText("src/csv.ts");
  await expect(plan.getByTestId("suggestion-questions")).toContainText("Which separator");
  await page.screenshot({ path: path.join(shots, "proactive-plan.png") });

  // Two tasks that are new: one is planned, the other asks for its project first.
  const issue = (key: string, summary: string, project: string) => ({ key, fields: { summary, status: { name: "To Do" }, priority: { name: "High" }, project: { key: project.slice(0, 3).toUpperCase(), name: project } } });
  const known = [issue("ACME-123", "Dark mode toggle", "Demo App"), issue("ACME-456", "Design sync", "Demo App")];
  await trackerTasks([...known, issue("ACME-700", "Invoice export", "Demo App"), issue("ACME-701", "Billing page", "Billing")]);
  await advance(10 * 60_000);
  await expect(suggestion("ACME-700")).toHaveAttribute("data-state", "ready");
  await expect(suggestion("ACME-701")).toHaveAttribute("data-state", "needs_project");
  await page.getByTestId("nav-aria").click();
  const card = page.getByTestId("card-suggestions");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("ARIA prepared 3 things for you");
  const asks = card.locator('[data-task-id="ACME-701"]');
  await asks.getByTestId("suggestion-open").click();
  await expect(asks.getByTestId("suggestion-plan")).toBeDisabled();
  await asks.getByTestId("suggestion-project").selectOption({ label: "Demo App" });
  await asks.getByTestId("suggestion-plan").click();
  await expect(asks).toHaveAttribute("data-state", "ready");
  expect((await state(page)).proactive?.settings.plans.projects).toEqual([{ trackerProject: "Billing", repoId: expect.any(Number) }]);

  // Started with a change of yours: an ordinary task, linked to the tracker's; the plan is gone from the list.
  await card.locator('[data-task-id="ACME-700"]').getByTestId("suggestion-open").click();
  await card.locator('[data-task-id="ACME-700"]').getByTestId("suggestion-edit").click();
  const brief = card.locator('[data-task-id="ACME-700"]').getByTestId("suggestion-brief");
  await expect(brief).toHaveValue(/Carry out this plan for Acme Tracker task ACME-700: Invoice export/);
  await brief.fill("Template task: do it with semicolons.");
  await card.locator('[data-task-id="ACME-700"]').getByTestId("suggestion-start").click();
  await expect(card).toContainText("ARIA prepared 2 things for you");
  expect((await state(page)).tasks[0]).toMatchObject({ title: "Invoice export", trackerTaskId: "ACME-700", fromText: "tracker", brief: expect.stringContaining("semicolons") });

  // Dismissed: not made again by itself, and the page counts what was made today.
  await card.locator('[data-task-id="ACME-701"]').getByTestId("suggestion-dismiss").click();
  await expect(card).toContainText("ARIA prepared something for you");
  await openProactive(page);
  await expect(page.getByTestId("proactive-today")).toContainText("Today, by itself: 1 plan · 0 drafts · 0 notifications marked as read · 0.40 of 10 credits");
  await expect(page.getByTestId("plans-mapping")).toContainText("Billing→Demo App");
  await page.screenshot({ path: path.join(shots, "proactive-plans-settings.png") });
});

test("Email drafts: fill in the gap, write it again, send it; and one by itself on the email's card", async () => {
  test.setTimeout(3 * 60_000);
  const page = await launch("drafts");
  const sent = () => app!.evaluate(() => (globalThis as unknown as { __ariaE2E: Hooks }).__ariaE2E.runtime.actionCalls.filter((c) => c.tool.startsWith("Reply")).map((c) => ({ tool: c.tool, args: c.args })));
  await openProactive(page);
  await page.getByTestId("proactive-hours").uncheck();
  await page.getByTestId("mail-address-suggested").click();
  await expect(page.getByTestId("mail-address")).toHaveText("sam@example.com");
  await page.getByTestId("mail-writing-notes").fill("Sign with Sam.");
  await page.getByTestId("mail-writing-save").click();
  await expect(page.getByTestId("proactive-saved")).toContainText("Saved");

  await page.getByTestId("nav-my-work").click();
  await mail(page, "mail-review").getByTestId("my-work-outlook-draft").click();
  await expect(mail(page, "mail-review").getByTestId("my-work-outlook-drafted")).toHaveText("Draft ready");
  const item = page.getByTestId("my-work-prepared").locator('[data-kind="mail_draft"]');
  await item.getByTestId("suggestion-open").click();
  const text = item.getByTestId("draft-text");
  await expect(text).toHaveValue(/by \[fill in: which day\]/);
  await expect(item.getByTestId("draft-to")).toContainText("alice.smith@example.com");
  await expect(item.getByTestId("draft-send")).toBeDisabled();
  await expect(item.getByTestId("draft-gap")).toContainText("Fill in [fill in: which day]");
  await page.screenshot({ path: path.join(shots, "proactive-draft.png") });
  await item.getByTestId("draft-wish").fill("Say Thursday");
  await item.getByTestId("draft-rewrite").click();
  await expect(text).toHaveValue("Hi Alice,\n\nThursday, then.");
  await text.fill("Hi Alice,\n\nThursday it is.\n\nSam");
  expect(await sent()).toEqual([]);
  await item.getByTestId("draft-send").click();
  await expect(item).toHaveCount(0);
  await expect(mail(page, "mail-review")).toHaveCount(0);
  expect(await sent()).toEqual([{ tool: "ReplyToMessage", args: { id: "mail-review", comment: "Hi Alice,\n\nThursday it is.\n\nSam" } }]);

  // By itself: a rule that always drafts, and an email that arrives.
  await openProactive(page);
  await page.getByTestId("mail-auto-draft").check();
  await page.getByTestId("mail-rule-add").click();
  await page.getByTestId("mail-rules-section").getByTestId("rule-value").fill("bob@");
  await page.getByTestId("mail-rules-section").getByTestId("rule-outcome").selectOption("show");
  await page.getByTestId("mail-rules-section").getByTestId("rule-draft").selectOption("always");
  await page.getByTestId("mail-rules-section").getByTestId("rule-done").click();
  await page.getByTestId("mail-rules-save").click();
  await expect(page.getByTestId("mail-rule")).toContainText("From contains “bob@” → Show, always draft a reply");
  await app!.evaluate(() => {
    const { mcpResults } = (globalThis as unknown as { __ariaE2E: Hooks }).__ariaE2E.runtime;
    const box = mcpResults["Work-IQ-Mail-SearchMessagesQueryParameters"] as { value: Array<Record<string, unknown>> };
    box.value.push({ ...box.value[0], id: "mail-bob", conversationId: "conv-bob", subject: "Lunch", from: { emailAddress: { name: "Bob", address: "bob@example.com" } } });
  });
  await advance(5 * 60_000);
  await page.getByTestId("nav-aria").click();
  const card = page.getByTestId("card-outlook-mail").filter({ hasText: "Lunch" });
  await expect(card.getByTestId("draft-text")).toHaveValue(/which day/);
  await expect(page.getByTestId("card-suggestions")).toHaveCount(0);
  await card.getByTestId("draft-text").fill("Sure!");
  // The server gives up: the box stays, with the text and what to check first.
  await app!.evaluate(() => {
    const { runtime } = (globalThis as unknown as { __ariaE2E: { runtime: { actionHandler: (req: { tool: string }) => unknown; usual?: (req: { tool: string }) => unknown } } }).__ariaE2E;
    runtime.usual = runtime.actionHandler;
    runtime.actionHandler = (req) => (req.tool === "ReplyToMessage" ? { serverError: "Timed out." } : runtime.usual!(req));
  });
  await card.getByTestId("draft-send").click();
  await expect(card.getByTestId("draft-error")).toContainText("look in Sent Items");
  await expect(card.getByTestId("draft-text")).toHaveValue("Sure!");
  await app!.evaluate(() => {
    const { runtime } = (globalThis as unknown as { __ariaE2E: { runtime: { actionHandler: unknown; usual?: unknown } } }).__ariaE2E;
    runtime.actionHandler = runtime.usual;
  });
  await card.getByTestId("draft-send").click();
  await expect(card.getByTestId("outlook-mail-replied")).toHaveText("Reply sent.");
  await page.screenshot({ path: path.join(shots, "proactive-draft-card.png") });
  expect((await sent()).at(-1)).toEqual({ tool: "ReplyToMessage", args: { id: "mail-bob", comment: "Sure!" } });
});

test("Learning: a rule from repeated feedback, a rule from the chat, and the morning brief's line", async () => {
  test.setTimeout(3 * 60_000);
  const page = await launch("learning");
  await app!.evaluate(() => {
    const { mcpResults } = (globalThis as unknown as { __ariaE2E: Hooks }).__ariaE2E.runtime;
    const box = mcpResults["Work-IQ-Mail-SearchMessagesQueryParameters"] as { value: Array<Record<string, unknown>> };
    for (const n of [1, 2, 3, 4]) box.value.push({ ...box.value[0], id: `mail-promo-${n}`, subject: `Offer ${n}`, from: { emailAddress: { name: "Promo", address: "promo@example.com" } } });
  });
  await advance(5 * 60_000);
  await page.getByTestId("nav-my-work").click();
  for (const n of [1, 2, 3]) {
    await mail(page, `mail-promo-${n}`).hover();
    await mail(page, `mail-promo-${n}`).getByTestId("my-work-outlook-not-for-me").click();
    await page.getByTestId("rule-offers-none").first().click();
    await expect(mail(page, `mail-promo-${n}`)).toHaveCount(0);
  }
  const card = page.getByTestId("card-filter-rule");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("3 times lately you said that one of the emails from promo@example.com wasn't for you.");
  await expect(mail(page, "mail-promo-4")).toBeVisible();
  await card.getByTestId("filter-rule-save").click();
  await expect(card).toContainText("Rule saved");
  await expect(mail(page, "mail-promo-4")).toHaveCount(0);

  // Asked for in the chat: a card, and nothing changes before Save.
  await page.getByTestId("composer").fill("never show me mail from the build server");
  await page.getByTestId("composer").press("Enter");
  const asked = card.filter({ hasText: "build.server" });
  await expect(asked.getByTestId("filter-rule-text")).toHaveText("From contains “build.server” → Hide");
  await expect(mail(page, "mail-build")).toBeVisible();
  await page.screenshot({ path: path.join(shots, "proactive-rule-card.png") });
  await asked.getByTestId("filter-rule-save").click();
  await expect(mail(page, "mail-build")).toHaveCount(0);

  // The morning brief counts what is prepared, and leads to it.
  await openProactive(page);
  await page.getByTestId("proactive-hours").uncheck();
  await page.getByTestId("nav-my-work").click();
  await mail(page, "mail-review").getByTestId("my-work-outlook-draft").click();
  await expect(mail(page, "mail-review").getByTestId("my-work-outlook-drafted")).toHaveText("Draft ready");
  await page.getByTestId("my-work-close").click();
  await page.getByTestId("nav-automations").click();
  await page.locator('[data-routine-id="builtin:morning-brief"]').getByTestId("routine-run-now").click();
  await page.getByTestId("nav-aria").click();
  const line = page.getByTestId("morning-brief-prepared").first();
  await expect(line).toContainText("1 draft reply");
  await line.click();
  await expect(page.getByTestId("my-work-prepared")).toBeVisible();
});

test("Open in Outlook: the browser, or a window of its own on Windows", async () => {
  const page = await launch("open-mail");
  type Opened = { external: string[]; mailWindows: string[]; mailPlatform?: string };
  const opened = () =>
    app!.evaluate(() => {
      const { external, mailWindows } = (globalThis as unknown as { __ariaE2E: Opened }).__ariaE2E;
      return { external, mailWindows };
    });
  const on = (platform: string) =>
    app!.evaluate((_electron, to) => {
      (globalThis as unknown as { __ariaE2E: Opened }).__ariaE2E.mailPlatform = to;
    }, platform);
  const link = "https://outlook.office.com/mail/inbox/id/mail-review";
  const open = mail(page, "mail-review").getByTestId("my-work-outlook-open");
  await page.getByTestId("nav-my-work").click();
  await on("win32");
  await open.click();
  await expect.poll(opened).toEqual({ external: [link], mailWindows: [] });

  await page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.setAttention({ outlookOpenIn: "window" }));
  await open.click();
  await expect.poll(opened).toEqual({ external: [link], mailWindows: [link] });
  await page.evaluate(() => (window as unknown as { aria: AriaApi }).aria.openExternal("https://example.com/a"));
  await expect.poll(opened).toEqual({ external: [link, "https://example.com/a"], mailWindows: [link] });

  await on("linux");
  await open.click();
  await expect.poll(opened).toEqual({ external: [link, "https://example.com/a", link], mailWindows: [link] });
});
