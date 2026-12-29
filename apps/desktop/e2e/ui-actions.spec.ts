/**
 * Phase 5A UI E2E spec (`ARIA_FAKE_RUNTIME=ui-cards`, `ARIA_E2E_HOOKS=1`):
 * - Customize › Integrations shows `Ask (action card)` for ARIA write and destructive tools;
 * - Asking ARIA to create an Acme follow-up issue proposes an `action_request` card (`A-1`) with a decoded preview
 *   of `issuesJson` and the exact JSON payload;
 * - Editing the payload on the card and clicking Send runs the short-lived session and shows the server response;
 * - Asking ARIA to remove an issue from a sprint proposes a destructive `action_request` card (`A-2`) whose Confirm
 *   and run button stays disabled until the confirmation checkbox is ticked, then injects `confirm: true`;
 * - After Done editing, an action card and a workflow card show, preview and confirm the edited text, say it isn't sent
 *   yet, and send exactly that.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { ACME_BROWSE, ACME_LABEL, useAcmeTracker } from "./acme.ts";

const appDir = path.resolve(import.meta.dirname, "..");
let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

async function launch(runEnv = env): Promise<Page> {
  app = await electron.launch({ args: [appDir], env: runEnv, timeout: 60_000 });
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  return page;
}

/** The environment of a run with its own data folder, so its first action card is A-1. */
const withData = (name: string): Record<string, string> => ({
  ...env,
  ARIA_DATA_DIR: path.join(base, name),
  ...useAcmeTracker(path.join(base, name)),
});

test.beforeAll(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-actions-"));
  const repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = {
    ...inherited,
    ...GIT_TEST_ENV,
    ARIA_FAKE_RUNTIME: "ui-cards",
    ARIA_E2E_HOOKS: "1",
    ARIA_DATA_DIR: path.join(base, "data"),
    ...useAcmeTracker(path.join(base, "data")),
    ARIA_PROJECT_ROOTS: path.join(base, "GitHub"),
    ARIA_WORKTREE_ROOT: path.join(base, "wt"),
  };
});

test.afterEach(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  app = undefined;
});

test.afterAll(() => {
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("Action-request cards: propose, edit JSON, exact-payload Send, and destructive confirmation tick", async () => {
  test.setTimeout(5 * 60_000);
  const page = await launch();

  // 1. Propose an Acme issue write through ARIA
  await page.getByTestId("composer").fill("create an Acme follow-up issue for the review comments");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("msg-assistant").last()).toContainText("Proposed A-1");

  const createCard = page.getByTestId("card-action-request").filter({ hasText: "Create issue: Address review comments" });
  await expect(createCard).toBeVisible();
  await expect(createCard.getByTestId("short-id")).toHaveText("A-1");
  await expect(createCard.getByTestId("action-class")).toHaveText("(write)");
  await expect(createCard.getByTestId("action-json-preview")).toContainText("Address review comments");

  // Edit the JSON payload inline before clicking Send
  await createCard.getByTestId("action-edit").click();
  const editor = createCard.getByTestId("action-args-input");
  await expect(editor).toBeVisible();
  const currentJson = await editor.inputValue();
  await editor.fill(currentJson.replace("Address review comments", "Address PR #37 review comments"));
  await createCard.getByTestId("action-send").click();

  await expect(createCard.getByTestId("action-title")).toHaveAttribute("data-status", "done");
  await expect(createCard.getByTestId("action-status")).toContainText("Sent · edited");
  await expect(createCard.getByTestId("action-result")).toContainText("Address PR #37 review comments");

  // 2. Propose a destructive Acme call (remove_issue_from_sprint)
  await page.getByTestId("composer").fill("remove ACME-456 from sprint 440");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("msg-assistant").last()).toContainText("Proposed A-2");

  const removeCard = page.getByTestId("card-action-request").filter({ hasText: "Remove ACME-456 from sprint 440" });
  await expect(removeCard).toBeVisible();
  await expect(removeCard.getByTestId("action-class")).toHaveText("(destructive)");
  await expect(removeCard.getByTestId("action-send")).toBeDisabled();

  await removeCard.getByTestId("action-confirm-tick").check();
  await expect(removeCard.getByTestId("action-send")).toBeEnabled();

  // Editing the arguments clears the confirmation tick until ticked again for the edited arguments
  await removeCard.getByTestId("action-edit").click();
  const removeEditor = removeCard.getByTestId("action-args-input");
  await removeEditor.fill((await removeEditor.inputValue()).replace("440", "441"));
  await expect(removeCard.getByTestId("action-confirm-tick")).not.toBeChecked();
  await expect(removeCard.getByTestId("action-send")).toBeDisabled();

  await removeCard.getByTestId("action-confirm-tick").check();
  await expect(removeCard.getByTestId("action-send")).toBeEnabled();
  await removeCard.getByTestId("action-send").click();

  await expect(removeCard.getByTestId("action-title")).toHaveAttribute("data-status", "done");
  await expect(removeCard.getByTestId("action-args")).toContainText('"sprintId": "441"');
  await expect(removeCard.getByTestId("action-args")).toContainText('"confirm": true');

  // 3. Phase 5B: start a session with an Acme task URL on the New session page, verify badge on card & session view, and change it inline
  await page.getByTestId("nav-new-session").click();
  const dialog = page.getByTestId("new-session");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("new-session-brief").fill("Docs task: write the docs");
  await dialog.getByTestId("new-session-more").click();
  await dialog.getByTestId("new-session-tracker").fill(`${ACME_BROWSE}/ACME-123`);
  await dialog.getByTestId("new-session-start").click();
  await expect(dialog).toBeHidden();

  const sessionView = page.getByTestId("session-view");
  await expect(sessionView).toBeVisible();
  await expect(sessionView.getByTestId("session-tracker-link")).toHaveText(`${ACME_LABEL} #ACME-123`);

  // Change the Acme task ID inline in the session view
  await sessionView.getByTestId("session-tracker-edit").click();
  await sessionView.getByTestId("session-tracker-input").fill("ACME-456");
  await sessionView.getByTestId("session-tracker-save").click();
  await expect(sessionView.getByTestId("session-tracker-link")).toHaveText(`${ACME_LABEL} #ACME-456`);

  await page.getByTestId("session-close").click();
  const taskCard = page.getByTestId("card-task").filter({ hasText: "Docs task" });
  await expect(taskCard.getByTestId("task-tracker")).toHaveText(`${ACME_LABEL} #ACME-456`);
});

test("Action-request cards: after Done editing the card shows, previews and confirms the edited payload it sends", async () => {
  test.setTimeout(5 * 60_000);
  const page = await launch(withData("data-edited"));

  // 1. A write: the payload and the decoded preview are the edited ones
  await page.getByTestId("composer").fill("create an Acme follow-up issue for the review comments");
  await page.getByTestId("composer").press("Enter");
  const createCard = page.getByTestId("card-action-request").filter({ hasText: "Create issue: Address review comments" });
  await expect(createCard).toBeVisible();
  await expect(createCard.getByTestId("action-unsent-edit")).toHaveCount(0);
  const original = await createCard.getByTestId("action-args").innerText();

  await createCard.getByTestId("action-edit").click();
  const editor = createCard.getByTestId("action-args-input");
  const edited = (await editor.inputValue()).replace("Address review comments", "Address PR #37 review comments");
  await editor.fill(edited);
  await createCard.getByTestId("action-edit").click();
  await expect(editor).toHaveCount(0);
  await expect(createCard.getByTestId("action-args")).toHaveText(edited, { timeout: 5_000 });
  await expect(createCard.getByTestId("action-json-preview")).toContainText("Address PR #37 review comments");
  await expect(createCard.getByTestId("action-unsent-edit")).toContainText("not sent yet");

  // Edit again goes on from the edited text, and Discard edits brings ARIA's own back
  await createCard.getByTestId("action-edit").click();
  await expect(editor).toHaveValue(edited);
  await createCard.getByTestId("action-discard-edit").click();
  await expect(createCard.getByTestId("action-args")).toHaveText(original);
  await expect(createCard.getByTestId("action-unsent-edit")).toHaveCount(0);

  await createCard.getByTestId("action-edit").click();
  await editor.fill(edited);
  await createCard.getByTestId("action-edit").click();
  await createCard.getByTestId("action-send").click();
  await expect(createCard.getByTestId("action-title")).toHaveAttribute("data-status", "done");
  await expect(createCard.getByTestId("action-result")).toContainText("Address PR #37 review comments");
  await expect(createCard.getByTestId("action-args")).toHaveText(edited);
  await expect(createCard.getByTestId("action-unsent-edit")).toHaveCount(0);

  // 2. A destructive call: a tick given for the original text doesn't confirm the edited one
  await page.getByTestId("composer").fill("remove ACME-456 from sprint 440");
  await page.getByTestId("composer").press("Enter");
  const removeCard = page.getByTestId("card-action-request").filter({ hasText: "Remove ACME-456 from sprint 440" });
  const tick = removeCard.getByTestId("action-confirm-tick");
  await tick.check();
  await removeCard.getByTestId("action-edit").click();
  const removeEditor = removeCard.getByTestId("action-args-input");
  await removeEditor.fill((await removeEditor.inputValue()).replace("440", "441"));
  await removeCard.getByTestId("action-edit").click();
  await expect(removeCard.getByTestId("action-args")).toContainText('"sprintId": "441"');
  await expect(tick).not.toBeChecked();
  await expect(removeCard.getByTestId("action-send")).toBeDisabled();

  await tick.check();
  await removeCard.getByTestId("action-send").click();
  await expect(removeCard.getByTestId("action-title")).toHaveAttribute("data-status", "done");
  // The sent text replaces the draft: it has the confirm flag ARIA added, which the draft never had
  await expect(removeCard.getByTestId("action-args")).toContainText('"sprintId": "441"');
  await expect(removeCard.getByTestId("action-args")).toContainText('"confirm": true');
  await expect(removeCard.getByTestId("action-unsent-edit")).toHaveCount(0);
});

test("Workflow cards: after Done editing the card shows the edited branch and inputs, and runs those", async () => {
  test.setTimeout(5 * 60_000);
  const page = await launch(withData("data-workflow"));

  // No scripted turn proposes a workflow: the card is put in the window, and what its buttons send is recorded
  const payload = {
    shortId: "WD-1",
    repoName: "demo-app",
    owner: "acme",
    repo: "demo-app",
    workflowId: 1001,
    workflowName: "Nightly build",
    workflowPath: ".github/workflows/nightly.yml",
    ref: "main",
    inputs: { target: "staging" } as Record<string, string>,
    login: "sam",
    availableAccounts: ["sam", "sam-work"],
    status: "pending",
    revision: 1,
    url: "https://github.com/acme/demo-app/actions/workflows/nightly.yml",
  };
  const show = (over: Partial<typeof payload>) =>
    app!.evaluate(({ BrowserWindow }, item) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send("aria:event", { type: "timeline", item });
    }, { kind: "card", id: "wd-e2e", cardType: "workflow_dispatch", createdAt: Date.now(), payload: { ...payload, ...over } });
  await app!.evaluate(({ ipcMain }) => {
    const sent: unknown[] = [];
    (globalThis as { __sentWorkflow?: unknown[] }).__sentWorkflow = sent;
    for (const channel of ["aria:confirm-workflow-dispatch", "aria:set-workflow-dispatch-account"]) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_event, arg: unknown) => void sent.push(arg));
    }
  });
  const sent = () => app!.evaluate(() => (globalThis as { __sentWorkflow?: unknown[] }).__sentWorkflow);

  await show({});
  const card = page.getByTestId("card-workflow-dispatch");
  await expect(card.getByTestId("workflow-dispatch-ref")).toHaveText("main");
  await expect(card.getByTestId("workflow-dispatch-unsent-edit")).toHaveCount(0);

  const edit = async (ref: string, inputs: string) => {
    await card.getByTestId("workflow-dispatch-edit").click();
    await card.getByTestId("workflow-dispatch-ref-input").fill(ref);
    await card.getByTestId("workflow-dispatch-inputs-input").fill(inputs);
    await card.getByTestId("workflow-dispatch-edit").click();
    await expect(card.getByTestId("workflow-dispatch-ref-input")).toHaveCount(0);
  };
  await edit("release/2.0", '{"target":"production","retries":2}');
  await expect(card.getByTestId("workflow-dispatch-ref")).toHaveText("release/2.0", { timeout: 5_000 });
  // As GitHub gets them: every input is a string
  await expect(card.getByTestId("workflow-dispatch-inputs")).toHaveText(JSON.stringify({ target: "production", retries: "2" }, null, 2));
  await expect(card.getByTestId("workflow-dispatch-unsent-edit")).toContainText("not sent yet");

  // Switching the account takes the edits along
  await card.getByTestId("workflow-dispatch-account-select").selectOption("sam-work");
  await expect.poll(sent).toEqual([
    { cardId: "wd-e2e", revision: 1, account: "sam-work", ref: "release/2.0", inputs: { target: "production", retries: "2" } },
  ]);

  // Text that isn't valid JSON stays on the card, and isn't sent
  await edit("release/2.0", '{"target":');
  await expect(card.getByTestId("workflow-dispatch-inputs")).toHaveText('{"target":');
  await card.getByTestId("workflow-dispatch-run").click();
  await expect(card.getByTestId("workflow-dispatch-error")).toContainText("valid JSON");
  expect(await sent()).toHaveLength(1);

  await edit("release/2.0", '{"target":"production"}');
  await card.getByTestId("workflow-dispatch-run").click();
  await expect.poll(async () => (await sent())?.[1]).toEqual({ cardId: "wd-e2e", revision: 1, ref: "release/2.0", inputs: { target: "production" } });

  // The card's own new values replace a draft nobody is editing
  await edit("release/3.0", "{}");
  await expect(card.getByTestId("workflow-dispatch-inputs-default")).toBeVisible();
  await show({ ref: "hotfix", inputs: { target: "canary" }, revision: 2 });
  await expect(card.getByTestId("workflow-dispatch-ref")).toHaveText("hotfix");
  await expect(card.getByTestId("workflow-dispatch-inputs")).toContainText("canary");
  await expect(card.getByTestId("workflow-dispatch-unsent-edit")).toHaveCount(0);

  await card.getByTestId("workflow-dispatch-edit").click();
  await card.getByTestId("workflow-dispatch-ref-input").fill("other");
  await card.getByTestId("workflow-dispatch-discard-edit").click();
  await expect(card.getByTestId("workflow-dispatch-ref")).toHaveText("hotfix");
  await expect(card.getByTestId("workflow-dispatch-unsent-edit")).toHaveCount(0);
});
