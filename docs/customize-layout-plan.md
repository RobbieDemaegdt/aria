# Plan: Customize you can find your way around

> Status: built · 2026-11-29. Decision [D81](../PLAN.md#03-decisions-log).

## Context

Customize had seven tabs in a row: Models, Permissions, Prompts, Notifications, Memory, Integrations, Data. Settings
were hard to find again:

1. **Notifications held whatever didn't fit elsewhere.** Its 10 sections included GitHub access, Voice, Desktop &
   shortcuts (where Start at login is) and Updates. The release notes sent "GitHub settings" there.
2. **Other settings were under pages you wouldn't guess.** The daily budget was under Models. Plugins, agents and
   skills shared one long Integrations page with the task tracker and the MCP servers.
3. **A tab gave only a page's name.** Nothing said what was on a page, there was no search, and a link could open a
   page but not a section on it.
4. **Pages didn't look alike.** Most drew each section as a card. Notifications ran its sections together, and its
   "Saved" line was at the bottom of a long page, out of sight.

## What changes for the user

A menu down the left replaces the tab row. The page you're on lists its sections under it, and the search box at the
top finds any setting:

```
┌ Customize ──────────────────────────────────────────────────────────────────┐
│ [ Search settings (Ctrl+F) ]  │  General                                     │
│                               │  How ARIA starts, its shortcuts, voice and … │
│ ▸ General                     │  ┌ Desktop & shortcuts ──────────────────┐   │
│     Desktop & shortcuts       │  │ ☑ Start ARIA when I sign in to Windows │   │
│     Voice & push-to-talk      │  │   ☑ Start minimized in the tray        │   │
│     Updates                   │  │ ☑ Global quick prompt hotkey           │   │
│   Models & budget             │  │ ARIA will start when you sign in …     │   │
│   Permissions                 │  └────────────────────────────────────────┘   │
│   Notifications               │  ┌ Voice & push-to-talk ─────────────────┐   │
│   Integrations                │  │ …                                      │   │
│   Plugins & skills            │                                              │
│   Prompts                     │                                              │
│   Memory                      │                                              │
│   Data                        │                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **The side menu.** Clicking a section scrolls to it and outlines it for a moment. Customize opens on the page you
  used last, or on General the first time. When Customize is narrower than 896 px, the menu goes above the page and
  the section list is left out.
- **The search.** Typing `startup` shows `Start ARIA when I sign in to Windows · General › Desktop & shortcuts`.
  Every word must start a word of the setting's title, its keywords, its page or its section (so "phone" doesn't find
  "microphone"). The arrow keys pick a result, Enter opens it, Escape clears the search, and Ctrl+F in Customize goes
  to the box. The time mapping rules and the routines and reminders are found too, and open the Time view and
  Automations.
- **The "Saved" line** of Notifications, Permissions and General shows in the section you changed. A message that
  comes before you've used any section stays at the bottom, as before.
- **Each page has a title and one line** saying what's on it.

### Where each section went

| Section | Was on | Now on |
|---|---|---|
| Desktop & shortcuts (Start at login, Start minimized, the quick prompt hotkey) | Notifications | **General** |
| Voice & push-to-talk | Notifications | **General** |
| Updates | Notifications | **General** |
| GitHub (access, inbox) | Notifications | **Integrations** |
| Focus mode, "While you were away", Outlook alerts, Phone push, Telegram, Toasts | Notifications | Notifications |
| Daily budget & alerts | Models | **Models & budget** (the page is renamed) |
| Plugin marketplaces, Installed plugins, Agents, Skills | Integrations | **Plugins & skills** (new page) |
| Task tracker, MCP servers, Tools | Integrations | Integrations |
| Permissions, Prompts, Memory, Data | | No change |

No setting changes what it does, and every section keeps its test id.

## How it's built

- **One index.** [settingsIndex.ts](../apps/desktop/src/renderer/src/settingsIndex.ts) has the pages in the menu's
  order, each page's sections, and the search's entries with the words people use for them (Start at login: "startup",
  "boot", "login"…). It's pure, so a unit test holds it to the pages.
- **One section.** `SettingsSection` in [Settings.tsx](../apps/desktop/src/renderer/src/components/Settings.tsx)
  draws the card, gives the element the id `setting-<id>`, and shows the page's "Saved" or error line when you last
  used that section (`SettingsStatus`). A section that holds cards of its own (the memory groups) passes
  `card={false}`.
- **New pages.** [CustomizeGeneral.tsx](../apps/desktop/src/renderer/src/components/CustomizeGeneral.tsx) and
  [CustomizePlugins.tsx](../apps/desktop/src/renderer/src/components/CustomizePlugins.tsx); the GitHub section moved
  into [CustomizeIntegrations.tsx](../apps/desktop/src/renderer/src/components/CustomizeIntegrations.tsx). The code of
  each section moved as it was.
- **Links to a section.** The store's `openSetting(target)` opens a page and sets `customizeFocus`, which
  [Customize.tsx](../apps/desktop/src/renderer/src/components/Customize.tsx) scrolls to once the section is there (up
  to 1.5 s, for a page that reads its state first, like Data). `customizeFocus` isn't saved: a restart opens the page
  at its top. The release notes' links can name a section (`customizeSection`), and "GitHub settings" opens
  Integrations › GitHub. The onboarding's GitHub item, Flow's "Customize › Permissions" and "Customize › Memory" links
  open their sections too.
- **The protocol** has `general` and `plugins` in `CustomizePage` and in `UiPatchInput`'s list. A page saved before
  this change is still one of them.

## Tests

- **Unit** ([customize-layout.test.tsx](../apps/desktop/test/customize-layout.test.tsx)): each page once, the same
  list as the protocol's; each page renders exactly the sections the menu lists, in its order; the moved sections'
  test ids on their new pages and not on Notifications; every search entry points at a page and section that exist,
  and every section can be found; `startup`, `Start at login`, `github`, `budget`, `push to talk`, `hotkey`, `skills`
  and `routines` find the right setting; every word must match; nothing finds nothing.
- **E2E** ([ui-customize.spec.ts](../apps/desktop/e2e/ui-customize.spec.ts)): General the first time; a section link
  scrolls to its section and outlines it; the search with Enter, a click and the arrow keys; no result; Escape and
  Ctrl+F; a setting in Automations; the Saved line in the section you changed; the menu above the page in a narrow
  window. The specs that opened Notifications for GitHub, Start at login, Voice or Updates, and Integrations for the
  marketplaces, open the new pages.

## Left for later

- **Start at login and Windows.** ARIA writes its login item on every start with Electron's default `enabled: true`,
  which turns it back on after you turned it off in Task Manager › Startup apps. The uninstaller also leaves the entry
  behind (there's no `build/installer.nsh`). Both are small fixes of their own.
- **Settings in ARIA's own search** (Ctrl+K). The index could feed it.
