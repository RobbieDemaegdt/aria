/**
 * ARIA Preview's switch for ARIA's own runtime (D96), against the scripted runtime (`ARIA_FAKE_RUNTIME=ui-cards` and
 * `ARIA_E2E_HOOKS=1`; nothing is sent to Anthropic: no summary runs):
 * - In ARIA, Customize › Models & budget has no such section, and the settings search doesn't find it.
 * - In ARIA Preview (`ARIA_APP_VERSION=99.0.0-beta.1`), the section has Utility summaries, Draft a config and Timesheet
 *   drafts, all on Copilot's runtime. Turning Utility summaries on moves them to ARIA's own with no restart: the Utility
 *   model now offers ARIA's own models, and uses one. After a restart they're still there, and turning the switch off
 *   moves them back, to the model they had.
 * - The Anthropic API key it signs in with: what isn't a key is refused, a key is saved in the OS keychain (the field
 *   doesn't show it again), it's still there after a restart, and Remove key removes it.
 * - The OpenAI API key: without one, OpenAI's models are in the Utility model's list but not available; saved, they are,
 *   with no restart; still saved after a restart, and removed, they're not available again.
 * - Local models from Ollama, against a stand-in for Ollama on this PC (`OLLAMA_HOST`): off, ARIA doesn't connect to it;
 *   on, its models are in the Utility model's list with no restart, still there after a restart, and gone when it's off.
 * - The AI-credit rate it counts at: none from the scripted runtime's prices, a number set here (what isn't one is
 *   refused), still there after a restart, and emptied back to none.
 * Run after `npm run build`:  npx playwright test ui-native-runtime   (from apps/desktop)
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { GIT_TEST_ENV } from "./git-env.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const shots = path.join(appDir, "e2e", ".artifacts");
let base = "";
let env: Record<string, string> = {};
let app: ElectronApplication | undefined;
/** A stand-in for Ollama on this PC: two models, one that calls tools and one that doesn't; what ARIA asked it. */
let ollama: http.Server | undefined;
let ollamaHost = "";
const ollamaAsked: string[] = [];

async function launch(name: string, extra: Record<string, string> = {}): Promise<Page> {
  app = await electron.launch({ args: [appDir, ...(process.platform === "linux" ? ["--password-store=basic"] : [])], env: { ...env, ARIA_DATA_DIR: path.join(base, name), ...extra }, timeout: 60_000 });
  // A Linux machine without a keychain: ARIA would refuse to keep a key there, and rightly so.
  if (process.platform === "linux") await app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true));
  const page = await app.firstWindow();
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  return page;
}

async function close(): Promise<void> {
  await app?.close().catch(() => {
    // Teardown: the app may be gone already, and the test has its result.
  });
  app = undefined;
}

test.beforeAll(async () => {
  ollama = http.createServer((req, res) => {
    ollamaAsked.push(req.url ?? "");
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => {
      const model = raw ? ((JSON.parse(raw) as { model?: string }).model ?? "") : "";
      const body =
        req.url === "/api/tags"
          ? { models: [{ name: "qwen3:8b" }, { name: "gemma3:4b" }] }
          : req.url === "/api/show"
            ? { capabilities: model === "qwen3:8b" ? ["completion", "tools"] : ["completion", "vision"], model_info: { "general.context_length": 32_768 } }
            : { error: "not here" };
      res.writeHead("error" in body ? 404 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => ollama!.listen(0, "127.0.0.1", resolve));
  ollamaHost = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`;
  mkdirSync(shots, { recursive: true });
  base = mkdtempSync(path.join(os.tmpdir(), "aria-e2e-native-runtime-"));
  mkdirSync(path.join(base, "GitHub"), { recursive: true });
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  // A development switch of the test's own shell would win over the setting: the test runs without it. And ARIA's own
  // runtime never reaches Anthropic or OpenAI here (a morning brief may start while the summaries run on it): no key of
  // yours, and an address on this PC that nothing answers on.
  for (const name of Object.keys(inherited)) if (/^(ARIA_NATIVE_RUNTIME|ANTHROPIC_|OPENAI_|OLLAMA_)/i.test(name)) delete inherited[name];
  env = {
    ...inherited,
    ...GIT_TEST_ENV,
    ANTHROPIC_API_KEY: "e2e-not-a-key",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
    OPENAI_BASE_URL: "http://127.0.0.1:9/v1",
    OLLAMA_HOST: ollamaHost,
    ARIA_FAKE_RUNTIME: "ui-cards",
    ARIA_E2E_HOOKS: "1",
    ARIA_PROJECT_ROOTS: path.join(base, "GitHub"),
    ARIA_WORKTREE_ROOT: path.join(base, "wt"),
  };
});

test.afterAll(async () => {
  await close();
  ollama?.closeAllConnections();
  await new Promise((resolve) => (ollama ? ollama.close(resolve) : resolve(undefined)));
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

const PREVIEW = { ARIA_APP_VERSION: "99.0.0-beta.1" };
const nativeOptions = (page: Page) => page.getByTestId("utility-model-select").locator('option[value^="anthropic/"]');
const openaiOption = (page: Page) => page.getByTestId("utility-model-select").locator('option[value="openai/gpt-6-luna"]');
const localOptions = (page: Page) => page.getByTestId("utility-model-select").locator('option[value^="ollama/"]');

async function openModels(page: Page): Promise<void> {
  await page.getByTestId("nav-customize").click();
  await page.getByTestId("customize-models").click();
  await expect(page.getByTestId("customize-page-title")).toHaveText("Models & budget");
}

test("ARIA Preview's switch moves the Utility summaries to ARIA's own runtime, and ARIA has no such switch", async () => {
  // ARIA: no section, and the search doesn't find it.
  let page = await launch("stable");
  await openModels(page);
  await expect(page.getByTestId("utility-model")).toBeVisible();
  await expect(page.getByTestId("native-runtime")).toHaveCount(0);
  await expect(page.getByTestId("customize-section-native-runtime")).toHaveCount(0);
  await page.getByTestId("settings-search").fill("anthropic");
  await expect(page.getByTestId("settings-result")).toHaveCount(0);
  await close();

  // ARIA Preview: every kind starts on Copilot's runtime, ARIA's conversation too.
  page = await launch("preview", PREVIEW);
  await openModels(page);
  await page.getByTestId("customize-section-native-runtime").click();
  const runtimeSection = page.getByTestId("native-runtime");
  await expect(runtimeSection).toBeInViewport();
  await expect(runtimeSection).toContainText("ANTHROPIC_API_KEY");
  await expect(page.getByTestId("native-runtime-utility")).toHaveValue("copilot");
  await expect(page.getByTestId("native-runtime-drafter")).toHaveValue("copilot");
  await expect(page.getByTestId("native-runtime-timekeeper")).toHaveValue("copilot");
  await expect(page.getByTestId("native-runtime-conductor")).toHaveValue("copilot");
  await expect(page.getByTestId("native-runtime-kind-conductor")).toContainText("in a fresh conversation");
  await expect(page.getByTestId("native-runtime-environment")).toHaveCount(0);

  // The key it signs in with: refused when it isn't one, saved in the OS keychain when it is, and not shown again.
  await expect(page.getByTestId("anthropic-key-status")).toHaveText("none saved");
  await expect(page.getByTestId("anthropic-key-remove")).toHaveCount(0);
  await page.getByTestId("anthropic-key").fill("sk-ant e2e");
  await page.getByTestId("anthropic-key-save").click();
  await expect(runtimeSection.getByRole("alert")).toContainText("isn't an Anthropic API key");
  await expect(page.getByTestId("anthropic-key-status")).toHaveText("none saved");
  await page.getByTestId("anthropic-key").fill("sk-ant-e2e-not-a-key");
  await page.getByTestId("anthropic-key").press("Enter");
  await expect(page.getByTestId("anthropic-key-saved")).toContainText("Saved in the OS keychain.");
  await expect(page.getByTestId("anthropic-key-status")).toHaveText("saved in the OS keychain");
  await expect(page.getByTestId("anthropic-key")).toHaveValue("");
  await expect(runtimeSection.getByRole("alert")).toHaveCount(0);

  // The AI-credit rate: the scripted runtime prices none of Anthropic's models, so there's none until one is set here.
  await expect(page.getByTestId("native-credit-rate-status")).toContainText("No rate:");
  await expect(page.getByTestId("native-credit-rate")).toHaveAttribute("placeholder", "None");
  await page.getByTestId("native-credit-rate").fill("lots");
  await expect(page.getByTestId("native-credit-rate-error")).toBeVisible();
  await expect(page.getByTestId("native-credit-rate-save")).toBeDisabled();
  await page.getByTestId("native-credit-rate").fill("100");
  await page.getByTestId("native-credit-rate").press("Enter");
  await expect(page.getByTestId("native-credit-rate-saved")).toContainText("Saved.");
  await expect(page.getByTestId("native-credit-rate-status")).toContainText("It counts at 100 AI credits per US dollar, the rate set here.");
  await expect(page.getByTestId("native-credit-rate-save")).toBeDisabled();
  // The Utility model, on and saved, offers Copilot's models only.
  await page.getByTestId("utility-enabled").check();
  await page.getByTestId("utility-save").click();
  await expect(page.getByTestId("utility-saved")).toBeVisible();
  await expect(nativeOptions(page)).toHaveCount(0);
  const copilotModel = await page.getByTestId("utility-model-select").inputValue();
  expect(copilotModel).not.toBe("");

  // On: the next summary starts on ARIA's own runtime, with no restart.
  await page.getByTestId("native-runtime-utility").selectOption("native");
  await expect(page.getByTestId("native-runtime-utility")).toHaveValue("native");
  await expect(page.getByTestId("native-runtime-drafter")).toHaveValue("copilot");
  await expect(nativeOptions(page).first()).toBeAttached();
  await expect(page.getByTestId("utility-model-select")).toHaveValue(/^anthropic\//);
  // OpenAI's models are there, but not available without a key; saved, they are, with no restart.
  await expect(openaiOption(page)).toHaveJSProperty("disabled", true);
  await expect(page.getByTestId("openai-key-status")).toHaveText("none saved");
  await page.getByTestId("openai-key").fill("sk-e2e-not-a-key");
  await page.getByTestId("openai-key").press("Enter");
  await expect(page.getByTestId("openai-key-saved")).toContainText("OpenAI's models are offered now");
  await expect(page.getByTestId("openai-key-status")).toHaveText("saved in the OS keychain");
  await expect(openaiOption(page)).toHaveJSProperty("disabled", false);
  await expect(page.getByTestId("utility-model-select")).toHaveValue(/^anthropic\//);
  // Local models from Ollama: off, ARIA hasn't connected to it (in ARIA either); on, its models are offered at once.
  expect(ollamaAsked).toEqual([]);
  await expect(page.getByTestId("ollama-status")).toContainText("Off: ARIA doesn't connect to Ollama.");
  await expect(localOptions(page)).toHaveCount(0);
  await page.getByTestId("ollama-on").check();
  await expect(page.getByTestId("ollama-status")).toContainText(`2 models found at ${ollamaHost}.`);
  await expect(localOptions(page)).toHaveCount(2);
  // The one that can't call tools runs the summaries too.
  await expect(localOptions(page).and(page.locator('[value="ollama/gemma3:4b"]'))).toHaveJSProperty("disabled", false);
  await expect(page.getByTestId("utility-model-select")).toHaveValue(/^anthropic[/]/);
  expect(ollamaAsked).toContain("/api/tags");
  await runtimeSection.screenshot({ path: path.join(shots, "ui-native-runtime-1-preview.png") });

  // One toggle moves every kind, and shows when they differ.
  const all = { copilot: page.getByTestId("native-runtime-all-copilot"), native: page.getByTestId("native-runtime-all-native") };
  const kinds = ["utility", "drafter", "timekeeper", "conductor"];
  await expect(page.getByTestId("native-runtime-all-note")).toContainText("Mixed");
  await all.native.click();
  for (const kind of kinds) await expect(page.getByTestId(`native-runtime-${kind}`)).toHaveValue("native");
  await expect(all.native).toHaveAttribute("aria-pressed", "true");
  await runtimeSection.screenshot({ path: path.join(shots, "ui-native-runtime-3-all.png") });
  await all.copilot.click();
  for (const kind of kinds) await expect(page.getByTestId(`native-runtime-${kind}`)).toHaveValue("copilot");
  await expect(all.copilot).toHaveAttribute("aria-pressed", "true");
  // Back to the Utility summaries only, for the restart below.
  await page.getByTestId("native-runtime-utility").selectOption("native");
  await expect(all.copilot).toHaveAttribute("aria-pressed", "false");

  // The search finds it here.
  await page.getByTestId("settings-search").fill("anthropic");
  await expect(page.getByTestId("settings-result").first()).toContainText("ARIA's own runtime (preview)");
  await page.getByTestId("settings-search").fill("");
  // ARIA opens where you left it: back to the chat, whose status says when it's ready.
  await page.getByTestId("nav-aria").click();
  // The chat's header names the engine, and its menu switches it: to ARIA's own, and back.
  await expect(page.getByTestId("status-model")).toContainText("Copilot · ");
  await page.getByTestId("status-model").click();
  const engine = page.getByTestId("header-conductor-engine");
  await expect(engine).toHaveValue("copilot");
  await engine.selectOption("native");
  // With both keys, the cheapest suitable model is the default there, and that's OpenAI's. The header says who answers.
  await expect(page.getByTestId("status-model")).toContainText("OpenAI · ");
  await page.getByTestId("header-conductor-model").selectOption("anthropic/claude-sonnet-5-5");
  await expect(page.getByTestId("status-model")).toContainText("Claude · ");
  await expect(engine).toHaveValue("native");
  await page.getByTestId("status-model-menu").screenshot({ path: path.join(shots, "ui-native-runtime-2-header.png") });
  await engine.selectOption("copilot");
  await expect(page.getByTestId("status-model")).toContainText("Copilot · ");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");
  await close();

  // Still on after a restart; off moves the summaries back to Copilot's runtime.
  page = await launch("preview", PREVIEW);
  await openModels(page);
  await expect(page.getByTestId("native-runtime-utility")).toHaveValue("native");
  await expect(page.getByTestId("utility-model-select")).toHaveValue(/^anthropic\//);
  // The key is still saved; Remove key removes it.
  await expect(page.getByTestId("anthropic-key-status")).toHaveText("saved in the OS keychain");
  await page.getByTestId("anthropic-key-remove").click();
  await expect(page.getByTestId("anthropic-key-saved")).toContainText("Removed.");
  await expect(page.getByTestId("anthropic-key-status")).toHaveText("none saved");
  await expect(page.getByTestId("anthropic-key-remove")).toHaveCount(0);
  // So is OpenAI's: removed, its models aren't available again.
  await expect(openaiOption(page)).toHaveJSProperty("disabled", false);
  await page.getByTestId("openai-key-remove").click();
  await expect(page.getByTestId("openai-key-saved")).toContainText("Removed.");
  await expect(openaiOption(page)).toHaveJSProperty("disabled", true);
  // Local models are still on, found at start; off, they're gone.
  await expect(page.getByTestId("ollama-on")).toBeChecked();
  await expect(page.getByTestId("ollama-status")).toContainText(`2 models found at ${ollamaHost}.`);
  await expect(localOptions(page)).toHaveCount(2);
  await page.getByTestId("ollama-on").uncheck();
  await expect(page.getByTestId("ollama-status")).toContainText("Off: ARIA doesn't connect to Ollama.");
  await expect(localOptions(page)).toHaveCount(0);
  // The rate is still set; emptied, it's Copilot's prices', none here.
  await expect(page.getByTestId("native-credit-rate")).toHaveValue("100");
  await expect(page.getByTestId("native-credit-rate-status")).toContainText("the rate set here");
  await page.getByTestId("native-credit-rate").fill("");
  await page.getByTestId("native-credit-rate-save").click();
  await expect(page.getByTestId("native-credit-rate-saved")).toContainText("Cleared. Copilot's prices give no rate");
  await expect(page.getByTestId("native-credit-rate-status")).toContainText("No rate:");
  await page.getByTestId("native-runtime-utility").selectOption("copilot");
  await expect(page.getByTestId("native-runtime-utility")).toHaveValue("copilot");
  await expect(page.getByTestId("utility-model-select")).toHaveValue(copilotModel);
  await expect(nativeOptions(page)).toHaveCount(0);
});
