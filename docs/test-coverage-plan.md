# Plan: 100% test coverage

Status: proposed. Nothing in it is built yet.

## Goal

Every line, function and branch of the code ARIA ships is run by a test, and CI fails a pull request that lowers that. The work goes
from the lowest scoring file to the highest.

Coverage says that code ran, not that a test would notice it breaking. So every new test asserts what the code does (what's shown,
stored, sent or refused), not only that it didn't throw.

## Where it stands

Measured on 2026-12-31 at commit `3e2cccc`, on Linux. 4,122 unit tests passed (7 skipped), and all 121 UI specs passed.
"All" is a line run by a unit test or by a UI spec.

| Part | Files | Lines: unit | Lines: all | Uncovered lines | Branches (range) |
| --- | --: | --: | --: | --: | --: |
| `packages/protocol` | 14 | 99.6% | 100% | 0 | 91-98% |
| `packages/host` | 7 | 92% | 95% | 11 | 83-100% |
| `packages/core` | 201 | 92% | 92% | 2,197 | 79-96% |
| Desktop main process | 30 | 36% | 88% | 267 | 73-80% |
| Screens (renderer) | 112 | 44% | 79% | 2,105 | 69-92% |
| `apps/server` | 17 | 69% | 69% (unit only) | 182 | 57% (unit only) |
| Preload | 2 | 0% | not measured | 33 | not measured |
| **All** | **384** | **77%** | **89%** | **4,795** | **76-94%** |

How sure these are:

- **Lines, all: 89%, likely 87-91%.** Unit tests and UI specs are measured by two tools, matched by line number.
- **Branches: 76-94%, my guess is the low to middle 80s.** The two tools count branches differently, so they can't be added up. The
  low end is the better of the two for each file, the high end assumes they never cover the same branch.
- **Windows-only code** was measured on Linux. Adding the Windows run can only raise the figures, I guess by 0 to 3 points.

## Code that no tool counts

These figures are guesses from reading what runs each one. None was measured.

| Code | Lines in file | What runs it today | Best guess | Enough? | What to do |
| --- | --: | --- | --: | --- | --- |
| `apps/server/src` beyond its unit tests | | CI installs and runs the service on real systems | 75-90% | No | Collect Node's own coverage from the service in that job |
| `apps/server/install/install.sh` | 268 | CI installs, reinstalls and removes it on several systems | 60-85% | No: it runs as root | `bats` tests of each refusal, `kcov` to measure |
| `apps/server/install/aria-update.sh` | 190 | CI updates, goes back, and tries bad downloads | 70-90% | Close: it runs as root | Same |
| `apps/desktop/linux/aria-update.sh` | 96 | CI updates the Linux packages, and checks a wrong package is refused | 50-80% | No: it runs as root | Same, refusals first |
| `apps/desktop/src/renderer/public/sw.js` | 64 | Phone pages register it; no test checks what it does | 10-50% | No | Unit test with a fake service worker scope |
| `apps/desktop/scripts/dist.mjs` | 93 | CI and releases build with it | 60-90% | Yes: a mistake fails the build | Leave out, and say so |
| `apps/server/scripts/build.mjs` | 79 | CI builds with it | 70-95% | Yes, for the same reason | Leave out, and say so |
| `docs/manual/build-pdf.mjs` | 218 | Nothing | 0% | Yes: it isn't shipped | Leave out |

`spike/`, test code, config files and styles are left out too: they aren't shipped.

The specs that use the real Copilot runtime (`npm run e2e:real`) aren't counted. They spend AI credits and CI doesn't run them, so what a
new SDK version does is only as well tested as the fakes are true to it.

## Phase 0: measure and hold the line

This comes first. Without it nothing below can be checked, and coverage can fall while the work goes on.

1. **One command for the figure.** `npm run coverage` runs the unit tests with `@vitest/coverage-v8` and merges in the UI specs'
   coverage. It needs instrumenting for the screens and the main process, which doesn't exist in the repository yet.
2. **Don't loosen the app to measure it.** My measurement let the pages post to a local address, and specs that check the pages'
   limits failed. Collect from Playwright instead. Two other specs that check a short highlight or click right after a change failed with
   instrumented screens and passed without: make them wait for what they check.
3. **Run it on Linux and Windows** and merge, so platform code counts on its own platform.
4. **A ratchet in CI.** Each file's lines and branches may only go up. A new file must be at 100%.
5. **Require the CI checks on `main`.** It has no branch protection today. This is a setting in GitHub.
6. **Let screen tests click.** They render a page to text (`renderToStaticMarkup`), so no click and no effect runs. Add `jsdom` and
   `@testing-library/react`. Most of the screen work depends on it.

Done when a pull request that removes a test fails CI.

## How each phase goes

- One pull request for each part of a phase (screens, main process, server, engine), small enough to review.
- A test that finds a bug gets the fix in its own commit, so it's clear what changed in the app.
- Code that can't be tested gets an ignore comment that says why. Dead code is deleted. Both are listed in the pull request.
- Each pull request raises the ratchet.

The tables give lines as measured. "none" under branches means the file has none, or the tool saw none.

## Phase 1: files at 0%

7 files, 61 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `apps/desktop/src/preload/index.ts` | 0% | 0% | 24 | 0% | Not measured (sandboxed). Every UI spec runs it. Guess 85-100%. Add a unit test with a fake `electron`. |
| `apps/desktop/src/renderer/src/lineDiff.ts` | 0% | 0% | 19 | 0% | Pure function: a table of before/after cases. |
| `apps/desktop/src/preload/elsewhere.ts` | 0% | 0% | 9 | none | Not measured (sandboxed). `ui-elsewhere` runs it. Guess 85-100%. Add a unit test with a fake `electron`. |
| `apps/server/src/systemd.ts` | 0% | 0% | 5 | 0% | Fake `systemd-notify` on the PATH. CI's service job likely runs it. |
| `packages/core/src/runtime/native/model.ts` | 0% | 0% | 2 | 0% | Mostly types. One test of its two runtime lines. |
| `apps/server/src/cli-main.ts` | 0% | 0% | 1 | none | Entry point: exclude with a reason, or start it as a child process. |
| `apps/server/src/service-main.ts` | 0% | 0% | 1 | none | Entry point: exclude with a reason, or start it as a child process. |

## Phase 2: 1% to 49%

11 files, 462 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `apps/server/src/cli/programs.ts` | 8% | 8% | 22 | 0% | Fake programs: success, failure, missing. |
| `apps/desktop/src/main/powershell.ts` | 0% | 18% | 9 | 0% | Windows only: fake the process here, run for real in the Windows job. |
| `apps/desktop/src/renderer/src/shell/FirstStart.tsx` | 0% | 25% | 3 | 0% | DOM test: each choice and what it calls. |
| `apps/desktop/src/renderer/src/shell/AppSettings.tsx` | 0% | 28% | 36 | 38% | DOM test: ARIA on/off, the ARIAs elsewhere, the SSH name field. |
| `apps/server/src/shell.ts` | 29% | 29% | 10 | none | Unit test of each answer it gives. |
| `apps/desktop/src/main/pc-shell.ts` | 0% | 38% | 64 | 20% | Unit test with a fake `electron`, once per platform. |
| `apps/server/src/cli/terminal.ts` | 38% | 38% | 16 | 43% | Fake terminal input and output. |
| `apps/server/src/service.ts` | 46% | 46% | 29 | 36% | Start and stop it against a temporary folder, with fake systemd. |
| `apps/desktop/src/renderer/src/components/CardsTime.tsx` | 39% | 47% | 71 | 46-87% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeNotifications.tsx` | 30% | 48% | 74 | 46-71% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/AttachmentStrip.tsx` | 33% | 50% | 128 | 41-71% | DOM test: click, type, effects, errors |

## Phase 3: 50% to 74%

26 files, 1,395 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `apps/desktop/src/renderer/src/components/TimeView.tsx` | 29% | 51% | 220 | 44-77% | DOM test of editing and submitting a day. |
| `apps/server/src/cli/main.ts` | 51% | 51% | 52 | 39% | One test per command and per wrong argument. |
| `packages/core/src/trackers/none.ts` | 52% | 52% | 11 | none | Call every method of the null tracker. |
| `packages/core/src/integrations/plugins.ts` | 49% | 53% | 53 | 25-46% | Fake runtime: each action, and each failure. |
| `apps/desktop/src/renderer/src/components/Sidebar.tsx` | 33% | 59% | 117 | 55-87% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeIntegrations.tsx` | 22% | 59% | 127 | 50-56% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/Onboarding.tsx` | 53% | 60% | 108 | 61-100% | DOM test: click, type, effects, errors |
| `apps/server/src/key.ts` | 60% | 60% | 6 | 56% | Unit test with fake programs |
| `apps/desktop/src/renderer/src/components/CustomizePlugins.tsx` | 34% | 61% | 65 | 59-77% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/AutomationsView.tsx` | 41% | 62% | 68 | 56-91% | DOM test: click, type, effects, errors |
| `apps/server/src/cli/sign-in.ts` | 65% | 65% | 14 | 40% | Fake the device-code flow: success, refusal, timeout. |
| `apps/desktop/src/renderer/src/web/install.ts` | 30% | 65% | 8 | 62% | Unit test |
| `apps/desktop/src/renderer/src/components/ProjectSandboxSettings.tsx` | 69% | 69% | 16 | 61-100% | DOM test: click, type, effects, errors |
| `packages/core/src/watchers/dispatch.ts` | 69% | 69% | 76 | 53% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/SearchView.tsx` | 0% | 69% | 26 | 79% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CardsApproval.tsx` | 48% | 71% | 30 | 64-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/elsewhere/service-here.ts` | 71% | 71% | 4 | 62-100% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/ServerValues.tsx` | 36% | 71% | 4 | 68-100% | DOM test: click, type, effects, errors |
| `packages/core/src/util/clean-text.ts` | 71% | 71% | 4 | 47-62% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/shell/parts.tsx` | 0% | 71% | 2 | 100% | DOM test: click, type, effects, errors |
| `packages/core/src/runtime/copilot.ts` | 72% | 72% | 253 | 55-56% | Recorded SDK events and a fake client. The hardest core file. |
| `apps/desktop/src/renderer/src/components/CardsWatch.tsx` | 42% | 73% | 43 | 71-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/QuickPromptBar.tsx` | 24% | 73% | 40 | 64-83% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/shell/AddAria.tsx` | 0% | 74% | 5 | 81% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CardsPr.tsx` | 54% | 75% | 15 | 73-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeProactive.tsx` | 59% | 75% | 28 | 56-100% | DOM test: click, type, effects, errors |

## Phase 4: 75% to 89%

70 files, 1,913 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `apps/desktop/src/renderer/src/components/CustomizePermissions.tsx` | 52% | 75% | 22 | 70-100% | DOM test: click, type, effects, errors |
| `packages/core/src/util/processes.ts` | 75% | 75% | 2 | 75% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Inspector.tsx` | 0% | 76% | 13 | 77% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/linux/index.ts` | 0% | 77% | 10 | 44% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/CardsTask.tsx` | 42% | 77% | 52 | 77-100% | DOM test: click, type, effects, errors |
| `packages/core/src/api/actions.ts` | 21% | 78% | 58 | 48-94% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/FolderDialog.tsx` | 0% | 78% | 4 | 75% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/SignInElsewhere.tsx` | 0% | 78% | 5 | 63% | DOM test: click, type, effects, errors |
| `packages/core/src/integrations/mcp-client.ts` | 79% | 79% | 71 | 68-80% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/DraftReply.tsx` | 43% | 79% | 10 | 75-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/voice.ts` | 10% | 79% | 68 | 58-68% | Unit test |
| `apps/desktop/src/renderer/src/components/SessionView.tsx` | 46% | 79% | 97 | 69-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CardsDaily.tsx` | 19% | 79% | 11 | 77-97% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeMemory.tsx` | 30% | 79% | 15 | 67-82% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/index.ts` | 0% | 80% | 109 | 68% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/shell/Shell.tsx` | 0% | 80% | 9 | 86% | DOM test: click, type, effects, errors |
| `packages/core/src/trackers/routes.ts` | 80% | 80% | 2 | 94-100% | Unit test with the existing fakes |
| `packages/host/src/runtimes.ts` | 80% | 80% | 2 | 71-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/KeyringBar.tsx` | 0% | 80% | 1 | 85% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/linux/desktop-keyring.ts` | 50% | 81% | 10 | 47-88% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/store.ts` | 54% | 81% | 154 | 61-100% | Unit test |
| `apps/desktop/src/renderer/src/App.tsx` | 0% | 82% | 15 | 89% | DOM test: click, type, effects, errors |
| `packages/core/src/util/logger.ts` | 82% | 82% | 21 | 78-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/integrations.ts` | 78% | 82% | 8 | 76-100% | Unit test |
| `apps/desktop/src/renderer/src/components/CustomizeDevices.tsx` | 52% | 82% | 21 | 71-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/FilterRules.tsx` | 35% | 82% | 30 | 74-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeGeneral.tsx` | 39% | 84% | 22 | 77-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/github.ts` | 80% | 84% | 4 | 65-100% | Unit test |
| `packages/core/src/conductor/slash.ts` | 83% | 84% | 33 | 61-74% | Unit test with the existing fakes |
| `packages/core/src/memory/repos.ts` | 84% | 84% | 22 | 74-98% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/AgentOptions.tsx` | 36% | 85% | 5 | 45-57% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizePrompts.tsx` | 0% | 85% | 12 | 73% | DOM test: click, type, effects, errors |
| `packages/core/src/relay/telegram.ts` | 84% | 85% | 38 | 64-70% | Unit test with the existing fakes |
| `packages/core/src/integrations/integrations.ts` | 85% | 85% | 63 | 70-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CustomizeData.tsx` | 26% | 85% | 9 | 56-100% | DOM test: click, type, effects, errors |
| `packages/core/src/timekeeper/session.ts` | 85% | 86% | 148 | 66-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/PhoneParts.tsx` | 21% | 86% | 2 | 92-100% | DOM test: click, type, effects, errors |
| `packages/core/src/search/search.ts` | 85% | 86% | 27 | 71-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Flow.tsx` | 42% | 86% | 17 | 71-86% | DOM test: click, type, effects, errors |
| `packages/core/src/conductor/tools.ts` | 85% | 86% | 29 | 53-80% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CardsTrackerDraft.tsx` | 59% | 86% | 3 | 80-100% | DOM test: click, type, effects, errors |
| `apps/server/src/update.ts` | 86% | 86% | 5 | 85% | Unit test with fake programs |
| `packages/core/src/util/redact.ts` | 87% | 87% | 14 | 70-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Copyable.tsx` | 0% | 87% | 2 | 90% | DOM test: click, type, effects, errors |
| `packages/core/src/voice/voice.ts` | 86% | 87% | 19 | 63-85% | Unit test with the existing fakes |
| `packages/core/src/watchers/outlook.ts` | 84% | 87% | 89 | 70-100% | Unit test with the existing fakes |
| `packages/core/src/attachments.ts` | 87% | 87% | 19 | 71-100% | Unit test with the existing fakes |
| `packages/core/src/policy/shell/index.ts` | 88% | 88% | 2 | 82-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/fallback.ts` | 88% | 88% | 2 | 90% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CustomizeModels.tsx` | 49% | 88% | 42 | 72-100% | DOM test: click, type, effects, errors |
| `apps/server/src/cli/devices.ts` | 88% | 88% | 19 | 66% | Unit test with fake programs |
| `apps/desktop/src/main/linux/update.ts` | 88% | 88% | 8 | 85-100% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/CardsProactive.tsx` | 55% | 88% | 4 | 69-100% | DOM test: click, type, effects, errors |
| `packages/core/src/watchers/watchers.ts` | 88% | 88% | 83 | 76-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CardsAction.tsx` | 52% | 88% | 18 | 75-100% | DOM test: click, type, effects, errors |
| `packages/core/src/runtime/native/anthropic.ts` | 88% | 88% | 11 | 79-84% | Unit test with the existing fakes |
| `packages/core/src/lan/stream.ts` | 88% | 88% | 8 | 96-100% | Unit test with the existing fakes |
| `packages/core/src/integrations/config.ts` | 88% | 88% | 61 | 79-100% | Unit test with the existing fakes |
| `packages/core/src/github/write.ts` | 88% | 88% | 15 | 82-100% | Unit test with the existing fakes |
| `packages/core/src/conductor/model-settings.ts` | 89% | 89% | 10 | 85-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Chat.tsx` | 45% | 89% | 45 | 82-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/Suggestions.tsx` | 65% | 89% | 6 | 89-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/OpenInEditor.tsx` | 25% | 89% | 4 | 82-100% | DOM test: click, type, effects, errors |
| `packages/core/src/scheduler/scheduler.ts` | 86% | 89% | 53 | 71-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/mcp.ts` | 89% | 89% | 14 | 71% | Unit test with the existing fakes |
| `packages/core/src/github/logs.ts` | 89% | 89% | 10 | 70-100% | Unit test with the existing fakes |
| `packages/core/src/attention/daily-budget.ts` | 89% | 89% | 8 | 91-100% | Unit test with the existing fakes |
| `packages/core/src/tasks/fix.ts` | 90% | 90% | 29 | 65-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/fake.ts` | 89% | 90% | 48 | 70-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/filePreview.ts` | 88% | 90% | 11 | 70-100% | Unit test |

## Phase 5: 90% to 99%

136 files, 964 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `packages/core/src/trackers/config/inspect.ts` | 90% | 90% | 15 | 76-97% | Unit test with the existing fakes |
| `apps/desktop/src/main/linux/session.ts` | 85% | 90% | 5 | 85-100% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/NewSessionPage.tsx` | 62% | 90% | 9 | 81-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/Markdown.tsx` | 75% | 91% | 6 | 63-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/web/Pair.tsx` | 21% | 91% | 4 | 82-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/proactive.ts` | 86% | 91% | 4 | 69-100% | Unit test |
| `apps/desktop/src/renderer/src/components/FilePreview.tsx` | 59% | 91% | 2 | 78-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/save-file.ts` | 91% | 91% | 1 | 83-100% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/web/ThisDevice.tsx` | 45% | 91% | 1 | 82-100% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/pr.ts` | 91% | 91% | 27 | 73-100% | Unit test with the existing fakes |
| `packages/core/src/watchers/tracker.ts` | 90% | 91% | 32 | 77-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/tracker.ts` | 91% | 91% | 2 | 93-100% | Unit test |
| `packages/core/src/attention/phone.ts` | 91% | 92% | 10 | 78-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/api.ts` | 0% | 92% | 6 | 53% | Unit test |
| `packages/host/src/host.ts` | 81% | 92% | 3 | 58-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/import.ts` | 92% | 92% | 2 | 68-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/ssh.ts` | 42% | 92% | 1 | 88% | Unit test |
| `packages/host/src/dev-switches.ts` | 92% | 92% | 1 | 92-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/MyWork.tsx` | 60% | 92% | 13 | 80-100% | DOM test: click, type, effects, errors |
| `packages/core/src/integrations/actions.ts` | 92% | 92% | 29 | 83-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/sdk-transcript.ts` | 92% | 92% | 7 | 72% | Unit test with the existing fakes |
| `packages/core/src/watchers/mywork.ts` | 92% | 92% | 28 | 70-100% | Unit test with the existing fakes |
| `packages/core/src/tasks/manager.ts` | 92% | 92% | 100 | 78-100% | Unit test with the existing fakes |
| `packages/core/src/transfer/secrets.ts` | 92% | 92% | 6 | 91-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Phone.tsx` | 0% | 92% | 5 | 98% | DOM test: click, type, effects, errors |
| `packages/host/src/secret-stores.ts` | 92% | 92% | 4 | 73-100% | Unit test with the existing fakes |
| `packages/core/src/integrations/aria-sign-in.ts` | 92% | 92% | 21 | 73-76% | Unit test with the existing fakes |
| `packages/core/src/github/access.ts` | 92% | 93% | 34 | 82-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/SettingsTransfer.tsx` | 33% | 93% | 13 | 82-100% | DOM test: click, type, effects, errors |
| `packages/core/src/policy/sandbox-names.ts` | 93% | 93% | 1 | 90% | Unit test with the existing fakes |
| `packages/core/src/github/github.ts` | 93% | 93% | 21 | 66-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/fake-worker.ts` | 93% | 93% | 11 | 82-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/Certificate.tsx` | 61% | 93% | 4 | 81-100% | DOM test: click, type, effects, errors |
| `packages/core/src/trackers/draft/drafter.ts` | 93% | 93% | 11 | 77-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/deviceKind.ts` | 60% | 93% | 1 | 82-100% | Unit test |
| `packages/core/src/attention/attention.ts` | 93% | 93% | 16 | 77-100% | Unit test with the existing fakes |
| `packages/core/src/engine.ts` | 92% | 93% | 155 | 76-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/load.ts` | 94% | 94% | 5 | 85-100% | Unit test with the existing fakes |
| `packages/core/src/github/text.ts` | 94% | 94% | 3 | 78-100% | Unit test with the existing fakes |
| `packages/core/src/github/search.ts` | 94% | 94% | 2 | 86-100% | Unit test with the existing fakes |
| `packages/core/src/tasks/worker-tools.ts` | 94% | 94% | 2 | 97-100% | Unit test with the existing fakes |
| `apps/desktop/src/main/github-fetch.ts` | 0% | 94% | 4 | 83% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/UpdateBar.tsx` | 76% | 94% | 3 | 80-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/web/connection.ts` | 88% | 94% | 7 | 77-100% | Unit test |
| `apps/desktop/src/renderer/src/components/BranchPicker.tsx` | 27% | 94% | 5 | 86-97% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/brief.ts` | 94% | 94% | 3 | 92-100% | Unit test with the existing fakes |
| `apps/desktop/src/main/linux/dbus.ts` | 94% | 94% | 14 | 71-100% | Unit test with fake `electron`, or a UI spec |
| `packages/core/src/transfer/copy.ts` | 95% | 95% | 6 | 85-100% | Unit test with the existing fakes |
| `packages/core/src/timekeeper/rules.ts` | 95% | 95% | 5 | 80-100% | Unit test with the existing fakes |
| `packages/core/src/transfer/fit.ts` | 95% | 95% | 9 | 90-100% | Unit test with the existing fakes |
| `packages/core/src/tasks/refs.ts` | 95% | 95% | 6 | 77-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CustomizeTracker.tsx` | 44% | 95% | 9 | 82-100% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/web/in-app.ts` | 95% | 95% | 2 | 74-83% | Unit test |
| `apps/desktop/src/renderer/src/web/PinDialog.tsx` | 0% | 95% | 1 | 71% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/Customize.tsx` | 0% | 95% | 4 | 97% | DOM test: click, type, effects, errors |
| `packages/core/src/timekeeper/checks.ts` | 95% | 95% | 17 | 76-100% | Unit test with the existing fakes |
| `apps/desktop/src/main/linux/key-store.ts` | 95% | 95% | 6 | 77-100% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/away.ts` | 95% | 95% | 1 | 86-100% | Unit test |
| `packages/core/src/api/decisions.ts` | 95% | 95% | 1 | 86-100% | Unit test with the existing fakes |
| `packages/core/src/util/mcp-payloads.ts` | 95% | 95% | 4 | 77-100% | Unit test with the existing fakes |
| `packages/core/src/lan/lan.ts` | 95% | 96% | 7 | 88-100% | Unit test with the existing fakes |
| `packages/core/src/policy/sandbox.ts` | 96% | 96% | 7 | 86-100% | Unit test with the existing fakes |
| `packages/core/src/tasks/start.ts` | 96% | 96% | 5 | 81-100% | Unit test with the existing fakes |
| `packages/core/src/proactive/drafter.ts` | 96% | 96% | 2 | 79-100% | Unit test with the existing fakes |
| `apps/desktop/src/main/elsewhere/index.ts` | 0% | 96% | 10 | 77% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/web/target.ts` | 32% | 96% | 1 | 69-100% | Unit test |
| `packages/core/src/proactive/inbox-sorter.ts` | 96% | 96% | 8 | 75-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/draft/own.ts` | 96% | 96% | 2 | 74-100% | Unit test with the existing fakes |
| `apps/desktop/src/main/fake-update.ts` | 0% | 96% | 1 | 86% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/main/images.ts` | 0% | 96% | 1 | 67% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/CardParts.tsx` | 96% | 96% | 1 | 83-100% | DOM test: click, type, effects, errors |
| `packages/core/src/runtime/native/runtime.ts` | 97% | 97% | 8 | 88-100% | Unit test with the existing fakes |
| `packages/core/src/store/store.ts` | 97% | 97% | 21 | 92-100% | Unit test with the existing fakes |
| `apps/desktop/src/main/fake-runtime.ts` | 0% | 97% | 8 | 84% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/main/linux/launch.ts` | 97% | 97% | 1 | 97-100% | Unit test with fake `electron`, or a UI spec |
| `packages/core/src/transfer/keys.ts` | 97% | 97% | 1 | 84-100% | Unit test with the existing fakes |
| `apps/server/src/control.ts` | 97% | 97% | 2 | 83% | Unit test with fake programs |
| `apps/desktop/src/renderer/src/web/main.tsx` | 0% | 97% | 3 | 80% | DOM test: click, type, effects, errors |
| `packages/core/src/lan/server.ts` | 95% | 97% | 9 | 85-100% | Unit test with the existing fakes |
| `packages/core/src/transfer/collect.ts` | 96% | 97% | 5 | 88-100% | Unit test with the existing fakes |
| `apps/desktop/src/main/elsewhere/meet.ts` | 97% | 97% | 2 | 92-100% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/shell/state.ts` | 0% | 97% | 1 | 67% | Unit test |
| `packages/core/src/policy/shell/powershell.ts` | 97% | 97% | 5 | 91-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Cards.tsx` | 62% | 97% | 1 | 94-100% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/profiles.ts` | 97% | 97% | 8 | 84-100% | Unit test with the existing fakes |
| `packages/core/src/lan/devices.ts` | 97% | 97% | 2 | 98-100% | Unit test with the existing fakes |
| `packages/core/src/transfer/places.ts` | 97% | 97% | 1 | 77-100% | Unit test with the existing fakes |
| `packages/core/src/tasks/worktrees.ts` | 97% | 97% | 10 | 84-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/try.ts` | 97% | 97% | 4 | 81-100% | Unit test with the existing fakes |
| `packages/core/src/memory/folders.ts` | 97% | 97% | 1 | 93-100% | Unit test with the existing fakes |
| `packages/core/src/tasks/branches.ts` | 97% | 97% | 2 | 92-100% | Unit test with the existing fakes |
| `packages/core/src/policy/aliases.ts` | 97% | 97% | 3 | 90-95% | Unit test with the existing fakes |
| `packages/core/src/policy/command.ts` | 97% | 97% | 3 | 91-100% | Unit test with the existing fakes |
| `packages/core/src/prompts/library.ts` | 97% | 97% | 1 | 90-100% | Unit test with the existing fakes |
| `packages/core/src/policy/shell/bash.ts` | 98% | 98% | 17 | 89% | Unit test with the existing fakes |
| `packages/core/src/doctor/doctor.ts` | 98% | 98% | 4 | 85-100% | Unit test with the existing fakes |
| `packages/core/src/policy/offers.ts` | 98% | 98% | 2 | 88-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/sessions.ts` | 98% | 98% | 1 | 88% | Unit test with the existing fakes |
| `packages/core/src/conductor/inspector.ts` | 98% | 98% | 2 | 89-100% | Unit test with the existing fakes |
| `packages/core/src/integrations/rules.ts` | 98% | 98% | 6 | 79-100% | Unit test with the existing fakes |
| `packages/core/src/timekeeper/scope.ts` | 98% | 98% | 1 | 93-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/draft/scope.ts` | 98% | 98% | 1 | 93-100% | Unit test with the existing fakes |
| `packages/core/src/proactive/planner.ts` | 98% | 98% | 3 | 85-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/attachments.ts` | 98% | 98% | 1 | 90% | Unit test with the existing fakes |
| `packages/host/src/secret-settings.ts` | 98% | 98% | 1 | 97-100% | Unit test with the existing fakes |
| `packages/core/src/filters/github.ts` | 98% | 98% | 1 | 92-100% | Unit test with the existing fakes |
| `packages/core/src/store/retention.ts` | 98% | 98% | 2 | 89-100% | Unit test with the existing fakes |
| `packages/core/src/github/accounts.ts` | 98% | 98% | 1 | 83-100% | Unit test with the existing fakes |
| `packages/core/src/proactive/mail-writes.ts` | 98% | 98% | 1 | 82-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/draft/sample.ts` | 98% | 98% | 2 | 92-93% | Unit test with the existing fakes |
| `packages/core/src/policy/destructive.ts` | 98% | 98% | 4 | 88-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/schema.ts` | 98% | 98% | 2 | 93-100% | Unit test with the existing fakes |
| `packages/core/src/policy/sandbox-trial.ts` | 98% | 98% | 1 | 90% | Unit test with the existing fakes |
| `packages/core/src/policy/worker.ts` | 98% | 98% | 10 | 91-100% | Unit test with the existing fakes |
| `packages/core/src/integrations/scope.ts` | 98% | 98% | 1 | 96-100% | Unit test with the existing fakes |
| `packages/core/src/watchers/branch.ts` | 98% | 98% | 1 | 87-100% | Unit test with the existing fakes |
| `packages/core/src/lan/linux-firewall.ts` | 98% | 98% | 1 | 86-90% | Unit test with the existing fakes |
| `packages/core/src/store/checkpointer.ts` | 98% | 98% | 1 | 82-100% | Unit test with the existing fakes |
| `packages/core/src/timekeeper/collectors.ts` | 97% | 99% | 2 | 79-100% | Unit test with the existing fakes |
| `packages/core/src/watchers/run.ts` | 99% | 99% | 1 | 71-100% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/rows.ts` | 99% | 99% | 1 | 92-100% | Unit test |
| `packages/core/src/filters/mail.ts` | 99% | 99% | 1 | 94-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/read.ts` | 99% | 99% | 1 | 88-100% | Unit test with the existing fakes |
| `packages/core/src/github/client.ts` | 99% | 99% | 1 | 90-100% | Unit test with the existing fakes |
| `packages/core/src/transfer/risks.ts` | 99% | 99% | 1 | 80-100% | Unit test with the existing fakes |
| `packages/core/src/releases/download.ts` | 99% | 99% | 1 | 93-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/link.ts` | 99% | 99% | 1 | 92-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/tracker.ts` | 99% | 99% | 1 | 86-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/openai.ts` | 99% | 99% | 1 | 82-86% | Unit test with the existing fakes |
| `packages/core/src/proactive/suggestions.ts` | 99% | 99% | 1 | 87-100% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/loop.ts` | 99% | 99% | 1 | 84% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/ollama.ts` | 99% | 99% | 1 | 91-100% | Unit test with the existing fakes |
| `packages/core/src/releases/updates.ts` | 99% | 99% | 1 | 85-100% | Unit test with the existing fakes |
| `packages/core/src/proactive/proactive.ts` | 99% | 99% | 2 | 81-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/template.ts` | 99% | 99% | 1 | 94-100% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/patterns.ts` | 99% | 99% | 1 | 99-100% | Unit test with the existing fakes |

## Phase 6: branches, and close

93 files have every line run but may still miss branches, and so may files from the phases above.

1. With the merged measurement from Phase 0, list every branch not taken, and go from the lowest file up.
2. Raise CI's floor to 100% for lines, functions and branches, with the listed ignores.
3. Check that the tests catch changes: run mutation testing (Stryker) on the code where a silent break costs most (`packages/core/src/policy`,
   `store`, `transfer`, `releases` and `lan`). Each surviving mutant is a missing assertion.

## Is it worth going to 100%?

| After | Lines, all |
| --- | --: |
| Today | 89% |
| Phases 1 to 3 (44 files, 1,918 lines) | 93% |
| Phase 4 (70 files, 1,913 lines) | 98% |
| Phase 5 (136 files, 964 lines) | 100% |

I expect the most safety for the work from Phase 0 and Phases 1 to 3, which hold the weakest screens and the server's commands. The last
steps cost the most for each bug found, mostly error paths that are hard to provoke. A reasonable place to stop and look again is after
Phase 4. Mutation testing on the risky code is likely to find more than the last 2% of lines.
