/**
 * ARIA from another device (docs/lan-access-plan.md, D101): the real app with its real server, over HTTPS on this PC's loopback, and a
 * separate browser as the phone. Covers: turning it on, adding the phone with its code and the number on both screens, working
 * from the phone while the window follows, the PIN, a connection that goes away and comes back, and removing the phone. The
 * scripted runtime, no model calls. Run after `npm run build`:  npx playwright test ui-lan   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, _electron as electron, expect, test, type Browser, type BrowserContext, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { phoneProblems } from "./phone-checks.ts";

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

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
/** The Wi-Fi between the phone and the PC: it carries everything, until it's unplugged. */
const wifi = {
  server: undefined as net.Server | undefined,
  sockets: new Set<net.Socket>(),
  port: 0,
  async plug(toPort: number): Promise<void> {
    this.server = net.createServer((phoneSide) => {
      const pcSide = net.connect(toPort, "127.0.0.1");
      for (const socket of [phoneSide, pcSide]) {
        this.sockets.add(socket);
        // Either side can go first; the other follows.
        socket.on("error", () => socket.destroy());
        socket.on("close", () => (this.sockets.delete(socket), phoneSide.destroy(), pcSide.destroy()));
      }
      phoneSide.pipe(pcSide).pipe(phoneSide);
    });
    await new Promise<void>((resolve) => this.server!.listen(this.port, "127.0.0.1", resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
  },
  async unplug(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolve) => (this.server ? this.server.close(resolve) : resolve(undefined)));
    this.server = undefined;
  },
};

const usable = async (what: string) => expect.poll(() => phone.evaluate(phoneProblems), { message: what, timeout: 5_000 }).toEqual([]);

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
  browser = await chromium.launch(own ? { executablePath: own } : process.platform === "win32" ? { channel: "msedge" } : {});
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

  await devices.getByTestId("lan-add").click();
  const dialog = pc.getByTestId("add-device");
  await dialog.getByTestId("add-device-by-address").check();
  await pc.screenshot({ path: path.join(shots, "ui-lan-add.png") });
  const shown = (await dialog.getByTestId("lan-qr").getAttribute("data-link"))!;
  expect(shown).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/#add=[\w-]{32}$/);
  ariaPort = Number(new URL(shown).port);
  await wifi.plug(ariaPort);
  const link = shown.replace(`:${ariaPort}/`, `:${wifi.port}/`);

  // A page without a code asks for the short one, and a wrong one lets nobody in.
  await phone.goto(link.replace(/#.*/, ""));
  await usable("the page to add a device");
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
  await expect(pc.getByTestId("message-attachment-chip").filter({ hasText: "note.txt" })).toBeVisible();
  await expect(phone.getByTestId("msg-assistant").last()).toBeVisible();
});

test("a sensitive change asks for the PIN, once in ten minutes", async () => {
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
    await pc.getByTestId("add-device-by-address").check();
    return (await pc.getByTestId("lan-qr").getAttribute("data-link"))!;
  };
  const laptop = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
  const page = await laptop.newPage();
  await page.goto((await link()).replace(/#.*/, ""));
  await page.getByTestId("pair-code").fill((await pc.getByTestId("add-device-code").textContent())!.toLowerCase());
  await page.getByTestId("pair-add").click();
  await pc.getByTestId("add-device-allow-look").click();
  await expect(page.locator('nav[data-testid="sidebar"]')).toBeVisible({ timeout: 15_000 });
  await pc.getByTestId("add-device-close").click();
  // Look only: it reads, and changes nothing.
  await expect(page.getByTestId("msg-user").first()).toBeVisible();
  await page.getByTestId("composer").fill("not allowed");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("action-error")).toContainText("can only look");
  await laptop.close();
});
