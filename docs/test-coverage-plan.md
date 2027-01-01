# Plan: 100% test coverage

Status: Phase 0 is built. Phases 1 to 6 are proposed.

## Goal

Every line, function and branch of the code ARIA ships is run by a test, and CI fails a pull request that lowers that. The work goes
from the lowest scoring file to the highest.

Coverage says that code ran, not that a test would notice it breaking. So every new test asserts what the code does (what's shown,
stored, sent or refused), not only that it didn't throw.

## Where it stands

Measured by Phase 0's own command on Linux, with its tests in. 4,136 unit tests passed (7 skipped), and all 121 UI specs passed. "All" is
a line run by a unit test or by a UI spec.

| Part | Files | Lines: unit | Lines: all | Uncovered lines | Functions | Branches |
| --- | --: | --: | --: | --: | --: | --: |
| `packages/protocol` | 14 | 99% | 100% | 0 | 100% | 92% |
| `packages/host` | 7 | 93% | 95% | 11 | 92% | 85% |
| `packages/core` | 201 | 92% | 92% | 2,199 | 91% | 79% |
| Desktop main process | 30 | 36% | 88% | 272 | 85% | 73% |
| Screens (renderer) | 112 | 44% | 80% | 1,993 | 75% | 75% |
| `apps/server` | 17 | 69% | 69% | 183 | 57% | 57% |
| Preload | 2 | 0% | 0% | 33 | 0% | 0% |
| **All** | **384** | **77%** | **89%** | **4,691** | **85%** | **78%** |

- **Preload** counts unit tests only: its sandbox keeps the UI specs' counting out. Every spec runs it all the same.
- **Server** counts unit tests only: CI also installs and runs the service, and nothing counts that yet.
- **Windows** adds to these in CI, which runs the unit tests there too.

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

## Phase 0: measure and hold the line (built)

- **One instrumenter for everything** (`tools/coverage`): the unit tests and the built app count the same statements and branches, so their
  counts add up exactly. `npm run coverage`, `npm run coverage:ui`, `npm run coverage:report`.
- **The app is as it ships** when coverage is off. With it on, the specs ask each page for its counts; no page may send anything.
- **A workflow of its own** (`.github/workflows/coverage.yml`): unit tests on Linux and Windows, UI specs on Linux, then one report. The
  jobs in `ci.yml` stay as they were.
- **The gate** (D133): a pull request fails when a file has more lines, functions or branches that nothing runs than on `main`, or when a
  new file has any. Unit tests are repeatable, so what they see getting worse fails at once. What only UI specs run varies a little from run
  to run, so that may differ by up to 5 in a file.
- **Screen tests can click:** `jsdom` and `@testing-library/react`, as in `apps/desktop/test/first-start.test.tsx`.

Still to do, by hand: **require the checks on `main`** in GitHub. Without that, a red pull request can still be merged. The gate compares
once this workflow has run on `main`, so it first holds on the pull request after this one is merged.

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
| `apps/desktop/src/preload/index.ts` | 0% | 0% | 24 | 0% | Only unit tests are counted for it. Add one with a fake `electron`. |
| `apps/desktop/src/renderer/src/lineDiff.ts` | 0% | 0% | 19 | 0% | Pure function: a table of before/after cases. |
| `apps/desktop/src/preload/elsewhere.ts` | 0% | 0% | 9 | none | Only unit tests are counted for it. Add one with a fake `electron`. |
| `apps/server/src/systemd.ts` | 0% | 0% | 5 | 0% | Fake `systemd-notify` on the PATH. |
| `packages/core/src/runtime/native/model.ts` | 0% | 0% | 2 | 0% | Mostly types. One test of its two runtime lines. |
| `apps/server/src/cli-main.ts` | 0% | 0% | 1 | none | Entry point: exclude with a reason, or start it as a child process. |
| `apps/server/src/service-main.ts` | 0% | 0% | 1 | none | Entry point: exclude with a reason, or start it as a child process. |

## Phase 2: 1% to 49%

9 files, 422 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `apps/server/src/cli/programs.ts` | 8% | 8% | 22 | 0% | Fake programs: success, failure, missing. |
| `apps/desktop/src/main/powershell.ts` | 0% | 18% | 9 | 0% | Windows only: fake the process here, run for real in the Windows job. |
| `apps/server/src/shell.ts` | 29% | 29% | 10 | none | Unit test of each answer it gives. |
| `apps/desktop/src/main/pc-shell.ts` | 0% | 38% | 64 | 20% | Unit test with a fake `electron`, once per platform. |
| `apps/server/src/cli/terminal.ts` | 38% | 38% | 16 | 43% | Fake terminal input and output. |
| `apps/server/src/service.ts` | 46% | 46% | 29 | 36% | Start and stop it against a temporary folder, with fake systemd. |
| `apps/desktop/src/renderer/src/components/CardsTime.tsx` | 39% | 47% | 71 | 49% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeNotifications.tsx` | 30% | 48% | 73 | 49% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/AttachmentStrip.tsx` | 33% | 50% | 128 | 48% | DOM test: click, type, effects, errors |

## Phase 3: 50% to 74%

23 files, 1,345 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `apps/desktop/src/renderer/src/components/TimeView.tsx` | 29% | 51% | 220 | 55% | DOM test of editing and submitting a day. |
| `apps/server/src/cli/main.ts` | 51% | 51% | 52 | 39% | One test per command and per wrong argument. |
| `packages/core/src/trackers/none.ts` | 52% | 52% | 11 | none | Call every method of the null tracker. |
| `packages/core/src/integrations/plugins.ts` | 48% | 53% | 53 | 28% | Fake runtime: each action, and each failure. |
| `apps/desktop/src/renderer/src/components/Sidebar.tsx` | 33% | 59% | 115 | 55% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/Onboarding.tsx` | 53% | 60% | 108 | 70% | DOM test: click, type, effects, errors |
| `apps/server/src/key.ts` | 60% | 60% | 6 | 56% | Unit test with fake programs |
| `apps/desktop/src/renderer/src/components/CustomizeIntegrations.tsx` | 22% | 61% | 123 | 51% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizePlugins.tsx` | 34% | 61% | 65 | 64% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/AutomationsView.tsx` | 40% | 61% | 69 | 62% | DOM test: click, type, effects, errors |
| `apps/server/src/cli/sign-in.ts` | 65% | 65% | 14 | 38% | Fake the device-code flow: success, refusal, timeout. |
| `apps/desktop/src/renderer/src/web/install.ts` | 30% | 65% | 8 | 62% | Unit test |
| `apps/desktop/src/renderer/src/components/ProjectSandboxSettings.tsx` | 69% | 69% | 16 | 61% | DOM test: click, type, effects, errors |
| `packages/core/src/watchers/dispatch.ts` | 69% | 69% | 77 | 53% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CardsApproval.tsx` | 48% | 71% | 30 | 66% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/elsewhere/service-here.ts` | 71% | 71% | 4 | 62% | Unit test with fake `electron`, or a UI spec |
| `packages/core/src/util/clean-text.ts` | 71% | 71% | 4 | 44% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/shell/AppSettings.tsx` | 0% | 72% | 14 | 73% | DOM test: ARIA on/off, the ARIAs elsewhere, the SSH name field. |
| `packages/core/src/runtime/copilot.ts` | 73% | 73% | 251 | 55% | Recorded SDK events and a fake client. The hardest core file. |
| `apps/desktop/src/renderer/src/components/QuickPromptBar.tsx` | 24% | 73% | 40 | 64% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/SearchView.tsx` | 0% | 74% | 22 | 78% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CardsPr.tsx` | 54% | 75% | 15 | 81% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeProactive.tsx` | 59% | 75% | 28 | 70% | DOM test: click, type, effects, errors |

## Phase 4: 75% to 89%

67 files, 1,884 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `apps/desktop/src/renderer/src/components/CustomizePermissions.tsx` | 52% | 75% | 22 | 76% | DOM test: click, type, effects, errors |
| `packages/core/src/util/processes.ts` | 75% | 75% | 2 | 75% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CardsWatch.tsx` | 41% | 76% | 38 | 74% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/linux/index.ts` | 0% | 77% | 10 | 44% | Unit test with fake `electron`, or a UI spec |
| `packages/core/src/api/actions.ts` | 21% | 78% | 58 | 69% | Unit test with the existing fakes |
| `packages/core/src/integrations/mcp-client.ts` | 78% | 78% | 71 | 68% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/ServerValues.tsx` | 36% | 79% | 3 | 80% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/DraftReply.tsx` | 43% | 79% | 10 | 79% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/voice.ts` | 10% | 79% | 68 | 64% | Unit test |
| `apps/desktop/src/main/index.ts` | 0% | 80% | 109 | 68% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/CardsTask.tsx` | 42% | 80% | 46 | 81% | DOM test: click, type, effects, errors |
| `packages/core/src/trackers/routes.ts` | 80% | 80% | 2 | 94% | Unit test with the existing fakes |
| `packages/host/src/runtimes.ts` | 80% | 80% | 2 | 71% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/SessionView.tsx` | 46% | 81% | 90 | 76% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/linux/desktop-keyring.ts` | 50% | 81% | 10 | 59% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/CustomizeMemory.tsx` | 30% | 81% | 14 | 65% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/store.ts` | 54% | 81% | 158 | 79% | Unit test |
| `apps/desktop/src/renderer/src/components/CardsDaily.tsx` | 19% | 81% | 10 | 81% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/App.tsx` | 0% | 82% | 15 | 89% | DOM test: click, type, effects, errors |
| `packages/core/src/util/logger.ts` | 82% | 82% | 21 | 78% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/integrations.ts` | 78% | 82% | 8 | 81% | Unit test |
| `apps/desktop/src/renderer/src/components/CustomizeDevices.tsx` | 52% | 83% | 20 | 83% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/web/FolderDialog.tsx` | 0% | 83% | 3 | 75% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizeGeneral.tsx` | 39% | 84% | 22 | 79% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/FilterRules.tsx` | 34% | 84% | 28 | 78% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/github.ts` | 80% | 84% | 4 | 68% | Unit test |
| `packages/core/src/conductor/slash.ts` | 83% | 84% | 33 | 63% | Unit test with the existing fakes |
| `packages/core/src/memory/repos.ts` | 84% | 84% | 22 | 73% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/AgentOptions.tsx` | 36% | 85% | 5 | 45% | DOM test: click, type, effects, errors |
| `packages/core/src/relay/telegram.ts` | 84% | 85% | 38 | 65% | Unit test with the existing fakes |
| `packages/core/src/integrations/integrations.ts` | 85% | 85% | 63 | 70% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CustomizeData.tsx` | 26% | 85% | 9 | 81% | DOM test: click, type, effects, errors |
| `packages/core/src/timekeeper/session.ts` | 85% | 86% | 148 | 68% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Inspector.tsx` | 0% | 86% | 8 | 75% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/PhoneParts.tsx` | 21% | 86% | 2 | 92% | DOM test: click, type, effects, errors |
| `packages/core/src/search/search.ts` | 85% | 86% | 27 | 74% | Unit test with the existing fakes |
| `packages/core/src/conductor/tools.ts` | 85% | 86% | 29 | 56% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CardsTrackerDraft.tsx` | 59% | 86% | 3 | 86% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/CustomizePrompts.tsx` | 0% | 86% | 11 | 74% | DOM test: click, type, effects, errors |
| `apps/server/src/update.ts` | 86% | 86% | 5 | 74% | Unit test with fake programs |
| `packages/core/src/util/redact.ts` | 87% | 87% | 14 | 70% | Unit test with the existing fakes |
| `apps/desktop/src/main/github-fetch.ts` | 0% | 87% | 9 | 78% | Unit test with fake `electron`, or a UI spec |
| `packages/core/src/voice/voice.ts` | 86% | 87% | 19 | 66% | Unit test with the existing fakes |
| `packages/core/src/watchers/outlook.ts` | 84% | 87% | 89 | 74% | Unit test with the existing fakes |
| `packages/core/src/attachments.ts` | 87% | 87% | 19 | 70% | Unit test with the existing fakes |
| `packages/core/src/integrations/config.ts` | 87% | 87% | 64 | 79% | Unit test with the existing fakes |
| `packages/core/src/policy/shell/index.ts` | 88% | 88% | 2 | 82% | Unit test with the existing fakes |
| `packages/core/src/runtime/fallback.ts` | 88% | 88% | 2 | 90% | Unit test with the existing fakes |
| `apps/server/src/cli/devices.ts` | 88% | 88% | 19 | 66% | Unit test with fake programs |
| `packages/core/src/runtime/native/anthropic.ts` | 88% | 88% | 11 | 78% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CustomizeModels.tsx` | 49% | 88% | 41 | 79% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/linux/update.ts` | 88% | 88% | 8 | 85% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/CardsProactive.tsx` | 55% | 88% | 4 | 87% | DOM test: click, type, effects, errors |
| `packages/core/src/watchers/watchers.ts` | 88% | 88% | 83 | 76% | Unit test with the existing fakes |
| `packages/core/src/lan/stream.ts` | 88% | 88% | 8 | 96% | Unit test with the existing fakes |
| `packages/core/src/github/write.ts` | 88% | 88% | 15 | 82% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CardsAction.tsx` | 52% | 89% | 17 | 79% | DOM test: click, type, effects, errors |
| `packages/core/src/conductor/model-settings.ts` | 89% | 89% | 10 | 85% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Suggestions.tsx` | 65% | 89% | 6 | 91% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/Flow.tsx` | 38% | 89% | 13 | 71% | DOM test: click, type, effects, errors |
| `packages/core/src/runtime/native/mcp.ts` | 89% | 89% | 14 | 71% | Unit test with the existing fakes |
| `packages/core/src/attention/daily-budget.ts` | 89% | 89% | 8 | 92% | Unit test with the existing fakes |
| `packages/core/src/github/logs.ts` | 89% | 89% | 10 | 70% | Unit test with the existing fakes |
| `packages/core/src/scheduler/scheduler.ts` | 86% | 90% | 51 | 74% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Chat.tsx` | 45% | 90% | 42 | 85% | DOM test: click, type, effects, errors |
| `packages/core/src/runtime/fake.ts` | 90% | 90% | 48 | 70% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/filePreview.ts` | 88% | 90% | 11 | 75% | Unit test |

## Phase 5: 90% to 99%

137 files, 979 uncovered lines.

| File | Lines: unit | Lines: all | Uncovered | Branches | How |
| --- | --: | --: | --: | --: | --- |
| `packages/core/src/trackers/config/inspect.ts` | 90% | 90% | 15 | 76% | Unit test with the existing fakes |
| `apps/desktop/src/main/linux/session.ts` | 84% | 90% | 5 | 85% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/NewSessionPage.tsx` | 62% | 90% | 9 | 92% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/Markdown.tsx` | 75% | 91% | 6 | 77% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/pr.ts` | 91% | 91% | 28 | 73% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/proactive.ts` | 86% | 91% | 4 | 80% | Unit test |
| `apps/desktop/src/renderer/src/components/FilePreview.tsx` | 59% | 91% | 2 | 82% | DOM test: click, type, effects, errors |
| `apps/desktop/src/main/save-file.ts` | 91% | 91% | 1 | 83% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/web/ThisDevice.tsx` | 45% | 91% | 1 | 83% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/fix.ts` | 91% | 91% | 25 | 66% | Unit test with the existing fakes |
| `packages/core/src/watchers/tracker.ts` | 90% | 91% | 32 | 81% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/shell/Shell.tsx` | 0% | 91% | 4 | 90% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/tracker.ts` | 91% | 91% | 2 | 93% | Unit test |
| `packages/core/src/attention/phone.ts` | 91% | 91% | 10 | 79% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/api.ts` | 0% | 92% | 6 | 51% | Unit test |
| `packages/host/src/host.ts` | 83% | 92% | 3 | 71% | Unit test with the existing fakes |
| `packages/core/src/trackers/import.ts` | 92% | 92% | 2 | 63% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/ssh.ts` | 42% | 92% | 1 | 88% | Unit test |
| `packages/host/src/dev-switches.ts` | 92% | 92% | 1 | 92% | Unit test with the existing fakes |
| `packages/core/src/integrations/actions.ts` | 92% | 92% | 29 | 83% | Unit test with the existing fakes |
| `packages/core/src/runtime/sdk-transcript.ts` | 92% | 92% | 7 | 72% | Unit test with the existing fakes |
| `packages/core/src/tasks/manager.ts` | 91% | 92% | 103 | 78% | Unit test with the existing fakes |
| `packages/core/src/watchers/mywork.ts` | 92% | 92% | 28 | 69% | Unit test with the existing fakes |
| `packages/core/src/transfer/secrets.ts` | 92% | 92% | 6 | 91% | Unit test with the existing fakes |
| `packages/host/src/secret-stores.ts` | 92% | 92% | 4 | 73% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/MyWork.tsx` | 59% | 92% | 12 | 78% | DOM test: click, type, effects, errors |
| `packages/core/src/integrations/aria-sign-in.ts` | 92% | 92% | 21 | 73% | Unit test with the existing fakes |
| `packages/core/src/github/access.ts` | 93% | 93% | 34 | 81% | Unit test with the existing fakes |
| `packages/core/src/timekeeper/rules.ts` | 93% | 93% | 7 | 80% | Unit test with the existing fakes |
| `packages/core/src/github/github.ts` | 93% | 93% | 21 | 67% | Unit test with the existing fakes |
| `packages/core/src/policy/sandbox-names.ts` | 93% | 93% | 1 | 75% | Unit test with the existing fakes |
| `packages/core/src/runtime/fake-worker.ts` | 93% | 93% | 11 | 83% | Unit test with the existing fakes |
| `packages/core/src/trackers/draft/drafter.ts` | 93% | 93% | 11 | 76% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/Pair.tsx` | 21% | 93% | 3 | 86% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/web/deviceKind.ts` | 60% | 93% | 1 | 95% | Unit test |
| `packages/core/src/engine.ts` | 92% | 93% | 156 | 78% | Unit test with the existing fakes |
| `packages/core/src/attention/attention.ts` | 93% | 93% | 16 | 77% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/load.ts` | 94% | 94% | 5 | 85% | Unit test with the existing fakes |
| `packages/core/src/github/text.ts` | 94% | 94% | 3 | 73% | Unit test with the existing fakes |
| `packages/core/src/github/search.ts` | 94% | 94% | 2 | 86% | Unit test with the existing fakes |
| `packages/core/src/tasks/worker-tools.ts` | 94% | 94% | 2 | 97% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/UpdateBar.tsx` | 76% | 94% | 3 | 85% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/brief.ts` | 94% | 94% | 3 | 92% | Unit test with the existing fakes |
| `apps/desktop/src/main/linux/dbus.ts` | 94% | 94% | 14 | 72% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/OpenInEditor.tsx` | 19% | 94% | 2 | 85% | DOM test: click, type, effects, errors |
| `packages/core/src/transfer/copy.ts` | 95% | 95% | 6 | 85% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/Certificate.tsx` | 61% | 95% | 3 | 92% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/components/SettingsTransfer.tsx` | 33% | 95% | 9 | 88% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/refs.ts` | 95% | 95% | 6 | 80% | Unit test with the existing fakes |
| `packages/core/src/transfer/fit.ts` | 95% | 95% | 9 | 90% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/CustomizeTracker.tsx` | 44% | 95% | 9 | 90% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/web/PinDialog.tsx` | 0% | 95% | 1 | 71% | DOM test: click, type, effects, errors |
| `packages/core/src/timekeeper/checks.ts` | 95% | 95% | 17 | 76% | Unit test with the existing fakes |
| `apps/desktop/src/main/linux/key-store.ts` | 95% | 95% | 6 | 84% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/away.ts` | 95% | 95% | 1 | 90% | Unit test |
| `packages/core/src/api/decisions.ts` | 95% | 95% | 1 | 86% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/BranchPicker.tsx` | 26% | 95% | 4 | 87% | DOM test: click, type, effects, errors |
| `packages/core/src/util/mcp-payloads.ts` | 95% | 95% | 4 | 77% | Unit test with the existing fakes |
| `packages/core/src/lan/lan.ts` | 95% | 96% | 7 | 88% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/main.tsx` | 0% | 96% | 4 | 89% | DOM test: click, type, effects, errors |
| `packages/core/src/policy/sandbox.ts` | 96% | 96% | 7 | 84% | Unit test with the existing fakes |
| `packages/core/src/tasks/start.ts` | 96% | 96% | 5 | 81% | Unit test with the existing fakes |
| `packages/core/src/proactive/drafter.ts` | 96% | 96% | 2 | 81% | Unit test with the existing fakes |
| `apps/desktop/src/main/elsewhere/index.ts` | 0% | 96% | 10 | 77% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/web/target.ts` | 32% | 96% | 1 | 73% | Unit test |
| `packages/core/src/proactive/inbox-sorter.ts` | 96% | 96% | 8 | 75% | Unit test with the existing fakes |
| `packages/core/src/trackers/draft/own.ts` | 96% | 96% | 2 | 71% | Unit test with the existing fakes |
| `apps/desktop/src/main/fake-update.ts` | 0% | 96% | 1 | 86% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/main/images.ts` | 0% | 96% | 1 | 67% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/CardParts.tsx` | 96% | 96% | 1 | 94% | DOM test: click, type, effects, errors |
| `apps/server/src/cli/update.ts` | 96% | 96% | 1 | 92% | Unit test with fake programs |
| `packages/core/src/runtime/native/runtime.ts` | 97% | 97% | 8 | 87% | Unit test with the existing fakes |
| `packages/core/src/store/store.ts` | 97% | 97% | 21 | 92% | Unit test with the existing fakes |
| `apps/desktop/src/main/fake-runtime.ts` | 0% | 97% | 8 | 84% | Unit test with fake `electron`, or a UI spec |
| `apps/server/src/control.ts` | 97% | 97% | 2 | 83% | Unit test with fake programs |
| `apps/desktop/src/main/linux/launch.ts` | 97% | 97% | 1 | 97% | Unit test with fake `electron`, or a UI spec |
| `packages/core/src/transfer/keys.ts` | 97% | 97% | 1 | 84% | Unit test with the existing fakes |
| `packages/core/src/lan/server.ts` | 95% | 97% | 9 | 86% | Unit test with the existing fakes |
| `packages/core/src/transfer/collect.ts` | 96% | 97% | 5 | 88% | Unit test with the existing fakes |
| `apps/desktop/src/main/elsewhere/meet.ts` | 97% | 97% | 2 | 92% | Unit test with fake `electron`, or a UI spec |
| `apps/desktop/src/renderer/src/components/Phone.tsx` | 0% | 97% | 2 | 96% | DOM test: click, type, effects, errors |
| `apps/desktop/src/renderer/src/shell/state.ts` | 67% | 97% | 1 | 75% | Unit test |
| `packages/core/src/lan/devices.ts` | 97% | 97% | 2 | 98% | Unit test with the existing fakes |
| `packages/core/src/policy/shell/powershell.ts` | 97% | 97% | 5 | 91% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Cards.tsx` | 62% | 97% | 1 | 94% | DOM test: click, type, effects, errors |
| `packages/core/src/tasks/profiles.ts` | 97% | 97% | 8 | 84% | Unit test with the existing fakes |
| `packages/core/src/transfer/places.ts` | 97% | 97% | 1 | 77% | Unit test with the existing fakes |
| `packages/core/src/tasks/worktrees.ts` | 97% | 97% | 10 | 84% | Unit test with the existing fakes |
| `packages/core/src/trackers/try.ts` | 97% | 97% | 4 | 81% | Unit test with the existing fakes |
| `packages/core/src/tasks/branches.ts` | 97% | 97% | 2 | 88% | Unit test with the existing fakes |
| `packages/core/src/memory/folders.ts` | 97% | 97% | 1 | 93% | Unit test with the existing fakes |
| `packages/core/src/policy/aliases.ts` | 97% | 97% | 3 | 90% | Unit test with the existing fakes |
| `packages/core/src/policy/command.ts` | 97% | 97% | 3 | 91% | Unit test with the existing fakes |
| `packages/core/src/prompts/library.ts` | 97% | 97% | 1 | 90% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/web/connection.ts` | 89% | 97% | 3 | 87% | Unit test |
| `packages/core/src/trackers/draft/scope.ts` | 98% | 98% | 1 | 93% | Unit test with the existing fakes |
| `packages/core/src/policy/shell/bash.ts` | 98% | 98% | 17 | 89% | Unit test with the existing fakes |
| `packages/core/src/doctor/doctor.ts` | 98% | 98% | 4 | 85% | Unit test with the existing fakes |
| `packages/core/src/policy/offers.ts` | 98% | 98% | 2 | 88% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/sessions.ts` | 98% | 98% | 1 | 88% | Unit test with the existing fakes |
| `packages/core/src/conductor/inspector.ts` | 98% | 98% | 2 | 89% | Unit test with the existing fakes |
| `packages/core/src/timekeeper/scope.ts` | 98% | 98% | 1 | 93% | Unit test with the existing fakes |
| `packages/core/src/integrations/rules.ts` | 98% | 98% | 6 | 79% | Unit test with the existing fakes |
| `packages/core/src/proactive/planner.ts` | 98% | 98% | 3 | 85% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/attachments.ts` | 98% | 98% | 1 | 90% | Unit test with the existing fakes |
| `packages/host/src/secret-settings.ts` | 98% | 98% | 1 | 97% | Unit test with the existing fakes |
| `packages/core/src/filters/github.ts` | 98% | 98% | 1 | 92% | Unit test with the existing fakes |
| `packages/core/src/store/retention.ts` | 98% | 98% | 2 | 89% | Unit test with the existing fakes |
| `packages/core/src/github/accounts.ts` | 98% | 98% | 1 | 80% | Unit test with the existing fakes |
| `packages/core/src/proactive/mail-writes.ts` | 98% | 98% | 1 | 82% | Unit test with the existing fakes |
| `packages/core/src/trackers/draft/sample.ts` | 98% | 98% | 2 | 92% | Unit test with the existing fakes |
| `packages/core/src/policy/destructive.ts` | 98% | 98% | 4 | 88% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/schema.ts` | 98% | 98% | 2 | 93% | Unit test with the existing fakes |
| `packages/core/src/policy/sandbox-trial.ts` | 98% | 98% | 1 | 90% | Unit test with the existing fakes |
| `packages/core/src/policy/worker.ts` | 98% | 98% | 10 | 91% | Unit test with the existing fakes |
| `packages/core/src/integrations/scope.ts` | 98% | 98% | 1 | 96% | Unit test with the existing fakes |
| `packages/core/src/watchers/branch.ts` | 98% | 98% | 1 | 87% | Unit test with the existing fakes |
| `packages/core/src/lan/linux-firewall.ts` | 98% | 98% | 1 | 88% | Unit test with the existing fakes |
| `packages/core/src/store/checkpointer.ts` | 98% | 98% | 1 | 85% | Unit test with the existing fakes |
| `packages/core/src/timekeeper/collectors.ts` | 97% | 99% | 2 | 81% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/rows.ts` | 99% | 99% | 1 | 96% | Unit test |
| `packages/core/src/filters/mail.ts` | 99% | 99% | 1 | 94% | Unit test with the existing fakes |
| `packages/core/src/github/client.ts` | 99% | 99% | 1 | 90% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/read.ts` | 99% | 99% | 1 | 88% | Unit test with the existing fakes |
| `packages/core/src/transfer/risks.ts` | 99% | 99% | 1 | 80% | Unit test with the existing fakes |
| `apps/desktop/src/renderer/src/components/Customize.tsx` | 0% | 99% | 1 | 96% | DOM test: click, type, effects, errors |
| `packages/core/src/releases/download.ts` | 99% | 99% | 1 | 93% | Unit test with the existing fakes |
| `packages/core/src/trackers/link.ts` | 99% | 99% | 1 | 92% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/openai.ts` | 99% | 99% | 1 | 82% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/tracker.ts` | 99% | 99% | 1 | 86% | Unit test with the existing fakes |
| `packages/core/src/proactive/suggestions.ts` | 99% | 99% | 1 | 86% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/loop.ts` | 99% | 99% | 1 | 84% | Unit test with the existing fakes |
| `packages/core/src/runtime/native/ollama.ts` | 99% | 99% | 1 | 91% | Unit test with the existing fakes |
| `packages/core/src/releases/updates.ts` | 99% | 99% | 1 | 86% | Unit test with the existing fakes |
| `packages/core/src/proactive/proactive.ts` | 99% | 99% | 2 | 81% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/template.ts` | 99% | 99% | 1 | 94% | Unit test with the existing fakes |
| `packages/core/src/trackers/config/patterns.ts` | 99% | 99% | 1 | 99% | Unit test with the existing fakes |

## Phase 6: branches, and close

95 files have every line run but still miss branches, and so may files from the phases above.

1. With the coverage report, list every branch not taken, and go from the lowest file up.
2. Raise CI's floor to 100% for lines, functions and branches, with the listed ignores.
3. Check that the tests catch changes: run mutation testing (Stryker) on the code where a silent break costs most (`packages/core/src/policy`,
   `store`, `transfer`, `releases` and `lan`). Each surviving mutant is a missing assertion.

## Is it worth going to 100%?

| After | Lines, all |
| --- | --: |
| Today | 89% |
| Phases 1 to 3 (39 files, 1,828 lines) | 93% |
| Phase 4 (67 files, 1,884 lines) | 98% |
| Phase 5 (137 files, 979 lines) | 100% |

I expect the most safety for the work from Phases 1 to 3, which hold the weakest screens and the server's commands. The last steps cost
the most for each bug found, mostly error paths that are hard to provoke. A reasonable place to stop and look again is after Phase 4.
Mutation testing on the risky code is likely to find more than the last 2% of lines.
