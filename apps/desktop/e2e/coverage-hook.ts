/**
 * With ARIA_COVERAGE set (`npm run coverage:ui`): keeps what the built pages ran. It asks every page of every app and browser the specs
 * start for its counts (tools/coverage/instrument.mjs), twice a second and once more before anything closes. The specs themselves know
 * nothing of it.
 *
 * It asks, and gives the pages nothing to call: a function Playwright adds never reaches an Electron window that has already loaded.
 */
import { _electron, chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const raw = path.resolve(import.meta.dirname, "..", "..", "..", "coverage", "raw");
/** Pages that haven't answered yet: one that's busy asking you something isn't asked again and again. */
const asking = new WeakMap<Page, Promise<void>>();

function ask(page: Page): Promise<void> {
  let waiting = asking.get(page);
  if (waiting) return waiting;
  waiting = page
    .evaluate(() => (globalThis as { __ariaCoverageTake?: () => [string, string] | null }).__ariaCoverageTake?.() ?? null)
    .then((got) => {
      if (!got) return;
      mkdirSync(raw, { recursive: true });
      // A page's later counts hold its earlier ones, so they take their place.
      writeFileSync(path.join(raw, `ui-page-${got[0]}.json`), got[1]);
    })
    .catch(() => {
      // Closed or on its way elsewhere: what it said before is kept.
    })
    .finally(() => asking.delete(page));
  asking.set(page, waiting);
  return waiting;
}

/** For what ran since the last time. A page that hangs mustn't hang the spec with it. */
async function askAll(context: BrowserContext): Promise<void> {
  await Promise.race([Promise.all(context.pages().map(ask)), new Promise((resolve) => setTimeout(resolve, 2000).unref())]);
}

function watch(context: BrowserContext): BrowserContext {
  const timer = setInterval(() => context.pages().forEach((page) => void ask(page)), 500);
  timer.unref();
  context.on("close", () => clearInterval(timer));
  const close = context.close.bind(context);
  context.close = async (options) => {
    await askAll(context);
    await close(options);
  };
  return context;
}

function watchBrowser(browser: Browser): Browser {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => watch(await newContext(options));
  browser.newPage = async (options) => (await browser.newContext(options)).newPage();
  const close = browser.close.bind(browser);
  browser.close = async (options) => {
    await Promise.all(browser.contexts().map(askAll));
    await close(options);
  };
  return browser;
}

export function keepCoverage(): void {
  const startApp = _electron.launch.bind(_electron);
  _electron.launch = async (options) => {
    const app = await startApp(options);
    watch(app.context());
    const close = app.close.bind(app);
    app.close = async () => {
      await askAll(app.context());
      await close();
    };
    return app;
  };
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (options) => watchBrowser(await launch(options));
  const persistent = chromium.launchPersistentContext.bind(chromium);
  chromium.launchPersistentContext = async (dir, options) => watch(await persistent(dir, options));
}
