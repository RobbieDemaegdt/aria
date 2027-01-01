# Plan: pick the branch a session starts from

> Status: built · 2026-12-28, D115 in [the decisions log](../PLAN.md#03-decisions-log). Still to do before a tag: the checks by hand on Windows,
> below.

## What you asked for

On the New session page, **from** was a text field: you had to know the branch's name and type it without a mistake. It should be a dropdown
with the branches that exist. The [New session plan](new-session-page-plan.md#left-for-later) had left this for later.

## What changes for you

```
 demo-app ▾   from [ main            ▾]   Local worktree ▾
              ┌───────────────────────────────────────────┐
              │ main                      project default │
              │ ON THIS PC                                │
              │ feature/login    3 behind origin   2 d ago│
              │ try/cache                         1 wk ago│
              │ ON ORIGIN                                 │
              │ fix/toast                  not fetched yet│
              │ feature/login                      1 h ago│
              │ ARIA'S SESSIONS                           │
              │ aria/add-dark-mode                 3 d ago│
              └───────────────────────────────────────────┘
```

- **A click on the field opens the list**, the newest branches first. Typing filters it.
- **You can still type anything the field takes today**: a link to a branch or a pull request, `pr:318`, or a name that isn't in the list.
  That is why it is a field with a list and not a plain dropdown like the ones next to it.
- **The list opens at once** with the branches git knows on this PC. ARIA then asks origin (and upstream, for a fork) which branches
  it has, and adds the new ones, marked *not fetched yet*. Without a connection you keep the first list, with a line that says so.
- **A branch that differs here and on origin is there twice**, because the two start from different commits. One that is the same in both
  places is there once.
- **Keyboard**: ↓ opens the list and moves in it, Enter picks, Escape closes only the list.
- **On a phone** the list opens under the field at full width.

| Where you are | What the list has |
| --- | --- |
| A local session | Everything above |
| GitHub Cloud | Only origin's branches: a cloud session can't start from a branch that is only on this PC |
| Rerun with… | The session's own branch first, marked *same commit as that session*. That is what a rerun does today with that name. |
| Chats, folder projects | No field, as today |

## A fault it fixes

`origin/<branch>` didn't start from origin's branch when you had a local branch with the same name. ARIA fetched it, and then started from the
local one after all. On a test repository where origin's `feat` was one commit ahead of the local one:

| You type | The session started at | Now |
| --- | --- | --- |
| `feat` | the local, older commit | the same: it's your local branch |
| `origin/feat` | the local, older commit | origin's newer commit |

A link to a branch on origin took the same path. `resolveStart` ([refs.ts](../packages/core/src/tasks/refs.ts)) returned only the branch's name
for origin, and the worktree then looks for a local branch first. For upstream it also returned the commit it fetched, and that worked. Now it
does the same for origin. Without it, the *On origin* part of the list would promise something ARIA doesn't do.

## How it's built

**The engine makes the list.** A new action, `listBranches`, takes a project and answers with its branches: the name to show, what Start sends for it,
where it is, its last commit's date and how far it is behind. The page only shows and filters them.

- **What's on this PC**: one `git for-each-ref` over `refs/heads` and `refs/remotes`. It took 86 ms for 5,000 branches here, on Linux.
- **What's on the remotes**: `git ls-remote --heads`, with the same locked-down git, account and remotes-only rule as ARIA's fetches (D88). It
  reads names and commits and changes nothing in your repository. It stops after 10 seconds, and an answer counts for a minute.
- **The switch counts**: with *Fetch branches and pull requests for tasks* off (D90), ARIA doesn't ask the remotes, and offers only
  what git has here already, by the plain name that still works then. The same goes for a remote that is a folder, which ARIA never fetches
  from.
- **Level `look`** (D107), as My work, which also reads GitHub.

**What Start sends** stays one text, so `StartTaskInput` doesn't change: `feature/login` for the local branch, `origin/feature/login` for
origin's, and the plain name for a cloud session, also when you picked `origin/…` before you switched to the cloud. A branch of origin's is
fetched when the session starts, so that start needs a connection.

**Names ARIA can't start from** are shown in grey with the reason. git accepts `fix/#123-login`, `feature/c++` or `user@home`, but ARIA's own
check of a base refuses them today.

### Changes by file

| File | Change |
| --- | --- |
| [refs.ts](../packages/core/src/tasks/refs.ts) | The fix above |
| [tasks/branches.ts](../packages/core/src/tasks/branches.ts) | New: reads both sources and merges them, and keeps a remote's answer for a minute |
| [engine.ts](../packages/core/src/engine.ts), [actions.ts](../packages/core/src/api/actions.ts) | The action. A folder project or Chats has no branches. |
| [index.ts](../packages/protocol/src/index.ts), [channels.ts](../packages/protocol/src/channels.ts), [client.ts](../packages/protocol/src/client.ts) | Its input, its answer and its name |
| [branches.ts](../apps/desktop/src/renderer/src/branches.ts), [newSession.ts](../apps/desktop/src/renderer/src/newSession.ts) | What the list shows for a draft: groups, filter, cloud, rerun. Pure, so the tests hold it. |
| [BranchPicker.tsx](../apps/desktop/src/renderer/src/components/BranchPicker.tsx) | New: the field and its list. It asks for the branches when you open it, not when the page opens. |
| [NewSessionPage.tsx](../apps/desktop/src/renderer/src/components/NewSessionPage.tsx) | Uses it in place of the text field, with the same test id |

Each group shows its 20 newest matches, with a line that says how many more there are; the engine sends at most 5,000 branches. There is no new
dependency and no change to the database.

## Phases

All three are built.

| Phase | What | Size |
| --- | --- | --- |
| 1 | The fix for `origin/<branch>`, on its own: it helps the field as it is now | S |
| 2 | The list with the branches git knows on this PC | M |
| 3 | Asking origin and upstream when the list opens | S |

Phases 2 and 3 belong in the same preview. With phase 2 alone, a branch pushed since your last fetch is missing, and that is often the one you
want: a teammate's, or one from a cloud session.

## Tests

- **Core**, on real repositories in a temporary folder. `origin/<branch>` starts from origin's commit while an older local branch is there, and the
  plain name still from the local one ([sandbox-broker.test.ts](../packages/core/test/sandbox-broker.test.ts)). The list
  ([branches.test.ts](../packages/core/test/branches.test.ts)): a branch only here, only on origin, on both and the same, on both and different,
  gone from origin, `origin/HEAD`, a fork's upstream, a local branch called `upstream/theirs`, a repository without a remote, the switch off, a
  remote that doesn't answer, and a name ARIA refuses.
- **The action table** (`api-actions.test.ts`): `listBranches` is in the list of what only reads.
- **Unit** ([branches.test.ts](../apps/desktop/test/branches.test.ts), `new-session.test.tsx`): groups and filter, a cloud session and a rerun.
- **Scripted UI** ([ui-branches.spec.ts](../apps/desktop/e2e/ui-branches.spec.ts)): open, filter, pick with the mouse and the keyboard, Escape
  closes the list and not the page, a name that isn't in the list, the smallest window next to the chat, a remote that doesn't answer, another
  project, and the session starts from the branch you picked. `ui-phone.spec.ts` opens the list at a phone's width.
- **By hand on Windows**: a real private repository, for the sign-in, and a real phone, with its keyboard up.

## Your call

It is built with the first answer of each. You can still change any of them.

| # | Question | Built | Instead |
| --- | --- | --- | --- |
| 1 | Field with a list, or a plain dropdown? | Field with a list: links and `pr:<n>` keep working, and you can search | A plain dropdown, like Project and Profile, with the text field behind an *Other…* choice |
| 2 | Ask origin each time you open the list? | Yes, at most once a minute per project | Only on a Refresh button |
| 3 | Show the branches of ARIA's own sessions (`aria/…`)? | Yes, last in the list | Leave them out; typing one still works |

## Left for later

- Open pull requests in the same list. That needs GitHub's API, and `pr:<number>` works.
- Starting from names with `#`, `+`, `@` or letters outside a–z. Three checks have to agree on them first.
- The default itself. An empty field starts from your local default branch, also when that is behind origin. The list says so on its first line; it
  doesn't change it.
