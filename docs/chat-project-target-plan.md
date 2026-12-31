# Plan: show which project a chat message starts a session in

> Status: proposed, nothing built · 2026-12-31

## The problem

You ask ARIA in the main chat to do something for a project. ARIA starts a session under that project, but the chat
doesn't make that clear:

- **Before you send**, nothing shows that ARIA recognised a project in your words. The composer knows `@task` and
  `/command`, and has nothing for projects.
- **While ARIA works**, the chat says "Starting a task…", without the project.
- **After it started**, the project is a grey `· name` behind the task's title. Nothing says that this is a new session, that
  it sits under that project in the sidebar, or which of your words led there.

### How it works today

1. Your message goes to ARIA's model as plain text (`sendMessage` in [engine.ts](../packages/core/src/engine.ts)).
2. The model decides whether to start a session. It picks the project itself, usually after `list_repos`
   ([templates.ts](../packages/core/src/prompts/templates.ts) tells it to resolve vague names, and to ask if it can't).
3. It calls `start_task` with a project name, and `resolveProject` in the engine looks that name up: the exact name, else
   the only project whose name contains it, else an error.
4. The session starts straight away. Only under **Ask me** (Customize › Models & budget) do you get a card with **Start** first.

Three things follow from this:

- **ARIA never checks the project against your words.** Cloning, creating a repository and saving a memory are checked against
  your message. The project of a session isn't, so a wrong guess simply starts.
- **Two projects with the same name:** `resolveProject` takes the first and says nothing. Names aren't unique, only folders are.
- **The window can't know for certain before you send.** "What does the README of billing say?" names a project and starts
  nothing. Anything shown before sending has to be worded as "if", unless you picked the project yourself.

## The solutions

| | What you see | When | Certain? | Size |
|---|---|---|---|---|
| **A. Say what happened** | "New session in billing" on your message and on the card, and a way to correct it | After | Yes, it's what the engine did | Small |
| **B. Project chip in the composer** | The project ARIA matched, and the words it matched, while you type. You can change or pin it | Before | A match is a hint, a pinned project is enforced | Medium |
| **C. Ask when unsure** | A card with **Start in…** when your words don't point at one project | Between | Yes, you decide | Medium |

**Recommendation: build all three, in the order A, B, C.** Each is useful alone. A fixes "what did it do?", B fixes "did it
understand me?", and C stops the wrong guesses. If you want only one, take **B**: it's the direct answer to the question.

### A. Say what happened

```
                              ┌──────────────────────────────────────────┐
                              │ fix the failing invoice test in billing  │
                              └──────────────────────────────────────────┘
                                  ↳ New session in billing · Fix invoice test

┌ NEW SESSION IN [▣ billing]                                    Running  14:05 ┐
│ Fix invoice test                                                             │
│ 12s · Standard · aria/fix-invoice-test            [Open] [Reply] [Stop] [⋯]  │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Under your message:** a line like the one that already says "Message to …" when you reply to a task. A click opens the
  session. If one message started two sessions, there are two lines.
- **On the task card:** the project becomes a visible label. A click shows the project in the sidebar. A session in Chats says
  "New chat session (no project)".
- **While it starts:** "Starting a session in billing…" instead of "Starting a task…".
- **Wrong project?** In the card's menu: pick another project. ARIA stops this session and starts the same brief there, from that
  project's default branch. The stopped session stays until you discard it, so no work is lost.

**Changes**

- `ChatItem` in [index.ts](../packages/protocol/src/index.ts): `started?: { taskId, repoId, repoName, title }[]`. Optional, so older
  messages need no migration.
- [engine.ts](../packages/core/src/engine.ts): remember the ID of the message ARIA is answering, and add to it when
  `start_task` succeeds or a proposal is started. Not for routines, which have no message of yours. A message sent while
  ARIA is still answering the previous one needs care: the line must land on the right message.
- [engine.ts](../packages/core/src/engine.ts): the activity text of `start_task` takes the project from the call's arguments,
  after `resolveProject`, so it never shows a name that doesn't exist.
- [Chat.tsx](../apps/desktop/src/renderer/src/components/Chat.tsx) and
  [CardsTask.tsx](../apps/desktop/src/renderer/src/components/CardsTask.tsx): the line and the label, on a phone too.
- A new action `moveTask` in [actions.ts](../packages/core/src/api/actions.ts), using the existing cancel and start.

### B. Project chip in the composer

```
A match (a hint, dashed):
  ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐
  ╎ ▣ billing · from "billing"  ▾ ✕ ╎   A session for this would start here
  └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘
  │ fix the failing invoice test in billing                               ➤ │

Pinned (your pick, solid):
  [ ▣ billing ▾ ✕ ]   A session starts here

Two match:
  Which project?  [billing-api]  [billing-web]

None matches: no chip, only a small [+ Project] button
```

- **It quotes the words it matched**, so you see why it chose that project.
- **A match is a hint.** It goes to ARIA with your message, and ARIA can still answer without starting anything.
- **A pinned project is a rule.** You pin by picking from the chip's list, from **+ Project**, or from a new Projects group in the
  `@` list. Picking from `@` sets the chip and leaves no `@name` in the text, because `@name` already means a task. If ARIA
  then calls `start_task` for another project, the engine refuses and names yours.
- **A pin lasts for one message**, so it can't quietly steer a later, unrelated one.
- **✕** drops the match for this message.

**What counts as a match.** One plain function, no model call, so it runs on every key press and costs nothing:

1. A GitHub link to the project's code (`codeLinks` in [repo-links.ts](../packages/core/src/tasks/repo-links.ts) does this).
2. The project's full name or `owner/repo`, as whole words. Letter case, spaces, `-` and `_` don't matter:
   "garden castle defense" finds `garden-castle-defense`.
3. Several words in a row from a longer name, if only one project has them: "castle defense".

Never on part of a word or one short word. Hidden projects don't count.

**The project called "ARIA" is a special case.** "ARIA, what's running?" speaks to the assistant. A project whose name is the
assistant's only matches with a cue next to it ("in aria", "the aria repo", "aria project") or by `owner/repo`.
The same goes for names that are everyday words, such as `app`, `docs` or `test`.

**Changes**

- New `packages/protocol/src/project-match.ts`, shared by the window and the engine so both always agree. It returns the
  projects with the matched words.
- `SendMessageInput`: `projectId?: number | null` (a number is a pin, `null` is "you pressed ✕").
- [engine.ts](../packages/core/src/engine.ts): add a short line to what ARIA gets with the message ("The user picked project
  billing" or "These words match project billing"). Refuse `start_task` elsewhere while a project is pinned.
- [templates.ts](../packages/core/src/prompts/templates.ts): one rule on how to read that line. Someone who edited their ARIA prompt
  keeps their own text, so the refusal in the engine must not depend on it.
- `resolveProject`: also accept `owner/repo`, and give an error when two projects share a name, with their folders.
- [Chat.tsx](../apps/desktop/src/renderer/src/components/Chat.tsx) and
  [QuickPromptBar.tsx](../apps/desktop/src/renderer/src/components/QuickPromptBar.tsx): the chip. Not shown while you reply to
  a task or type a `/command`. The pin is kept with the draft.

Telegram has no composer. The engine runs the same match there, so ARIA gets the hint and the reply names the project.

### C. Ask when unsure

```
┌ ✦ Start this session in…                                              14:05 ┐
│ Fix invoice test                                                            │
│ You didn't name a project. ARIA's guess is billing-api.                     │
│ Project [ billing-api ▾ ]   Profile [ Standard ▾ ]                          │
│ [Start in billing-api]  [Dismiss]                                           │
└─────────────────────────────────────────────────────────────────────────────┘
```

When ARIA starts a session, the engine compares its project with your words, using the match from B:

| Your words | What happens |
|---|---|
| Name or pin this project | Starts straight away, as today |
| Name no project, but one of your last few messages or ARIA's last reply named this one ("yes, do that") | Starts straight away |
| Name no project at all | The card, with ARIA's guess filled in |
| Match several projects, or a different one | The card, with a line saying why |

- It's the **Ask me** proposal card with a project list added, so Start, Dismiss, "needs you" and the phone work already.
- **Setting** in Customize › Models & budget: "Check the project before a session starts": *When unsure* (default), *Always*,
  *Never*.
- Routines are left out: nobody is there to press Start, and you set them up yourself.

**Changes:** `startTask` in `taskToolDeps` ([engine.ts](../packages/core/src/engine.ts)), `propose` and `startProposal` in
[start.ts](../packages/core/src/tasks/start.ts) (take a project, and drop the base branch when it changes), `ProposalCard` in
[CardsTask.tsx](../apps/desktop/src/renderer/src/components/CardsTask.tsx), the setting.

**The risk is asking too often.** Vague names that ARIA resolves well today ("the castle game") would now get a card. That's why C
comes last: with B in use, the match has been tried on real messages first.

### Looked at and left out

- **Always confirm.** Clear, but one more click for every session. It's there as *Always* in C.
- **Only change the prompt**, so ARIA says "I'll start this in billing". Cheap, but the model can forget it, and it comes too late
  to stop anything. The label in A says the same and is always right.
- **Let the composer start the session itself**, without ARIA. The New session page does this already, with the project chosen.
- **Colour the matched words inside the text field.** A text field can't do that without a second layer behind it that has to
  stay aligned. Quoting the words in the chip gives the same answer.

## Order of work

1. **A**, plus the `resolveProject` fix for two projects with one name.
2. **B:** the match function and its tests first, then the engine, then the chip.
3. **C**, after using B for a while.

Each step is its own pull request, with a decision row in [PLAN.md](../PLAN.md) and an update of
[chapter 3 of the manual](manual/03-background-tasks.md).

## Tests

- **Match function:** letter case, `-`, `_` and spaces, `owner/repo`, links, part of a word, two matches, two projects with one name,
  hidden projects, the project called ARIA, everyday words.
- **Engine:** the line lands on the right message, also with two sessions or a second message sent meanwhile. A pinned project
  refuses another one. A pin is gone after its message. A routine is never asked. "Yes, do that" doesn't ask.
- **Move:** the old session stops and keeps its branch, and the new one starts from the other project's default branch.
- **Window:** scripted UI specs on the fake runtime (no AI credits) for the line, the label, the chip and the card, on a phone too.

## Questions for you

1. **All three, or only some?** Proposed: all three, one at a time, starting with A.
2. **Should a pin last one message?** Proposed: yes. The alternative keeps it until you press ✕, which suits a long talk about one
   project but is easy to forget.
3. **Should C ask when you name no project?** Proposed: yes, as *When unsure*. The alternative asks only when several
   projects match, which means fewer cards and more silent guesses.
