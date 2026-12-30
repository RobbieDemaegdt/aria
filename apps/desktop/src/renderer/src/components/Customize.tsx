import type { CustomizePage } from "@aria/protocol";
import { ChevronRight, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { isServer } from "../pc";
import { CUSTOMIZE_PAGES, FIRST_CUSTOMIZE_PAGE, pageInfo, searchSettings, sectionsIn, settingDomId, type SettingMatch } from "../settingsIndex";
import { usePhone } from "../phone";
import { SidebarToggle } from "../sidebar";
import { useAria } from "../store";
import { CustomizeData } from "./CustomizeData";
import { CustomizeGeneral } from "./CustomizeGeneral";
import { CustomizeIntegrations } from "./CustomizeIntegrations";
import { CustomizeMemory } from "./CustomizeMemory";
import { CustomizeModels } from "./CustomizeModels";
import { CustomizeNotifications } from "./CustomizeNotifications";
import { CustomizePermissions } from "./CustomizePermissions";
import { CustomizePlugins } from "./CustomizePlugins";
import { CustomizeProactive } from "./CustomizeProactive";
import { CustomizePrompts } from "./CustomizePrompts";
import { BackButton } from "./PhoneParts";
import { HighlightedSection } from "./Settings";

const PAGE_VIEWS: Record<CustomizePage, ComponentType> = {
  general: CustomizeGeneral,
  models: CustomizeModels,
  permissions: CustomizePermissions,
  notifications: CustomizeNotifications,
  proactive: CustomizeProactive,
  integrations: CustomizeIntegrations,
  plugins: CustomizePlugins,
  prompts: CustomizePrompts,
  memory: CustomizeMemory,
  data: CustomizeData,
};

/** How long a section stays highlighted after Customize scrolled to it. */
const HIGHLIGHT_MS = 1_600;
/** How long Customize waits for a section to appear (a page that reads its state first, like Data). */
const FIND_SECTION_MS = 1_500;

/**
 * Scrolls to the section the store asks for (a menu click, a search result or a link) once its page shows it, and
 * highlights it for a moment.
 */
function useScrollToSection(): string | null {
  const focus = useAria((s) => s.customizeFocus);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  useEffect(() => {
    if (!focus) return undefined;
    const started = performance.now();
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const find = () => {
      const el = document.getElementById(settingDomId(focus.section));
      if (el) {
        el.scrollIntoView({ block: "start", behavior: "smooth" });
        setHighlighted(focus.section);
        timer = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
        return;
      }
      if (performance.now() - started < FIND_SECTION_MS) frame = requestAnimationFrame(find);
    };
    frame = requestAnimationFrame(find);
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [focus]);
  return highlighted;
}

/** The settings search at the top of the side menu (D81): every word must match, Enter opens the first result. */
function SettingsSearch({ query, setQuery, results }: { query: string; setQuery: (q: string) => void; results: SettingMatch[] }) {
  const openSetting = useAria((s) => s.openSetting);
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(0);
  const phone = usePhone();
  // Ctrl+F while Customize is open goes to the search, not the page's find bar (there isn't one).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const open = (match: SettingMatch | undefined) => {
    if (!match) return;
    openSetting(match.entry.target);
  };
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
        <input
          ref={input}
          data-testid="settings-search"
          type="search"
          aria-label="Search settings"
          placeholder={phone ? "Search settings" : "Search settings (Ctrl+F)"}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelected((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelected((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              open(results[selected] ?? results[0]);
            } else if (e.key === "Escape" && query) {
              // Only the search: Escape with nothing typed is the app's own (it closes what's open).
              e.preventDefault();
              e.stopPropagation();
              setQuery("");
            }
          }}
          className="w-full rounded-md border border-line bg-canvas py-1 pl-7 pr-7 text-sm outline-none focus:border-accent [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button type="button" aria-label="Clear the search" data-testid="settings-search-clear" onClick={() => setQuery("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-fg">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {query.trim() && (
        <div className="space-y-0.5" role="listbox" aria-label="Settings found" data-testid="settings-results">
          {results.length === 0 && <div className="px-2 py-1 text-xs text-muted" data-testid="settings-no-result">No setting matches “{query.trim()}”.</div>}
          {results.map((match, i) => (
            <button
              key={`${match.entry.title}|${match.where}`}
              type="button"
              role="option"
              aria-selected={i === selected}
              data-testid="settings-result"
              onMouseEnter={() => setSelected(i)}
              onClick={() => open(match)}
              className={`block w-full rounded-md px-2 py-1.5 text-left ${i === selected ? "bg-raised" : "hover:bg-raised/60"}`}
            >
              <span className="block text-sm text-fg">{match.entry.title}</span>
              <span className="block text-[11px] text-muted">{match.where}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Customize (PLAN.md §4.5, §4.8, §4.12, §5.3, D81): a side menu of pages, with the sections of the page you're on under
 * it, and a search across every setting. When the window is narrow, the menu goes above the page; on a phone it's a screen of its own.
 */
export function Customize() {
  const page = useAria((s) => s.ui.customizePage ?? FIRST_CUSTOMIZE_PAGE);
  const setPage = useAria((s) => s.setCustomizePage);
  const openSetting = useAria((s) => s.openSetting);
  const edition = useAria((s) => s.appEdition);
  const [query, setQuery] = useState("");
  const platform = useAria((s) => s.pc?.platform);
  const results = useMemo(() => searchSettings(query, 10, edition, platform, isServer()), [query, edition, platform]);
  const highlighted = useScrollToSection();
  const info = pageInfo(page);
  const Page = PAGE_VIEWS[info.page];
  const phone = usePhone();
  const open = useAria((s) => s.phoneCustomizeOpen);
  const closePage = useAria((s) => s.closeCustomizePage);
  if (phone) {
    return (
      <div className="flex h-full flex-col" data-testid="customize">
        <header className="flex min-h-14 shrink-0 items-center gap-1 border-b border-line px-4">
          {open && <BackButton label="All settings" testId="customize-back" onClick={closePage} />}
          <h1 className="font-semibold" data-testid={open ? "customize-page-title" : undefined}>
            {open ? info.label : "Customize"}
          </h1>
        </header>
        {open ? (
          <div className="min-h-0 flex-1">
            <HighlightedSection.Provider value={highlighted}>
              <Page />
            </HighlightedSection.Provider>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="p-3">
              <SettingsSearch query={query} setQuery={setQuery} results={results} />
            </div>
            {!query.trim() && (
              <ul aria-label="Customize pages">
                {CUSTOMIZE_PAGES.map((p) => (
                  <li key={p.page}>
                    <button type="button" data-testid={`customize-${p.page}`} onClick={() => setPage(p.page)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-raised">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{p.label}</span>
                        <span className="block text-xs text-muted">{(isServer() && p.serverDescription) || p.description}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SidebarToggle />
        <h1 className="font-semibold">Customize</h1>
      </header>
      <div className="@container/customize flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col @4xl/customize:flex-row">
          <nav
            aria-label="Customize pages"
            className="shrink-0 space-y-3 overflow-y-auto border-b border-line p-3 max-h-[45%] @4xl/customize:max-h-none @4xl/customize:w-60 @4xl/customize:border-b-0 @4xl/customize:border-r"
          >
            <SettingsSearch query={query} setQuery={setQuery} results={results} />
            {!query.trim() && (
              <ul className="flex flex-wrap gap-1 @4xl/customize:block @4xl/customize:space-y-0.5">
                {CUSTOMIZE_PAGES.map((p) => {
                  const current = p.page === info.page;
                  const sections = sectionsIn(p, edition, platform, isServer());
                  return (
                    <li key={p.page}>
                      <button
                        type="button"
                        data-testid={`customize-${p.page}`}
                        aria-current={current ? "page" : undefined}
                        onClick={() => setPage(p.page)}
                        className={`w-full rounded-md px-2.5 py-1 text-left text-sm ${current ? "bg-raised font-medium text-fg" : "text-muted hover:text-fg"}`}
                      >
                        {p.label}
                      </button>
                      {current && sections.length > 1 && (
                        <ul className="mb-1 mt-0.5 hidden space-y-px border-l border-line pl-2 @4xl/customize:ml-3 @4xl/customize:block" aria-label={`${p.label} sections`}>
                          {sections.map((s) => (
                            <li key={s.id}>
                              <button
                                type="button"
                                data-testid={`customize-section-${s.id}`}
                                onClick={() => openSetting({ view: "customize", page: p.page, section: s.id })}
                                className="block w-full truncate rounded px-2 py-0.5 text-left text-xs text-muted hover:text-fg"
                              >
                                {s.title}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="shrink-0 border-b border-line px-6 py-2.5">
              <h2 className="text-sm font-semibold" data-testid="customize-page-title">
                {info.label}
              </h2>
              <p className="text-xs text-muted">{(isServer() && info.serverDescription) || info.description}</p>
            </div>
            <div className="min-h-0 flex-1">
              <HighlightedSection.Provider value={highlighted}>
                <Page />
              </HighlightedSection.Provider>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
