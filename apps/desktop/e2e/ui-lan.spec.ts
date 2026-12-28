/**
 * ARIA from another device (docs/lan-access-plan.md, D109): the real app with its real server, over HTTPS on this PC's loopback, and a
 * separate browser as the phone. Covers: turning it on, adding the phone with its code and the number on both screens, working
 * from the phone while the window follows, the PIN, a connection that goes away and comes back, and removing the phone. The
 * scripted runtime, no model calls. Run after `npm run build`:  npx playwright test ui-lan   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ACTION_NAMES, type AriaApi } from "@aria/protocol";
import { chromium, _electron as electron, expect, test, type Browser, type BrowserContext, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { phoneProblems } from "./phone-checks.ts";
import { Wifi } from "./wifi.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
const PIN = "246810";
let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication;
let browser: Browser;
let context: BrowserContext;
/** ARIA's own window. */
let pc: Page;
/** The page on the phone. */
let phone: Page;
/** ARIA's own port, on the other side of the Wi-Fi. */
let ariaPort = 0;
const wifi = new Wifi();

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const usable = async (what: string) => expect.poll(() => phone.evaluate(phoneProblems), { message: what, timeout: 5_000 }).toEqual([]);

/** One action, as the phone's page asks for it, and how that ended. */
const ask = (name: string, input: unknown): Promise<string> =>
  phone.evaluate(
    async ([action, body]) => {
      const res = await fetch(`/api/call/${action}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${localStorage.getItem("aria.token")}`, "x-aria-page": "spec-page-1", "x-aria-call": crypto.randomUUID() }, body: JSON.stringify({ input: body }) });
      const answer = (await res.json()) as { ok: boolean; refused?: string; error?: string };
      return answer.ok ? "done" : (answer.refused ?? `failed: ${answer.error}`);
    },
    [name, input] as const,
  );
const call = (name: "getState", _input: unknown) => phone.evaluate((action) => (window as unknown as { aria: Record<string, () => Promise<unknown>> }).aria[action]!(), name);

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-lan-"));
  const repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = { ...inherited, ...GIT_TEST_ENV, ARIA_FAKE_RUNTIME: "ui-cards", ARIA_E2E_HOOKS: "1", ARIA_DATA_DIR: path.join(base, "data"), ARIA_PROJECT_ROOTS: path.join(base, "GitHub"), ARIA_WORKTREE_ROOT: path.join(base, "wt") };
  app = await electron.launch({ args: [appDir, ...(process.platform === "linux" ? ["--password-store=basic"] : [])], env, timeout: 60_000 });
  // A Linux machine without a keychain: ARIA would refuse to keep the certificate's key there, and rightly so.
  if (process.platform === "linux") await app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true));
  pc = await app.firstWindow();
  await expect(pc.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  // Edge is on every Windows PC; elsewhere, Playwright's own Chromium, or the one ARIA_E2E_BROWSER names.
  const own = process.env.ARIA_E2E_BROWSER;
  // Its microphone is Chromium's made-up one (a beep), allowed without asking.
  const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
  browser = await chromium.launch(own ? { args, executablePath: own } : process.platform === "win32" ? { args, channel: "msedge" } : { args });
  // As after "Advanced, go on": the certificate is checked in core's tests.
  context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36" });
  phone = await context.newPage();
});

test.afterAll(async () => {
  await browser?.close();
  await wifi.unplug();
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("turning it on, and adding a phone with the code and the number on both screens", async () => {
  await pc.getByTestId("nav-customize").click();
  const devices = pc.getByTestId("devices-section");
  await expect(devices.getByTestId("lan-add")).toHaveCount(0);
  await devices.getByTestId("lan-enabled").check();
  await expect(devices.getByTestId("lan-address")).toContainText("https://");
  await devices.getByTestId("lan-pin-edit").click();
  await devices.getByTestId("lan-pin-input").fill(PIN);
  await devices.getByTestId("lan-pin-save").click();
  await expect(devices.getByTestId("lan-pin")).toContainText("A PIN is set");
  const awake = () => app.evaluate(({ powerSaveBlocker }) => [0, 1, 2, 3].filter((id) => powerSaveBlocker.isStarted(id)).length);
  expect(await awake()).toBe(0);
  await devices.getByTestId("lan-keep-awake").check();
  await expect.poll(awake).toBe(1);
  await devices.getByTestId("lan-keep-awake").uncheck();
  await expect.poll(awake).toBe(0);

  await devices.getByTestId("lan-add").click();
  const dialog = pc.getByTestId("add-device");
  const shown = (await dialog.getByTestId("lan-qr").getAttribute("data-link"))!;
  // The PC's address, without choosing it (D112). The name is there to choose, with what it can't do.
  await dialog.getByTestId("add-device-host").selectOption({ index: 1 });
  await expect(dialog.getByTestId("lan-qr")).toHaveAttribute("data-link", /^https:\/\/[a-z0-9-]+\.local:\d+\/#add=/);
  await expect(dialog).toContainText("many phones can't find it");
  await expect(dialog.getByTestId("add-device-silent")).toHaveCount(0);
  // Nothing comes for a while (the window's clock jumps ahead): it says what may be wrong. Then the address again, and it starts over.
  await pc.evaluate(() => {
    const now = Date.now.bind(Date);
    Object.assign(window, { realNow: now });
    Date.now = () => now() + 21_000;
  });
  await expect(dialog.getByTestId("add-device-silent")).toContainText("DNS_PROBE_FINISHED_NXDOMAIN");
  await pc.screenshot({ path: path.join(shots, "ui-lan-silent.png") });
  await dialog.getByTestId("add-device-host").selectOption({ index: 0 });
  await expect(dialog.getByTestId("add-device-silent")).toHaveCount(0);
  await expect(dialog.getByTestId("lan-qr")).toHaveAttribute("data-link", shown);
  await pc.evaluate(() => void (Date.now = (window as unknown as { realNow: () => number }).realNow));
  await pc.screenshot({ path: path.join(shots, "ui-lan-add.png") });
  await expect(dialog.getByTestId("add-device-reached")).toHaveCount(0);
  expect(shown).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/#add=[\w-]{32}$/);
  ariaPort = Number(new URL(shown).port);
  await wifi.plug(ariaPort);
  const link = shown.replace(`:${ariaPort}/`, `:${wifi.port}/`);

  // A page without a code asks for the short one, and a wrong one lets nobody in.
  await phone.goto(link.replace(/#.*/, ""));
  await usable("the page to add a device");
  await expect(dialog.getByTestId("add-device-reached")).toBeVisible();
  await phone.getByTestId("pair-code").fill("AAAA-AAAA");
  await phone.getByTestId("pair-add").tap();
  await expect(phone.getByTestId("pair-error")).toContainText("isn't the code");

  await phone.goto("about:blank");
  await phone.goto(link);
  // The code is gone from the address as soon as the page has it.
  await expect(phone).toHaveURL(link.replace(/#.*/, ""));
  await expect(phone.getByTestId("pair-name")).toHaveValue("Pixel 9");
  await phone.getByTestId("pair-add").tap();
  const digits = (await phone.getByTestId("pair-digits").textContent())!.trim();
  await expect(dialog.getByTestId("add-device-digits")).toHaveText(digits);
  await expect(dialog.getByTestId("add-device-request")).toContainText("Pixel 9");
  await phone.screenshot({ path: path.join(shots, "ui-lan-waiting.png") });
  await dialog.getByTestId("add-device-allow").click();

  // Its browser doesn't trust the PC here, so there's one more step (D113), for later: back closes it too.
  await expect(phone.getByTestId("recognize")).toBeVisible({ timeout: 15_000 });
  await usable("the step after adding a phone");
  await phone.goBack();
  await expect(phone.getByTestId("recognize")).toHaveCount(0);
  await expect(phone.getByTestId("phone")).toBeVisible({ timeout: 15_000 });
  await expect(phone.getByTestId("status")).toHaveAttribute("data-state", "ready");
  await expect(dialog.getByTestId("add-device-done")).toBeVisible();
  await dialog.getByTestId("add-device-close").click();
  await expect(devices.getByTestId("lan-device")).toContainText("open now");
});

test("working from the phone: the window follows, and keeps its own screen", async () => {
  // The PC stays where it was, in Customize: the phone opened its own chat.
  await expect(pc.getByTestId("devices-section")).toBeVisible();
  await phone.getByTestId("phone-tab-tasks").tap();
  await phone.getByTestId("phone-new-session").tap();
  await phone.getByTestId("new-session-project").selectOption({ label: "Demo App" });
  await phone.getByTestId("new-session-brief").fill("Question task: add a theme toggle");
  await phone.getByTestId("new-session-start").tap();
  const session = phone.getByTestId("session-view");
  await expect(session.getByTestId("session-question")).toBeVisible();
  await expect(pc.getByTestId("nav-needs-you")).toHaveText("1");
  await expect(pc.getByTestId("devices-section")).toBeVisible();

  // Answered at the PC: the phone sees it, with the steps that follow in the session it has open.
  await pc.getByTestId("nav-aria").click();
  await pc.getByTestId("card-question").getByTestId("question-choice").filter({ hasText: "Header" }).click();
  await expect(session.getByTestId("session-question")).toHaveCount(0);
  await expect(session.getByTestId("transcript-question")).toContainText("→ Header");
  await expect(session).toContainText("Done", { timeout: 30_000 });
  await session.getByTestId("session-tab-diff").tap();
  await phone.getByTestId("diff-file-open").tap();
  await expect(phone.getByTestId("diff-screen")).toContainText("toggle: header");
  await phone.goBack();
  await phone.goBack();
  await phone.getByTestId("phone-tab-chat").tap();
  await expect(phone.getByTestId("card-done")).toBeVisible();
  await usable("the chat over the network");

  // A file from the phone goes to the PC, and into the message.
  await phone.getByTestId("composer").fill("What projects do I have?");
  const chooser = phone.waitForEvent("filechooser");
  await phone.getByTestId("composer").locator("..").getByTestId("attach-button").tap();
  await (await chooser).setFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("from the phone") });
  await expect(phone.getByText("note.txt")).toBeVisible();
  await phone.getByTestId("send").tap();
  await expect(pc.getByTestId("msg-user").filter({ hasText: "What projects do I have?" })).toHaveCount(1);
  await expect(pc.getByTestId("chat-from-device").last()).toHaveText("from Pixel 9");
  await expect(pc.getByTestId("message-attachment-chip").filter({ hasText: "note.txt" })).toBeVisible();
  await expect(phone.getByTestId("msg-assistant").last()).toBeVisible();
});

test("two places at once: who answered is on the card, and the second one hears who was first", async () => {
  await phone.getByTestId("phone-tab-tasks").tap();
  await phone.getByTestId("phone-new-session").tap();
  await phone.getByTestId("new-session-project").selectOption({ label: "Demo App" });
  await phone.getByTestId("new-session-brief").fill("Question task: another toggle");
  await phone.getByTestId("new-session-start").tap();
  const question = phone.getByTestId("session-view").getByTestId("session-question");
  await expect(question).toBeVisible();
  const waiting = (await call("getState", undefined)) as unknown as { tasks: Array<{ id: string; question?: { id: string } }> };
  const task = waiting.tasks.find((t) => t.question)!;
  await question.getByTestId("question-choice").filter({ hasText: "Header" }).tap();
  await expect(question).toHaveCount(0);
  await expect(pc.getByTestId("card-answered-on").last()).toHaveText("on Pixel 9");
  // The PC answers the same question a moment later.
  const late = await pc.evaluate((input) => (window as unknown as { aria: AriaApi }).aria.answerQuestion(input).then(() => "done", (e: Error) => e.message), { taskId: task.id, questionId: task.question!.id, answer: "Footer", wasFreeform: false });
  expect(late).toContain("This was answered on Pixel 9 already.");
  await phone.goBack();
  await phone.getByTestId("phone-tab-chat").tap();
});

test("the phone's microphone, with the PC's transcription", async () => {
  await phone.getByTestId("composer").fill("");
  const mic = phone.getByTestId("composer-ptt");
  await mic.tap();
  await expect(mic).toHaveAttribute("data-recording", "true");
  await phone.waitForTimeout(400);
  await mic.tap();
  await expect(phone.getByTestId("composer")).toHaveValue("Check the status of Moonrise");
  await phone.getByTestId("composer").fill("");
});

test("one of the PC's folders as a project", async () => {
  await phone.getByTestId("phone-tab-tasks").tap();
  const folder = path.join(base, "GitHub", "Second App");
  mkdirSync(folder);
  git(folder, "init", "-q", "-b", "main");
  git(folder, "commit", "-q", "--allow-empty", "-m", "Start");
  void phone.evaluate(() => (window as unknown as { aria: AriaApi }).aria.addProjectFolder());
  const picker = phone.getByTestId("folder-screen");
  await expect(picker.getByTestId("folder-choose")).toBeDisabled();
  await picker.getByTestId("folder-open").filter({ hasText: "GitHub" }).first().tap();
  await usable("the PC's folders");
  await phone.screenshot({ path: path.join(shots, "ui-lan-folders.png") });
  await picker.getByTestId("folder-open").filter({ hasText: "Second App" }).tap();
  await expect(picker.getByTestId("folder-path")).toContainText("Second App");
  await picker.getByTestId("folder-choose").tap();
  await expect(picker).toHaveCount(0);
  await expect(phone.getByTestId("phone-tasks")).toContainText("Second App");
});

test("every action, asked from the phone: it works, wants the PIN, or says why not", async () => {
  const says: Record<string, string> = {};
  // Without an input, so what needs one says so and nothing happens; what needs none is done for real.
  for (const name of ACTION_NAMES) says[name] = await ask(name, undefined);
  const unknown = Object.entries(says).filter(([, said]) => !/^(done|pin|pc|failed: .{3,})$/s.test(said));
  expect(unknown).toEqual([]);
  // What a PC's dialog does there has something in its place on the phone, or says why it can't.
  expect(Object.keys(says).filter((name) => says[name] === "pc").sort()).toEqual([
    "addProjectFolder", "allowDevicePin", "allowLanFirewall", "checkLanAccess", "closePairing", "decidePairing", "importTrackerConfig", "openCliTerminal",
    "openExternal", "openPairing", "pickFiles", "pickProjectRoot", "readClipboardFiles", "saveLanCertificate", "setDeviceAccess", "setLanAccess", "setLanPin",
  ]);
  await expect(phone.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
});

test("a sensitive change asks for the PIN, once in ten minutes", async () => {
  // The same change by way of the chat asks too; without the PIN nothing is sent, and what you wrote is still there.
  await phone.getByTestId("phone-tab-chat").tap();
  await phone.getByTestId("composer").fill("/tracker none");
  await phone.getByTestId("send").tap();
  await expect(phone.getByTestId("pin-screen")).toBeVisible();
  await phone.goBack();
  await expect(phone.getByTestId("pin-screen")).toHaveCount(0);
  await expect(phone.getByTestId("composer")).toHaveValue("/tracker none");
  await expect(pc.getByTestId("msg-user").filter({ hasText: "/tracker" })).toHaveCount(0);
  await phone.getByTestId("composer").fill("");
  // Your home folder can be looked into, and never made a project: your keys are in it.
  expect(await ask("listPcFolders", { path: os.homedir() })).toBe("done");
  expect(await ask("addPcFolder", { path: os.homedir() })).toContain("holds passwords or keys");
  expect(await ask("addProjectRoot", { path: os.homedir() })).toContain("holds passwords or keys");
  await phone.getByTestId("phone-tab-more").tap();
  await phone.getByTestId("phone-more-customize").tap();
  await phone.getByTestId("customize-prompts").tap();
  // Asked straight away, so the test doesn't hang on a page that gets its phone layout later.
  const reset = () => phone.evaluate(() => (window as unknown as { aria: { resetPrompt(name: string): Promise<unknown> } }).aria.resetPrompt("brief").then(() => "done", (e: Error) => e.message));
  const first = reset();
  const pin = phone.getByTestId("pin-screen");
  await expect(pin).toBeVisible();
  await usable("the PIN");
  await pin.getByTestId("pin-input").fill("111111");
  await pin.getByTestId("pin-give").tap();
  await expect(pin.getByTestId("pin-error")).toContainText("isn't your PIN");
  await pin.getByTestId("pin-input").fill(PIN);
  await pin.getByTestId("pin-give").tap();
  await expect(pin).toHaveCount(0);
  expect(await first).toBe("done");
  expect(await reset()).toBe("done");
  // A tracker config from the phone's own files. The second time, it asks before it replaces the first.
  const config = readFileSync(path.join(appDir, "..", "..", "packages", "core", "test", "fixtures", "trackers", "acme.json"));
  const questions: string[] = [];
  phone.on("dialog", (dialog) => void (questions.push(dialog.message()), dialog.accept()));
  const imported = async (body: Buffer) => {
    const chooser = phone.waitForEvent("filechooser");
    const done = phone.evaluate(() => (window as unknown as { aria: AriaApi }).aria.importTrackerConfig());
    await (await chooser).setFiles({ name: "acme.json", mimeType: "application/json", buffer: body });
    return done;
  };
  expect(await imported(config)).toMatchObject({ status: "imported", file: "acme.json", replaced: false });
  expect(await imported(config)).toMatchObject({ status: "imported", replaced: true });
  expect(questions).toHaveLength(1);
  expect(await imported(Buffer.from("{}"))).toMatchObject({ status: "invalid" });
  // What belongs to the PC stays there, PIN or not.
  expect(await phone.evaluate(() => (window as unknown as { aria: { setLanAccess(i: unknown): Promise<unknown> } }).aria.setLanAccess({ enabled: false }).then(() => "done", (e: Error) => e.message))).toContain("needs the PC itself");
  await phone.getByTestId("phone-tab-chat").tap();
});

test("without a connection the phone says so, keeps what you wrote, and catches up when it's back", async () => {
  await wifi.unplug();
  await expect(phone.getByTestId("reconnecting")).toBeVisible({ timeout: 15_000 });
  const composer = phone.getByTestId("composer");
  await composer.fill("sent without a connection");
  await phone.getByTestId("send").tap();
  await pc.getByTestId("composer").fill("said at the PC meanwhile");
  await pc.getByTestId("composer").press("Enter");
  await expect(pc.getByTestId("msg-user").filter({ hasText: "said at the PC meanwhile" })).toBeVisible();
  await expect(pc.getByTestId("msg-user").filter({ hasText: "sent without a connection" })).toHaveCount(0);
  await expect(phone.getByTestId("msg-user").filter({ hasText: "said at the PC meanwhile" })).toHaveCount(0);
  await wifi.plug(ariaPort);
  await expect(phone.getByTestId("msg-user").filter({ hasText: "said at the PC meanwhile" })).toHaveCount(1, { timeout: 20_000 });
  await expect(pc.getByTestId("msg-user").filter({ hasText: "sent without a connection" })).toHaveCount(1, { timeout: 20_000 });

  await expect(phone.getByTestId("reconnecting")).toHaveCount(0);

  // What isn't sent yet is still there after the browser dropped the page.
  await composer.fill("half a thought");
  await phone.reload();
  await expect(composer).toHaveValue("half a thought", { timeout: 15_000 });
  await expect(phone.getByTestId("msg-user").filter({ hasText: "sent without a connection" })).toHaveCount(1);
});

test("the phone's own pages: the certificate, and the devices", async () => {
  await phone.getByTestId("phone-tab-more").tap();
  await phone.getByTestId("phone-more-device").tap();
  await usable("This device");
  await phone.screenshot({ path: path.join(shots, "ui-lan-device.png") });
  // The browser saves the authority's certificate, and only that: no key.
  const file = await context.request.get(new URL("/aria-ca.crt", phone.url()).href);
  expect(file.headers()["content-type"]).toBe("application/x-x509-ca-cert");
  expect((await file.body()).toString("latin1")).not.toContain("PRIVATE");
  await phone.getByTestId("speak-here").selectOption("blocking");
  // Back closes it, and stays in ARIA.
  await phone.goBack();
  await expect(phone.getByTestId("this-device")).toHaveCount(0);
  await phone.getByTestId("phone-more-customize").tap();
  await phone.getByTestId("customize-general").tap();
  await phone.getByTestId("devices-section").scrollIntoViewIfNeeded();
  await expect(phone.getByTestId("lan-device")).toContainText("open now");
  await expect(phone.getByTestId("lan-enabled")).toHaveCount(0);
  await usable("the devices");
  await phone.screenshot({ path: path.join(shots, "ui-lan-devices.png") });
});

test("a removed phone is out at once", async () => {
  await pc.getByTestId("nav-customize").click();
  await pc.getByTestId("lan-device-remove").click();
  await pc.getByTestId("lan-device-remove-confirm").click();
  await expect(pc.getByTestId("lan-device")).toHaveCount(0);
  await expect(phone.getByTestId("pair")).toContainText("was removed", { timeout: 15_000 });
  await phone.reload();
  await expect(phone.getByTestId("pair-code")).toBeVisible();
});

test("a laptop gets the window's layout", async () => {
  const link = async () => {
    await pc.getByTestId("lan-add").click();
    return (await pc.getByTestId("lan-qr").getAttribute("data-link"))!;
  };
  const laptop = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
  const page = await laptop.newPage();
  await page.goto((await link()).replace(/#.*/, ""));
  await page.getByTestId("pair-code").fill((await pc.getByTestId("add-device-code").textContent())!.toLowerCase());
  await page.getByTestId("pair-add").click();
  await pc.getByTestId("add-device-allow-look").click();
  await page.getByTestId("recognize-later").click();
  await expect(page.locator('nav[data-testid="sidebar"]')).toBeVisible({ timeout: 15_000 });
  await pc.getByTestId("add-device-close").click();
  // Look only: it reads, and changes nothing.
  await expect(page.getByTestId("msg-user").first()).toBeVisible();
  await page.getByTestId("composer").fill("not allowed");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("action-error")).toContainText("can only look");
  await laptop.close();
});
