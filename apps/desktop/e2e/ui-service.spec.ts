/**
 * ARIA's pages from a server (docs/linux-plan.md, Phase G): the real service without a window, a laptop's browser and a phone's. They speak
 * of the server and offer nothing it can't do; an MCP server's sign-in ends in your own browser; and a task's folder opens in the
 * laptop's VS Code. Linux only, as the service is. Run after `npm run build`:  npx playwright test ui-service   (from apps/desktop)
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { VERSION } from "../../server/src/build.ts";
import { control, type Control } from "../../server/src/control.ts";
import { serviceIdentity } from "../../server/src/places.ts";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { phoneProblems } from "./phone-checks.ts";

test.skip(process.platform !== "linux", "The service is for Linux.");
test.describe.configure({ mode: "serial" });

const shots = path.join(import.meta.dirname, ".artifacts");
const PIN = "246810";
/** `aria`, or `aria-preview` as from source. */
const command = serviceIdentity(VERSION).name;
let base = "";
let service: ChildProcess;
let terminal: Control;
let browser: Browser;
let address = "";
let laptop: Page;
let phone: Page;

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd });

/** Everything the page says, also in a title, an empty field or a label, about a PC there isn't. */
const aboutAPc = (page: Page) =>
  page.evaluate(() => {
    const said = [document.body.innerText, ...[...document.querySelectorAll("[title],[placeholder],[aria-label]")].flatMap((e) => ["title", "placeholder", "aria-label"].map((name) => e.getAttribute(name) ?? ""))];
    return said.flatMap((text) => text.split("\n")).filter((line) => /\b(?:your|this|the) PC\b|\btray\b|when I sign in|Documents\/GitHub|gh auth login|undefined/i.test(line));
  });

/** Lets a browser in, as `aria devices add` does at the server's terminal. */
async function letIn(name: string, options: BrowserContextOptions): Promise<Page> {
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true, ...options })).newPage();
  await page.goto(address);
  const pair = page.getByTestId("pair");
  await expect(pair).toContainText(`On the server, run sudo ${command} devices add`);
  await page.getByTestId("pair-code").fill("AAAA-AAAA");
  await page.getByTestId("pair-name").fill(name);
  await page.getByTestId("pair-add").click();
  await expect(pair).toContainText(`Run sudo ${command} devices add on the server first`);
  expect(await aboutAPc(page)).toEqual([]);

  const { pairing } = await terminal.api.openPairing();
  await page.getByTestId("pair-code").fill(pairing!.shortCode);
  await page.getByTestId("pair-add").click();
  await expect(page.getByTestId("pair-waiting")).toContainText("answer yes there");
  expect(await aboutAPc(page)).toEqual([]);
  const { request } = (await terminal.api.getLanState()).pairing!;
  expect(await page.getByTestId("pair-digits").innerText()).toBe(request!.digits);
  await terminal.api.decidePairing({ requestId: request!.id, allow: true });
  await expect(page.getByTestId("recognize")).toContainText("your browser can't tell yet that it's really the server");
  expect(await aboutAPc(page)).toEqual([]);
  await page.getByTestId("recognize-later").click();
  return page;
}

async function givePin(page: Page): Promise<void> {
  await page.getByTestId("pin-input").fill(PIN);
  await page.getByTestId("pin-give").click();
  await expect(page.getByTestId("pin-screen")).toHaveCount(0);
}

/** What the service said. */
let said = "";
async function start(more: NodeJS.ProcessEnv = {}): Promise<void> {
  const env = { ...process.env, ...GIT_TEST_ENV, STATE_DIRECTORY: path.join(base, "state"), RUNTIME_DIRECTORY: path.join(base, "run"), ARIA_TEST_RUN: "1", ...more };
  service = spawn(process.execPath, ["--experimental-transform-types", "--no-warnings", path.join(import.meta.dirname, "service-host.ts")], { env, stdio: ["ignore", "pipe", "inherit"] });
  said = "";
  await new Promise<void>((resolve, reject) => {
    service.stdout!.on("data", (text: Buffer) => {
      said += String(text);
      if (said.includes("ready")) resolve();
    });
    service.on("exit", (code) => reject(new Error(`The service ended (${code}).`)));
  });
}
async function stop(): Promise<void> {
  if (service?.exitCode !== null) return;
  const ended = new Promise((resolve) => service.once("exit", resolve));
  service.kill("SIGTERM");
  await ended;
}

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-service-"));
  const repo = path.join(base, "state", "projects", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  await start();
  terminal = control(path.join(base, "run", "control.sock"));
  await terminal.api.setLanPin({ pin: PIN });
  address = (await terminal.api.setLanAccess({ enabled: true, networks: ["wg0"] })).addresses[0]!;
  const own = process.env.ARIA_E2E_BROWSER;
  browser = await chromium.launch(own ? { executablePath: own } : {});
});

test.afterAll(async () => {
  await browser?.close();
  await stop();
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("a laptop is let in at the server's terminal, and signing in to Copilot is done there too", async () => {
  laptop = await letIn("Laptop", { viewport: { width: 1280, height: 860 } });
  const error = laptop.getByTestId("error");
  await expect(error.getByTestId("error-server-sign-in")).toHaveText(`sudo ${command} sign-in`);
  await expect(error.getByTestId("error-copilot-login")).toHaveCount(0);
  await error.getByTestId("error-open-logs").click();
  await expect(error.getByTestId("error-open-logs-path")).toHaveText(path.join(base, "state", "data", "logs"));
  await error.getByTestId("error-server-sign-in-copy").click();
  await expect(error.getByTestId("error-server-sign-in-copy")).toContainText("Copied");
  expect(await aboutAPc(laptop)).toEqual([]);
  await laptop.screenshot({ path: path.join(shots, "service-error.png") });
  await laptop.getByTestId("reconnect").click();
  await expect(laptop.getByTestId("status")).toHaveAttribute("data-state", "ready");
});

test("no page asks for something a server can't do, on a laptop or a phone", async () => {
  phone = await letIn("Pixel", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" });
  const pages = ["general", "models", "permissions", "notifications", "proactive", "integrations", "plugins", "prompts", "memory", "data"];
  await laptop.getByTestId("nav-customize").click();
  for (const page of pages) {
    await laptop.getByTestId(`customize-${page}`).click();
    await expect(laptop.getByTestId(`customize-${page}`)).toHaveAttribute("aria-current", "page");
    expect(await aboutAPc(laptop), page).toEqual([]);
  }
  await laptop.getByTestId("customize-integrations").click();
  await laptop.getByTestId("tracker-open-folder").click();
  await expect(laptop.getByTestId("tracker-open-folder-path")).toHaveText(path.join(base, "state", "data", "trackers"));
  await laptop.getByTestId("customize-general").click();
  for (const gone of ["desktop-section", "keys-section", "voice-spoken", "update-edition-preview", "lan-enabled"]) await expect(laptop.getByTestId(gone), gone).toHaveCount(0);
  await expect(laptop.getByTestId("devices-section")).toContainText(`decided on the server, with sudo ${command} devices`);
  // This one runs from its source, so it can't be replaced.
  await expect(laptop.getByTestId("update-server")).toContainText("run the installer of the newer one on the server");
  await laptop.screenshot({ path: path.join(shots, "service-general.png") });
  await laptop.getByTestId("settings-search").fill("hotkey");
  await expect(laptop.getByTestId("settings-result")).toHaveCount(0);
  await laptop.getByTestId("settings-search").fill("");

  // The other views, each once it's really there.
  for (const [button, view] of [
    ["nav-my-work", "my-work"],
    ["nav-time", "time-view"],
    ["nav-automations", "automations-view"],
    ["nav-search", "search-view"],
    ["nav-new-session", "new-session"],
    ["nav-aria", "composer"],
  ] as const) {
    await laptop.getByTestId(button).click();
    await expect(laptop.getByTestId(view).first()).toBeVisible();
    expect(await aboutAPc(laptop), button).toEqual([]);
  }
  await laptop.getByTestId("nav-customize").click();

  await phone.getByTestId("phone-tab-more").click();
  await phone.getByTestId("phone-more-setup").click();
  const setup = phone.getByTestId("onboarding-modal");
  await expect(setup.getByTestId("setup-server-gh-sign-in")).toHaveText(`sudo ${command} sign-in`);
  expect(await aboutAPc(phone)).toEqual([]);
  await setup.getByTestId("onboarding-tab-doctor").click();
  await expect(setup.getByTestId("doctor-check-copilot_runtime")).toHaveAttribute("data-status", "ok");
  expect(await aboutAPc(phone)).toEqual([]);
  expect(await phone.evaluate(phoneProblems)).toEqual([]);
  await setup.getByTestId("onboarding-close").click();
});

test("an MCP server's sign-in ends in your browser, and ARIA takes the address it stopped at", async () => {
  await laptop.getByTestId("customize-integrations").click();
  await laptop.getByTestId("sign-in").first().click();
  await givePin(laptop);
  const step = laptop.getByTestId("sign-in-elsewhere");
  const page = new URL((await step.getByTestId("sign-in-open").getAttribute("href"))!);
  expect(page.host).toBe("login.example.invalid");
  const back = page.searchParams.get("redirect_uri")!;
  await expect(step).toContainText(`starts with ${back}/`);
  await laptop.screenshot({ path: path.join(shots, "service-sign-in.png") });
  // The phone has the step too, and not the page: that's for who asked.
  await phone.getByTestId("phone-tab-more").click();
  await phone.getByTestId("phone-more-customize").click();
  await phone.getByTestId("customize-integrations").click();
  await expect(phone.getByTestId("sign-in-elsewhere")).toContainText("was opened on another device");
  expect(await phone.evaluate(phoneProblems)).toEqual([]);
  await phone.getByTestId("sign-in-elsewhere").scrollIntoViewIfNeeded();
  await phone.screenshot({ path: path.join(shots, "service-sign-in-phone.png") });

  // What's in the address bar on the way: not it yet.
  await step.getByTestId("sign-in-address").fill(page.href);
  await step.getByTestId("sign-in-finish").click();
  await expect(step.getByTestId("sign-in-address-error")).toContainText("isn't the address this sign-in ends on");
  await step.getByTestId("sign-in-address").fill(`${back}/?code=c0de&state=${page.searchParams.get("state")}`);
  await step.getByTestId("sign-in-finish").click();
  await expect(step).toHaveCount(0);
  await expect(laptop.getByTestId("sign-in-state")).toHaveAttribute("data-state", "connected");
  await expect(phone.getByTestId("sign-in-elsewhere")).toHaveCount(0);
});

test("a task's folder opens in VS Code on the laptop, over SSH", async () => {
  const { projects } = await terminal.api.getState();
  const { id } = await terminal.api.startTask({ repoId: projects[0]!.id, brief: "Question task: add a theme toggle" });
  await expect.poll(async () => (await terminal.api.getState()).tasks.find((t) => t.id === id)?.worktreePath).toBeTruthy();
  const folder = (await terminal.api.getState()).tasks.find((t) => t.id === id)!.worktreePath!;
  await laptop.getByTestId("session").first().click();
  await laptop.getByTestId("session-editor").click();
  // The first time, how to get there. ARIA's own user, at the address you're at, is a good guess.
  const ask = laptop.getByTestId("ssh-name-screen");
  await expect(ask.getByTestId("ssh-name")).toHaveValue(`${command}@127.0.0.1`);
  await laptop.screenshot({ path: path.join(shots, "service-ssh.png") });
  await ask.getByTestId("ssh-name").fill("-oProxyCommand=x");
  await expect(ask.getByTestId("ssh-name-save")).toBeDisabled();
  await ask.getByTestId("ssh-name").fill("aria@my-server");
  await ask.getByTestId("ssh-name-save").click();
  await expect(ask).toHaveCount(0);
  await expect(laptop.getByTestId("session-editor")).toHaveAttribute("href", `vscode://vscode-remote/ssh-remote+aria@my-server${folder}`);
  expect(await aboutAPc(laptop)).toEqual([]);
});

test("a newer version is installed from the phone, whose page follows, and one that fails says why", async () => {
  const [old, next] = ["99.0.0-beta.1", "99.0.0-beta.2"];
  const again = async (version: string, more: NodeJS.ProcessEnv = {}) => {
    await phone.evaluate(() => ((window as { before?: boolean }).before = true));
    await stop();
    await start({ E2E_PORT: new URL(address).port, E2E_UPDATE: next, ARIA_APP_VERSION: version, ...more });
    // The page that was open is the other version's, so it loads itself again.
    await expect.poll(() => phone.evaluate(() => (window as { before?: boolean }).before === undefined).catch(() => false)).toBe(true);
  };
  // What's new opens by itself after an update, once.
  const read = async (page: Page) => {
    await page.getByTestId("whats-new-close").click();
    await expect(page.getByTestId("whats-new-modal")).toHaveCount(0);
  };
  await phone.getByTestId("phone-tab-chat").click();
  await again(old);
  await read(phone);
  const bar = phone.getByTestId("update-bar");
  await expect(bar).toContainText(`ARIA Preview v${next} is available`);
  // Letters are wider on one phone than on another, and so are phones.
  for (const width of [390, 360, 320]) {
    await phone.setViewportSize({ width, height: 844 });
    expect(await phone.evaluate(phoneProblems), `${width} px`).toEqual([]);
  }
  await phone.screenshot({ path: path.join(shots, "service-update-phone.png") });
  await phone.setViewportSize({ width: 390, height: 844 });
  await bar.getByTestId("update-bar-update").click();
  await givePin(phone);
  // The first time the server can't.
  await expect(bar.getByTestId("update-bar-error")).toContainText(`Couldn't update to v${next}. This version needs something the server doesn't have yet.`);
  await expect(bar.getByTestId("update-bar-download")).toHaveCount(0);
  await phone.screenshot({ path: path.join(shots, "service-update-failed-phone.png") });
  await bar.getByTestId("update-bar-retry").click();
  await expect(bar).toHaveAttribute("data-phase", "installing");
  await expect.poll(() => said).toContain(`asked for ${next}`);

  await again(next);
  await expect(bar).toHaveCount(0);
  const { page } = await opened(next);
  await expect(page.getByTestId("updates-section")).toContainText(`The server has ARIA Preview v${next}`);
  await expect(page.getByTestId("update-server")).toContainText(`the server goes back to the one before, with your data as it was. At the terminal: sudo ${command} update`);
  await page.getByTestId("update-check-now").click();
  await expect(page.getByTestId("update-check-result")).toContainText("You have the latest preview.");
  await page.getByTestId("updates-section").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, "service-updates.png") });

  // It didn't last: the server is back at the old one.
  await again(old, { E2E_FAILED: "It didn't keep running, so the server went back to the version before, with your data as it was." });
  await expect(bar.getByTestId("update-bar-error")).toContainText("the server went back to the version before");
  // (What's new is about a version, and tells what it brought to a PC.)
  expect(await bar.innerText()).not.toMatch(/\bPC\b/);
});

/** The laptop's page of the settings, once it's of this version. */
async function opened(version: string): Promise<{ page: Page }> {
  // What's new opens by itself once the page has the new version's state, which may be a moment after it loaded.
  await laptop.addLocatorHandler(laptop.getByTestId("whats-new-modal"), () => laptop.getByTestId("whats-new-close").click());
  await expect.poll(() => laptop.evaluate(() => (window as unknown as { aria: { getState(): Promise<{ appVersion: string }> } }).aria.getState().then((s) => s.appVersion)).catch(() => "")).toBe(version);
  await laptop.getByTestId("nav-customize").click();
  await laptop.getByTestId("customize-general").click();
  return { page: laptop };
}
