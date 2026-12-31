# Plan: open an email in a window of its own

> Status: built · 2026-12-31, D127 in [the decisions log](../PLAN.md#03-decisions-log). The command was tried by hand on the user's PC; ARIA's own
> button isn't tried on Windows yet.

**In short:** *Open in Outlook* opens a tab in the browser. The wish was to open the email in the Outlook installed on the PC. The **new
Outlook** offers no way to do that, so this is the next best: the email's page in an Edge window of its own, without tabs or an address bar.
It's a choice in Customize. Without it, everything stays as it is.

## What was tried

| Way | Result |
| --- | --- |
| Outlook's own link, `ms-outlook://emails/message/open?restID=<id>`, as Microsoft's To Do app is said to use on an iPhone | Tried on the user's PC with the new Outlook: doesn't open the email |
| Edge with `--app=<link>` | Tried on the same PC: works |
| A switch of the new Outlook's program (`olk.exe`) | None that opens an email, in the lists a search found |

Microsoft's own pages couldn't be reached while writing this, only search excerpts of them.

## What you'd get

One new setting, in Customize › Proactive › Outlook, on Windows: **Open emails in**

- **The browser** (the default, as now)
- **A window of its own (Microsoft Edge)**

| Where you click | With the window chosen |
| --- | --- |
| An email's card, My work, Prepared for you, a link to an email in the chat | The window |
| The app on Windows, showing an ARIA on another computer or a server | The window, on the PC you're sitting at |
| Edge isn't there, or doesn't start | The browser |
| Linux, your phone, another browser | A page, as now |

The browser stays the default because the window uses Edge's sign-in. Whoever reads mail in another browser would get a sign-in page after an
update, without having asked for anything.

## How it works

1. Every link the app opens goes through `openExternal` in [index.ts](../apps/desktop/src/main/index.ts), those of an ARIA elsewhere too. It gets
   one extra question: is this an Outlook web link, on Windows, with the window chosen?
2. If so, ARIA looks for `msedge.exe` in the three folders Edge installs in, and starts it with `--app=<link>`.
3. If it isn't there or doesn't start, the link goes to the browser.

ARIA needs no new permission and no extra call to Microsoft 365, and emails from before the update work too.

**Safety:** only a link that passes `validateOutlookWebLink` ([outlook.ts](../packages/core/src/watchers/outlook.ts)) gets this far. It's handed to
Edge as one argument, not through a command line, so nothing in it can become another switch or a command.

**Not a window of ARIA itself:** you'd have to sign in to Microsoft 365 inside ARIA, and ARIA would then hold that sign-in.

## Where it goes

| Part | Change |
| --- | --- |
| `mail-window.ts` (new), in `apps/desktop/src/main` | Finds Edge, starts it, and says whether it did |
| [index.ts](../apps/desktop/src/main/index.ts) | The question in `openExternal` |
| [protocol/index.ts](../packages/protocol/src/index.ts) | `outlookOpenIn?: "browser" \| "window"` in the attention settings, next to the other Outlook ones |
| [app-shell.ts](../packages/protocol/src/app-shell.ts), [app-file.ts](../apps/desktop/src/main/elsewhere/app-file.ts) | The same for an app without an ARIA of its own, as *start at login* has it |
| [CustomizeProactive.tsx](../apps/desktop/src/renderer/src/components/CustomizeProactive.tsx), [AppSettings.tsx](../apps/desktop/src/renderer/src/shell/AppSettings.tsx) | The choice, on Windows only |
| [The manual](manual/06-proactive.md), [its settings list](manual/14-settings-reference.md), the decisions log | A few lines each. The release note comes with the version that has it. |

It's a small change, for one pull request.

### Tests

- **The question:** an Outlook link with the window chosen goes to Edge. Another site, a lookalike address, Linux and the browser setting don't.
- **The fallback:** no Edge, or one that doesn't start, opens the browser once.
- **The setting:** it's kept after a restart, with an ARIA here and without one.
- **In the app:** under the test hooks nothing starts. What would have opened is recorded, as pages are now.
- **By hand, on Windows:** Edge open, Edge closed, and an email from the app on another ARIA.

## Risks

| Risk | What limits it |
| --- | --- |
| Edge opens the window in the wrong profile (private instead of work) | Not checked. If it happens, the setting could name the profile. |
| Edge isn't signed in | You sign in once, in that window. |
| Microsoft's page changes, or Edge drops `--app` | The browser setting. |

## Left out: classic Outlook

Classic Outlook can probably open the email itself. The web link holds the 70-byte ID it uses (tried on a sample), and its automation interface
opens an email by that ID (`GetItemFromID`, then `Display`). The user has the new Outlook, so it can't be tried here. If someone asks for
it, it becomes a third choice in the same setting.
