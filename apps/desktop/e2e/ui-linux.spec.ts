/**
 * The app on a Linux desktop (docs/linux-plan.md, phase C), against the scripted runtime: the keyring open, locked, refused and missing, the
 * key file, closing without a tray, the entry that starts ARIA with you, a second start, and no word about Windows. Each test has a
 * desktop of its own (linux-desktop.ts), so it needs a screen, but not the desktop you're in.
 * Run after `npm run build`:  npx playwright test ui-linux   (from apps/desktop)
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect as baseExpect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_TEST_ENV } from "./git-env.ts";
import { testDesktop, type TestDesktop } from "./linux-desktop.ts";

test.skip(process.platform !== "linux", "About Linux' desktops");
test.describe.configure({ timeout: 60_000 });
// What isn't there in this time won't come.
const expect = baseExpect.configure({ timeout: 10_000 });

interface Hooks {
  trayShown?: boolean;
  closeAnswer?: "keep" | "quit" | "cancel";
}

const appDir = path.resolve(import.meta.dirname, "..");
let base = "";
let desktop: TestDesktop | undefined;
let app: ElectronApplication | undefined;
let env: Record<string, string> = {};

test.beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "aria-linux-"));
});

test.afterEach(async () => {
  await quit();
  desktop?.stop();
  desktop = undefined;
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function quit(): Promise<void> {
  await app?.close().catch(() => {
    // It may have quit by itself, which is what the test was about.
  });
  app = undefined;
}

async function open(options: Parameters<typeof testDesktop>[1]): Promise<void> {
  desktop = await testDesktop(base, options);
  mkdirSync(path.join(base, "projects"), { recursive: true });
  env = {
    ...desktop.env,
    ...GIT_TEST_ENV,
    ARIA_FAKE_RUNTIME: "ui-cards",
    ARIA_E2E_HOOKS: "1",
    ARIA_DATA_DIR: path.join(base, "data"),
    ARIA_PROJECT_ROOTS: path.join(base, "projects"),
    ARIA_WORKTREE_ROOT: path.join(base, "wt"),
  };
}

async function launch(): Promise<Page> {
  app = await electron.launch({ args: [appDir], env, timeout: 30_000 });
  const page = await app.firstWindow();
  // It opens on the page you left it at, which may not be the chat.
  await expect(page.getByTestId("nav-customize")).toBeVisible({ timeout: 30_000 });
  const state = () => page.evaluate(async () => (await (window as unknown as { aria: { getState(): Promise<{ status: { state: string } }> } }).aria.getState()).status.state);
  await expect.poll(state, { timeout: 30_000 }).toBe("ready");
  return page;
}

async function general(page: Page): Promise<void> {
  await page.getByTestId("nav-customize").click();
  await page.getByTestId("customize-general").click();
}

const setHooks = (patch: Partial<Hooks>) => app!.evaluate((_electron, patch) => void Object.assign((globalThis as unknown as { __ariaE2E: Hooks }).__ariaE2E, patch), patch);
const windowShown = () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false);
const lanState = (page: Page) => page.evaluate(() => (window as unknown as { aria: { getLanState(): Promise<{ addresses: string[]; problem?: string; certificate?: { fingerprint: string } }> } }).aria.getLanState());
const keyFile = () => path.join(base, "data", "secret.key");

async function saveVoiceKey(page: Page): Promise<void> {
  const provider = page.getByTestId("voice-tts-provider");
  if ((await provider.inputValue()) !== "cloud") await provider.selectOption("cloud");
  await page.getByTestId("voice-cloud-key").fill("sk-test-linux");
  await page.getByTestId("voice-cloud-key-save").click();
}

test("the keyring keeps ARIA's key; locked, ARIA runs without it and goes on when you unlock it", async () => {
  await open({ keyring: true });
  let page = await launch();
  await general(page);
  await expect(page.getByTestId("keys-state")).toHaveAttribute("data-state", "keyring");
  await expect(page.getByTestId("keyring-bar")).toHaveCount(0);
  await saveVoiceKey(page);
  await expect(page.getByTestId("voice-section")).toContainText("saved in your keyring");
  await page.evaluate(() => (window as unknown as { aria: { setLanAccess(input: object): Promise<unknown> } }).aria.setLanAccess({ enabled: true }));
  await expect.poll(async () => (await lanState(page)).addresses.length).toBeGreaterThan(0);
  const { certificate } = await lanState(page);
  // Only the keyring opens what's on disk, and only you can read it.
  expect(JSON.parse(readFileSync(keyFile(), "utf8")).kind).toBe("keyring");
  expect(statSync(keyFile()).mode & 0o777).toBe(0o600);
  expect(statSync(path.join(base, "data")).mode & 0o777).toBe(0o700);
  await quit();

  await desktop!.lock();
  page = await launch();
  await expect(page.getByTestId("keyring-bar")).toHaveAttribute("data-state", "locked");
  await expect(page.getByTestId("keyring-bar")).toContainText("Your keyring is locked: ARIA can't reach its keys yet.");
  // The rest works: a message gets its answer.
  await page.getByTestId("nav-aria").click();
  await page.getByTestId("composer").fill("/status");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("msg-assistant").last()).toContainText("ARIA status:");
  expect((await lanState(page)).problem).toContain("Your keyring is locked, so ARIA can't store the certificate for other devices yet.");

  await desktop!.unlock();
  await expect(page.getByTestId("keyring-bar")).toHaveCount(0, { timeout: 15_000 });
  // The same certificate as before, or every phone would have to be added again.
  await expect.poll(async () => (await lanState(page)).certificate?.fingerprint).toBe(certificate!.fingerprint);
});

test("closing the keyring's question: ARIA doesn't ask by itself, and asks again when you say so", async () => {
  await open({ keyring: true });
  await desktop!.lock();
  const page = await launch();
  const bar = page.getByTestId("keyring-bar");
  await expect(bar).toHaveAttribute("data-state", "locked");
  desktop!.refuse();
  await expect(bar).toHaveAttribute("data-state", "refused");
  await general(page);
  await expect(page.getByTestId("keys-state")).toContainText("stayed locked");
  await page.getByTestId("keyring-bar-unlock").click();
  await expect(bar).toHaveAttribute("data-state", "locked");
  await desktop!.unlock();
  await expect(bar).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("keys-state")).toHaveAttribute("data-state", "keyring");
});

test("a desktop Electron doesn't know has its keyring used too", async () => {
  await open({ keyring: true, desktop: "sway" });
  const page = await launch();
  await general(page);
  await expect(page.getByTestId("keys-state")).toHaveAttribute("data-state", "keyring");
});

test("without a keyring ARIA keeps no keys until you choose its key file", async () => {
  await open({ keyring: false });
  let page = await launch();
  await general(page);
  const state = page.getByTestId("keys-state");
  await expect(state).toHaveAttribute("data-state", "none");
  await expect(page.getByTestId("keyring-bar")).toHaveCount(0);
  await saveVoiceKey(page);
  await expect(page.getByText("This desktop has no keyring, so ARIA can't store the cloud voice API key.").first()).toBeVisible();
  expect(existsSync(keyFile())).toBe(false);

  await expect(page.getByTestId("keys-section")).toContainText("That's weaker.");
  await page.getByTestId("keys-use-file").click();
  await expect(state).toHaveAttribute("data-state", "file");
  expect(statSync(keyFile()).mode & 0o777).toBe(0o600);
  await saveVoiceKey(page);
  await expect(page.getByTestId("voice-section")).toContainText("saved in ARIA's key file");
  await quit();
  expect(readFileSync(path.join(base, "data", "aria.db")).includes("sk-test-linux")).toBe(false);

  page = await launch();
  await general(page);
  await expect(page.getByTestId("keys-state")).toHaveAttribute("data-state", "file");
  await expect(page.getByTestId("voice-section")).toContainText("saved in ARIA's key file");
});

test("without a tray, closing the window asks once; starting ARIA again brings it back", async () => {
  await open({ keyring: false });
  const page = await launch();
  await setHooks({ trayShown: false, closeAnswer: "cancel" });
  const close = () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await close();
  await expect.poll(windowShown).toBe(true);
  await setHooks({ closeAnswer: "keep" });
  await close();
  await expect.poll(windowShown).toBe(false);

  const second = spawn(createRequire(import.meta.url)("electron") as unknown as string, [appDir, "--quick-prompt"], { env, stdio: "ignore" });
  expect(await new Promise((resolve) => second.once("exit", resolve))).toBe(0);
  await expect.poll(windowShown).toBe(true);
  await expect(page.getByTestId("quick-prompt")).toBeVisible();
  await page.keyboard.press("Escape");

  // Kept, and yours to change.
  await general(page);
  const choice = page.getByTestId("close-without-tray");
  await expect(choice).toHaveValue("keep");
  await expect(page.getByTestId("tray-here")).toContainText("shows no tray icons");
  await choice.selectOption("quit");
  await expect(page.getByTestId("general-saved")).toContainText("Closing the window quits ARIA.");
  const gone = app!.waitForEvent("close");
  await close().catch(() => {
    // It quits before it answers.
  });
  await gone;
});

test("start at login writes the desktop's own entry, and takes it away", async () => {
  await open({ keyring: false });
  const page = await launch();
  await general(page);
  const entry = path.join(base, "data", "autostart", "dev.aria.ARIA.desktop");
  await page.getByTestId("start-at-login").check();
  await expect(page.getByTestId("general-saved")).toHaveText("ARIA will start when you sign in.");
  await expect.poll(() => existsSync(entry)).toBe(true);
  expect(readFileSync(entry, "utf8")).toMatch(/^Exec=.*--startup --hidden$/m);
  await page.getByTestId("start-at-login").uncheck();
  await expect.poll(() => existsSync(entry)).toBe(false);
});

test("when your desktop ends it, ARIA stops in order", async () => {
  await open({ keyring: false });
  await launch();
  const gone = app!.waitForEvent("close");
  app!.process().kill("SIGTERM");
  await gone;
  expect(readFileSync(path.join(base, "data", "logs", "aria.log"), "utf8")).toContain("Stopped AriaEngine");
});

test("nothing on ARIA's pages speaks of Windows", async () => {
  await open({ keyring: false });
  const page = await launch();
  const windows = /Windows|[A-Z]:\\|\.exe\b|winget|scoop|Chocolatey|PowerShell|Start Menu|taskbar|OS keychain/;
  /** Everything there is to read, what's in empty fields and what shows when you point at something included. */
  const read = () =>
    page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll("[placeholder], [title]")].flatMap((e) => [e.getAttribute("placeholder"), e.getAttribute("title")])].filter(Boolean).join("\n"));
  const said: Record<string, string[]> = {};
  const look = async (where: string) => {
    const lines = (await read()).split("\n").filter((line) => windows.test(line));
    if (lines.length) said[where] = lines;
  };
  await look("chat");
  await page.getByTestId("composer").fill("/setup");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("msg-assistant").last()).toContainText("Getting Started");
  await page.getByTestId("composer").fill("/doctor");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("msg-assistant").last()).toContainText("Your keys");
  await look("chat commands");
  // The doctor opened its own page over the chat.
  await page.keyboard.press("Escape");
  await page.getByTestId("nav-customize").click();
  for (const name of ["general", "models", "notifications", "proactive", "permissions", "integrations", "plugins", "prompts", "memory", "data"]) {
    await page.getByTestId(`customize-${name}`).click();
    await look(name);
  }
  await page.getByTestId("nav-new-session").click();
  await expect(page.getByTestId("new-session")).toBeVisible();
  await look("new session");
  expect(said).toEqual({});
});
