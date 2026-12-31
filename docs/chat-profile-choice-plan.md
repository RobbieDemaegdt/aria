# Plan: make it easy to choose a session's profile from the chat

> Status: **proposal, nothing is built** · 2026-12-31

## The problem

You ask ARIA in the chat for a session in a project, and it's hard to say which worker profile it should run on. Under **Me**
(the default in Customize › Models & budget):

- **Nothing offers your profiles.** The composer lists projects after `#`, tasks after `@` and commands after `/`. A profile's name
  you have to remember and type, as in "use Deep".
- **You see the profile only after the session has started**, on its card.
- **ARIA guesses from single words**, and gets it wrong both ways. Tried on the code with the profiles Default, Quick and Deep:

| Your message | Runs on | The card says |
|---|---|---|
| "the deep copy in #billing loses the dates, fix it" | **Deep** | "You asked for Deep." |
| "fix the quick start guide of #billing" | **Quick** | "You asked for Quick." |
| "refactor auth in #billing, use the strongest model" (ARIA's model passes Deep) | **Default** | "Default: you didn't name a profile, so ARIA didn't use Deep." |

This is `matchProfile` and `forTask` in [profiles.ts](../packages/core/src/tasks/profiles.ts): plain code that reads your words. Under
**Me** it has the last say over ARIA's model. Under **ARIA, within my profiles** it still applies when ARIA itself picks Default.

Also, from reading [Chat.tsx](../apps/desktop/src/renderer/src/components/Chat.tsx): picking a profile under **Task profiles** in the
chat header makes it the default for all sessions **and** switches ARIA's own chat model to it. If you use that menu to choose for one
request, you get more than you meant.

## What you can do today

- **Say it:** "use Deep", or end the message with ", deep".
- **Let ARIA choose:** Customize › Models & budget, **ARIA, within my profiles**. It reads each profile's **Use it for** line, so write
  those well, and it says why on the card.
- **Choose on a card:** the same setting, **Ask me**. Every session ARIA starts waits on a card with a **Profile** list.
- **Skip ARIA:** the **+** on a project opens New session, which has a Profile list.

## First, a fix: a single word shouldn't decide

Tell apart what you **said** from what ARIA **guesses**:

- **Said** ("use Deep", "Deep profile", "(deep)", ", deep" at the end): applied, as today.
- **Guessed** (a word somewhere in the sentence, such as "deep copy" or "make it fast"): never applied by itself.

This is worth doing even if none of the ideas below are built. It changes some behaviour that today's tests expect on purpose, such
as "do a thorough investigation" starting on Deep.

## The ideas

| | What it is | When you choose | Size |
|---|---|---|---|
| **A. `!deep`** | Your profiles in a list while you type, and the one that will run | Before sending | Medium |
| **B. A profile per project** | billing always starts on Deep | Once | Small |
| **C. Ask when unsure** | A card, only when it isn't clear what you meant | Before it starts | Small to medium |
| **D. Change it on the card** | Pick another profile for a session that runs | After | Small to medium |

**Recommendation: the fix, then A, then B.** A answers the question while you type, as `#project` did for
[projects](chat-project-target-plan.md). B means that for most sessions you don't have to answer it at all. C and D only if still
needed.

### A. `!deep` in your message

```
You type ! and get your profiles:

  ┌──────────────────────────────────────────────────────────────┐
  │ !default   Everyday tasks.                   Sonnet · medium │
  │ !quick     Small fixes, docs and renames.    Haiku · low     │
  │ !deep      Features and refactors.           Opus · high     │
  └──────────────────────────────────────────────────────────────┘
  │ fix the invoice test in [#billing] !                       ➤ │

Picked, it's a label like #billing:

  │ fix the invoice test in [#billing] [!deep]                 ➤ │
  If this starts a session, it starts in billing with Deep

Without a !, the same line says what would run:

  If this starts a session, it starts in billing with Default · [!quick] [!deep]
```

- **`!deep` is a choice ARIA can't change**, held by the engine for that message, as `#billing` is. Two in one message allow both, as
  two projects do. Under **Ask me**, the card comes with it filled in.
- **A guess is offered there**, not applied: "Sounds like Deep: [!deep]". One click takes it.
- **Under the other two settings** the line says who picks ("ARIA picks the profile"), with the same buttons.
- **The line appears when the project line does**, or when there's a `!`. A question such as "what's running?" gets no line.
- **Why `!`:** `#` is a project, `@` a task, `/` a command. `!deep` counts only when you have a profile of that name, so "Done!" and
  "!important" stay text. A name with spaces takes `-`: `!ci-fix`.
- **It's part of the text**, so it also works from the quick prompt bar, a phone and Telegram.

**Changes:** move the matching to a new `packages/protocol/src/profile-match.ts`, so the window and the engine read a message the same
way (as `project-match.ts` does). The list and the line go in
[ProjectRefs.tsx](../apps/desktop/src/renderer/src/components/ProjectRefs.tsx), used by
[Chat.tsx](../apps/desktop/src/renderer/src/components/Chat.tsx) and
[QuickPromptBar.tsx](../apps/desktop/src/renderer/src/components/QuickPromptBar.tsx). `forTask` holds the `!` choice.

### B. A profile per project

```
  billing  ⋯
  ┌─────────────────────────────┐
  │ Sessions here start with    │
  │ ○ The default (Default)     │
  │ ○ Quick                     │
  │ ● Deep                      │
  └─────────────────────────────┘
```

- Set it once, in the project's menu in the sidebar, next to its GitHub account.
- **What you say still wins:** `!quick`, then "use Quick", then the project's profile, then the default.
- The card says "Deep: billing's profile." New session preselects it too.
- [PLAN.md §4.12](../PLAN.md#412-model-and-reasoning-control) already describes this, but it was never built.

**Changes:** a column on `repos` ([migrations.ts](../packages/core/src/store/migrations.ts)), the project's profile as the fallback in
`forTask`, the menu in [Sidebar.tsx](../apps/desktop/src/renderer/src/components/Sidebar.tsx),
[newSession.ts](../apps/desktop/src/renderer/src/newSession.ts), and the settings export
([coverage.ts](../packages/core/src/transfer/coverage.ts)). A deleted profile falls back to the default.

### C. Ask when unsure

Show the card that **Ask me** already has, but only when:

- your words sound like a profile but you didn't say it ("do a thorough review"), or
- ARIA picks a profile other than the default, and your words don't name it.

So "use the strongest model" asks "Deep?" instead of quietly running on Default. Routines are never asked, as nobody is there to press
**Start**. The risk is asking too often, which is why this comes after A and B.

**Changes:** `startTask` in [engine.ts](../packages/core/src/engine.ts) decides when to propose. The card and its Start already exist.

### D. Change it on the card

Click **Default · Sonnet · medium** on a session's card and pick another profile. It switches the model and effort from the session's
next turn, as **Switch** in the session view does today, and the work so far stays. Mode, budget and extra instructions would stay
those of the old profile, and the list says so.

**Changes:** [CardsTask.tsx](../apps/desktop/src/renderer/src/components/CardsTask.tsx), and an action that switches the model and
records the new profile's name.

## Looked at and left out

- **Remember the last profile used in each project.** It picks behind your back, which ARIA doesn't do. B is the version you set.
- **Make Ask me the default.** One more click for every session.
- **Only tell ARIA more in its prompt.** The code has the last say over the profile, so the table at the top wouldn't change.

## Order of work

1. **The fix.**
2. **A:** the `!` reference in the engine, then the list and the line. They ship together: a label that looks fixed has to be fixed.
3. **B.**
4. **C** or **D**, only if still needed.

Each is a pull request of its own, with a decision row in [PLAN.md](../PLAN.md) and an update of
[chapter 10 of the manual](manual/10-models-and-budget.md).

**Tests:** the three messages in the table at the top; `!deep`, "Done!", "!important", two `!` in one message and a removed profile;
`!` over the project's profile over the default, under all three settings; scripted UI specs on the fake runtime for the list and
the line.

## To decide

1. Which ideas to build.
2. Is `!` the right marker?
3. Should the header menu stop changing ARIA's chat model when you pick a task profile?
