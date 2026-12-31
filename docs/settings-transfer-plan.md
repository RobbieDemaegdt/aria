# Plan: take your settings to another ARIA

> Status: [all four phases](#phases) built · 2026-12-31, D129 in [the decisions log](../PLAN.md#03-decisions-log). It's in **Customize › Data**, and
> [chapter 15 of the manual](manual/15-data-updates-and-troubleshooting.md#moving-your-settings-to-another-computer) says how to use it. Not tried by hand
> on Windows yet, or between two real computers.

## What you asked for

ARIA has a lot of settings. Someone who uses it on two computers has to set all of them twice. You want to export the settings of one ARIA
and import them in another.

What works today is copying the whole data folder ([manual, chapter 15](manual/15-data-updates-and-troubleshooting.md#backing-up)). That
takes your chat and tasks along too, leaves your keys behind, and refers to folders the other computer may not have.

## What you decided (2026-12-31)

| Question | Your choice |
| --- | --- |
| Can API keys and tokens go in the file? | Whoever exports chooses, each time. Left out until you say so. |
| What happens to the settings that are already there? | Whoever imports chooses: **add** to them, or **overwrite** them |
| Two ARIAs in use at the same time | The import asks. *Yes, both* is the first choice, so nothing runs twice by surprise. |
| Notes and prompts | They go along, unless you untick them |

## What changes for you

**Customize › Data** has a section, **Move your settings**, with two buttons. The drawings are the plan's; what the dialogs say has changed a little
since.

```text
┌ Move your settings ────────────────────────────────────────────────────┐
│ Save your settings to a file, and open it in ARIA on another computer. │
│ Your chat, tasks and transcripts stay here.                            │
│                                         [ Export… ]  [ Import… ]       │
└────────────────────────────────────────────────────────────────────────┘
```

**Export** asks what goes in the file, and whether your keys do.

```text
┌ Export your settings ──────────────────────────────────────────────────┐
│ ☑ General & notifications      ☑ Integrations     3 servers, 1 tracker │
│ ☑ Models & budget  5 profiles  ☑ Prompts                    2 changed  │
│ ☑ Permissions       14 rules   ☑ Notes                             12  │
│ ☑ Proactive          9 rules   ☑ Time rules & routines         6 and 3 │
│ For someone else? Untick your notes and prompts first.                 │
│                                                                        │
│ Your API keys and tokens (4)                                           │
│   (•) Leave them out: you enter them again on the other computer       │
│   ( ) Include them, locked with a passphrase: [___________________]    │
│                                               [ Cancel ]  [ Save as… ] │
└────────────────────────────────────────────────────────────────────────┘
```

**Import** first shows what the file would do. Nothing changes until you click the button.

```text
┌ Import settings ───────────────────────────────────────────────────────┐
│ From ARIA 0.7.0 on Windows, saved 31 Dec 2026                          │
│ What happens to the settings that are here?                            │
│   (•) Add to them       nothing is removed                             │
│   ( ) Overwrite them    what isn't in the file is removed              │
│                                                                        │
│ ☑ Models & budget    5 profiles: 1 new, 4 replace yours                │
│ ☑ Permissions        14 rules: 11 new, 3 the same                      │
│ ☑ Integrations       3 servers · "docs" needs a program not found here │
│ …                                                                      │
│ ☑ Keys and tokens    4, locked. Passphrase: [___________________]      │
│                                                                        │
│ Will you keep using the other ARIA too?   (•) Yes, both   ( ) No       │
│                                                                        │
│ ⚠ Check these: they decide what runs on this computer                  │
│   • runs on its own:  npm run deploy:staging                           │
│   • starts a program: npx -y @acme/docs-mcp                            │
│   • sends alerts to:  https://ntfy.example.com                         │
│ ☐ I've checked these                                                   │
│                                                 [ Cancel ]  [ Import ] │
└────────────────────────────────────────────────────────────────────────┘
```

With **Overwrite**, the same lines say what goes, and the button is called Overwrite:

```text
☑ Models & budget    5 profiles: 1 new, 4 replace yours · removes "Night"
☑ Integrations       3 servers · removes "old-wiki" and its token
☑ Notes              12 · removes 4 that are only here
```

The passphrase has its own button, **Open**. Once it's right, the dialog names each key that comes, that replaces yours, or that goes. Without it you can
import the rest. A tick at *I've checked these* counts for the lines it was put under: choose something else, and it's asked again.

Afterwards the same dialog says what was imported, what wasn't and why, and what is left for you: *enter docs: API_TOKEN*, *3 notes left
out: the project acme/shop isn't here*. Each missing key has a button to where you enter it. A server you have to sign in to says so on its own card,
once ARIA has checked it. No restart is needed.

**An MCP server says what it still needs.** Until now Customize had no field for a server's variables, so there was no way to enter a missing one. Its form
(**Edit**) has one now, for variables and for headers. The ones to enter come first, and a value that's there is never shown: leave it blank to keep it. A
server whose argument was a key stays off until you enter its arguments.

- **Add** removes none of your entries. A single setting takes the file's value. A list keeps your entries and gets the file's. Where both have the same
  one (a profile's name, a server's name, a rule's words), the file's wins, and the dialog says so.
- **Overwrite** makes each ticked group the same as in the file, and removes what is only here. Groups you don't tick, and groups the file
  doesn't have, stay as they are.
- **You can import the same file again.** The second time changes nothing, or brings only what couldn't be placed the first time: clone the
  missing project, then import again.
- **"Yes, both"** turns off, on the new computer, what would otherwise happen twice: your own routines, phone pushes, the Telegram relay, and
  the plans and drafts ARIA makes by itself. Telegram gives a bot's messages to one reader at a time, so two ARIAs with the same bot get
  in each other's way.
- **Undo.** Before it changes anything, ARIA keeps a copy of this computer's own settings, keys included. **Undo the last import** in the same
  section puts everything back, also what Overwrite removed. It's there for 30 days. In the groups you imported it also takes back what you
  changed since, and says so.

## What moves, and what stays

| Moves | What that is | Where it's kept now |
| --- | --- | --- |
| **General & notifications** | Shortcuts, start at sign-in, voice, Focus mode, the away card, toasts, phone push and Telegram settings, how long transcripts are kept | `attention.settings`, `transcripts.retention` |
| **Models & budget** | The chat's, Timekeeper's and Utility model, worker profiles, the default and *Fix it* profile, the daily budget | `conductor.`, `timekeeper.`, `utility.` and `budget.settings`, `profiles.*`, table `profiles` |
| **Permissions** | Command rules, the sandbox, its hosts and folders, the setting per project, project folders, a project's GitHub account | `policy.rules`, `sandbox.*`, `projects.roots`, table `repos` |
| **Proactive** | Your addresses, hard rules, AI rules, plans, limits, the inbox switch, how often Outlook is checked, and on Windows where emails open | `proactive.settings`, `github.inbox`, four fields of `attention.settings` |
| **Integrations** | MCP servers, tool rules, extra folders, skills you turned off, tracker configs and the one in use, the app for ARIA's own sign-in | `integrations.*`, the files in `trackers/` |
| **Prompts** | The text in use of each prompt you changed, without its older versions | table `prompt_versions` |
| **Notes** | Global notes and project notes | table `memories` |
| **Time rules & routines** | Mapping rules, routines and their times | tables `time_rules`, `routines` |
| **Keys and tokens**, if you include them | Voice, MCP servers, ntfy and Pushover, Telegram; in ARIA Preview also Anthropic and OpenAI | `encrypted.*` |

| Stays | Why |
| --- | --- |
| Chat, tasks, transcripts, timesheets, watches, reminders | That's your work, not your settings |
| GitHub's and Copilot's own sign-in | They belong to `gh` and Copilot. Sign in once on the new computer. |
| Signed-in MCP servers | Two computers that share one sign-in can log each other out. The app's client ID moves, so you only sign in. |
| Your devices, the PIN, ARIA's certificate, ARIAs on other computers | They are this computer's identity. A copy would let one ARIA pass for another. |
| Plugins and marketplaces | Copilot CLI installs and keeps them. The dialog lists the ones you had, so you can install them again. |
| A server's time zone, window layout, Getting Started | They're about that one computer |

Where ARIA can tell that you never changed something, as with the command rules and the prompts, the file says *not changed* instead of giving
today's text. So a later ARIA's better default still reaches you. *Add* then leaves yours alone, and *Overwrite* goes back to ARIA's own.

ARIA's own entries, such as the profiles of the first start, its command rules and its starter rules for GitHub, count as entries that are here. *Add*
keeps them, also when you had removed one on the other computer. For exactly the same settings in a new ARIA, choose *Overwrite*.

### What Overwrite removes

| Group | Removed when it's only here | Always stays |
| --- | --- | --- |
| General & notifications | Nothing: these are single settings, and get the file's value | |
| Models & budget | Worker profiles | At least one profile, since tasks need one |
| Permissions | Command rules, hosts and folders of the sandbox, a project's own sandbox setting, project folders | Your projects themselves, and everything in them |
| Proactive | Addresses, hard rules, AI rules | |
| Integrations | MCP servers you added in ARIA, with their keys and sign-ins; tool rules; extra folders | Copilot CLI's servers, which are Copilot's; tracker config files; time data of another tracker |
| Prompts | Your version: the built-in text comes back | The older versions, in the prompt's history |
| Notes, time rules, routines | Yours | The built-in routines; a routine that is running, which the result names |
| Keys and tokens | Nothing, but for the servers above | A key the file doesn't have |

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
  "missing": { "keys": [], "copilotServers": [], "plugins": [], "marketplaces": [] },
  "keys": { "salt": "…", "sealed": "…" }
}
```

`missing` names what the other ARIA has and the file doesn't bring, or only has locked: which keys (never their values), and what belongs to Copilot.
`keys` is there when whoever exported it included them.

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

On import, a project that isn't there, or a folder that doesn't exist, is left out and named in the result. Projects in the file's own project
folders count as there. A folder from Windows is left out on Linux, and the other way round. A sandbox or project folder goes through the check that
keeps ARIA out of folders with passwords and keys (`reachesSecrets` in [sandbox.ts](../packages/core/src/policy/sandbox.ts)). A folder on another
computer (`\\server\share`) is left out before ARIA looks at it: on Windows, looking is enough to sign in there.

### Reading, checking, applying

It follows **From link…** for tracker configs (D84), which already checks first and writes after:

1. **Check** reads the text, checks its shape, compares it with what's here, and answers with a token and two previews, for Add and for
   Overwrite. Nothing is written. With the passphrase it opens the keys, and the previews say what they change too.
2. **Import** takes the token, Add or Overwrite, the ticked groups, and your answer about both computers. It applies exactly
   what was checked. If your settings changed in the meantime, it shows the preview again: Overwrite never removes something you didn't see.

Both sides take the same form first: the file, and this ARIA's settings as an export of it would have them. What a group becomes is then worked out from
those two, without touching anything, and the import makes ARIA that. So the preview can't say something else than what happens.

Import goes through the functions Customize already uses (`savePolicyRules`, `setAttention`, `saveMemory`, …), one entry at a time. That keeps
every existing check, updates the window by itself, and means one bad entry doesn't cost you the others. The order matters: project folders,
servers, tracker, tool rules, profiles, models, prompts, permissions, proactive, notes, time rules, routines, and the rest.

Overwrite is the same import, followed by removing what the preview named, with Customize's own delete functions. The new entries come first,
so there's always a profile to run tasks with. Where a list would get too long that way (50 routines, 100 notes), the removing comes first.

Five of those functions don't fit as they are:

| Function | The problem | What the import does |
| --- | --- | --- |
| `PolicyStore.saveRules` | One rule that fails its check, or is there twice, refuses the whole list | Checks each with `checkRule`, leaves out the ones that fail, saves the rest |
| `Profiles.save` | Refuses a model this account doesn't have, and every model before Copilot is signed in | `Profiles.keep` keeps the profile as it is. ARIA already names profiles whose model isn't available (D91). |
| `setRule` for tools | Refuses a tool ARIA hasn't seen, so every tool of a server you still have to sign in to | Stores the rule. What a tool's class doesn't allow never takes effect (`viewTools`). |
| `McpConfigStore.saveServer` | Forgets the sign-in details of a server that came from Copilot CLI, and [loses secret variables](#a-bug-to-fix-first) | A new `importServers` next to `importCliMcpConfig`, which handles both |
| `setActiveTracker` | Refuses while a timesheet is being made | Says so in the result; import again |

A server that came from Copilot CLI is only a copy in ARIA: sessions get it from Copilot's own configuration, which the new computer doesn't
have. So the import saves it as ARIA's own server, unless Copilot CLI has one with that name there too.

### The copy, and Undo

Before an import changes anything, ARIA keeps what the ticked groups have here, as it is stored: the rows of the database, the tracker configs, and
the keys as the database has them, still sealed. So only this computer can open them, and nobody has to think of a passphrase. The copy is in the
database itself, which tasks can't read. If ARIA can't make it, it imports nothing; if ARIA stops halfway, Undo is there at the next start.

Undo puts those rows back, all at once. An import from a file couldn't do that: a file has no ids or dates, and it is checked as a stranger's. So this
comes back exactly as it was: a profile's id, which earlier tasks know it by; a rule that marks notifications as read by itself; an old command rule
that today's checks would refuse; and a key the import brought goes away again. What has an effect of its own, such as the chat's model or the
tracker, goes through Customize's functions first.

- **Only the groups you imported** go back. In those, it also takes back what you changed since.
- **A sign-in keeps the tokens it has now**, since a provider can end a whole sign-in when an old token is used again.
- **A routine keeps when it last ran**, so that no morning brief comes twice. While a routine runs, or a timesheet is being made, Undo waits.
- **One copy, for 30 days**: the last import's. The keys it replaced are in it, sealed, and shouldn't stay for good. An import that changes nothing
  leaves the copy of the one before. After an update of ARIA that changes the database, the copy is of no use and goes.
- **These stay**: a tracker config file the import added, which nothing uses then, and projects that came with its project folders.

### Keys and tokens

They're sealed on this computer by its keychain, so nobody can read them elsewhere, your other ARIA included. If you choose **Include them**, ARIA
opens them and seals them again with a passphrase of yours. There is no way to export them unlocked: the file ends up in mail, chats and cloud
folders, and whoever has it would have your accounts.

- `scrypt` makes a key from the passphrase, and ARIA's existing AES-256-GCM ([cipher.ts](../packages/core/src/util/cipher.ts)) seals the keys
  with it. How much work `scrypt` does is fixed by the file's version and never read from the file, so a file can't make ARIA hang.
- The passphrase has at least 12 characters. ARIA doesn't keep it, and can't open the file without it.
- The sealed part also holds a fingerprint of the rest of the file. If someone changed a server's address in the file, the fingerprint is
  wrong and ARIA imports no keys: otherwise your token would go to that address.
- Someone who does know the passphrase can't hide anything among the keys either. A server's keys have to be exactly what the file says is missing from
  it, or they stay out. What only passes for a key, such as another `PATH`, is shown in *Check these* for what it is.
- A key in the file replaces the same key here, with Add too. Undo brings the old one back.
- A key only stays with the address or program it was for. If the file gives your server "docs" another address and no key, your token for "docs"
  is dropped rather than sent there, as the import from Copilot CLI already does. The same goes for the keys of the cloud voice and of ntfy. The
  preview names the keys that go, with Add too.
- You can import without the passphrase: everything but the keys then comes along.
- While the keyring is locked, ARIA can't read your keys. The export says so, and doesn't leave them out without a word. It also names a key it
  can't put in a file.
- Without a keyring on Linux, ARIA has nowhere to keep them. The dialog says so, as Customize does.

Without keys in the file, the result lists which ones to enter again. Two things that aren't keys by name are treated as one: the ntfy
topic (whoever knows it can read your alerts), and a server's arguments, address or variables when they look like they hold a token
([redact.ts](../packages/core/src/util/redact.ts) knows the shapes). An argument like that has a stand-in in the file, and its server comes in turned off.

### A settings file is as powerful as a script

It can say which commands run without asking, which programs start, what ARIA's prompts say, and where your alerts go. So a file from someone
else can take over a computer. Therefore:

- **Check these** lists, in full and never cut: rules that run a command on their own, a sandbox that's off or looser, extra hosts and folders,
  programs a server starts, addresses ARIA sends to, the Telegram chat that may give ARIA orders, tools set to Auto, and changed prompts and
  routines. With Overwrite also the *Never* and *Ask* rules it removes, since that loosens things too. The button stays grey until you tick it,
  as with workflow changes on a pull request (D43).
- **From another device** export, import and undo are `sensitive` (D107): they need the PIN, and a *Look only* device can't do them.
- **Nothing hides.** A character you can't see, such as one that turns the text after it around, shows as a mark, and a command rule with one is left out.
  Of an entry that's in the file twice, the first one counts.
- **ARIA itself can't do it.** There is no chat tool for it, so text in a repository or an email can't start an import.
- **Rules that mark notifications as read** start in preview again, as every new one does (D100).
- **On a server** a file can't turn the sandbox off, since tasks run only inside it there.
- **The log** gets the groups and the numbers, never what's in them.

### Changes by file

New files are in `packages/core/src/transfer/`.

| File | Change |
| --- | --- |
| `format.ts` | The file's shape (zod), its version, its size limit |
| `places.ts` | Projects and folders to names that travel, and back |
| `collect.ts` | This ARIA's settings in the file's form |
| `fit.ts` | What of a file can be on this computer, and why the rest can't |
| `merge.ts`, `merge-lists.ts`, `keys.ts` | What each group becomes, with Add and with Overwrite. Pure. |
| `risks.ts` | *Check these* |
| `apply.ts` | Makes this ARIA what `merge.ts` says, and *Yes, both* |
| `transfer.ts` | Export, check with a token, import |
| `coverage.ts` | Every setting ARIA stores: the group it's in, or why it stays |
| `secrets.ts` | The keys: what's sealed, whether it fits the file, and what it changes here |
| `seal.ts` | The passphrase |
| `copy.ts` | The copy before an import, and Undo |
| [config.ts](../packages/core/src/integrations/config.ts), [integrations.ts](../packages/core/src/integrations/integrations.ts) | `importServers` and `importSetup`, and the fix below |
| [engine.ts](../packages/core/src/engine.ts) | `settingsSummary`, `exportSettings`, `checkSettings`, `importSettings`, `undoSettingsImport`; thin, since it's long already |
| [actions.ts](../packages/core/src/api/actions.ts), [channels.ts](../packages/protocol/src/channels.ts), [index.ts](../packages/protocol/src/index.ts), [client.ts](../packages/protocol/src/client.ts) | Those as actions: the summary, with numbers and names only, is `look`, and the other four are `sensitive`. `saveSettingsFile` and `openSettingsFile` are `pc`, for the dialogs. |
| [server.ts](../packages/core/src/lan/server.ts) | `checkSettings` in `LARGE_BODIES`: another device may send at most 1 MB otherwise |
| [pc-shell.ts](../apps/desktop/src/main/pc-shell.ts), [shell.ts](../apps/server/src/shell.ts) | The save and open dialogs; a server says it has no screen |
| [api.ts](../apps/desktop/src/renderer/src/web/api.ts) | A phone or browser downloads the file, or picks one of its own |
| [CustomizeData.tsx](../apps/desktop/src/renderer/src/components/CustomizeData.tsx), [settingsIndex.ts](../apps/desktop/src/renderer/src/settingsIndex.ts), [SettingsTransfer.tsx](../apps/desktop/src/renderer/src/components/SettingsTransfer.tsx) | The section and the two dialogs, its search words (*backup*, *move*, *new computer*). What they say is in [settings-transfer.ts](../apps/desktop/src/renderer/src/settings-transfer.ts), without the layout. |
| [ServerValues.tsx](../apps/desktop/src/renderer/src/components/ServerValues.tsx), [config.ts](../packages/core/src/integrations/config.ts) | The variables and headers of a server, one at a time (`envChanges`, `headerChanges`), and the names of what it still needs (`toEnter`) |

There is no new dependency and no change to the database.

In ARIA's app, the page of an ARIA on another computer can't download anything, on purpose ([view.ts](../apps/desktop/src/main/elsewhere/view.ts)).
There, Export says to open that ARIA in a browser.

### A bug to fix first

`McpConfigStore.saveServer` lost the secret environment variables of a server that starts a program. Saving one with `API_TOKEN` kept the
name in `secretEnvKeys` but not the value, so the server started without it ([config.ts](../packages/core/src/integrations/config.ts)). Nobody met it,
because the form in Customize has no field for variables and Copilot's import takes another path. Fixed in phase 1, with a test.

## Phases

| Phase | What | Size | Done when |
| --- | --- | --- | --- |
| 1, built | The bug above. Then the engine: the file, `places.ts`, export, check and import for every group but the keys, with Add and Overwrite | L | A test moves a fully set-up ARIA into an empty one, and an export of that one says the same. After an Overwrite of a full one too. |
| 2, built | Keys and tokens with a passphrase, the copy, and Undo | M | A test undoes an Overwrite, and every setting and key is as it was |
| 3, built | The window: the section, both dialogs, other devices, and a field for a server's variables in Customize, since there was none to enter a missing key in | M | You can move your settings between two computers |
| 4, built | *Coming from another computer?* in Getting Started, the setup checklist and `/setup`; the manual (chapters 14 and 15, and where others touch it) with its PDF, `SECURITY.md`, the release note | S | Someone new finds it on the first start |

Phases 1 to 3 together are the first version worth trying.

Phase 2 also fixed a bug that was there before it. Replacing your Telegram bot's token by another one failed on the old bot's place in its messages, and
after that every change of a setting such as Focus mode failed too, until ARIA was started again.

## Tests

- **Nothing forgotten** ([settings-coverage.test.ts](../packages/core/test/settings-coverage.test.ts)). `coverage.ts` lists every stored setting, sealed key,
  table and `AttentionSettings` field. TypeScript refuses a new field that isn't in it, and the test compares it with the keys the code uses and a real
  database's tables. So whoever adds a setting has to decide whether it moves.
- **Core** ([settings-transfer.test.ts](../packages/core/test/settings-transfer.test.ts)), two engines in temporary folders: there and back; a second
  import changes nothing, with Add and with Overwrite; other project numbers and profile ids; a project, a folder and a model that aren't there;
  another system's folders; a server and a desktop; ARIA to Preview and back; both answers to *Will you keep using the other ARIA too?*; full lists.
- **Add** removes nothing, for every group. **Overwrite** removes exactly what the preview named: not Copilot CLI's servers, a built-in or running
  routine, the last profile, a project, or a group that isn't ticked or isn't in the file. A note added after the check brings the preview back.
- **Undo** ([settings-undo.test.ts](../packages/core/test/settings-undo.test.ts)) after Add and after Overwrite: the stored rows are what they were, one
  by one; a live *Mark as read* rule still live; after ARIA stopped halfway; a second import replaces the copy; other groups stay as they are.
- **Keys** ([settings-keys.test.ts](../packages/host/test/settings-keys.test.ts)), two computers that seal with keys of their own, put together as the
  app does it: there and back, a wrong passphrase, a changed file, things hidden among the keys, a locked keyring and none, and Undo.
- **Hostile files**: not JSON, too large, a newer version, unknown fields, `__proto__`, invisible characters in a name, a broad Auto rule, a
  folder with passwords, a wrong passphrase, a changed server address next to sealed keys, and one without keys for a server whose token is here.
  And one with more in a server than ARIA keeps: the list of servers is read as a whole, so it would have cost you all of them at the next start.
- **No secrets**: an export without a passphrase, of an ARIA with a fake one of every key, contains none of them. Neither does the log.
- **The action table** (`api-actions.test.ts`, `ui-lan.spec.ts`): the seven new actions with their levels.
- **The window** ([settings-transfer.test.tsx](../apps/desktop/test/settings-transfer.test.tsx)): every setting that can move has a name, *Check these*
  and what Overwrite removes are shown whole, and a tick counts only for what was shown.
- **Scripted UI** ([ui-settings-transfer.spec.ts](../apps/desktop/e2e/ui-settings-transfer.spec.ts)): export with and without keys, Add, Overwrite, a wrong
  passphrase, Undo, *Check these* keeps the button grey, a missing variable entered with Edit; on a phone with the PIN.
- **By hand**: from your Windows PC to a Linux one or a server, with a real tracker and a real MCP server.

## Left for later

- **Keeping two ARIAs the same all the time.** That needs a place both can reach, and an answer for when both changed.
- **Straight from one ARIA to another**, without a file, for ARIAs the app already knows (D125).
- **Installing your plugins** from the result with a click. It's in the list first.
- **Settings that wait** for a project and apply by themselves once you clone it. Until then you import the file again.
- **Add for one group and Overwrite for another** in one go. Until then: import twice, with other groups ticked.
- **`aria settings export`** in a server's terminal. The server's page does it in a browser.
