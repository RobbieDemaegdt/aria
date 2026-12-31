# Plan: show which project a chat message starts a session in

> Status: **B and A are built** (D128, D129) · 2026-12-31 · C is not built. You want to see the project **before** you send, so B leads, with the
> project highlighted in your text and `#project` as a reference

## The problem

You ask ARIA in the main chat to do something for a project. ARIA starts a session under that project, but the chat
doesn't make that clear:

- **Before you send**, nothing shows that ARIA recognised a project in your words. The composer knows `@task` and
  `/command`, and has nothing for projects.
- **While ARIA works**, the chat says "Starting a task…", without the project.
- **After it started**, the project is a grey `· name` behind the task's title. Nothing says that this is a new session, that
  it sits under that project in the sidebar, or which of your words led there.

### How it worked before B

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
| **B. Highlight and `#project`** (first) | The project lights up in your text while you type. `#billing` is a fixed reference to it | Before you send | A plain word is a hint, a `#` reference is enforced | Medium |
| **A. Say what happened** | "New session in billing" under your message and on the card, and a way to correct it | After | Yes, it's what the engine did | Small |
| **C. Ask when unsure** | A card with **Start in…** when your words don't point at one project | Between | Yes, you decide | Medium |

**Recommendation: B first, then A.** B answers "did ARIA understand which project I mean?" while you can still change the message. A
confirms it afterwards. C is optional, and may not be needed once `#` is there.

### B. Highlight and `#project`

```
You type a project's name in plain words. ARIA recognises it: a dotted underline.

  │ fix the failing invoice test in billing                               ➤ │
                                    ·······
  Looks like project billing · [Use #billing]

You type # and pick from the list:

  ┌───────────────────────────────────────────────┐
  │ ▣ #billing          acme/billing              │
  │ ▣ #billing-web      acme/billing-web          │
  └───────────────────────────────────────────────┘
  │ fix the failing invoice test in #bil                                  ➤ │

It's a reference now: a filled label.

  │ fix the failing invoice test in [#billing]                            ➤ │
  If this starts a session, it starts in billing
```

**Two levels, and they look different:**

| | Plain words: "billing" | Reference: `#billing` |
|---|---|---|
| Looks like | Dotted underline | Filled label |
| Means | "ARIA recognises this" | "This project, no other" |
| What ARIA gets | A hint | The exact project |
| Session in another project | Possible | Refused by the engine |

- **The line under the text field** says it in words, so it doesn't depend on colour alone. It also works for a screen reader. While
  there's a match, it takes the place of the keyboard tips, and it shows on a phone too.
- **Use #billing** turns the plain words into the reference with one click.
- **No match, no highlight.** That is a signal too: ARIA doesn't recognise a project in your message yet.
- **Several projects:** "make the same change in `#api` and `#web`" may start a session in both, and in no other project.
- **It lasts for one message**, because it's part of the text. Delete the `#`, and the rule is gone.
- **Your sent message keeps the label**, so you can look back at it.
- It never promises a session. "What's in the README of `#billing`?" is a question, and ARIA just answers it for that project.

#### Why `#` and not `@`

| | `@billing` | `#billing` |
|---|---|---|
| Used today | Yes: `@task` at the start of a message goes straight to that task and skips ARIA | No |
| Clash | A task and a project can have the same name. `@billing fix this` would then reach the wrong one | Only with numbers such as `#123`, for an issue or a tracker task |

So **`@` is a task, `#` is a project**. A `#` only counts when a project really has that name, so `#123` and `#todo` stay plain
text, and a name of only digits can't be a reference. If you type `@` out of habit at the start of a message, the list also shows
your projects under the tasks, and picking one writes `#billing`.

#### How a reference is written

- The project's name, with `-` for spaces: `#Garden-Castle-Defense`. Letter case doesn't matter.
- Two projects with one name: the list offers `#owner/repo` for each, or the parent folder's name with it when there's no GitHub remote.
  The short form then isn't a reference, because it doesn't say which one.
- `#` starts a reference at the start of the message or after a space or a bracket, never inside a word or a link.

**The reference is the text itself.** Nothing extra is sent with the message, so it works the same from the quick prompt bar, a phone,
Telegram and a kept draft.

#### What counts as a match in plain words

One plain function, no model call, so it runs on every key press and costs nothing:

1. A GitHub link to the project's code (`codeLinks` in [repo-links.ts](../packages/core/src/tasks/repo-links.ts) finds these).
2. The project's full name or `owner/repo`, as whole words. Letter case, spaces, `-` and `_` don't matter:
   "garden castle defense" finds `garden-castle-defense`.
3. Several words in a row from a longer name, if only one project has them: "castle defense".

Never on part of a word or one short word. Hidden projects don't count. When words match several projects, the line asks
"Which project?" with a button for each.

**The project called "ARIA" is a special case.** "ARIA, what's running?" speaks to the assistant. In plain words, a project with the
assistant's name only matches with a cue next to it ("in aria", "the aria repo", "aria project"). Names that are everyday words, such
as `app`, `docs` or `test`, need "repo" or "project" next to them: "in the docs" is usually not about a project. `#aria` always
works: there you say it yourself.

#### Can a text field show a highlight?

Yes. The first version of this plan left it out, because a text field can't colour part of its text. The usual way
round it is a second layer behind the field, with the same text, that draws only the underline and the label. A prototype in the
Chromium that Playwright uses kept both layers aligned over several lines, scrolled to the end, and with a visible scrollbar.

Three things to hold on to:

- **Only decoration, no size.** The highlight must not make letters wider (no bold, no padding), or the layers drift apart.
- **The same font on both layers**, also on a phone, where [styles.css](../apps/desktop/src/renderer/src/styles.css) makes a text field 16px.
- **Not tried yet:** Safari on an iPhone, and Windows with display scaling. If a layer can't be kept aligned somewhere, the line under
  the field still tells you the project there.

#### Changes

- New `packages/protocol/src/project-match.ts`, shared by the window and the engine so both always agree. It returns each match with
  its project, its place in the text, and whether it's a reference or plain words. It also writes the reference for a project.
- New [ProjectRefs.tsx](../apps/desktop/src/renderer/src/components/ProjectRefs.tsx) in the renderer: the layer behind the text field
  (`MarkedField`), the list and the line. Used by
  [Chat.tsx](../apps/desktop/src/renderer/src/components/Chat.tsx) and
  [QuickPromptBar.tsx](../apps/desktop/src/renderer/src/components/QuickPromptBar.tsx). Not active while you reply to a task or type a
  `/command`.
- The `#` list, next to the `@` and `/` lists in both. It opens anywhere in the message, where those two open only at the start, so it
  needs the cursor's position.
- [engine.ts](../packages/core/src/engine.ts): add a short line to what ARIA gets with the message ("#billing is the project billing" or
  "These words may mean the project billing"). Refuse `start_task` in another project while your message has a reference, and name the
  right one so ARIA can correct itself.
- [templates.ts](../packages/core/src/prompts/templates.ts): one rule on how to read that line. Someone who edited their ARIA prompt
  keeps their own text, so the refusal in the engine must not depend on it.
- `resolveProject`: also accept `owner/repo`, and give an error when two projects share a name, with their folders.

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
- **On the task card:** the project becomes a visible label in front of the title. A click opens a small panel: **Show in the list** (in
  the sidebar, on a phone among the tasks) and **Wrong project?**. A session in Chats says "New chat session, no project" under
  your message.
- **While it starts:** "Starting a session in billing…" instead of "Starting a task…".
- **Wrong project?** Pick another project. The same brief starts there, from that project's default branch, and then this session
  stops: in that order, so a start that's refused costs you nothing. The stopped session stays until you discard it. Only for a
  session ARIA started, and not for one that fixes a check or a review, took over a branch, or has a pull request.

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
| Name this project, or refer to it with `#` | Starts straight away |
| Name no project, but one of your last few messages or ARIA's last reply named this one ("yes, do that") | Starts straight away |
| Name no project at all | The card, with ARIA's guess filled in |
| Match several projects, or a different one, without a `#` | The card, with a line saying why |

- It's the **Ask me** proposal card with a project list added, so Start, Dismiss, "needs you" and the phone work already.
- **Setting** in Customize › Models & budget: "Check the project before a session starts": *When unsure* (default), *Always*,
  *Never*.
- Routines are left out: nobody is there to press Start, and you set them up yourself.

**Changes:** `startTask` in `taskToolDeps` ([engine.ts](../packages/core/src/engine.ts)), `propose` and `startProposal` in
[start.ts](../packages/core/src/tasks/start.ts) (take a project, and drop the base branch when it changes), `ProposalCard` in
[CardsTask.tsx](../apps/desktop/src/renderer/src/components/CardsTask.tsx), the setting.

**The risk is asking too often.** Vague names that ARIA resolves well today ("the castle game") would now get a card. That's why C
comes last, and only if wrong guesses still happen with B in use.

### Looked at and left out

- **Always confirm.** Clear, but one more click for every session. It's there as *Always* in C.
- **Only change the prompt**, so ARIA says "I'll start this in billing". Cheap, but the model can forget it, and it comes too late
  to stop anything. The label in A says the same and is always right.
- **Let the composer start the session itself**, without ARIA. The New session page does this already, with the project chosen.
- **A separate project chip above the text field** (B in the first version of this plan). It works, but it's one more thing to look
  at and to clear. The highlight is where you're already looking.
- **`@` for projects as well.** See [Why `#` and not `@`](#why--and-not-).

## Order of work

1. **B, the match:** `project-match.ts` with its tests, and the `resolveProject` fix for two projects with one name.
2. **B, the text field:** the highlight, the line under it and the `#` list, in the chat and the quick prompt bar.
3. **B, the engine:** the line ARIA gets, and the refusal. It ships together with step 2: a label that looks fixed has to be fixed.
4. **A.**
5. **C**, only if it's still needed.

B, A and C are a pull request each, with a decision row in [PLAN.md](../PLAN.md) and an update of
[chapter 3 of the manual](manual/03-background-tasks.md).

## Tests

- **Match function:** letter case, `-`, `_` and spaces, `owner/repo`, links, part of a word, two matches, two projects with one name,
  hidden projects, the project called ARIA, everyday words. For `#`: `#123`, `#todo`, inside a link, before a comma or a full stop, a
  project that was removed.
- **Text field:** both layers have the same height and scroll position with one line, wrapped lines, a long message with a scrollbar,
  and on a phone. Typing, undo, paste and dictation work as before.
- **Engine:** a reference refuses another project, two references allow both, and the rule is gone with the next message. A second
  message sent while ARIA still answers the first doesn't change the first one's rule. The line under your message (A) lands on the
  right message.
- **Move (A):** the old session stops and keeps its branch, and the new one starts from the other project's default branch.
- **Card (C):** a routine is never asked, and "yes, do that" doesn't ask.
- **Window:** scripted UI specs on the fake runtime (no AI credits) for the highlight, the `#` list and the line, on a phone too.

## Decided

You chose to build both: `#project` as a reference, with `@` staying for tasks, and the underline for plain words. Only `#` would be
simpler and never wrong, but a message without it would look the same as before.
