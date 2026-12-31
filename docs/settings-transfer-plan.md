# Plan: take your settings to another ARIA

> Status: proposal, nothing built · 2026-12-31. The questions under [Your call](#your-call) have a proposed answer each. Once you agree, it
> gets a row in [the decisions log](../PLAN.md#03-decisions-log) (the next free number is D127).

## What you asked for

ARIA has a lot of settings. Someone who uses it on two computers has to set all of them twice. You want to export the settings of one ARIA
and import them in another.

What works today is copying the whole data folder ([manual, chapter 15](manual/15-data-updates-and-troubleshooting.md#backing-up)). That
takes your chat and tasks along too, leaves your keys behind, and refers to folders the other computer may not have.

## What changes for you

**Customize › Data** gets a section, **Move your settings**, with two buttons.

```text
┌ Move your settings ────────────────────────────────────────────────────┐
│ Save your settings to a file, and open it in ARIA on another computer. │
│ Your chat, tasks and transcripts stay here.                            │
│                                         [ Export… ]  [ Import… ]       │
└────────────────────────────────────────────────────────────────────────┘
```

**Export** asks what goes in the file. Everything is ticked but your keys.

```text
┌ Export your settings ──────────────────────────────────────────────────┐
│ ☑ General & notifications      ☑ Integrations      3 servers, 1 tracker│
│ ☑ Models & budget  5 profiles  ☑ Prompts                     2 changed │
│ ☑ Permissions       14 rules   ☑ Notes                              12 │
│ ☑ Proactive          9 rules   ☑ Time rules & routines          6 and 3│
│                                                                        │
│ ☐ Keys and tokens (4)   locked with a passphrase: [______________]     │
│                                              [ Cancel ]  [ Save as… ]  │
└────────────────────────────────────────────────────────────────────────┘
```

**Import** first shows what the file would do. Nothing changes until you click Import.

```text
┌ Import settings ───────────────────────────────────────────────────────┐
│ From ARIA 0.7.0 on Windows, saved 31 Dec 2026                          │
│ ☑ Models & budget    5 profiles: 1 new, 4 replace yours                │
│ ☑ Permissions        14 rules: 11 new, 3 the same                      │
│ ☑ Integrations       3 servers · "docs" needs a program that isn't here│
│ …                                                                      │
│ Will you keep using the other ARIA too?   (•) Yes, both   ( ) No       │
│                                                                        │
│ ⚠ Check these: they decide what runs on this computer                  │
│   • runs on its own:  npm run deploy:staging                           │
│   • starts a program: npx -y @acme/docs-mcp                            │
│   • sends alerts to:  https://ntfy.example.com                         │
│ ☐ I've checked these                                                   │
│                                               [ Cancel ]  [ Import ]   │
└────────────────────────────────────────────────────────────────────────┘
```

Afterwards the same dialog says what was imported, what wasn't and why, and what is left for you: *sign in to "Work IQ"*, *3 notes left
out: the project acme/shop isn't here*. No restart is needed.

- **Importing adds to what's there.** A single setting takes the file's value. A list keeps your entries and gets the file's. Where both have
  the same one (a profile's name, a server's name, a rule's words), the file's wins, and the dialog says so before you click.
- **You can import the same file again.** The second time changes nothing, or adds only what couldn't be placed the first time: clone the
  missing project, then import again.
- **"Yes, both"** turns off, on the new computer, what would otherwise happen twice: your own routines, phone pushes, the Telegram relay, and
  the plans and drafts ARIA makes by itself. Telegram gives a bot's messages to one reader at a time, so two ARIAs with the same bot get
  in each other's way.
- **A copy first.** Before it changes anything, ARIA saves this computer's own settings, without keys, as a settings file in its data folder.

## What moves, and what stays

| Moves | What that is | Where it's kept now |
| --- | --- | --- |
| **General & notifications** | Shortcuts, start at sign-in, voice, Focus mode, the away card, toasts, phone push and Telegram settings, how long transcripts are kept | `attention.settings`, `transcripts.retention` |
| **Models & budget** | The chat's, Timekeeper's and Utility model, worker profiles, the default and *Fix it* profile, the daily budget | `conductor.`, `timekeeper.`, `utility.`, `budget.settings`, `profiles.*`, table `profiles` |
| **Permissions** | Command rules, the sandbox, its hosts and folders, the setting per project, project folders, a project's GitHub account | `policy.rules`, `sandbox.*`, `projects.roots`, table `repos` |
| **Proactive** | Your addresses, hard rules, AI rules, plans, limits, the inbox switch | `proactive.settings`, `github.inbox` |
| **Integrations** | MCP servers, tool rules, extra folders, skills you turned off, tracker configs and the one in use, the app for ARIA's own sign-in | `integrations.*`, the files in `trackers/` |
| **Prompts** | The text in use of each prompt you changed, without its older versions | table `prompt_versions` |
| **Notes** | Global notes and project notes | table `memories` |
| **Time rules & routines** | Mapping rules, routines and their times | tables `time_rules`, `routines` |
| **Keys and tokens**, only with a passphrase | Voice, MCP servers, ntfy and Pushover, Telegram; in ARIA Preview also Anthropic and OpenAI | `encrypted.*` |

| Stays | Why |
| --- | --- |
| Chat, tasks, transcripts, timesheets, watches, reminders | That's your work, not your settings |
| GitHub's and Copilot's own sign-in | They belong to `gh` and Copilot. Sign in once on the new computer. |
| Signed-in MCP servers | Two computers that share one sign-in can log each other out. The app's client ID moves, so you only sign in. |
| Your devices, the PIN, ARIA's certificate, ARIAs on other computers | They are this computer's identity. A copy would let one ARIA pass for another. |
| Plugins and marketplaces | Copilot CLI installs and keeps them. The dialog lists the ones you had, so you can install them again. |
| A server's time zone, window layout, Getting Started | They're about that one computer |

A setting you never changed isn't in the file where ARIA can tell, as with the command rules and the prompts. So a later ARIA's better default
still reaches you.

## How it works

### The file

One JSON file, `aria-settings-2026-12-31.json`, at most 4 MB:

```json
{
  "format": "aria-settings",
  "version": 1,
  "exportedAt": "2026-12-31T10:00:00.000Z",
  "from": { "appVersion": "0.7.0", "edition": "stable", "platform": "win32" },
  "groups": { "models": {}, "permissions": {}, "notes": {} },
  "keys": { "salt": "…", "sealed": "…" }
}
```

It has its own version, apart from the database's. A file with a newer version is refused with *Update ARIA first*. An older one is brought up
to date step by step, as the database is. ARIA and ARIA Preview read each other's files; what only Preview has is left out in ARIA.

The database itself isn't the format on purpose: a copy of its rows would tie the file to one version of ARIA, and hold numbers and folders
that mean something else on another computer.

### Numbers and folders that differ per computer

This is most of the work. Several settings point at a row's number or at a folder:

| Setting | Points at | In the file |
| --- | --- | --- |
| Sandbox per project, project notes, time rules, the plans' projects | A project's number (`repoId`) | `github.com/acme/shop`; for a project without a remote, its name |
| Default and *Fix it* profile, the plans' profile, a profile's instructions | A profile's id | The profile's name |
| Project folders, sandbox folders, plugin, skill and agent folders, `whisper.cpp`, a server's folder | A folder | `~/GitHub` when it's in your home folder, else as it is |

On import, a project that isn't there, or a folder that doesn't exist, is left out and named in the result. A folder from Windows is left out
on Linux, and the other way round. A sandbox or project folder goes through the check that keeps ARIA out of folders with passwords and keys
(`reachesSecrets` in [sandbox.ts](../packages/core/src/policy/sandbox.ts)).

### Reading, checking, applying

It follows **From link…** for tracker configs (D84), which already checks first and writes after:

1. **Check** reads the text, checks its shape, compares it with what's here, and answers with the preview and a token. Nothing is written.
2. **Import** takes the token, the ticked groups, your answer about both computers, and the passphrase. It applies exactly what was checked.

Import goes through the functions Customize already uses (`savePolicyRules`, `setAttention`, `saveMemory`, …), one entry at a time. That keeps
every existing check, updates the window by itself, and means one bad entry doesn't cost you the others. The order matters: project folders,
servers, tracker, tool rules, profiles, models, prompts, permissions, proactive, notes, time rules, routines, and the rest.

Five of those functions don't fit as they are:

| Function | The problem | What the import does |
| --- | --- | --- |
| `PolicyStore.saveRules` | One rule that fails its check refuses the whole list | Checks each with `checkRule`, leaves out the ones that fail, saves the rest |
| `Profiles.save` | Refuses a model this account doesn't have, and every model before Copilot is signed in | Keeps the profile as it is. ARIA already names profiles whose model isn't available (D91). |
| `setRule` for tools | Refuses a tool ARIA hasn't seen, so every tool of a server you still have to sign in to | Stores the rule. What a tool's class doesn't allow never takes effect (`viewTools`). |
| `McpConfigStore.saveServer` | Forgets the sign-in details of a server that came from Copilot CLI, and [loses secret variables](#a-bug-to-fix-first) | A new `importServers` next to `importCliMcpConfig`, which handles both |
| `setActiveTracker` | Refuses while a timesheet is being made | Says so in the result; import again |

A server that came from Copilot CLI is only a copy in ARIA: sessions get it from Copilot's own configuration, which the new computer doesn't
have. So the import saves it as ARIA's own server, unless Copilot CLI has one with that name there too.

### Keys and tokens

They're sealed on this computer by its keychain, so nobody can read them elsewhere, your other ARIA included. To move them, ARIA opens them and
seals them again with your passphrase:

- `scrypt` makes a key from the passphrase, and ARIA's existing AES-256-GCM ([cipher.ts](../packages/core/src/util/cipher.ts)) seals the keys
  with it. How much work `scrypt` does is fixed by the file's version and never read from the file, so a file can't make ARIA hang.
- The passphrase has at least 12 characters. ARIA doesn't keep it, and can't open the file without it.
- The sealed part also holds a fingerprint of the rest of the file. If someone changed a server's address in the file, the fingerprint is
  wrong and ARIA imports no keys: otherwise your token would go to that address.
- A key that's already on the new computer stays, unless you tick *Replace the 2 keys that are here*.
- Without a keyring on Linux, ARIA has nowhere to keep them. The dialog says so, as Customize does.

Without the passphrase box ticked, the result lists which keys to enter again. Two things that aren't keys by name are treated as one: the ntfy
topic (whoever knows it can read your alerts), and a server's arguments, address or variables when they look like they hold a token
([redact.ts](../packages/core/src/util/redact.ts) knows the shapes).

### A settings file is as powerful as a script

It can say which commands run without asking, which programs start, what ARIA's prompts say, and where your alerts go. So a file from someone
else can take over a computer. Therefore:

- **Check these** lists, in full and never cut: rules that run a command on their own, a sandbox that's off or looser, extra hosts and folders,
  programs a server starts, addresses ARIA sends to, the Telegram chat that may give ARIA orders, tools set to Auto, and changed prompts and
  routines. Import stays grey until you tick it, as with workflow changes on a pull request (D43).
- **From another device** both export and import are `sensitive` (D107): they need the PIN, and a *Look only* device can't do them.
- **ARIA itself can't do it.** There is no chat tool for it, so text in a repository or an email can't start an import.
- **Rules that mark notifications as read** start in preview again, as every new one does (D100).
- **On a server** a file can't turn the sandbox off, since tasks run only inside it there.
- **The log** gets the groups and the numbers, never what's in them.

### Changes by file

New files are in `packages/core/src/transfer/`.

| File | Change |
| --- | --- |
| `format.ts` | The file's shape (zod), its version, its size limit |
| `places.ts` | Projects, profiles and folders to names that travel, and back |
| `collect.ts`, `check.ts`, `apply.ts` | Export, preview, import; one entry per group in each |
| `seal.ts` | The passphrase |
| `coverage.ts` | Every setting ARIA stores: *moves*, or *stays* with the reason |
| [config.ts](../packages/core/src/integrations/config.ts) | `importServers`, and the fix below |
| [engine.ts](../packages/core/src/engine.ts) | `exportSettings`, `checkSettings`, `importSettings`; thin, since it's long already |
| [actions.ts](../packages/core/src/api/actions.ts), [channels.ts](../packages/protocol/src/channels.ts), [index.ts](../packages/protocol/src/index.ts), [client.ts](../packages/protocol/src/client.ts) | Those three as `sensitive`, and `saveSettingsFile` and `openSettingsFile` as `pc`, for the dialogs |
| [server.ts](../packages/core/src/lan/server.ts) | `checkSettings` in `LARGE_BODIES`: another device may send at most 1 MB otherwise |
| [pc-shell.ts](../apps/desktop/src/main/pc-shell.ts), [shell.ts](../apps/server/src/shell.ts) | The save and open dialogs; a server says it has no screen |
| [api.ts](../apps/desktop/src/renderer/src/web/api.ts) | A phone or browser downloads the file, or picks one of its own |
| [CustomizeData.tsx](../apps/desktop/src/renderer/src/components/CustomizeData.tsx), [settingsIndex.ts](../apps/desktop/src/renderer/src/settingsIndex.ts), a new `SettingsTransfer.tsx` | The section, its search words (*backup*, *move*, *new computer*), the two dialogs |

There is no new dependency and no change to the database.

In ARIA's app, the page of an ARIA on another computer can't download anything, on purpose ([view.ts](../apps/desktop/src/main/elsewhere/view.ts)).
There, Export says to open that ARIA in a browser.

### A bug to fix first

`McpConfigStore.saveServer` loses the secret environment variables of a server that starts a program. Saving one with `API_TOKEN` keeps the
name in `secretEnvKeys` but not the value, so the server starts without it. The cause is `split.secrets?.env` where `{ env: split.secrets.env }`
is meant ([config.ts](../packages/core/src/integrations/config.ts), in `nextSecrets`). Running it confirmed this. Nobody meets it today,
because the form in Customize has no field for variables and Copilot's import takes another path. It's a one-line fix with a test.

## Phases

| Phase | What | Size | Done when |
| --- | --- | --- | --- |
| 1 | The bug above. Then the engine: the file, `places.ts`, export, check and import for every group but the keys | M | A test moves a fully set-up ARIA into an empty one, and an export of that one says the same |
| 2 | The window: the section and both dialogs, other devices, the copy beforehand | M | You can move your settings between two computers |
| 3 | Keys and tokens with a passphrase | S–M | The new ARIA reaches your servers without you typing a token |
| 4 | *Coming from another computer?* in Getting Started, the manual (chapters 14 and 15), `SECURITY.md`, the release note | S | Someone new finds it on the first start |

Phases 1 and 2 are the first version worth trying. Phase 3 belongs in the same preview: typing your tokens again is a large part of the work
this should save you.

## Tests

- **Nothing forgotten.** `coverage.ts` lists every stored setting, table and `AttentionSettings` field. TypeScript refuses a new field that isn't
  in it, and a test compares it with a real database's tables and keys. So whoever adds a setting has to decide whether it moves.
- **Core**, two engines in temporary folders: there and back; a second import changes nothing; other project numbers and profile ids; a project,
  a folder and a program that aren't there; Windows to Linux and back; ARIA to Preview and back; both answers to *Will you keep using the other
  ARIA too?*; full lists (100 notes, 50 routines, 200 rules).
- **Hostile files**: not JSON, too large, a newer version, unknown fields, `__proto__`, invisible characters in a name, a broad Auto rule, a
  folder with passwords, a changed server address next to sealed keys, a wrong passphrase.
- **No secrets**: an export without a passphrase, of an ARIA with a fake one of every key, contains none of them. Neither does the log.
- **The action table** (`api-actions.test.ts`, `ui-lan.spec.ts`): the five new actions with their levels.
- **Scripted UI**, a new `ui-settings-transfer.spec.ts`: export, import, *Check these* keeps Import grey, the result; on a phone with the PIN.
- **By hand**: from your Windows PC to a Linux one or a server, with a real tracker and a real MCP server.

## Your call

| # | Question | Proposed | Instead |
| --- | --- | --- | --- |
| 1 | Can keys and tokens go in the file? | Yes, only with a passphrase, and off until you tick it | Never: the result lists what to enter again. Simpler, and phase 3 falls away. |
| 2 | What happens to what's already on the new computer? | It stays, and the file adds to it | Replace everything, so both are the same. Clearer, but it can delete things. |
| 3 | What is *Will you keep using the other ARIA too?* set to at first? | *Yes, both*: nothing runs twice by surprise | *No*: everything on, as it was |
| 4 | Do your notes and prompts go along? | Yes, ticked at first | Not ticked: they can say private things, if you mean to share the file with a colleague |

## Left for later

- **Keeping two ARIAs the same all the time.** That needs a place both can reach, and an answer for when both changed.
- **Straight from one ARIA to another**, without a file, for ARIAs the app already knows (D125).
- **Installing your plugins** from the result with a click. It's in the list first.
- **Settings that wait** for a project and apply by themselves once you clone it. Until then you import the file again.
- **Undo.** The copy made beforehand brings your old values back, but doesn't remove what was added.
- **`aria settings export`** in a server's terminal. The server's page does it in a browser.
