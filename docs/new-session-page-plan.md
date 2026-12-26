# Plan: New session opens a blank session page

> Status: planned · 2026-12-26, on top of `preview` (0.6.0-beta.9). Takes the next free decision number when it's built (D106 today).

## What you asked for

**+ New session** opens a popup. Other AI coding tools open an empty session page: you type what you want, the settings for that session are
right there, and the same page becomes the session. ARIA should work that way too.

## What's wrong with the popup

All of it is in [NewSessionDialog.tsx](../apps/desktop/src/renderer/src/components/NewSessionDialog.tsx):

1. **It blocks the window.** While it's open you can't look at the chat, another session or a diff to write your brief from.
2. **It forgets.** Escape, Cancel or a click next to it throws away everything you typed.
3. **It's a form.** Up to 12 fields have the same weight, and most are optional. The brief is only the second one.
4. **You can't pick a model.** Only a profile. For another model you start the session first and switch it after.

## What changes for you

```
┌ sidebar ─────────┬─ New session ───────────────────────────────────── [⤡] [✕] ┐
│ + New session  • │                                                            │
│ ARIA             │                  What should it do?                        │
│ My work          │   ┌────────────────────────────────────────────────────┐   │
│ …                │   │ Add a dark mode toggle to the settings page. Run   │   │
│                  │   │ the tests before finishing.                        │   │
│ CHATS          + │   │                                                    │   │
│                  │   │ [📎]                                      [Start ↵] │   │
│ PROJECTS       + │   └────────────────────────────────────────────────────┘   │
│ ▾ demo-app     + │    demo-app ▾    from main ▾    This PC ▾                  │
│     Fix login    │    Default ▾    Sonnet ▾    medium ▾    Autopilot ▾        │
│                  │    More options                                            │
│                  │                                                            │
│                  │    Own worktree and branch, in the sandbox. Never pushes.  │
└──────────────────┴────────────────────────────────────────────────────────────┘
```

- **A page, not a popup.** It opens where sessions open, at full width. The sidebar keeps working.
- **It becomes the session.** Start turns the page into that session, in the same place and at the same width. *Show the chat* puts the chat
  next to it, as in every session.
- **Your draft stays.** Open something else and come back: the text, files and settings are still there. A dot on **+ New session** says
  there is a draft. **Clear** empties it. A restart of ARIA loses it.
- **Enter starts it**, Shift+Enter makes a new line, as in the chat and in a session.
- **Escape or ✕** takes you back to what you had open. As everywhere in ARIA, Escape does nothing while the box you're in has text.

### Where each setting goes

| Setting | On the page |
| --- | --- |
| Project, branch to start from, where it runs | First row. For Chats and folder projects only the project shows. |
| Profile, mode | Second row |
| **Model and effort (new)** | Second row. They follow the profile until you change them, and count for this session only. |
| Agent, title, extra context, file by path, task tracker task, share to GitHub web & mobile | **More options** |
| Attach files | In the box: the button, paste, or drop anywhere on the page |

A setting under More options that isn't at its default also shows as a chip, so nothing you can't see affects the start. That includes an agent
that comes with the profile. More options is open from the start when you come in with something set there: an agent, or a rerun.

### Every way in opens the same page

| From | The page starts with |
| --- | --- |
| **+ New session**, and **Ctrl+N** (new) | The project of the session you have open, else the one you last started a session in, else the first |
| **+** on a project, or New session in Search | That project |
| **+** next to CHATS | Chats, titled "New chat" |
| Start session on an agent (Customize › Plugins & skills) | That agent |
| **Rerun with…** | Everything of the finished task, its project fixed |

With a draft there already, a **+** changes only its project (or agent) and keeps your text. **Rerun with…** gets a page of its own and leaves
your draft alone.

## How it's built

### The page is a fourth mode of the session pane

The pane shows a task, the inspector or My work. It gets a fourth mode, the new session, and `App.tsx` draws `NewSessionPage` for it.

Not chosen: a view of its own in the middle column, next to Customize and Time. Sessions live in the pane, so Start would jump from one
column to another. That view is also saved, so ARIA would reopen on an empty page.

### Three things the popup hid

The popup sat on top of everything, so nothing under it changed. A page replaces what was there:

1. **The chat's unsent message would be lost.** At full width the chat isn't drawn, and its composer keeps its text and files only while it is
   ([Chat.tsx](../apps/desktop/src/renderer/src/components/Chat.tsx)). That happens today with *Full width* too. Both move to the store. A
   session's composer already keeps its text, but not its files: those are kept as well.
2. **You can walk away while it starts.** Start may fetch a branch first, which takes seconds. The session then opens only if you're still on
   the page. "Starting" is kept in the store, so coming back can't start it twice.
3. **The width would leak.** The pane remembers full width until you close it. Leaving the page without starting puts back the width you had.

### Changes by file

| File | Change |
| --- | --- |
| `store.ts` | `newSession` becomes the draft itself (text, files, settings, starting), next to whether its page is open. What opens the pane goes through one function, so two modes can't be on at once. Removing the draft's project resets the project and keeps the text. |
| `NewSessionPage.tsx` | New, from `NewSessionDialog.tsx`, which goes. It reads and writes the store's draft and has no copy of its own. The settings stay native dropdowns: the keyboard works, and so do the tests. |
| `App.tsx` | The fourth mode, Ctrl+N, and Escape without its exception for the popup |
| `AttachmentStrip.tsx` | `useAttachments` can keep its files in the store |
| `Chat.tsx`, `SessionView.tsx` | Unsent text and files are kept |
| `Sidebar.tsx` | The dot, and **+ New session** shown as selected |
| `StartTaskInput`, [start.ts](../packages/core/src/tasks/start.ts) | Optional `model` and `reasoningEffort`, checked as a running session's switch is (`setModel`) and put over the profile's before the task starts. So a profile whose own model isn't available can still start on another one. |

Nothing changes in how a task runs: the worktree, sandbox, permissions, budget and card in the chat stay the same, and ARIA still isn't
involved (no Conductor cost). There is no change to the database.

## Phases

| Phase | What | Size |
| --- | --- | --- |
| 1 | The page instead of the popup, with today's settings, the draft that stays, and the three fixes above | M |
| 2 | Model and effort for one session, also filled in by Rerun with… | S |
| 3 | Ctrl+N, the project it starts with, the dot in the sidebar | S |

Each phase can go in a preview by itself. The popup goes in phase 1, without a switch to bring it back: ARIA Preview is where you try it, and
ARIA keeps the popup until the release.

## Tests

- **Unit.** The draft survives opening a session, My work and the inspector. A **+** keeps the text; a rerun leaves the draft alone. One pane
  mode at a time. A failed start keeps everything. Leaving while it starts doesn't open the session, and a second Start does nothing. Leaving
  restores the width. The chat's unsent text and files survive full width. A setting that isn't at its default shows as a chip.
- **Core.** A model and effort for one task go over the profile's, and the profile doesn't change. A model or effort that isn't available is
  refused. A profile on a model that isn't available starts with another one.
- **Scripted UI.** A new `ui-new-session.spec.ts`: write, leave, come back, start, and the page is the session. The specs that start a session
  keep working on the same test ids. Four need a change: `ui-phase6c`, `ui-phase6d`, `ui-actions` and `ui-tracker` open More options first
  for the title or the tracker task. `ui-cards` says the dialog is modal, which is no longer so.
- **By hand on Windows.** Both widths, the smallest window (760 px), paste and drop of an image, and Ctrl+N.

[PLAN.md](../PLAN.md) §5.2 and §5.3 change with phase 1, with a row in the decisions log.

## Your call

The plan goes with the first answer of each. None of them holds up phase 1's start.

| # | Question | Plan | Instead |
| --- | --- | --- | --- |
| 1 | After Start, does the session stay at full width? | Yes, like the tools you compared with | It moves next to the chat, as today |
| 2 | Does Enter start it? | Yes. It's quick, but a slip starts a session that costs credits. | Ctrl+Enter starts, Enter makes a new line |
| 3 | One draft, or several? | One | A list of drafts in the sidebar |

## Left for later

- Drafts that survive a restart.
- A list of branches to pick from. The branch stays a text field: a name, a GitHub link or `pr:<number>`.
- The microphone in the box, as in the chat.
- Saving the settings you picked as a new profile.
