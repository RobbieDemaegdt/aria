/**
 * ARIA on a phone's home screen, and notifications that open their card (docs/lan-access-plan.md, Phase E, D111): the real app and its
 * server, with a browser that trusts ARIA's certificate as a phone that installed it does. Covers: that Chromium would install it,
 * that it opens while the PC is gone and connects when it's back, and a real push, sent to a server of this spec's own, whose link
 * opens the question. The scripted runtime. Run after `npm run build`:  npx playwright test ui-home-screen   (from apps/desktop)
 */
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import type { AriaApi } from "@aria/protocol";
import { chromium, _electron as electron, expect, test, type BrowserContext, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_NO_FSMONITOR, GIT_TEST_ENV } from "./git-env.ts";
import { phoneProblems } from "./phone-checks.ts";
import { Wifi } from "./wifi.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let app: ElectronApplication;
let pc: Page;
let context: BrowserContext;
let phone: Page;
/** ARIA as the phone sees it, over the Wi-Fi; and ARIA's own port behind that. */
let home = "";
let ariaPort = 0;
const wifi = new Wifi();
/** What reached the push service: the header a tap opens, and the text. */
const pushes: Array<{ click: string | undefined; title: string | undefined }> = [];
const ntfy = http.createServer((req, res) => {
  pushes.push({ click: req.headers.click as string | undefined, title: req.headers.title as string | undefined });
  res.end("{}");
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const onPc = <T>(run: (api: AriaApi) => Promise<T>) => pc.evaluate(`(${run.toString()})(window.aria)`) as Promise<T>;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-home-"));
  const repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  await new Promise<void>((resolve) => ntfy.listen(0, "127.0.0.1", resolve));
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const env = { ...inherited, ...GIT_TEST_ENV, ARIA_FAKE_RUNTIME: "ui-cards", ARIA_E2E_HOOKS: "1", ARIA_DATA_DIR: path.join(base, "data"), ARIA_PROJECT_ROOTS: path.join(base, "GitHub"), ARIA_WORKTREE_ROOT: path.join(base, "wt") };
  app = await electron.launch({ args: [appDir, ...(process.platform === "linux" ? ["--password-store=basic"] : [])], env, timeout: 60_000 });
  if (process.platform === "linux") await app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true));
  pc = await app.firstWindow();
  await expect(pc.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });

  const { addresses } = await onPc((api) => api.setLanAccess({ enabled: true }));
  ariaPort = Number(new URL(addresses[0]!).port);
  await wifi.plug(ariaPort);
  home = `https://127.0.0.1:${wifi.port}/`;
  // The browser takes exactly this server's key: no warning was clicked through, so everything a trusted page may do works.
  const key = await new Promise<string>((resolve, reject) => {
    const socket = tls.connect({ host: "127.0.0.1", port: ariaPort, rejectUnauthorized: false }, () => {
      const { publicKey } = new X509Certificate(socket.getPeerCertificate(true).raw);
      resolve(createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("base64"));
      socket.destroy();
    });
    socket.on("error", reject);
  });
  const own = process.env.ARIA_E2E_BROWSER;
  context = await chromium.launchPersistentContext(path.join(base, "phone"), {
    ...(own ? { executablePath: own } : process.platform === "win32" ? { channel: "msedge" } : {}),
    args: [`--ignore-certificate-errors-spki-list=${key}`],
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36",
  });
  phone = context.pages()[0] ?? (await context.newPage());

  const { pairing } = await onPc((api) => api.openPairing());
  await phone.goto(`${home}${new URL(pairing!.links[0]!.link).hash}`);
  await phone.getByTestId("pair-add").tap();
  await expect.poll(async () => (await onPc((api) => api.getLanState())).pairing?.request?.name).toBe("Pixel 9");
  await pc.evaluate(async () => {
    const { aria } = window as unknown as { aria: AriaApi };
    await aria.decidePairing({ requestId: (await aria.getLanState()).pairing!.request!.id, allow: true });
    await aria.closePairing();
  });
  await expect(phone.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
});

test.afterAll(async () => {
  await context?.close();
  await wifi.unplug();
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  await new Promise((resolve) => ntfy.close(resolve));
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("Chromium finds nothing in the way of installing it", async () => {
  const cdp = await context.newCDPSession(phone);
  const { errors } = await cdp.send("Page.getAppManifest");
  expect(errors).toEqual([]);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  expect(installabilityErrors.map((e) => e.errorId)).toEqual([]);
  await phone.getByTestId("phone-tab-more").tap();
  await phone.getByTestId("phone-more-device").tap();
  // It trusts the PC already, so nobody asked it to install anything.
  await expect(phone.getByTestId("certificate-trusted")).toBeVisible();
  await expect(phone.getByTestId("home-screen")).toBeVisible();
  await expect.poll(() => phone.evaluate(phoneProblems), { message: "This device" }).toEqual([]);
  await phone.screenshot({ path: path.join(shots, "ui-home-screen.png") });
  await phone.goBack();
  await phone.getByTestId("phone-tab-chat").tap();
});

test("it opens while the PC doesn't answer, and goes on when it's back", async () => {
  await expect.poll(() => phone.evaluate(async () => (await (await caches.open("aria-page")).keys()).map((r) => new URL(r.url).pathname))).toContain("/");
  // Only the page: nothing that ARIA knows is kept.
  expect(await phone.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)))).flat().filter((p) => p !== "/" && !p.startsWith("/assets/")))).toEqual([]);
  await wifi.sleep();
  await phone.goto(home);
  await expect(phone.getByTestId("reconnecting")).toBeVisible({ timeout: 10_000 });
  await wifi.unplug();
  await phone.reload();
  await expect(phone.getByTestId("reconnecting")).toBeVisible({ timeout: 10_000 });
  await phone.screenshot({ path: path.join(shots, "ui-home-screen-away.png") });
  await wifi.plug(ariaPort);
  await expect(phone.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(phone.getByTestId("reconnecting")).toHaveCount(0);
});

test("a tap on a notification opens the question itself", async () => {
  const { port } = ntfy.address() as { port: number };
  await pc.getByTestId("nav-customize").click();
  await pc.getByTestId("customize-notifications").click();
  await pc.evaluate((url) => (window as unknown as { aria: AriaApi }).aria.setAttention({ phonePushProvider: "ntfy", ntfyServerUrl: url, ntfyTopic: "aria-spec" }), `http://127.0.0.1:${port}`);
  await pc.getByTestId("phone-push-test").click();
  await expect.poll(() => pushes).toEqual([{ click: undefined, title: "ARIA phone push test" }]);
  await pc.getByTestId("phone-push-links").check();
  await expect(pc.getByText("A tap on a notification opens its card.")).toBeVisible();
  await expect(pc.getByTestId("phone-push-links-missing")).toHaveCount(0);
  await pc.getByTestId("phone-push-test").click();
  await expect.poll(() => pushes[1]?.click).toBe(`https://127.0.0.1:${ariaPort}/`);

  // You leave: the phone's screen goes off, and the PC's window isn't in front.
  await phone.goto("about:blank");
  await app.evaluate(() => {
    const { __ariaE2E: hooks } = globalThis as unknown as { __ariaE2E: { window: unknown; presence: { recompute(): void } } };
    hooks.window = { exists: true, visible: true, minimized: false, focused: false };
    hooks.presence.recompute();
  });
  await onPc(async (api) => {
    const { projects } = await api.getState();
    await api.startTask({ repoId: projects.find((p) => p.name === "Demo App")!.id, title: "Theme toggle", brief: "Question task: add a theme toggle" });
  });
  await expect.poll(() => pushes.length, { timeout: 20_000 }).toBe(3);
  const { click, title } = pushes[2]!;
  expect(title).toContain("Q-1");
  // More in the chat after it, so that the question isn't simply the last thing there.
  for (let i = 0; i < 6; i++) await onPc((api) => api.sendMessage("/status"));

  await phone.goto(click!.replace(`:${ariaPort}/`, `:${wifi.port}/`));
  const card = phone.getByTestId("card-question");
  await expect(card).toBeInViewport({ timeout: 15_000 });
  await expect(phone).toHaveURL(home);
  await phone.screenshot({ path: path.join(shots, "ui-home-screen-card.png") });

  // The same with ARIA open already, on another screen: the card comes up, and back stays in ARIA.
  await phone.getByTestId("phone-tab-more").tap();
  await phone.getByTestId("phone-more-automations").tap();
  await phone.evaluate((hash) => void (location.hash = hash), new URL(click!).hash);
  await expect(card).toBeInViewport();
  await expect(phone.getByTestId("phone")).toHaveAttribute("data-screen", "chat");
  await card.getByTestId("question-choice").filter({ hasText: "Header" }).tap();
  await expect(card).toHaveAttribute("data-receipt", "true");
  await phone.getByTestId("phone-tab-tasks").tap();
  await expect(phone.getByTestId("phone")).toHaveAttribute("data-screen", "tasks");
  await expect.poll(() => phone.evaluate(() => (history.state as { ariaDepth?: number } | null)?.ariaDepth)).toBe(1);
  await phone.goBack();
  await expect(phone.getByTestId("phone")).toHaveAttribute("data-screen", "chat");
});
