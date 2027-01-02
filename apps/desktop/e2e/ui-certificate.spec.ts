/**
 * ARIA's certificate on a phone (docs/lan-certificate-plan.md, D113): the real app and its server, and a browser that doesn't trust it,
 * where someone goes on past the warning as on a real phone. Covers: the page after adding the phone, the certificate as a file while
 * the PC is out of reach, the same file saved on the PC, and that the warning is gone once it's installed. Only on Linux with `certutil`
 * (libnss3-tools), which installs it for Chromium. The scripted runtime. Run after `npm run build`:  npx playwright test ui-certificate
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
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
let context: BrowserContext | undefined;
let phone: Page;
let home = "";
let ariaPort = 0;
/** What the phone saved. */
let certificate = "";
const wifi = new Wifi();

const git = (cwd: string, ...args: string[]) => execFileSync("git", [...GIT_NO_FSMONITOR, "-c", "user.name=ARIA E2E", "-c", "user.email=e2e@example.invalid", ...args], { cwd, encoding: "utf8" }).trim();
const onPc = <T>(run: (api: AriaApi) => Promise<T>) => pc.evaluate(`(${run.toString()})(window.aria)`) as Promise<T>;
const certutil = (...args: string[]) => execFileSync("certutil", ["-d", `sql:${path.join(base, "phone-home", ".pki", "nssdb")}`, ...args]);

/** The phone's browser, with what's installed on the phone. Nothing here switches the certificate's check off. */
async function openBrowser(): Promise<void> {
  const own = process.env.ARIA_E2E_BROWSER;
  context = await chromium.launchPersistentContext(path.join(base, "phone"), {
    // The complete Chromium: the small one Playwright takes for tests without a window has no page that warns.
    ...(own ? { executablePath: own } : { channel: "chromium" }),
    env: { ...process.env, HOME: path.join(base, "phone-home") } as Record<string, string>,
    acceptDownloads: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36",
  });
  phone = context.pages()[0] ?? (await context.newPage());
}

test.skip(process.platform !== "linux" || spawnSync("certutil", ["--help"]).error !== undefined, "installs a certificate for Chromium with certutil, on Linux");
test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-cert-"));
  const repo = path.join(base, "GitHub", "Demo App");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# Demo App\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "Initial commit");
  mkdirSync(path.join(base, "phone-home", ".pki", "nssdb"), { recursive: true });
  certutil("-N", "--empty-password");
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const env = { ...inherited, ...GIT_TEST_ENV, ARIA_FAKE_RUNTIME: "ui-cards", ARIA_E2E_HOOKS: "1", ARIA_DATA_DIR: path.join(base, "data"), ARIA_PROJECT_ROOTS: path.join(base, "GitHub"), ARIA_WORKTREE_ROOT: path.join(base, "wt") };
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  await app.evaluate(({ app: main }, downloads) => main.setPath("downloads", downloads), path.join(base, "Downloads"));
  pc = await app.firstWindow();
  await expect(pc.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  const { addresses } = await onPc((api) => api.setLanAccess({ enabled: true }));
  ariaPort = Number(new URL(addresses[0]!).port);
  await wifi.plug(ariaPort);
  home = `https://127.0.0.1:${wifi.port}/`;
  await openBrowser();
});

test.afterAll(async () => {
  await context?.close();
  await wifi.unplug();
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("a phone whose browser warns gets one more step, and the certificate also when the PC doesn't answer", async () => {
  const { pairing } = await onPc((api) => api.openPairing());
  await expect(phone.goto(`${home}${new URL(pairing!.links[0]!.link).hash}`)).rejects.toThrow("ERR_CERT_AUTHORITY_INVALID");
  // Chromium's own way past its warning, as Advanced and go on.
  await expect(phone.locator("#main-message")).toBeVisible();
  await phone.keyboard.type("thisisunsafe");
  await phone.getByTestId("pair-add").tap();
  await expect.poll(async () => (await onPc((api) => api.getLanState())).pairing?.request?.name).toBe("Pixel 9");
  await pc.evaluate(async () => {
    const { aria } = window as unknown as { aria: AriaApi };
    await aria.decidePairing({ requestId: (await aria.getLanState()).pairing!.request!.id, allow: true });
    await aria.closePairing();
  });
  const step = phone.getByTestId("recognize");
  await expect(step).toBeVisible({ timeout: 15_000 });
  await expect(step.getByTestId("certificate-steps")).toHaveAttribute("data-kind", "android");
  const guide = step.getByTestId("certificate-guide");
  await expect(step.getByTestId("certificate-download")).toBeVisible();
  await expect(guide).toContainText("don't open it");
  await expect.poll(() => phone.evaluate(phoneProblems), { message: "the step after adding a phone" }).toEqual([]);
  await phone.screenshot({ path: path.join(shots, "ui-certificate-step.png") });
  await expect.poll(async () => (await onPc((api) => api.getLanState())).devices[0]?.trusts).toBe(false);

  // Gone at the very moment of the tap: nothing has to connect anymore.
  await wifi.unplug();
  const saving = phone.waitForEvent("download");
  await step.getByTestId("certificate-download").tap();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe("aria-ca.crt");
  expect(await saved.failure()).toBeNull();
  certificate = readFileSync(await saved.path(), "utf8");
  expect(certificate).toMatch(/^-----BEGIN CERTIFICATE-----[\w+/=\s]+-----END CERTIFICATE-----\s*$/);
  await wifi.plug(ariaPort);

  // The guide went on by itself, and explains what Android says when the file is opened.
  await expect(guide).toHaveAttribute("data-step", "1");
  await expect(guide.getByTestId("certificate-normal")).toContainText("Can't install CA certificates");
  await expect.poll(() => phone.evaluate(phoneProblems), { message: "the guide, in Settings" }).toEqual([]);
  await phone.screenshot({ path: path.join(shots, "ui-certificate-settings.png") });
  await guide.getByTestId("certificate-next").tap();
  // The browser drops the page while you're in Settings: it's back at the same step.
  await phone.reload();
  await expect(guide).toHaveAttribute("data-step", "2", { timeout: 15_000 });
  await guide.getByTestId("certificate-back").tap();
  await expect(guide).toHaveAttribute("data-step", "1");
  await guide.getByTestId("certificate-next").tap();
  await guide.getByTestId("certificate-next").tap();
  await expect(guide.getByTestId("certificate-next")).toHaveCount(0);
  await guide.getByTestId("certificate-still-warns").tap();
  await expect(guide.getByTestId("certificate-help")).toContainText("Trusted credentials");
  await expect.poll(() => phone.evaluate(phoneProblems), { message: "the guide, with its help" }).toEqual([]);
  await phone.screenshot({ path: path.join(shots, "ui-certificate-help.png") });

  await step.getByTestId("recognize-later").tap();
  await expect(step).toHaveCount(0);
  await expect(phone.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  // Leaving that screen takes it out of the browser's history, which is a navigation too: a reload in the middle of one is cut off.
  await expect.poll(() => phone.evaluate(() => Object.values((history.state as Record<string, number> | null) ?? {})[0] ?? 0)).toBe(0);
  // Later isn't asked again, but More still says it.
  await phone.reload();
  await expect(phone.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  await phone.getByTestId("phone-tab-more").tap();
  await expect(phone.getByTestId("phone-more-device")).toContainText("doesn't recognize this PC yet");
  await expect(phone.getByTestId("recognize")).toHaveCount(0);
  await phone.getByTestId("phone-more-device").tap();
  // Where you were.
  await expect(phone.getByTestId("certificate-guide")).toHaveAttribute("data-step", "3");
  await expect.poll(() => phone.evaluate(phoneProblems), { message: "This device" }).toEqual([]);
});

test("the PC saves the same file, for a phone that can't", async () => {
  await pc.getByTestId("nav-customize").click();
  const devices = pc.getByTestId("devices-section");
  await expect(devices.getByTestId("lan-device-trusts")).toContainText("no certificate yet");
  await devices.getByTestId("lan-save-certificate").click();
  const file = path.join(base, "Downloads", "aria-ca.crt");
  await expect(devices.getByTestId("lan-certificate-saved")).toContainText(file);
  await devices.scrollIntoViewIfNeeded();
  await pc.screenshot({ path: path.join(shots, "ui-certificate-pc.png") });
  expect(readFileSync(file, "utf8")).toBe(certificate);
});

test("once it's installed the warning is gone, and both sides say so", async () => {
  await context!.close();
  context = undefined;
  certutil("-A", "-t", "C,,", "-n", "aria", "-i", path.join(base, "Downloads", "aria-ca.crt"));
  // This throws when the browser warns. On a busy machine Chromium sometimes starts without the installed certificates, whatever the page is
  // (7 of 48 tries, without ARIA), and stays without them until its next start.
  await expect(async () => {
    await context?.close();
    await openBrowser();
    await phone.goto(home);
  }).toPass({ timeout: 45_000 });
  await expect(phone.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  await expect(phone.getByTestId("recognize")).toHaveCount(0);
  await expect(pc.getByTestId("lan-device-trusts")).toContainText("certificate installed");
  await phone.getByTestId("phone-tab-more").tap();
  await expect(phone.getByTestId("phone-more-device")).not.toContainText("doesn't recognize");
  await phone.getByTestId("phone-more-device").tap();
  await expect(phone.getByTestId("certificate-trusted")).toBeVisible();
  await expect(phone.getByTestId("certificate-steps")).toHaveCount(0);
  expect(await phone.evaluate(() => localStorage.getItem("aria.certificate.step"))).toBeNull();
  await expect.poll(() => phone.evaluate(phoneProblems), { message: "This device, recognized" }).toEqual([]);
  await phone.screenshot({ path: path.join(shots, "ui-certificate-done.png") });
});
