# Plan: New session opens a blank session page

> Status: built · 2026-12-26, on top of `preview` (0.6.0-beta.9), D106 in [the decisions log](../PLAN.md#03-decisions-log). Still to do before a
> tag: the checks by hand on Windows, below.

## What you asked for

**+ New session** opens a popup. Other AI coding tools open an empty session page: you type what you want, the settings for that session are
right there, and the same page becomes the session. ARIA should work that way too.

## What's wrong with the popup

This describes ARIA before phase 1:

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
| **Model and effort (new)** | Second row. They follow the profile until you change them, and count for this session only. Another profile brings its own again. Its budget and instructions stay. |
| Agent, title, extra context, file by path, task tracker task, share to GitHub web & mobile | **More options** |
| Attach files | In the box: the button, paste, or drop anywhere on the page |

A setting under More options that isn't at its default also shows as a chip, so nothing you can't see affects the start. That includes an agent
that comes with the profile. More options is open from the start when you come in with something set there: an agent, or a rerun.

### Every way in opens the same page

| From | The page starts with |
| --- | --- |
| **+ New session**, and **Ctrl+N** | The project of the session you have open, else the one you last started a session in, else the first. Chats doesn't count: it has its own **+**. |
| **+** on a project, or New session in Search | That project |
| **+** next to CHATS | Chats, titled "New chat" |
| Start session on an agent (Customize › Plugins & skills) | That agent |
| **Rerun with…** | Everything of the finished task, its project fixed |

With a draft there already, **+ New session** opens it as it was, and another **+** changes only its project (or agent) and keeps your text. A
project alone isn't a draft: a page you left empty picks its project again. **Rerun with…** gets a page of its own and leaves
your draft alone.

## How it's built

### The page is a fourth mode of the session pane

The pane shows a task, the inspector or My work. It gets a fourth mode, the new session, and `App.tsx` draws `NewSessionPage` for it.

Not chosen: a view of its own in the middle column, next to Customize and Time. Sessions live in the pane, so Start would jump from one
column to another. That view is also saved, so ARIA would reopen on an empty page.

### What the popup hid

The popup sat on top of everything, so nothing under it changed. A page replaces what was there:

1. **The chat's unsent message would be lost.** At full width the chat isn't drawn, and its composer keeps its text and files only while it is
   ([Chat.tsx](../apps/desktop/src/renderer/src/components/Chat.tsx)). That happened with *Full width* too. Both are kept now. A session's
   composer already kept its text, but not its files: those are kept as well.
2. **You can walk away while it starts.** Start may fetch a branch first, which takes seconds. The session then opens only if you're still on
   the page. "Starting" is kept in the store, so coming back can't start it twice.
3. **The width would leak.** The pane remembers full width until you close it. Leaving the page without starting puts back the width you had.

Two more showed up in the first screenshots, both also there for a session at full width: the sidebar grew from 260 to 405 px, and a text box
that came back was drawn several times too tall.

### Changes by file

| File | Change |
| --- | --- |
| [newSession.ts](../apps/desktop/src/renderer/src/newSession.ts) | New: the draft, what it comes down to with your projects and profiles, and what Start sends. Pure, so the tests hold it. |
| [store.ts](../apps/desktop/src/renderer/src/store.ts) | The two drafts (yours and a rerun's), which page is open and what was open before it. Everything that opens the pane leaves the page first, so two modes can't be on at once. Removing the draft's project resets the project and keeps the text. |
| [NewSessionPage.tsx](../apps/desktop/src/renderer/src/components/NewSessionPage.tsx) | New, in place of `NewSessionDialog.tsx`. It has no copy of the draft. The settings stay native dropdowns: the keyboard works, and so do the tests. |
| `App.tsx`, `Sidebar.tsx` | The fourth mode, Escape without its exception for the popup, **+ New session** shown as selected, Ctrl+N and the dot. Ctrl+N does nothing behind the tour or a dialog. |
| `AttachmentStrip.tsx` | `useAttachments` can keep its files in the store |
| `Chat.tsx`, `SessionView.tsx` | Unsent text and files are kept |
| `StartTaskInput`, [start.ts](../packages/core/src/tasks/start.ts), [profiles.ts](../packages/core/src/tasks/profiles.ts) (phase 2) | Optional `model` and `reasoningEffort`, put over the profile's before the task starts (`Profiles.onModel`). So a profile whose own model isn't available can still start on another one. One check, `checkedModel`, for these, a saved profile and a running session's switch. The session notes what you picked. |
| The same (phase 2) | `agent: null` is the default coding agent. Picked over a profile's own agent it was ignored: the profile's ran. The Start of a task ARIA proposes had the same fault. |

Nothing changes in how a task runs: the worktree, sandbox, permissions, budget and card in the chat stay the same, and ARIA still isn't
involved (no Conductor cost). There is no change to the database.

## Phases

All three are built.

| Phase | What | Size |
| --- | --- | --- |
| 1 | The page instead of the popup, with today's settings, the draft that stays, and the three fixes above | M |
| 2 | Model and effort for one session, also filled in by Rerun with… | S |
| 3 | Ctrl+N, the project it starts with, the dot in the sidebar | S |

Each phase can go in a preview by itself. The popup goes in phase 1, without a switch to bring it back: ARIA Preview is where you try it, and
ARIA keeps the popup until the release.

## Tests

- **Unit** ([new-session.test.tsx](../apps/desktop/test/new-session.test.tsx)). The draft survives opening a session, My work and the
  inspector. A **+** keeps the text; a rerun leaves the draft alone. One pane mode at a time. A failed start keeps everything. Leaving while
  it starts doesn't open the session, and a second Start does nothing. Leaving restores the width. A setting that isn't at its default shows
  as a chip.
- **Scripted UI** ([ui-new-session.spec.ts](../apps/desktop/e2e/ui-new-session.spec.ts)). Write, leave, come back, a start that fails, start, and
  the page is the session. The chat's unsent text survives, and neither the sidebar nor a text box changes size. The specs that start a
  session kept working on the same test ids; `ui-phase6c`, `ui-phase6d`, `ui-actions` and `ui-tracker` open More options first, and
  `ui-phase6c` clicks *Show the chat* to see a card after Start.
- **Core** ([model-pick.test.ts](../packages/core/test/model-pick.test.ts)). A model and effort for one task go over the profile's, and the
  profile doesn't change. A model or effort that isn't available is refused. A profile on a model that isn't available starts with another
  one. The default coding agent, picked over a profile's own, holds: for a session, a rerun and a proposal.
- **By hand on Windows.** Both widths, the smallest window (760 px), paste and drop of an image, and Ctrl+N.

## Your call

It is built with the first answer of each. You can still change any of them.

| # | Question | Built | Instead |
| --- | --- | --- | --- |
| 1 | After Start, does the session stay at full width? | Yes, like the tools you compared with | It moves next to the chat, as today |
| 2 | Does Enter start it? | Yes. It's quick, but a slip starts a session that costs credits. | Ctrl+Enter starts, Enter makes a new line |
| 3 | One draft, or several? | One | A list of drafts in the sidebar |

## Left for later

- Drafts that survive a restart.
- A list of branches to pick from ([plan](branch-picker-plan.md)). Until then the branch is a text field: a name, a GitHub link or `pr:<number>`.
- The microphone in the box, as in the chat.
- Saving the settings you picked as a new profile.
