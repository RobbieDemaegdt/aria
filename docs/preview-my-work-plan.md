# Plan: My work in ARIA Preview finds nothing

> Status: proposed · 2026-12-24 · reported on ARIA Preview `v0.6.0-beta.5`, while ARIA (`v0.5.3`) finds items.

## What happens

My work in ARIA Preview lists no review requests, no pull requests of yours and nothing assigned to you. ARIA, on the
same PC and the same GitHub CLI sign-in, lists them.

## Cause

**Most likely: ARIA Preview doesn't have your projects.** Not yet confirmed on the PC where it happens.

- ARIA Preview is a separate app with its own data (`%APPDATA%\ARIA Preview`), and nothing is copied from ARIA
  (D94, [in-app-update-plan.md](in-app-update-plan.md#aria-preview)). Project folders, added projects and per-project
  GitHub accounts all start empty.
- My work searches **your projects only** (D38): every search is scoped with `repo:` qualifiers.
- Until you add a folder, ARIA scans only `Documents\GitHub` ([engine.ts](../packages/core/src/engine.ts),
  `projectRoots`). Repositories kept anywhere else aren't in ARIA Preview.
- With no GitHub project at all, My work makes **no search**, reports `ok` and says **None found.** under each
  section. Reproduced with a throwaway test against the mock GitHub: `status: "ok"`, no items, 0 searches, although a
  review request was waiting. With some projects but not the right ones, it searches those and says the same.

So the defect is that My work can't tell "nothing is waiting for you" from "I didn't look where you work".

### Ruled out

`v0.6.0-beta.5` contains all of `v0.5.3`. Between the two, `watchers/mywork.ts`, `github/search.ts`,
`github/github.ts`, `github/fetch.ts`, `github/client.ts`, `github/accounts.ts` and the My work pane are unchanged.
`github/access.ts` only gained `mcpToken()`, which My work doesn't call. The My work tests pass.

## Check first (no code, a minute)

1. In ARIA, open the Projects menu in the sidebar › **Configure project folders…** and note the folders.
2. In ARIA Preview, add the same folders there. Add any project you added one by one.
3. Set the same GitHub account on any project where you set one in ARIA.
4. Wait a minute, open My work and press **Refresh**.

If items appear, the cause is confirmed. If ARIA Preview **already had** the same projects, this plan's cause is wrong:
note the "Searched as @…" line and any yellow text in My work, and the lines about GitHub in
`%APPDATA%\ARIA Preview\logs`, and investigate from those before building anything.

## The fix

### 1. My work says what it searched

In [MyWork.tsx](../apps/desktop/src/renderer/src/components/MyWork.tsx), which already works out your GitHub projects
(`githubProjects`, `yours`):

- **No GitHub project:** instead of the three "None found." lines, say "ARIA has no GitHub projects to search yet" (with
  the app's name) and offer **Add a project folder…**.
- **Otherwise:** the header says how many repositories were searched ("your projects only · 4 repositories") and lists
  them on hover, so a missing one can be seen.

No protocol or engine change.

### 2. A project change is searched at once

Adding a folder or a project doesn't clear My work's one-minute cooldown; only changing a project's GitHub account
does. Call `MyWork.invalidate()` when the set of searched repositories changes (from
[engine.ts](../packages/core/src/engine.ts) `emitProjects`), and have the open pane load again then.

### 3. Optional: take ARIA's project folders into ARIA Preview

A button in the empty state, **Use ARIA's project folders**, reads ARIA's database (read-only) for `projects.roots`,
the added projects and their GitHub accounts, and adds them to ARIA Preview. Nothing else is copied, so no routine,
watch or relay runs twice, which is why D94 copies nothing.

**Recommendation: leave it out for now.** It ties ARIA Preview to ARIA's database layout for something done once, and
with 1 in place the manual step is obvious. It needs a new decision in [PLAN.md](../PLAN.md) if built.

## Tests

- [ui-mywork.spec.ts](../apps/desktop/e2e/ui-mywork.spec.ts): with no GitHub project, the pane shows the empty state
  and its button, not "None found."; with projects, the header counts them.
- [mywork.test.ts](../packages/core/test/mywork.test.ts): a project added within the cooldown is searched on the next
  load.

## Delivery

Build on `main`, since ARIA has the same silent empty state on a fresh install. Then merge `main` into `preview` and tag
`v0.6.0-beta.6` there (D97). Add the decision to PLAN.md as D99.
