/**
 * Your settings to another ARIA (docs/settings-transfer-plan.md, D128), in the window: two ARIAs in folders of their own, one after the other,
 * against the scripted runtime. Covers: Getting Started's way to it, Export… with the keys locked, a wrong and the right passphrase, Add, "Check these" keeping the button
 * grey, Overwrite naming what goes, the result, a variable entered with Edit, Undo, and all of it on a phone, with the PIN.
 * Run after `npm run build`:  npx playwright test ui-settings-transfer   (from apps/desktop)
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AriaApi, DataState, IntegrationServer } from "@aria/protocol";
import { chromium, _electron as electron, expect, test, type Browser, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_TEST_ENV } from "./git-env.ts";
import { phoneProblems } from "./phone-checks.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
const PASSPHRASE = "a horse with no name";
const PIN = "246810";
/** Made up, and a shape ARIA's own checks know as a key. */
const TOKEN = "sk-test-0000000000000000000000000000";
let base = "";
let app: ElectronApplication | undefined;
let page: Page;

test.describe.configure({ mode: "serial" });

const settingsFile = (file: string | undefined) =>
  app!.evaluate((_electron, picked) => {
    const hooks = (globalThis as unknown as { __ariaE2E: { settingsFile?: string } }).__ariaE2E;
    if (picked === undefined) delete hooks.settingsFile;
    else hooks.settingsFile = picked;
  }, file);
type Window = { aria: AriaApi };
/** The ones in ARIA's own setup: the scripted runtime has more. */
const servers = (): Promise<IntegrationServer[]> => page.evaluate(() => (window as unknown as Window).aria.getState().then((state) => state.integrations.servers.filter((s) => s.configuredInAria)));
const notes = (): Promise<string[]> => page.evaluate(() => (window as unknown as Window).aria.getState().then((state) => state.memory.memories.map((m) => m.text)));
const data = (): Promise<DataState> => page.evaluate(() => (window as unknown as Window).aria.getDataState());

async function launch(name: string): Promise<void> {
  await app?.close();
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  mkdirSync(path.join(base, name, "GitHub"), { recursive: true });
  const env = { ...inherited, ...GIT_TEST_ENV, ARIA_FAKE_RUNTIME: "ui-cards", ARIA_E2E_HOOKS: "1", ARIA_DATA_DIR: path.join(base, name, "data"), ARIA_PROJECT_ROOTS: path.join(base, name, "GitHub"), ARIA_WORKTREE_ROOT: path.join(base, name, "wt") };
  app = await electron.launch({ args: [appDir], env, timeout: 60_000 });
  page = await app.firstWindow();
  await page.getByTestId("nav-aria").click();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await page.getByTestId("nav-customize").click();
  await page.getByTestId("customize-data").click();
  await expect(page.getByTestId("move-settings")).toBeVisible();
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-transfer-"));
});

test.afterAll(async () => {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test("Export: what goes in the file, and the keys only with a passphrase", async () => {
  await launch("one");
  await page.evaluate(async (token) => {
    const { aria } = window as unknown as Window;
    await aria.saveMcpServer({ name: "docs", transport: "stdio", command: "node", args: ["docs.js"], env: { API_TOKEN: token, LOG_LEVEL: "info" } });
    await aria.saveMcpServer({ name: "wiki", transport: "http", url: "https://wiki.example.com/mcp", bearerToken: token });
    await aria.saveMemory({ scope: "global", text: "Write tests first." });
    const { policy } = await aria.getState();
    await aria.savePolicyRules({ rules: [...policy.rules, { match: "npm run deploy:staging", effect: "auto", exact: true }] });
    await aria.setAttention({ focusMode: true });
  }, TOKEN);

  // The search finds it by what you'd call it.
  await page.getByTestId("settings-search").fill("backup");
  await page.getByTestId("settings-result").first().click();
  await expect(page.locator('[data-setting-section="move-settings"]')).toHaveAttribute("data-highlighted", "true");

  // Without the keys: the file names them, and has none.
  const plain = path.join(base, "plain.json");
  await settingsFile(plain);
  await page.getByTestId("export-settings").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog.getByTestId("export-keys")).toContainText("(2)");
  await expect(dialog).toContainText("2 MCP servers");
  await page.screenshot({ path: path.join(shots, "ui-transfer-export.png") });
  await dialog.getByTestId("export-save").click();
  await expect(dialog.getByTestId("export-done")).toContainText(plain);
  expect(readFileSync(plain, "utf8")).not.toContain(TOKEN);
  expect(JSON.parse(readFileSync(plain, "utf8"))).not.toHaveProperty("keys");
  if (process.platform !== "win32") expect(statSync(plain).mode & 0o077).toBe(0);
  await dialog.getByTestId("export-close").click();

  // With them: only a passphrase that's long enough will do.
  const locked = path.join(base, "locked.json");
  await settingsFile(locked);
  await page.getByTestId("export-settings").click();
  await dialog.getByTestId("export-keys-in").check();
  await expect(dialog.getByTestId("export-save")).toBeDisabled();
  await dialog.getByTestId("export-passphrase").fill("too short");
  await expect(dialog.getByTestId("export-save")).toBeDisabled();
  await dialog.getByTestId("export-passphrase").fill(PASSPHRASE);
  await dialog.getByTestId("export-save").click();
  await expect(dialog).toContainText("It has 2 keys");
  expect(readFileSync(locked, "utf8")).not.toContain(TOKEN);
  expect(JSON.parse(readFileSync(locked, "utf8"))).toHaveProperty("keys.sealed");
  await dialog.getByTestId("export-close").click();

  // Canceled in the PC's own dialog: back to the choices, as they were.
  await settingsFile(undefined);
  await page.getByTestId("export-settings").click();
  await dialog.getByTestId("export-notes").uncheck();
  await dialog.getByTestId("export-save").click();
  await expect(dialog.getByTestId("export-save")).toBeEnabled();
  await expect(dialog.getByTestId("export-notes")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Import with Add: what it would do, a tick for what decides what runs, and what's left for you", async () => {
  await launch("two");
  const own = await page.evaluate(async () => {
    const { aria } = window as unknown as Window;
    await aria.saveMemory({ scope: "global", text: "Only on this computer." });
    return (await aria.getState()).memory.memories.length;
  });
  expect(own).toBe(1);

  // Someone new to this computer finds it in the chat, on the first start.
  await page.getByTestId("nav-aria").click();
  await expect(page.getByTestId("welcome-banner")).toContainText("Coming from another computer?");
  await page.screenshot({ path: path.join(shots, "ui-transfer-welcome.png") });
  await page.getByTestId("welcome-import-settings").click();
  await expect(page.locator('[data-setting-section="move-settings"]')).toHaveAttribute("data-highlighted", "true");
  await page.getByTestId("sidebar-open-setup").click();
  await page.getByTestId("setup-import-settings").click();
  await expect(page.getByTestId("onboarding-modal")).toHaveCount(0);
  await expect(page.getByTestId("move-settings")).toBeInViewport();

  // Not a settings file: it says so, and no dialog opens.
  const junk = path.join(base, "junk.json");
  writeFileSync(junk, "{}");
  await settingsFile(junk);
  await page.getByTestId("import-settings").click();
  await expect(page.getByTestId("transfer-error")).toContainText("junk.json isn't a settings file");
  await expect(page.getByTestId("import-dialog")).toHaveCount(0);

  await settingsFile(path.join(base, "plain.json"));
  await page.getByTestId("import-settings").click();
  const dialog = page.getByTestId("import-dialog");
  await expect(dialog.getByTestId("import-origin")).toContainText("ARIA");
  await expect(page.getByTestId("transfer-error")).toHaveCount(0);
  // Closed again: nothing happened.
  await dialog.getByTestId("import-cancel").click();
  expect(await notes()).toEqual(["Only on this computer."]);
  expect(await servers()).toEqual([]);

  await page.getByTestId("import-settings").click();
  const group = (name: string) => dialog.locator(`[data-testid="import-group"][data-group="${name}"]`);
  await expect(group("integrations")).toContainText("2 MCP servers: 2 new");
  await expect(group("notes")).toContainText("1 note: 1 new");
  await expect(dialog.getByTestId("import-removes")).toHaveCount(0);
  await expect(dialog.getByTestId("import-keys")).toContainText("docs: API_TOKEN");
  const risk = (kind: string) => dialog.locator(`[data-testid="import-risk"][data-kind="${kind}"]`);
  await expect(risk("runs")).toContainText("npm run deploy:staging");
  await expect(risk("starts")).toContainText("docs: LOG_LEVEL=info node docs.js");
  await expect(risk("sends")).toContainText("https://wiki.example.com/mcp");
  await page.screenshot({ path: path.join(shots, "ui-transfer-import.png") });
  await dialog.getByTestId("import-checked").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, "ui-transfer-check.png") });

  // The tick is for what's shown: with something else there, it's to be ticked again.
  await expect(dialog.getByTestId("import-run")).toBeDisabled();
  await dialog.getByTestId("import-checked").check();
  await expect(dialog.getByTestId("import-run")).toBeEnabled();
  await dialog.getByTestId("import-permissions").uncheck();
  await expect(risk("runs")).toHaveCount(0);
  await expect(dialog.getByTestId("import-checked")).not.toBeChecked();
  await expect(dialog.getByTestId("import-run")).toBeDisabled();
  await dialog.getByTestId("import-checked").check();
  await dialog.getByTestId("import-run").click();

  await expect(dialog.getByTestId("import-done")).toBeVisible();
  await expect(dialog.getByTestId("import-for-you")).toContainText("Enter docs: API_TOKEN");
  await page.screenshot({ path: path.join(shots, "ui-transfer-done.png") });
  expect((await notes()).sort()).toEqual(["Only on this computer.", "Write tests first."]);
  expect(await page.evaluate(() => (window as unknown as Window).aria.getState().then((s) => s.policy.rules.some((r) => r.match === "npm run deploy:staging")))).toBe(false);

  // Its button goes to where you enter the key, and the server says what it needs.
  await dialog.getByTestId("import-enter-key").first().click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("customize-page-title")).toHaveText("Integrations");
  const docs = page.locator('[data-testid="integrations-server"][data-server="docs"]');
  await expect(docs.getByTestId("server-needs")).toContainText("API_TOKEN");
  await docs.getByTestId("edit-server").click();
  const form = page.getByTestId("mcp-server-form");
  const variable = form.locator('[data-testid="mcp-form-value"][data-name="API_TOKEN"]');
  await expect(form.locator('[data-testid="mcp-form-value"][data-name="LOG_LEVEL"]')).toBeVisible();
  // The form is further up than its button: it comes into view.
  await expect(variable).toBeInViewport();
  await page.screenshot({ path: path.join(shots, "ui-transfer-variables.png") });
  await variable.getByLabel("Value of API_TOKEN").fill(TOKEN);
  await form.getByTestId("mcp-form-save").click();
  await expect(form).toHaveCount(0);
  await expect(docs.getByTestId("server-needs")).toHaveCount(0);
  expect((await servers()).find((s) => s.name === "docs")).toMatchObject({ envKeys: ["API_TOKEN", "LOG_LEVEL"], argCount: 1 });
});

test("Import with Overwrite and the keys: a wrong passphrase, the right one, and Undo", async () => {
  await page.getByTestId("customize-data").click();
  await page.evaluate(() => (window as unknown as Window).aria.removeMcpServer({ server: "wiki" }));
  await settingsFile(path.join(base, "locked.json"));
  await page.getByTestId("import-settings").click();
  const dialog = page.getByTestId("import-dialog");
  await dialog.getByTestId("import-overwrite").check();
  await expect(dialog.locator('[data-testid="import-group"][data-group="notes"]').getByTestId("import-removes")).toContainText("“Only on this computer.”");
  await expect(dialog.getByTestId("import-run")).toHaveText("Overwrite");

  await dialog.getByTestId("import-passphrase").fill("not the passphrase");
  await dialog.getByTestId("import-open-keys").click();
  await expect(dialog.getByTestId("import-wrong")).toBeVisible();
  await dialog.getByTestId("import-passphrase").fill(PASSPHRASE);
  await dialog.getByTestId("import-passphrase").press("Enter");
  await expect(dialog.getByTestId("import-keys-open")).toContainText("wiki: token");
  // Opening them kept what was chosen.
  await expect(dialog.getByTestId("import-overwrite")).toBeChecked();
  await page.screenshot({ path: path.join(shots, "ui-transfer-overwrite.png") });

  // A note is added meanwhile: Overwrite doesn't remove what you didn't see.
  await page.evaluate(() => (window as unknown as Window).aria.saveMemory({ scope: "global", text: "Added meanwhile." }));
  await dialog.getByTestId("import-checked").check();
  await dialog.getByTestId("import-run").click();
  await expect(dialog.getByTestId("import-changed")).toBeVisible();
  await expect(dialog.getByTestId("import-removes").first()).toBeVisible();
  await expect(dialog).toContainText("“Added meanwhile.”");
  expect(await notes()).toContain("Added meanwhile.");
  if (await dialog.getByTestId("import-run").isDisabled()) await dialog.getByTestId("import-checked").check();
  await dialog.getByTestId("import-run").click();
  await expect(dialog.getByTestId("import-done")).toBeVisible();
  await dialog.getByTestId("import-close").click();
  expect(await notes()).toEqual(["Write tests first."]);
  expect((await servers()).find((s) => s.name === "wiki")).toMatchObject({ hasAuthToken: true });

  // Undo asks once more; Keep it does nothing.
  const undo = page.getByTestId("undo-import");
  await expect(undo).toContainText("(overwritten)");
  await undo.getByTestId("undo-import-ask").click();
  await undo.getByTestId("undo-import-no").click();
  expect(await notes()).toEqual(["Write tests first."]);
  await undo.getByTestId("undo-import-ask").click();
  await page.screenshot({ path: path.join(shots, "ui-transfer-undo.png") });
  await undo.getByTestId("undo-import-yes").click();
  await expect(undo).toHaveCount(0);
  expect((await data()).undoImport).toBeUndefined();
  expect((await notes()).sort()).toEqual(["Added meanwhile.", "Only on this computer.", "Write tests first."]);
  expect((await servers()).map((s) => s.name)).toEqual(["docs"]);
});

test("On a phone: the file comes from the phone and goes to it, with the PIN", async () => {
  let browser: Browser | undefined;
  try {
    await page.getByTestId("customize-general").click();
    const devices = page.getByTestId("devices-section");
    await devices.getByTestId("lan-enabled").check();
    await devices.getByTestId("lan-pin-edit").click();
    await devices.getByTestId("lan-pin-input").fill(PIN);
    await devices.getByTestId("lan-pin-save").click();
    await devices.getByTestId("lan-add").click();
    const add = page.getByTestId("add-device");
    const link = (await add.getByTestId("lan-qr").getAttribute("data-link"))!;
    const own = process.env.ARIA_E2E_BROWSER;
    browser = await chromium.launch(own ? { executablePath: own } : process.platform === "win32" ? { channel: "msedge" } : {});
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
    const phone = await context.newPage();
    await phone.goto(link);
    await phone.getByTestId("pair-add").tap();
    await add.getByTestId("add-device-allow").click();
    await add.getByTestId("add-device-close").click();
    // Its browser doesn't trust the PC here: that step is for later, and back closes it.
    await expect(phone.getByTestId("recognize")).toBeVisible({ timeout: 15_000 });
    await phone.goBack();
    const usable = (what: string) => expect.poll(() => phone.evaluate(phoneProblems), { message: what, timeout: 5_000 }).toEqual([]);
    await phone.getByTestId("phone-tab-more").tap();
    await phone.getByTestId("phone-more-customize").tap();
    await phone.getByTestId("customize-data").tap();
    await usable("the Data page");

    await phone.getByTestId("export-settings").tap();
    const exporting = phone.getByTestId("export-dialog");
    await exporting.getByTestId("export-keys-in").check();
    await exporting.getByTestId("export-passphrase").fill(PASSPHRASE);
    await usable("the export");
    await phone.screenshot({ path: path.join(shots, "ui-transfer-phone-export.png") });
    const download = phone.waitForEvent("download");
    await exporting.getByTestId("export-save").tap();
    const pin = phone.getByTestId("pin-screen");
    await pin.getByTestId("pin-input").fill(PIN);
    await pin.getByTestId("pin-give").tap();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^aria-settings-\d{4}-\d\d-\d\d\.json$/);
    const saved = path.join(base, "from-phone.json");
    await file.saveAs(saved);
    expect(JSON.parse(readFileSync(saved, "utf8"))).toHaveProperty("keys.sealed");
    await usable("after the export");
    await exporting.getByTestId("export-close").tap();

    const chooser = phone.waitForEvent("filechooser");
    await phone.getByTestId("import-settings").tap();
    await (await chooser).setFiles(path.join(base, "plain.json"));
    const importing = phone.getByTestId("import-dialog");
    await expect(importing.getByTestId("import-risks")).toBeVisible();
    await usable("the import");
    await phone.screenshot({ path: path.join(shots, "ui-transfer-phone-import.png") });
    await importing.getByTestId("import-checked").check();
    await importing.getByTestId("import-run").tap();
    await expect(importing.getByTestId("import-done")).toBeVisible();
    await usable("after the import");
    await importing.getByTestId("import-close").tap();
    // At the PC too: it's one ARIA.
    await expect.poll(async () => (await servers()).map((s) => s.name).sort()).toEqual(["docs", "wiki"]);
    await expect(phone.getByTestId("undo-import")).toBeVisible();
    await usable("Undo");
  } finally {
    await browser?.close();
  }
});
