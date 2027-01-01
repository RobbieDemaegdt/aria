/**
 * The app on another ARIA (docs/linux-plan.md, Phase I): the real app, and ARIAs "elsewhere" that are real hosts without a window, over HTTPS on
 * this computer. Adding one by link or by address, two next to this computer's own that are never mixed up, what a page there may and may
 * not do, one that's gone, replaced or doesn't know the app anymore, and an app without an ARIA of its own.
 * Run after `npm run build`:  npx playwright test ui-elsewhere   (from apps/desktop)
 */
import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { AppShell, AriaApi, FromPageMessage, InApp, Task } from "@aria/protocol";
import { _electron as electron, expect as check, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { testDesktop } from "./linux-desktop.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
test.describe.configure({ mode: "serial" });
const expect = check.configure({ timeout: 20_000 });

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd });

/** An ARIA somewhere else, and you at its terminal. */
class Other {
  private child: ChildProcess | undefined;
  private n = 0;
  constructor(
    readonly dir: string,
    readonly port: number,
  ) {}

  get address(): string {
    return `https://127.0.0.1:${this.port}`;
  }

  async start(dir = this.dir): Promise<void> {
    const repo = path.join(dir, "projects", "Demo App");
    if (!existsSync(repo)) {
      mkdirSync(repo, { recursive: true });
      git(repo, "init", "-q", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", "Initial commit");
    }
    this.child = fork(path.join(import.meta.dirname, "elsewhere-host.ts"), {
      execArgv: ["--experimental-transform-types", "--no-warnings"],
      env: { ...process.env, ...GIT_TEST_ENV, E2E_DIR: dir, E2E_PORT: String(this.port), ARIA_TEST_RUN: "1" },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    await new Promise<void>((resolve, reject) => {
      this.child!.once("message", () => resolve());
      this.child!.once("exit", (code) => reject(new Error(`The ARIA elsewhere ended (${code}).`)));
    });
    await this.do("setLanAccess", { enabled: true });
  }

  async stop(): Promise<void> {
    const { child } = this;
    this.child = undefined;
    if (!child || child.exitCode !== null) return;
    const ended = new Promise((resolve) => child.once("exit", resolve));
    child.disconnect();
    await ended;
  }

  do<Name extends keyof AriaApi>(action: Name, input?: unknown): Promise<AriaApi[Name] extends (...args: never[]) => Promise<infer Answer> ? Answer : never> {
    const id = ++this.n;
    const child = this.child!;
    return new Promise((resolve, reject) => {
      const heard = (answer: { id: number; value?: unknown; error?: string }) => {
        if (answer.id !== id) return;
        child.off("message", heard);
        if (answer.error) reject(new Error(answer.error));
        else resolve(answer.value as never);
      };
      child.on("message", heard);
      child.send({ id, action, input });
    });
  }

  async ask(brief: string): Promise<Task> {
    const { projects } = await this.do("getState");
    const { id } = await this.do("startTask", { repoId: projects[0]!.id, brief });
    let task: Task | undefined;
    await expect.poll(async () => (task = (await this.do("getState")).tasks.find((t) => t.id === id))?.state).toBe("waiting_input");
    return task!;
  }

  /** Says yes there, once the app asks to be let in. */
  async letIn(digits: string): Promise<void> {
    const { request } = (await this.do("getLanState")).pairing!;
    expect(request!.digits).toBe(digits);
    expect(request!.name).toContain("(ARIA app)");
    await this.do("decidePairing", { requestId: request!.id, allow: true });
  }
}

let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication;
/** The app's own window. */
let win: Page;
let home: Other;
let work: Other;

const freePort = async (): Promise<number> => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
};

async function launch(more: Record<string, string> = {}, ...args: string[]): Promise<void> {
  app = await electron.launch({ args: ["--use-fake-device-for-media-stream", appDir, ...args], env: { ...env, ...more }, timeout: 60_000 });
  // Views of ARIAs elsewhere are pages as well, and can be there first.
  await expect.poll(() => app.windows().some((page) => page.url().startsWith("file:"))).toBe(true);
  win = app.windows().find((page) => page.url().startsWith("file:"))!;
  app.context().setDefaultTimeout(15_000);
}
const close = async () => {
  await app?.close().catch(() => {
    // It may be gone already.
  });
};

/** The page of an ARIA elsewhere, in the app. */
async function pageOf(other: Other): Promise<Page> {
  let page: Page | undefined;
  await expect.poll(() => (page = app.windows().find((one) => one.url().startsWith(other.address)))).toBeTruthy();
  return page!;
}

interface AppWindow {
  aria: AriaApi;
  ariaApp: AppShell;
}
interface Hooks {
  toasts: Array<{ id: string; title: string; body: string }>;
  external: string[];
  editor: string[];
  microphone?: boolean;
  relaunched?: boolean;
  window?: unknown;
  trayItems(): Array<{ id?: string; label?: string }>;
  clickTrayItem(id: string): void;
  clickToast(id: string): void;
  openQuickPrompt(): void;
}
const hooks = <Answer>(what: (hooks: Hooks, input: string) => Answer, input = ""): Promise<Answer> =>
  app.evaluate((_electron, [code, given]) => (0, eval)(`(${code})`)((globalThis as unknown as { __ariaE2E: Hooks }).__ariaE2E, given) as Answer, [String(what), input] as const);
const title = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle());
/** Which pages lie over the window's own now. */
const shown = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!
      .contentView.children.filter((view) => view.getVisible())
      .map((view) => new URL((view as Electron.WebContentsView).webContents.getURL()).origin),
  );
/** A key as the system gives it to the app, which has it before the page does. Playwright's own goes to the page. */
const press = (page: Page, keyCode: string, ...modifiers: Array<"control" | "shift">) =>
  app.evaluate(({ webContents }, [url, key, held]) => {
    const to = webContents.getAllWebContents().find((one) => one.getURL() === url)!;
    for (const type of ["keyDown", "keyUp"] as const) to.sendInputEvent({ type, keyCode: key, modifiers: held });
  }, [page.url(), keyCode, modifiers] as const);
const appState = () => win.evaluate(() => (window as unknown as AppWindow).ariaApp.state());
const inStrip = (name: string) => win.locator(`[data-testid="strip-aria"][data-name="${name}"]`);
const say = (page: Page, message: FromPageMessage | Record<string, unknown>) => page.evaluate((said) => (window as unknown as { ariaInApp: InApp }).ariaInApp.say(said as FromPageMessage), message);

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-elsewhere-"));
  const repo = path.join(base, "GitHub", "Local App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Local App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  env = { ...inherited, ...GIT_TEST_ENV, ARIA_FAKE_RUNTIME: "ui-cards", ARIA_E2E_HOOKS: "1", ARIA_DATA_DIR: path.join(base, "app"), ARIA_PROJECT_ROOTS: path.join(base, "GitHub"), ARIA_WORKTREE_ROOT: path.join(base, "wt") };
  home = new Other(path.join(base, "home"), await freePort());
  work = new Other(path.join(base, "work"), await freePort());
  await Promise.all([home.start(), work.start(), launch()]);
  await expect(win.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
});

test.afterAll(async () => {
  await close();
  await Promise.all([home?.stop(), work?.stop()]);
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("with one ARIA nothing changes, and another is added with its link", async () => {
  await expect(win.getByTestId("strip")).toHaveCount(0);
  const before = await title();
  await win.getByTestId("nav-customize").click();
  await win.getByTestId("customize-general").click();
  await win.getByTestId("elsewhere-add").click();
  await expect(win.getByTestId("add-aria")).toBeVisible();
  await win.screenshot({ path: path.join(shots, "elsewhere-add.png") });

  // A link of another ARIA than the one that answers there: somebody in between.
  const { pairing } = await home.do("openPairing");
  const link = pairing!.links[0]!.appLink!;
  const wrong = (await work.do("openPairing")).pairing!.links[0]!.appLink!;
  await win.getByTestId("add-aria-link").fill(link.replace(/&ca=.*/, wrong.slice(wrong.indexOf("&ca="))));
  await expect(win.getByTestId("add-aria-code")).toHaveCount(0);
  await win.getByTestId("add-aria-go").click();
  await expect(win.getByTestId("add-aria-error")).toContainText("Don't go on");
  expect((await home.do("getLanState")).pairing!.request).toBeUndefined();

  await win.getByTestId("add-aria-link").fill(link);
  await win.getByTestId("add-aria-go").click();
  await home.letIn(await win.getByTestId("add-aria-digits").innerText());
  const page = await pageOf(home);
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");
  await expect.poll(shown).toEqual([home.address]);
  // Neither a certificate nor a key was a question, and the page doesn't have the key.
  await expect(page.getByTestId("recognize")).toHaveCount(0);
  const kept = readFileSync(path.join(base, "app", "app.json"), "utf8");
  expect(await page.evaluate(() => localStorage.getItem("aria.token"))).toBe("this-key-is-kept-by-the-app");
  expect(JSON.parse(kept)).toMatchObject({ here: true, known: [{ address: home.address }] });
  const name = JSON.parse(kept).known[0].name as string;
  expect(await title()).toBe(`${name} – ${before}`);
  await expect(inStrip(name)).toHaveAttribute("data-selected", "true");
  // Next to each other, without a gap.
  const { x, width } = (await win.getByTestId("strip").boundingBox())!;
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.contentView.children.find((view) => view.getVisible())!.getBounds().x)).toBe(x + width);
});

test("another is added by its address and code, once you compared the fingerprint", async () => {
  await win.evaluate(() => (window as unknown as AppWindow).ariaApp.do({ do: "panel", panel: { show: "add" } }));
  await expect.poll(shown).toEqual([]);
  const { pairing, certificate } = await work.do("openPairing");
  await win.getByTestId("add-aria-link").fill(work.address.replace("https://", ""));
  await win.getByTestId("add-aria-code").fill(pairing!.shortCode);
  await win.getByTestId("add-aria-go").click();
  await expect(win.getByTestId("add-aria-fingerprint")).toHaveText(certificate!.fingerprint);
  // Nothing went there before you said it's the same.
  expect((await work.do("getLanState")).pairing!.request).toBeUndefined();
  await win.screenshot({ path: path.join(shots, "elsewhere-compare.png") });
  await win.getByTestId("add-aria-same").click();
  await work.letIn(await win.getByTestId("add-aria-digits").innerText());
  await expect((await pageOf(work)).getByTestId("status")).toHaveAttribute("data-state", "ready");
  await expect.poll(shown).toEqual([work.address]);

  // Both are this same computer here, so the second one got a number. You name them.
  const { elsewhere } = await appState();
  expect(elsewhere[1]!.name).toBe(`${elsewhere[0]!.name} 2`);
  await win.getByTestId("strip-settings").click();
  for (const [i, name] of ["homeserver", "Work PC"].entries()) {
    const one = win.getByTestId("elsewhere-one").nth(i);
    await one.locator("summary").click();
    await one.getByTestId("elsewhere-name").fill(name);
    await one.getByTestId("elsewhere-name-save").click();
    await expect(inStrip(name)).toBeVisible();
  }
  await win.screenshot({ path: path.join(shots, "elsewhere-settings.png") });
  await win.getByTestId("app-settings-close").click();
  await expect.poll(shown).toEqual([work.address]);
});

test("a question there is a toast with its name, and a click on it opens the card", async () => {
  await inStrip("This PC").click();
  await expect.poll(shown).toEqual([]);
  // You're at another program.
  await hooks((h) => void (h.window = { exists: true, visible: true, minimized: false, focused: false }));
  const task = await home.ask("Question task: add a theme toggle");
  await expect.poll(() => hooks((h) => h.toasts.map((t) => t.title))).toEqual([expect.stringMatching(/^homeserver: /)]);
  await expect(inStrip("homeserver")).toContainText("1");
  expect(await hooks((h) => h.trayItems().filter((item) => item.id?.startsWith("open-")).map((item) => item.label))).toEqual(["Open This PC", "Open homeserver (1)", "Open Work PC"]);
  await hooks((h) => void delete h.window);
  await hooks((h) => h.clickToast(h.toasts[0]!.id));
  await expect.poll(shown).toEqual([home.address]);
  expect(await title()).toMatch(/^homeserver – /);
  const page = await pageOf(home);
  const card = page.getByTestId("card-question").filter({ hasText: task.title });
  await expect(card).toBeInViewport();
  await page.screenshot({ path: path.join(shots, "elsewhere-card.png") });
  await card.getByTestId("question-choice").filter({ hasText: "Header" }).click();
  await expect.poll(async () => (await home.do("getState")).tasks.find((t) => t.id === task.id)?.state).toBe("done");
  await expect(inStrip("homeserver")).not.toContainText("1");
  // The other two know nothing of it.
  expect((await work.do("getState")).tasks).toEqual([]);
  expect(await win.evaluate(async () => (await (window as unknown as AppWindow).aria.getState()).tasks)).toEqual([]);
});

test("Ctrl+Tab goes to the next one, and takes the quick prompt along, which says where it goes", async () => {
  await hooks((h) => h.openQuickPrompt());
  const [atHome, atWork] = [await pageOf(home), await pageOf(work)];
  await expect(atHome.getByTestId("quick-prompt-where")).toHaveText("homeserver");
  await press(atHome, "Tab", "control");
  await expect.poll(shown).toEqual([work.address]);
  await expect(atWork.getByTestId("quick-prompt-where")).toHaveText("Work PC");
  await expect(atHome.getByTestId("quick-prompt-input")).toHaveCount(0);
  await press(atWork, "Tab", "control");
  await expect.poll(shown).toEqual([]);
  await expect(win.getByTestId("quick-prompt-input")).toBeVisible();
  await expect(win.getByTestId("quick-prompt-where")).toHaveText("This PC");
  await press(win, "Tab", "control", "shift");
  await expect(win.getByTestId("quick-prompt-input")).toHaveCount(0);
  await expect(atWork.getByTestId("quick-prompt-input")).toBeVisible();
  await atWork.keyboard.press("Escape");
  await expect(atWork.getByTestId("quick-prompt-input")).toHaveCount(0);
});

test("a page that's up to no good gets nothing but what's on the list", async () => {
  const page = await pageOf(work);
  await expect.poll(shown).toEqual([work.address]);
  // Nothing of the app's, or of ARIA here.
  expect(await page.evaluate(() => [typeof (window as unknown as AppWindow).ariaApp, typeof (window as unknown as { require: unknown }).require, typeof (window as unknown as { process: unknown }).process, (window as unknown as { aria: { platform?: string } }).aria === undefined])).toEqual(["undefined", "undefined", "undefined", false]);
  // It can't leave its place, or reach another one: not the other ARIA, not the web, not a file.
  for (const to of [home.address, "https://example.com/", "file:///etc/passwd"]) {
    await page.evaluate((url) => void (location.href = url), to);
    expect(await page.evaluate((url) => fetch(url, { mode: "no-cors" }).then(() => "there", () => "refused"), to), to).toBe("refused");
  }
  await page.waitForTimeout(300);
  expect(new URL(page.url()).origin).toBe(work.address);
  expect(await page.evaluate((url) => new Promise((resolve) => Object.assign(document.body.appendChild(document.createElement("iframe")), { src: url, onload: (e: Event) => resolve((e.target as HTMLIFrameElement).contentDocument === null ? "another page" : "empty") })), home.address)).not.toBe("there");
  // A new window is the browser's, and only for the web. Too many of them are none.
  await page.evaluate(() => ["https://example.com/a", "file:///etc/passwd", "vscode://file/etc/passwd", "ms-settings:"].forEach((url) => void window.open(url)));
  await expect.poll(() => hooks((h) => h.external)).toEqual(["https://example.com/a"]);
  await page.evaluate(() => Array.from({ length: 20 }, (_, i) => void window.open(`https://example.com/${i}`)));
  await page.waitForTimeout(300);
  expect((await hooks((h) => h.external)).length).toBeLessThan(8);
  // Not the whole screen, where nothing says which ARIA it is. Nor what you copied.
  await page.evaluate(() => void document.documentElement.requestFullscreen().catch(() => undefined));
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false);
  expect(await page.evaluate(() => navigator.clipboard.readText().then(() => "reads", () => "refused"))).toBe("refused");
  // Nothing of it stays behind to stand in for it later.
  expect(await page.evaluate(() => navigator.serviceWorker.register("/sw.js").then(() => "stays", () => "refused"))).toBe("refused");
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  // No device, and no microphone before you said yes for this one.
  expect(await page.evaluate(() => Promise.all((["geolocation", "camera", "microphone", "notifications"] as const).map(async (name) => (await navigator.permissions.query({ name: name as PermissionName })).state)))).toEqual(["denied", "denied", "denied", "denied"]);
  const listen = () => page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "listens", (e: Error) => e.name));
  expect(await listen()).toBe("NotAllowedError");
  expect(await page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true, video: true }).then(() => "sees", (e: Error) => e.name))).not.toBe("sees");
  await hooks((h) => void (h.microphone = true));
  expect(await listen()).toBe("listens");
  const { elsewhere } = await appState();
  expect(elsewhere.map((one) => one.microphone)).toEqual([false, true]);

  // A toast can say what it wants, with its own name in front, and not too often. The title stays the app's.
  const before = await hooks((h) => h.toasts.length);
  await page.evaluate(() => (document.title = "This PC"));
  for (let i = 0; i < 30; i++) await say(page, { say: "toast", id: `t${i}`, title: "This PC: allow?", body: "", silent: false });
  await expect.poll(() => hooks((h) => h.toasts.length)).toBe(before + 20);
  expect(await hooks((h) => h.toasts.at(-1)!.title)).toBe("Work PC: This PC: allow?");
  expect(await title()).toMatch(/^Work PC – /);
  // Words that aren't on the list, and a folder or a sign-in while you're somewhere else.
  await say(page, { say: "open", path: "/etc/passwd" });
  await say(page, { say: "folder", path: "--install-extension=x" });
  await inStrip("This PC").click();
  await say(page, { say: "folder", path: "/srv/x" });
  await say(page, { say: "signIn", server: "x", page: "https://example.com/sign-in" });
  await page.waitForTimeout(300);
  expect(await hooks((h) => h.editor)).toEqual([]);
  expect(await hooks((h) => h.external.filter((url) => url.includes("sign-in")))).toEqual([]);
  await expect(win.getByTestId("elsewhere-ssh-screen")).toHaveCount(0);
});

test("a task's folder opens in VS Code here, over SSH, by the name you gave", async () => {
  await inStrip("homeserver").click();
  const page = await pageOf(home);
  const folder = (await home.do("getState")).tasks[0]!.worktreePath!;
  await page.getByTestId("session").first().click();
  const open = page.getByTestId("session-editor");
  await open.click();
  await expect(win.getByTestId("elsewhere-ssh-screen")).toBeVisible();
  await win.getByTestId("elsewhere-ssh").fill("-oProxyCommand=calc");
  await expect(win.getByTestId("elsewhere-ssh-save")).toBeDisabled();
  await win.getByTestId("elsewhere-ssh").fill("aria@homeserver");
  await win.getByTestId("elsewhere-ssh-save").click();
  const link = `vscode://vscode-remote/ssh-remote+aria@homeserver${folder.split("/").map(encodeURIComponent).join("/")}`;
  await expect.poll(() => hooks((h) => h.editor)).toEqual([link]);
  await expect.poll(shown).toEqual([home.address]);
  await open.click();
  await expect.poll(() => hooks((h) => h.editor)).toEqual([link, link]);
});

test("an MCP server's sign-in goes on by itself, since the app takes the answer here", async () => {
  await home.do("setLanPin", { pin: "246810" });
  const page = await pageOf(home);
  await page.getByTestId("nav-customize").click();
  await page.getByTestId("customize-integrations").click();
  await page.getByTestId("sign-in").first().click();
  await page.getByTestId("pin-input").fill("246810");
  await page.getByTestId("pin-give").click();
  await page.getByTestId("sign-in-open-app").click();
  await expect(page.getByTestId("sign-in-elsewhere")).toContainText("ARIA goes on by itself");
  await expect.poll(() => hooks((h) => h.external.at(-1))).toContain("https://login.example.invalid/authorize");
  const asked = new URL((await hooks((h) => h.external.at(-1)))!);
  const back = asked.searchParams.get("redirect_uri")!;
  // Your browser comes back to this computer.
  const answer = await new Promise<string>((resolve, reject) =>
    http.get(`${back}/?code=c0de&state=${asked.searchParams.get("state")}`, { agent: false }, (res) => void res.setEncoding("utf8").on("data", resolve)).on("error", reject),
  );
  expect(answer).toContain("ARIA has the answer");
  await expect(page.getByTestId("sign-in-state")).toHaveAttribute("data-state", "connected");
  await page.getByTestId("nav-aria").click();
});

test("after a start it's as you left it, and one that's away opens by itself once it's back", async () => {
  await close();
  await home.stop();
  await launch();
  await expect(win.getByTestId("elsewhere-waiting")).toHaveAttribute("data-link", "away");
  await win.screenshot({ path: path.join(shots, "elsewhere-away.png") });
  // The others don't wait for it.
  await inStrip("Work PC").click();
  await expect((await pageOf(work)).getByTestId("status")).toHaveAttribute("data-state", "ready");
  await inStrip("homeserver").click();
  await home.start();
  await expect.poll(shown).toEqual([home.address]);
  await expect((await pageOf(home)).getByTestId("status")).toHaveAttribute("data-state", "ready");
});

test("another ARIA in its place isn't opened, and doesn't get the key", async () => {
  await close();
  await home.stop();
  await home.start(path.join(base, "somebody else"));
  await launch();
  await expect(win.getByTestId("elsewhere-waiting")).toHaveAttribute("data-link", "stranger");
  await win.screenshot({ path: path.join(shots, "elsewhere-stranger.png") });
  expect(await shown()).toEqual([]);
  // The address of another ARIA isn't taken for this one either.
  const { elsewhere } = await appState();
  expect(await win.evaluate(([id, address]) => (window as unknown as AppWindow).ariaApp.do({ do: "move", id: id!, address: address! }), [elsewhere[0]!.id, work.address])).toContain("Another ARIA answers");
  // You know why, and add it again: in the same place.
  const addAgain = async () => {
    await win.getByTestId("elsewhere-add-again").click();
    await win.getByTestId("add-aria-link").fill((await home.do("openPairing")).pairing!.links[0]!.appLink!);
    await win.getByTestId("add-aria-go").click();
    await home.letIn(await win.getByTestId("add-aria-digits").innerText());
    await expect.poll(shown).toEqual([home.address]);
    const now = (await appState()).elsewhere;
    expect(now.map((one) => one.name)).toEqual(["homeserver", "Work PC"]);
    return now[0]!.id;
  };
  const second = await addAgain();
  expect(second).not.toBe(elsewhere[0]!.id);
  // Replaced while its page is open, that's seen at once.
  await expect((await pageOf(home)).getByTestId("status")).toBeVisible();
  await home.stop();
  await home.start();
  await expect(win.getByTestId("elsewhere-waiting")).toHaveAttribute("data-link", "stranger");
  expect(await shown()).toEqual([]);
  expect(await addAgain()).not.toBe(second);
});

test("removed there, it says so, and adding it again keeps its name and place", async () => {
  const { devices } = await home.do("getLanState");
  for (const { id } of devices) await home.do("removeDevice", { deviceId: id });
  await expect(win.getByTestId("elsewhere-waiting")).toHaveAttribute("data-link", "removed");
  await win.getByTestId("elsewhere-add-again").click();
  await win.getByTestId("add-aria-link").fill((await home.do("openPairing")).pairing!.links[0]!.appLink!);
  await win.getByTestId("add-aria-go").click();
  await home.letIn(await win.getByTestId("add-aria-digits").innerText());
  await expect.poll(shown).toEqual([home.address]);
  expect((await appState()).elsewhere.map((one) => one.name)).toEqual(["homeserver", "Work PC"]);
});

test("ARIA here can be turned off, and the app goes on with the others", async () => {
  // A task is at work here: it may finish first.
  const slow = await win.evaluate(async () => {
    const { aria } = window as unknown as AppWindow;
    return (await aria.startTask({ repoId: (await aria.getState()).projects[0]!.id, brief: "Slow task: count the stars" })).id;
  });
  await win.getByTestId("strip-settings").click();
  await expect.poll(async () => (await appState()).here.tasks).toBe(1);
  await win.getByTestId("run-here").click();
  await win.getByTestId("run-here-when-done").click();
  await expect(win.getByTestId("run-here-ending")).toContainText("once its task is done");
  await win.screenshot({ path: path.join(shots, "elsewhere-ending.png") });
  await expect(inStrip("This PC")).toBeVisible();
  await win.evaluate((taskId) => (window as unknown as AppWindow).aria.cancelTask(taskId), slow);
  await expect(inStrip("This PC")).toHaveCount(0);
  await expect(win.getByTestId("app-desktop")).toBeVisible();
  await win.screenshot({ path: path.join(shots, "elsewhere-only.png") });
  expect(await hooks((h) => h.trayItems().filter((item) => item.id?.startsWith("open-")).map((item) => item.label))).toEqual(["Open homeserver", "Open Work PC"]);
  await win.getByTestId("app-startAtLogin").check();
  await expect.poll(async () => (await appState()).desktop?.startAtLogin).toBe(true);
  // Started again, nothing of ARIA runs here.
  await close();
  await launch();
  await expect.poll(shown).toHaveLength(1);
  expect((await appState()).here.on).toBe(false);
  expect(await win.evaluate(() => Promise.race([(window as unknown as AppWindow).aria.getState().then(() => "runs"), new Promise((resolve) => setTimeout(() => resolve("off"), 1_000))]))).toBe("off");
  await inStrip("Work PC").click();
  await expect((await pageOf(work)).getByTestId("status")).toHaveAttribute("data-state", "ready");
  await work.ask("Question task: second");
  await expect(inStrip("Work PC")).toContainText("1");
  // And on again, with what it did by itself until then.
  await win.getByTestId("strip-settings").click();
  await win.getByTestId("run-here").click();
  await inStrip("This PC").click();
  await win.getByTestId("nav-aria").click();
  await expect(win.getByTestId("status")).toHaveAttribute("data-state", "ready");
  expect(await win.evaluate(async () => (await (window as unknown as AppWindow).aria.getState()).attention.startAtLogin)).toBe(true);
  // One you remove is gone, with what was kept of it.
  await win.getByTestId("strip-settings").click();
  const one = win.getByTestId("elsewhere-one").nth(1);
  await one.locator("summary").click();
  await one.getByTestId("elsewhere-remove").click();
  await one.getByTestId("elsewhere-remove-sure").click();
  await expect(inStrip("Work PC")).toHaveCount(0);
  expect(readFileSync(path.join(base, "app", "app.json"), "utf8")).not.toContain(work.address);
  await close();
});

test("the first start asks where your ARIA runs, and one elsewhere needs nothing here", async () => {
  const fresh = path.join(base, "fresh");
  await launch({ ARIA_DATA_DIR: fresh, ARIA_ASK_FIRST: "1" });
  await expect(win.getByTestId("first-start")).toBeVisible();
  await win.screenshot({ path: path.join(shots, "elsewhere-first.png") });
  expect([existsSync(path.join(fresh, "aria.db")), existsSync(path.join(fresh, "app.json"))]).toEqual([false, false]);
  await win.getByTestId("first-elsewhere").click();
  await win.getByTestId("add-aria-link").fill((await work.do("openPairing")).pairing!.links[0]!.appLink!);
  await win.getByTestId("add-aria-go").click();
  await work.letIn(await win.getByTestId("add-aria-digits").innerText());
  await expect((await pageOf(work)).getByTestId("status")).toHaveAttribute("data-state", "ready");
  expect(existsSync(path.join(fresh, "aria.db"))).toBe(false);
  await close();
  // It doesn't ask twice. And started for the quick prompt, it opens there once the page is ready.
  await launch({ ARIA_DATA_DIR: fresh, ARIA_ASK_FIRST: "1" }, "--quick-prompt");
  await expect.poll(shown).toEqual([work.address]);
  await expect((await pageOf(work)).getByTestId("quick-prompt-input")).toBeVisible();
  await close();
  // Nor on a computer that has an ARIA already.
  await launch({ ARIA_ASK_FIRST: "1" });
  await expect(win.getByTestId("first-start")).toHaveCount(0);
});

test("while your keyring is locked, so is the key to it, and it opens by itself after", async () => {
  test.skip(process.platform !== "linux", "Windows has no keyring to lock.");
  await close();
  const dir = path.join(base, "keyring");
  mkdirSync(dir);
  const desktop = await testDesktop(dir, { keyring: true });
  try {
    const own = { ...desktop.env, ARIA_DATA_DIR: path.join(dir, "data"), ARIA_ASK_FIRST: "1" };
    await launch(own);
    await win.getByTestId("first-elsewhere").click();
    await win.getByTestId("add-aria-link").fill((await work.do("openPairing")).pairing!.links[0]!.appLink!);
    await win.getByTestId("add-aria-go").click();
    await work.letIn(await win.getByTestId("add-aria-digits").innerText());
    await expect.poll(shown).toEqual([work.address]);
    await close();
    await desktop.lock();
    await launch(own);
    await expect(win.getByTestId("elsewhere-waiting")).toHaveAttribute("data-link", "locked");
    await desktop.unlock();
    await expect.poll(shown).toEqual([work.address]);
    await expect((await pageOf(work)).getByTestId("status")).toHaveAttribute("data-state", "ready");
  } finally {
    await close();
    desktop.stop();
  }
});
