/** D81: Customize's pages, their sections and the settings search, held to the pages as they render. */
import { UiPatchInput, type AriaApi, type CustomizePage, type DataState, type OllamaState } from "@aria/protocol";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The pages read the store through its hook; rendered on the server, the hook just reads the state as it is.
vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zustand")>();
  return {
    ...actual,
    create: (createState: any) => {
      const store = actual.createStore(createState);
      const useBoundStore = (selector: (s: any) => any = (s: any) => s) => selector(store.getState());
      Object.assign(useBoundStore, store);
      return useBoundStore;
    },
  };
});

import { DataPanel } from "../src/renderer/src/components/CustomizeData";
import { CustomizeGeneral } from "../src/renderer/src/components/CustomizeGeneral";
import { CustomizeIntegrations } from "../src/renderer/src/components/CustomizeIntegrations";
import { CustomizeMemory } from "../src/renderer/src/components/CustomizeMemory";
import { CustomizeModels } from "../src/renderer/src/components/CustomizeModels";
import { CustomizeNotifications } from "../src/renderer/src/components/CustomizeNotifications";
import { CustomizePermissions } from "../src/renderer/src/components/CustomizePermissions";
import { CustomizeProactive } from "../src/renderer/src/components/CustomizeProactive";
import { CustomizePlugins } from "../src/renderer/src/components/CustomizePlugins";
import { CUSTOMIZE_PAGES, normalizeSearch, searchSettings, sectionsIn, SETTINGS, settingDomId, whereText } from "../src/renderer/src/settingsIndex";
import { useAria } from "../src/renderer/src/store";

(globalThis as { window?: unknown }).window = { aria: {} as Partial<AriaApi> };

const data: DataState = { retention: { enabled: true, keepDays: 30 }, fileBytes: 1024, freeBytes: 0, cleaning: false, compactPending: false };
const DataPage = () => <DataPanel state={data} saving={false} cleaning={false} onRetention={() => Promise.resolve(true)} onCleanUp={() => undefined} onImported={() => undefined} />;

/** Every page with sections, as it renders (Prompts has none: it's one editor). */
const PAGES: Partial<Record<CustomizePage, ComponentType>> = {
  general: CustomizeGeneral,
  models: CustomizeModels,
  permissions: CustomizePermissions,
  notifications: CustomizeNotifications,
  proactive: CustomizeProactive,
  integrations: CustomizeIntegrations,
  plugins: CustomizePlugins,
  memory: CustomizeMemory,
  data: DataPage,
};

const top = (query: string) => searchSettings(query)[0];

describe("Customize's pages (D81)", () => {
  it("has each page once, in the protocol's list, and each section id once", () => {
    const pages = CUSTOMIZE_PAGES.map((p) => p.page);
    expect(new Set(pages).size).toBe(pages.length);
    expect([...pages].sort()).toEqual([...UiPatchInput.shape.customizePage.unwrap().options].sort());
    const ids = CUSTOMIZE_PAGES.flatMap((p) => p.sections.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("renders every section the menu lists, on its own page and no other, in ARIA and in ARIA Preview", () => {
    useAria.setState({ memory: { ...useAria.getState().memory, memories: [] } });
    const { appEdition } = useAria.getState();
    try {
      for (const edition of ["stable", "preview"] as const) {
        useAria.setState({ appEdition: edition });
        for (const info of CUSTOMIZE_PAGES) {
          const Page = PAGES[info.page];
          if (info.sections.length === 0) continue;
          if (!Page) throw new Error(`No page to render for ${info.page}`);
          const html = renderToStaticMarkup(<Page />);
          const rendered = [...html.matchAll(/data-setting-section="([^"]+)"/g)].map((m) => m[1]);
          expect(rendered, `${info.page} in ${edition}`).toEqual(sectionsIn(info, edition).map((s) => s.id));
          for (const s of sectionsIn(info, edition)) expect(html).toContain(`id="${settingDomId(s.id)}"`);
        }
      }
    } finally {
      useAria.setState({ appEdition });
    }
  });

  it("keeps the moved sections' test ids", () => {
    const general = renderToStaticMarkup(<CustomizeGeneral />);
    for (const id of ["desktop-section", "start-at-login", "start-minimized", "quick-prompt-hotkey", "voice-section", "updates-section", "update-check-now"]) expect(general).toContain(`data-testid="${id}"`);
    expect(renderToStaticMarkup(<CustomizeIntegrations />)).toContain('data-testid="github-section"');
    const plugins = renderToStaticMarkup(<CustomizePlugins />);
    for (const id of ["integrations-marketplaces", "integrations-plugins", "integrations-agents", "integrations-skills"]) expect(plugins).toContain(`data-testid="${id}"`);
    const notifications = renderToStaticMarkup(<CustomizeNotifications />);
    for (const id of ["github-section", "voice-section", "desktop-section", "updates-section"]) expect(notifications).not.toContain(`data-testid="${id}"`);
  });
});

describe("The Updates section in each app (D94)", () => {
  it("in ARIA, points at ARIA Preview, a separate app to try new features in", () => {
    const html = renderToStaticMarkup(<CustomizeGeneral />);
    expect(html).toContain("Check for ARIA updates automatically");
    expect(html).toContain("You have ARIA v0.1.0.");
    expect(html).toContain('data-testid="update-edition-stable"');
    expect(html).toContain('data-testid="update-get-preview"');
    expect(html).toContain("This ARIA stays as it is, so you can always fall back to it.");
    expect(html).not.toContain('data-testid="update-edition-preview"');
  });

  it("in ARIA Preview, says which app it is and that ARIA is there to fall back to", () => {
    const { appVersion, appEdition } = useAria.getState();
    try {
      useAria.setState({ appVersion: "0.5.0-beta.1", appEdition: "preview" });
      const html = renderToStaticMarkup(<CustomizeGeneral />);
      expect(html).toContain("Check for ARIA Preview updates automatically");
      expect(html).toContain("You have ARIA Preview v0.5.0-beta.1.");
      expect(html).toContain('data-testid="update-edition-preview"');
      expect(html).toContain("It updates only to newer previews");
      expect(html).not.toContain('data-testid="update-get-preview"');
    } finally {
      useAria.setState({ appVersion, appEdition });
    }
  });
});

describe("ARIA's own runtime in ARIA Preview (D96)", () => {
  const kinds = [
    { kind: "utility" as const, runtime: "native" as const },
    { kind: "drafter" as const, runtime: "copilot" as const, note: "It uses the Timekeeper's model, GPT, which ARIA's own runtime doesn't have." },
    { kind: "timekeeper" as const, runtime: "copilot" as const },
  ];

  it("isn't in ARIA, nor in its settings search", () => {
    expect(renderToStaticMarkup(<CustomizeModels />)).not.toContain('data-testid="native-runtime"');
    expect(searchSettings("anthropic").map((m) => m.entry.title)).not.toContain("ARIA's own runtime (preview)");
  });

  it("in ARIA Preview, has a switch for each kind, says where it runs, where the credentials and costs go, and takes a key", () => {
    const { appEdition, nativeRuntime } = useAria.getState();
    try {
      useAria.setState({
        appEdition: "preview",
        nativeRuntime: { available: true, fromEnvironment: false, anthropicKey: false, openaiKey: false, creditRate: { perUsd: 94.736842, source: "copilot", copilot: 94.736842 }, kinds },
      });
      const html = renderToStaticMarkup(<CustomizeModels />);
      expect(html).toContain('data-testid="native-runtime"');
      // Each kind's dropdown shows the engine it starts on now.
      const selected = (kind: string) => html.match(new RegExp(`data-testid="native-runtime-${kind}".*?<option value="(\\w+)" selected=""`))?.[1];
      expect(selected("utility")).toBe("native");
      expect(selected("drafter")).toBe("copilot");
      // The kinds differ, so the toggle for everything has neither engine on.
      expect(html).not.toMatch(/aria-pressed="true"[^>]*>(GitHub Copilot|ARIA)/);
      expect(html).toContain("Mixed: the ones below are on different engines.");
      expect(html).toContain("ARIA&#x27;s own runtime</option>");
      expect(html).toContain("GitHub Copilot");
      expect(html).toContain('data-testid="native-runtime-drafter-note"');
      expect(html).toContain("Timesheet drafts");
      expect(html).not.toContain('data-testid="native-runtime-timekeeper-note"');
      expect(html).toContain("ANTHROPIC_API_KEY");
      expect(html).toContain("count in AI credits");
      // The key field: none saved yet, so nothing to remove.
      expect(html).toMatch(/data-testid="anthropic-key"[^>]*type="password"|type="password"[^>]*data-testid="anthropic-key"/);
      expect(html).toContain('data-testid="anthropic-key-status">none saved<');
      expect(html).not.toContain('data-testid="anthropic-key-remove"');
      // OpenAI's key field, next to it: its models are offered only with a key.
      expect(html).toMatch(/data-testid="openai-key"[^>]*type="password"|type="password"[^>]*data-testid="openai-key"/);
      expect(html).toContain('data-testid="openai-key-status">none saved<');
      expect(html).not.toContain('data-testid="openai-key-remove"');
      expect(html).toContain("OPENAI_API_KEY");
      expect(html).toContain("models are offered only with a key");
      expect(html).not.toContain('data-testid="native-runtime-environment"');
      expect(searchSettings("anthropic", 10, "preview")[0]?.where).toBe("Models & budget › ARIA's own runtime (preview)");
      // The credit rate: from Copilot's prices, shown short, and the field empty with that rate as its hint.
      expect(html).toMatch(/data-testid="native-credit-rate"[^>]*placeholder="Copilot&#x27;s prices: 94.74"/);
      expect(html).toMatch(/data-testid="native-credit-rate"[^>]*value=""/);
      expect(html).toContain("It counts at 94.74 AI credits per US dollar, from Copilot&#x27;s prices");
      expect(html).toMatch(/data-testid="native-credit-rate-save"[^>]*disabled=""/);
      expect(searchSettings("credit rate", 10, "preview")[0]?.entry.title).toBe("ARIA's own runtime (preview)");

      // A development build's ARIA_NATIVE_RUNTIME decides: the switches say so, and don't switch.
      // A key is saved (and stays usable: it applies whatever decides where the kinds run). A rate is set here.
      useAria.setState({
        nativeRuntime: { available: true, fromEnvironment: true, anthropicKey: true, openaiKey: true, creditRate: { perUsd: 120, source: "setting", copilot: 94.736842 }, kinds },
      });
      const locked = renderToStaticMarkup(<CustomizeModels />);
      expect(locked).toContain('data-testid="native-runtime-environment"');
      expect(locked).toMatch(/data-testid="native-runtime-utility"[^>]*disabled=""/);
      expect(locked).toContain('data-testid="anthropic-key-status">saved in the OS keychain<');
      expect(locked).toContain('data-testid="anthropic-key-remove"');
      expect(locked).toContain('data-testid="openai-key-status">saved in the OS keychain<');
      expect(locked).toContain('data-testid="openai-key-remove"');
      // The cloud voice's key is OpenAI's too: both are found.
      expect(searchSettings("openai", 10, "preview").map((m) => m.entry.title)).toContain("ARIA's own runtime (preview)");
      expect(locked).toMatch(/data-testid="native-credit-rate"[^>]*value="120"/);
      expect(locked).toContain("It counts at 120 AI credits per US dollar, the rate set here. Copilot&#x27;s prices give 94.74.");

      // No rate: what it spends isn't counted, and the section says so.
      useAria.setState({ nativeRuntime: { available: true, fromEnvironment: false, anthropicKey: false, openaiKey: false, creditRate: {}, kinds } });
      const unpriced = renderToStaticMarkup(<CustomizeModels />);
      expect(unpriced).toMatch(/data-testid="native-credit-rate"[^>]*placeholder="None"/);
      expect(unpriced).toContain("No rate: none of its models has a price in Copilot&#x27;s list, so what it spends isn&#x27;t counted in the daily budget.");

      // ARIA_NATIVE_CREDITS_PER_USD in a development build: the field is locked, and says why.
      useAria.setState({ nativeRuntime: { available: true, fromEnvironment: false, anthropicKey: false, openaiKey: false, creditRate: { perUsd: 7, source: "environment" }, kinds } });
      const fixed = renderToStaticMarkup(<CustomizeModels />);
      expect(fixed).toMatch(/data-testid="native-credit-rate"[^>]*disabled=""/);
      expect(fixed).toContain("ARIA_NATIVE_CREDITS_PER_USD sets it to 7 AI credits per US dollar");
    } finally {
      useAria.setState({ appEdition, nativeRuntime });
    }
  });

  it("in ARIA Preview, turns local models from Ollama on, and says what it found there or why it found none", () => {
    const { appEdition, nativeRuntime } = useAria.getState();
    const base = { available: true, fromEnvironment: false, anthropicKey: false, openaiKey: false, creditRate: {}, kinds };
    const host = "http://127.0.0.1:11434";
    const render = (ollama?: OllamaState) => {
      useAria.setState({ appEdition: "preview", nativeRuntime: { ...base, ...(ollama ? { ollama } : {}) } });
      return renderToStaticMarkup(<CustomizeModels />);
    };
    try {
      // A build without Ollama's provider has no switch for it.
      expect(render()).not.toContain('data-testid="ollama-on"');

      const off = render({ on: false, host });
      expect(off).toMatch(/data-testid="ollama-on"/);
      expect(off).not.toMatch(/data-testid="ollama-on"[^>]*checked=""/);
      expect(off).not.toContain('data-testid="ollama-look"');
      expect(off).toContain("They run on this PC and cost nothing. Off: ARIA doesn&#x27;t connect to Ollama.");
      expect(off).toContain("local ones from Ollama");

      const found = render({ on: true, host, models: 3 });
      expect(found).toMatch(/data-testid="ollama-on"[^>]*checked=""/);
      expect(found).toContain('data-testid="ollama-look"');
      expect(found).toContain(`3 models found at ${host}. One that can&#x27;t call tools runs only the Utility summaries.`);
      expect(render({ on: true, host, models: 1 })).toContain(`1 model found at ${host}.`);

      const none = render({ on: true, host, models: 0 });
      expect(none).toContain(`Ollama at ${host} has no model ARIA can use. Pull one with <code>ollama pull</code>, then look again.`);
      expect(none).toMatch(/class="text-warn" data-testid="ollama-status"/);

      const down = render({ on: true, host, models: 0, problem: `ARIA couldn't reach Ollama at ${host}. Start Ollama, or set OLLAMA_HOST to where it runs.` });
      expect(down).toContain("ARIA couldn&#x27;t reach Ollama at http://127.0.0.1:11434. Start Ollama, or set OLLAMA_HOST to where it runs.");
      expect(down).toMatch(/class="text-warn" data-testid="ollama-status"/);

      expect(render({ on: true, host })).toContain(`It looks for them at ${host} once ARIA has started.`);
      expect(searchSettings("ollama", 10, "preview")[0]?.entry.title).toBe("ARIA's own runtime (preview)");
      expect(searchSettings("local models", 10, "preview").map((m) => m.entry.title)).toContain("ARIA's own runtime (preview)");
      expect(searchSettings("ollama").map((m) => m.entry.title)).not.toContain("ARIA's own runtime (preview)");
    } finally {
      useAria.setState({ appEdition, nativeRuntime });
    }
  });
});

describe("The settings search (D81)", () => {
  it("points every setting at a page and section that exist, and finds every section", () => {
    for (const entry of SETTINGS) {
      if (entry.target.view !== "customize") continue;
      const { page, section } = entry.target;
      const info = CUSTOMIZE_PAGES.find((p) => p.page === page);
      expect(info, entry.title).toBeDefined();
      if (section) expect(info!.sections.map((s) => s.id), entry.title).toContain(section);
    }
    for (const info of CUSTOMIZE_PAGES) {
      for (const s of info.sections) {
        const found = SETTINGS.some((e) => e.target.view === "customize" && e.target.page === info.page && e.target.section === s.id);
        expect(found, `${info.label} › ${s.title}`).toBe(true);
      }
    }
  });

  it("finds a setting by the words people use for it", () => {
    expect(top("startup")?.entry.title).toBe("Start ARIA when I sign in to Windows");
    expect(top("startup")?.where).toBe("General › Desktop & shortcuts");
    expect(top("Start at login")?.entry.target).toEqual({ view: "customize", page: "general", section: "desktop" });
    expect(top("github")?.where).toBe("Integrations › GitHub");
    expect(top("budget")?.entry.target).toEqual({ view: "customize", page: "models", section: "daily-budget" });
    expect(top("push-to-talk")?.entry.title).toBe("Push-to-talk");
    expect(top("push to talk")?.entry.title).toBe("Push-to-talk");
    expect(top("hotkey")?.entry.title).toBe("Global quick prompt hotkey");
    expect(top("skills")?.where).toBe("Plugins & skills › Installed skills");
    expect(top("routines")?.entry.target).toEqual({ view: "automations", label: "Automations" });
    expect(top("beta")?.entry.title).toBe("ARIA Preview: try new features in a separate app");
    expect(top("preview")?.where).toBe("General › Updates");
  });

  it("needs every word, puts the title's words first, and finds nothing for nothing", () => {
    expect(searchSettings("")).toEqual([]);
    expect(searchSettings("   ")).toEqual([]);
    expect(searchSettings("qwxyz")).toEqual([]);
    // Both words: "phone" alone finds Telegram too, "phone push" only the push.
    expect(searchSettings("phone").map((m) => m.entry.title)).toContain("Telegram two-way relay");
    expect(searchSettings("phone push").map((m) => m.entry.title)).toEqual(["Phone push notifications"]);
    // A title that starts with the word comes before one that only has it in its keywords.
    const focus = searchSettings("focus").map((m) => m.entry.title);
    expect(focus[0]).toBe("Focus mode");
    expect(searchSettings("a", 3)).toHaveLength(3);
  });

  it("reads case, accents and punctuation alike", () => {
    expect(normalizeSearch("  Push-to-TALK! ")).toBe("push to talk");
    expect(normalizeSearch("Café 80%")).toBe("cafe 80%");
    expect(whereText({ view: "customize", page: "prompts" })).toBe("Prompts");
    expect(whereText({ view: "time", label: "Time view" })).toBe("Time view");
  });
});
