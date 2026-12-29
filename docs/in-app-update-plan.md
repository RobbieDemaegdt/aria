# Plan: Update now or later

> Status: phases 1, 2 and 3 built · 2026-11-28. Decision [D80](../PLAN.md#03-decisions-log). The
> [ARIA Preview](#aria-preview), a separate app for pre-releases, built · 2026-12-03, decisions
> [D93](../PLAN.md#03-decisions-log) (versions) and [D94](../PLAN.md#03-decisions-log) (the app). This page is about Windows; on Linux the
> last step is another one: [Installing and updating](linux-plan.md#installing-and-updating) (D119).

## Context

ARIA already knew when a newer release existed. At start the engine read GitHub's `releases/latest` and parsed it with
`parseLatestGitHubRelease` ([releases.ts](../packages/core/src/releases/releases.ts)). If the release was newer, the
window opened the What's New modal with an "Update available" banner, and the sidebar footer showed an orange dot and
`v0.1.0 → v0.2.0` ([Onboarding.tsx](../apps/desktop/src/renderer/src/components/Onboarding.tsx)).

What was missing:

1. **ARIA only checked once, at start.** It stays in the tray for days, so a release that came out while it ran was
   never seen.
2. **"Download" wasn't "update".** The button opened the installer link in the browser. You then had to quit ARIA
   from the tray, find the file and run the installer yourself.
3. **There was no "Later".** Closing the modal set `dismissedAvailableUpdateVersion`, so that version never prompted
   again.
4. **The update sat inside the release notes.** It shared a modal with the notes of the version you already run.

## What changes for the user

**An update bar** across the top of the window, shown when an update is available and you haven't picked Later
([UpdateBar.tsx](../apps/desktop/src/renderer/src/components/UpdateBar.tsx)):

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ ⬇  ARIA v0.2.0 is available (you have v0.1.0).        [What's new]  [Later]  [Update now] │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

- **Update now**: ARIA downloads the installer and the bar shows its progress (`Downloading ARIA v0.2.0… 42%`). If
  tasks are in progress, ARIA asks before it restarts:

  ```
  ⚠ 2 tasks are in progress. Updating restarts ARIA: they stop, and you can resume them after the restart.
                                            [Cancel]  [Update when they're done]  [Update and restart]
  ```

  **Update when they're done** downloads and checks the installer now, then waits. The bar says `ARIA v0.2.0 is
  ready. It installs, and ARIA restarts, once no task is in progress.`, with **Cancel** (the installer is deleted)
  and **Restart now**. ARIA restarts once no task is running, waiting for you inside its turn, or queued to start. A
  cloud task with its session doesn't count: it goes on without ARIA, as at any restart.

  Then the bar says `Restarting ARIA to install v0.2.0…`, the installer runs silently and ARIA starts again on the
  new version. The What's New card for the new version appears in the chat, as it did before
  (`resolveOnboardingStartup` in [releases.ts](../packages/core/src/releases/releases.ts)).
- **Later**: hides the bar for 24 hours. The orange dot and `v0.1.0 → v0.2.0` in the sidebar footer stay, so the
  update is still easy to find. A newer release (v0.3.0) brings the bar back right away.
- **What's new**: opens the modal with the update's notes. The modal's banner has the same Update now and Later, and
  a Release page button.
- **If something fails** (no network, a checksum mismatch), the bar says so in one line and offers **Download
  instead** (the browser, as before), **Later** and **Try again**.
- **A development build** can't install itself, so its bar offers **Download** in place of Update now.
- **The tray menu** has `Update to ARIA v0.2.0…` at the top while an update is available. It brings the window up
  with the bar's question (`Updating restarts ARIA.`), also after Later, because you asked. While the download runs,
  waits for the tasks, or restarts, the item says so. A development build's item is `Download ARIA v0.2.0…`.
- **Customize › General › Updates** (under Notifications until [D81](customize-layout-plan.md)) has **Check now**, which says what GitHub's latest release is (`ARIA v0.2.0
  is available: the bar at the top of the window has it.`, `You have the latest version.`, or why it couldn't check),
  and **Check for ARIA updates automatically** (on by default). An update Check now finds isn't hidden by Later any
  more.

The bar replaces the modal that opened by itself at start. The modal still opens by itself after ARIA was updated, to
show what's new.

## How "Update now" works

### ARIA's own updater, not `electron-updater`

Detection was already ARIA's own code, and the release workflow already publishes `ARIA-Setup-<version>.exe` to GitHub
Releases ([installer.yml](../.github/workflows/installer.yml)). What was left was to download one file, check it and
run it.

`electron-updater` would also work, but it doesn't fit ARIA well:

- It has its own feed: a `latest.yml` file and a `publish` config. ARIA has `publish: null`
  ([electron-builder.yml](../apps/desktop/electron-builder.yml)), and the workflow would have to upload one more file.
- It uses its own HTTP client. ARIA sends its network requests through Chromium's stack, so the Windows proxy, PAC
  and certificate store apply ([github-fetch.ts](../apps/desktop/src/main/github-fetch.ts)), and through allowlists.
- Its main protection on Windows is a signature check, and the installer isn't signed, so that check does nothing
  here.

### The steps

The download and its checks are in core ([download.ts](../packages/core/src/releases/download.ts)), the check, the
progress and the hand-over in [updates.ts](../packages/core/src/releases/updates.ts). The main process only supplies
the fetch and the folder, and starts the installer ([index.ts](../apps/desktop/src/main/index.ts)).

1. **The window sends no URL.** `window.aria.installUpdate()` takes no arguments. The engine uses the release it
   found, so a page can't make ARIA download or run anything else.
2. **Check the release.** The installer must be the asset named `ARIA-Setup-<version>.exe` at
   `https://github.com/RobbieDemaegdt/aria/releases/download/<tag>/ARIA-Setup-<version>.exe`, GitHub's API must state
   its `size` and a `sha256:` `digest`, and `<version>` must be newer than the running version. Otherwise Update now
   isn't offered, and the bar offers Download.
3. **Download** through the same Chromium fetch as GitHub's other requests: no cookies, no GitHub token (the release
   is public), `cache: "no-store"`. Redirects are followed by hand, at most 5, and only to `github.com`,
   `objects.githubusercontent.com` and `release-assets.githubusercontent.com`, over https. The file is written to
   `%TEMP%\ARIA-update\ARIA-Setup-<version>.exe.partial`, and the download stops as soon as it's larger than the
   stated size.
4. **Verify.** The SHA-256 is computed while the file downloads. The size and the hash must match what GitHub's API
   says, or the file is deleted and the bar says why. Only then is it renamed to `.exe`, and the version is checked
   once more.
5. **Install.** ARIA quits through its normal path: `before-quit` → `engine.stop()`, which marks working tasks
   interrupted. Just before the final `app.quit()`, the main process starts the installer, detached:

   ```
   ARIA-Setup-0.2.0.exe --updated /S --force-run
   ```

   `/S` installs silently into the existing folder (the installer finds it in the registry), `--updated` marks it as
   an update, and `--force-run` starts ARIA when it's done. The install is per user (`perMachine: false`), so there's
   no UAC prompt. `%APPDATA%\ARIA` stays as it is (`deleteAppDataOnUninstall: false`).
6. **Clean up.** At the next start, ARIA deletes the installers it downloaded from `%TEMP%\ARIA-update`, and only
   those. One that is still running is left for the start after.

### Progress reaches the window

A new `update_status` event goes through the existing event channel, and `getState()` carries the latest one, so a
reopened window shows it too:

```ts
type UpdateStatus =
  | { phase: "idle" }
  | { phase: "downloading"; version: string; received: number; total: number }
  | { phase: "installing"; version: string }
  | { phase: "failed"; version: string; reason: string };
```

There is one event per percent, not one per chunk. The store keeps it next to `availableUpdate`, and the bar and the
modal banner draw from it.

## Checking more often

- The engine checks at start, then every 6 hours (±10%, on the attention clock so tests can move it). After the PC
  wakes or is unlocked, it checks if a check came due while it slept. Four checks a day stay far below GitHub's limit
  for requests without a token (60 an hour).
- It emits `available_update` only when what GitHub says changes. When the latest release is no longer newer, the
  update is forgotten; a failed request changes nothing.
- **Check now** (`checkForUpdates()`) runs the same check and returns an `UpdateCheckResult` (`available`, `latest`
  or `failed` with the reason). The next automatic check comes 6 hours after it.
- **Check for ARIA updates automatically** is `AttentionSettings.autoUpdateCheck` (default `true`). Off: no check at
  start, on the timer or after a sleep, only Check now. Turned back on, ARIA checks at once if one is due, or when
  the rest of the 6 hours has passed.

## Later, stored

`OnboardingState` gets `updateSnooze?: { version: string; until: number }`, set by `snoozeUpdate()` with the engine's
clock. The bar is hidden while `snooze.version === update.version && now < snooze.until`, and comes back when it ends,
also while ARIA runs. While Update now is downloading or has failed, the bar stays whatever the snooze says.

Two things end Later early, because you asked: the tray's Update to v…, and Check now when it finds that update
(`updateSnooze` is removed). The bar also shows while it asks its question, whatever the snooze says.

Closing the modal doesn't count as Later: you open it from the bar to read the notes, and that shouldn't hide the
bar. `dismissedAvailableUpdateVersion` stays in the schema, so stored settings still load, but nothing writes it any
more.

## Safety

- The window can't choose what is downloaded or run: no URL or path crosses IPC.
- Downloads use https only, a fixed list of hosts (redirects included), and no cookies or token.
- The size and SHA-256 must match what GitHub's API says for the asset, and ARIA never installs a version that isn't
  newer (checked again right before the install).
- A file that ARIA downloads has no "mark of the web", so SmartScreen doesn't ask, as it does for a manual download.
  The checksum stands in for it. The trust is the same as a manual download: whoever can publish a release on the
  repository. **Code signing** is the real fix for that and is out of scope here.
- A development build can't install updates: it only links to the download.

## What was built

| File | Change |
| --- | --- |
| `packages/protocol/src/index.ts` | `AvailableUpdateInfo` gets `installerSize` and `installerSha256`; `OnboardingState` gets `updateSnooze`; `UpdateStatus` (with `waiting`) and the `update_status` event; `UpdateCheckResult`; the `update_prompt` event; `AttentionSettings` gets `autoUpdateCheck`; `AppState` gets `updateStatus` and `canInstallUpdates`; `AriaApi` gets `installUpdate` (`whenIdle`), `cancelUpdate`, `snoozeUpdate` and `checkForUpdates` |
| `packages/protocol/src/channels.ts` | The four new channels |
| `packages/core/src/releases/releases.ts` | Only the exact installer name and link; its `size` and `digest` |
| `packages/core/src/releases/download.ts` (new) | `installProblem`, `downloadInstaller`: the redirects, the size, the checksum |
| `packages/core/src/releases/updates.ts` (new) | `AppUpdates`: the 6-hour check and its switch, Check now, the wake, Update now's progress, Update when they're done, the clean-up |
| `packages/core/src/tasks/manager.ts` | `busyCount()`: the tasks Update when they're done waits for |
| `packages/core/src/engine.ts` | Uses `AppUpdates`; `installUpdate()`, `cancelUpdate()`, `snoozeUpdate()`, `checkForAppUpdate()`; the switch; the state |
| `apps/desktop/src/main/index.ts` | The installer options (installed build only), the IPC handlers, the tray's update item, the installer start in the quit path |
| `apps/desktop/src/main/fake-update.ts` (new) | `ARIA_FAKE_UPDATE`, a development switch: a made-up release, with no network |
| `apps/desktop/src/preload/index.ts` | The two new calls |
| `apps/desktop/src/renderer/src/components/UpdateBar.tsx` (new) | The bar, with Update when they're done and the wait |
| `apps/desktop/src/renderer/src/components/CustomizeNotifications.tsx` | Updates: Check now and the automatic check |
| `apps/desktop/src/renderer/src/components/Onboarding.tsx` | The modal banner's Update now and Later |
| `apps/desktop/src/renderer/src/store.ts` | `updateStatus`, the question before a restart (also from the tray), Later, Check now; no startup popup for an available update |
| `apps/desktop/src/renderer/src/App.tsx` | The bar above the panels |
| `README.md`, `PLAN.md` | The Install section; decision D80 |

## Tests

- **Core** ([app-updates.test.ts](../packages/core/test/app-updates.test.ts)): the installer a release names (wrong
  name, wrong host, no digest, no size, not newer); the download (the redirect, no credentials, a checksum mismatch,
  a size announced, larger or cut short, a host off the list, http, a user name or port, six redirects, an error
  answer); the 6-hour check, the wake, an event only on a change; Update now's progress, its failure and Try again;
  the clean-up; Later in the engine's state; Check now's three answers and Later ending for what it finds; the
  automatic check off (at start, on the timer, after a sleep, after a restart) and back on; Update when they're done
  waiting for the tasks, installing at once with none, Restart now and Cancel.
- **Renderer** ([store.test.ts](../apps/desktop/test/store.test.ts),
  [onboarding.test.tsx](../apps/desktop/test/onboarding.test.tsx)): no popup at start for an available update; the
  bar's visibility with Later; Update now or Download; the question when tasks are in progress, with Update when
  they're done; the tray's question after Later; Check now; each phase drawn, the wait included.
- **E2E** ([ui-update.spec.ts](../apps/desktop/e2e/ui-update.spec.ts)), with `ARIA_FAKE_UPDATE`: the bar, What's new,
  Later (also after a restart); Update now's question with a running task, then the download and the hand-over (the
  hooks record the installer instead of starting it); Update when it's done waiting for a running task, then the
  hand-over once it's stopped; the tray's Update to v… after Later; the automatic check off across a restart, and
  Check now; a checksum mismatch.
- **Still to do by hand, once**: install a real older version from an installer, publish a test release, and update
  it from the bar. Only that run starts the real installer.

## Phases

1. **See it and pick Later.** Built: the 6-hour check, the bar, the snooze, the modal's buttons.
2. **Update now.** Built: the download and its checks, the progress, the question when tasks are in progress, the
   restart.
3. **Extras.** Built: the tray item (`Update to ARIA v0.2.0…`), Check now, Update when they're done (wait for the
   tasks, then restart), and the setting to turn the automatic check off.

## Open questions

- **How long is Later?** Built as 24 hours. "Until ARIA next starts" is the other common choice.
- **Skip this version?** A third choice that hides one version for good. It's left out to keep the bar to two
  buttons.
- **Download in the background before asking?** Update now would then be instant, but it downloads about 100 MB
  you may not want. Not built.

## ARIA Preview

> Built · 2026-12-03. Decisions [D93](../PLAN.md#03-decisions-log) (versions, pre-releases included) and
> [D94](../PLAN.md#03-decisions-log) (a separate app). D94 replaces D93's update channel.

A beta track that leaves ARIA alone: a pre-release (`v0.5.0-beta.1`) installs **ARIA Preview**, a separate app next to
ARIA, with a name, data, worktrees and updates of its own. Whoever tries a preview keeps ARIA as it is, and opens it to
fall back. Everyone else sees no difference.

A channel switch inside one app (D93's first form) couldn't give that. ARIA's database refuses a schema newer than it
knows, so once a preview has moved the data on, the release it would fall back to can't open it; and going back means
installing an older version over a newer one. Two apps never share a data folder, so neither happens.

### For the user

| | ARIA | ARIA Preview |
| --- | --- | --- |
| Built from | a release, `v0.5.0` | a pre-release, `v0.5.0-beta.1` |
| Installer | `ARIA-Setup-0.5.0.exe` | `ARIA-Preview-Setup-0.5.0-beta.1.exe` |
| Start menu, window, tray | ARIA | ARIA Preview |
| App id (install, notifications, login item) | `dev.aria.desktop` | `dev.aria.desktop.preview` |
| Data: settings, tasks, memory, sign-ins | `%APPDATA%\ARIA` | `%APPDATA%\ARIA Preview` |
| Task worktrees | `C:\wt` | `C:\wt-preview` |
| Update now's downloads | `%TEMP%\ARIA-update` | `%TEMP%\ARIA-Preview-update` |
| Updates to | newer releases (GitHub's latest release) | newer pre-releases (GitHub's list of releases) |

- **Getting it**: Customize › General › Updates, in ARIA, has **Get ARIA Preview**, which opens ARIA's releases on
  GitHub; a pre-release there has ARIA Preview's installer. Installing it adds ARIA Preview and changes nothing of ARIA.
- **Starting out**: ARIA Preview starts with no data, as ARIA did once: its own setup, settings and tasks. Nothing is
  copied from ARIA, so routines, watchers and relays never run twice.
- **Updates**: ARIA Preview's bar, tray and Check now offer the newest pre-release that is newer than it, never a
  release; ARIA offers the latest release, never a pre-release. Update now checks the installer against the size and
  SHA-256 GitHub states, as it does for ARIA. Each refuses to install the other's installer.
- **When the release is out**: ARIA updates to it. ARIA Preview waits for the next preview, or you uninstall it from
  Windows' Apps list (its data stays, as ARIA's does).
- **Both at once**: they run side by side, each with its own Start with Windows. The global quick prompt hotkey belongs
  to whichever started first; the other tries again now and then, and takes it once the first lets go.

### Versions

A preview's version is semver with a pre-release part: `0.5.0-beta.1`, `0.5.0-rc.1`. ARIA compares versions as semver
does, in one function the engine and the window share (`compareVersions` in the protocol package):

```
0.4.0 < 0.5.0-alpha < 0.5.0-beta.2 < 0.5.0-beta.10 < 0.5.0-rc.1 < 0.5.0
```

Before D93, ARIA dropped the pre-release part when it compared, so `0.5.0-beta.1` and `0.5.0` were the same version.
A release's version must now be semver to the letter (no leading zeros, no empty part, no build metadata), because it
names the installer's file and the app.

Which app a build is follows from its own version (`editionForVersion`): a pre-release is ARIA Preview. So the version
the workflow stamps decides the app, and a development build can play ARIA Preview with `ARIA_APP_VERSION=0.5.0-beta.1`.

What's New works across previews: from `0.5.0-beta.1` to `0.5.0-beta.2` is an update. A release's notes (`RELEASES`)
show in the release, not in its previews; a preview that wants notes of its own gets an entry with its own version.

### Publishing a preview

A preview is for trying changes before they're merged ([D97](../PLAN.md#03-decisions-log)). They come together on the
`preview` branch: main, plus the pull requests to try (a stack of them is merged in through its top branch). Those pull
requests stay open, and main gets them only once they're merged after the preview. To publish one, bring `preview` up
to date, check it, and tag it there with a pre-release part, or run the workflow by hand on `preview` with such a tag:

```powershell
git switch preview
git merge origin/main
git merge origin/<the top branch of the pull requests to try>
git push origin preview
git tag -a v0.5.0-beta.1 -m "ARIA Preview 0.5.0-beta.1"
git push origin v0.5.0-beta.1
```

A release is tagged on main only. The workflow refuses a release whose commit isn't on main before it builds anything,
so a stable tag on `preview` can't give everyone changes that are still being tried. A pre-release may come from
anywhere. The check is in the workflow, so it applies to a tag on a commit that has this workflow: `preview` gets it
when main is merged in.

The [release workflow](../.github/workflows/installer.yml) stamps the version, and `npm run dist`
([`scripts/dist.mjs`](../apps/desktop/scripts/dist.mjs)) builds ARIA Preview from
[`electron-builder.preview.yml`](../apps/desktop/electron-builder.preview.yml), which extends `electron-builder.yml`
with ARIA Preview's id, name, shortcuts and installer name. The workflow publishes `ARIA-Preview-Setup-0.5.0-beta.1.exe`
as a GitHub **pre-release** titled "ARIA Preview v0.5.0-beta.1" (`gh release create --prerelease`). GitHub never makes a
pre-release the latest release, so ARIA doesn't see it. The workflow refuses a tag that isn't semver as ARIA reads it.

### How it works

| File | Change |
| --- | --- |
| `packages/protocol/src/index.ts` | `AppEdition`, `PRODUCT_NAMES`, `editionForVersion`, `ARIA_RELEASES_PAGE`; `AppState.appEdition`; `AvailableUpdateInfo.prerelease`; `parseVersion`, `compareVersions`, `isPrereleaseVersion` |
| `packages/core/src/releases/releases.ts` | `installerNameFor` (ARIA Preview's installer name for a pre-release); `parseNewestPreviewRelease` (the highest newer pre-release on the list); `parseLatestGitHubRelease` never takes a pre-release |
| `packages/core/src/releases/download.ts`, `updates.ts` | `installProblem` refuses the other app's version; the check reads the app's own URL (`edition`) |
| `packages/core/src/engine.ts`, `tasks/worktrees.ts` | `appEdition()`, in the state; ARIA Preview's default worktree root (`C:\wt-preview`) |
| `apps/desktop/src/main/identity.ts`, `index.ts` | `appIdentity(version)`: the product name, app id and download folder; the data folder, window title and tray follow |
| `apps/desktop/electron-builder.preview.yml`, `scripts/dist.mjs`, `package.json` | ARIA Preview's build config, picked for a pre-release version |
| `apps/desktop/src/renderer/src/components/UpdateBar.tsx`, `Onboarding.tsx` | The bar, What's New and the sidebar footer name the app |
| `apps/desktop/src/renderer/src/components/CustomizeGeneral.tsx`, `settingsIndex.ts` | Updates: Get ARIA Preview in ARIA, which app this is in ARIA Preview; the search finds it (beta, preview, pre-release, channel) |
| `apps/desktop/src/main/fake-update.ts` | `ARIA_FAKE_UPDATE` takes several versions, a pre-release among them (`99.0.0,99.1.0-beta.1`) |
| `.github/workflows/installer.yml` | A tag with a pre-release part is published as a pre-release of ARIA Preview's installer; a tag ARIA can't read is refused; a release whose commit isn't on main is refused (D97) |

Tests: [preview-edition.test.ts](../packages/core/test/preview-edition.test.ts) (the order, which app a version is,
each app's update and install, the engine's edition, What's New across previews),
[identity.test.ts](../apps/desktop/test/identity.test.ts) (both apps' names in `identity.ts`, both builder files, the
dist script and the workflow), [release-workflow.test.ts](../apps/desktop/test/release-workflow.test.ts) (the
workflow's check, run in a checkout of a tag on main and of one off it), the renderer's (the bar, What's New and the
Updates section in each app) and
[ui-update.spec.ts](../apps/desktop/e2e/ui-update.spec.ts) (ARIA offers the release only; a pre-release build is ARIA
Preview, offers the pre-release only, and hands over its installer).

Not built: copying ARIA's settings into ARIA Preview at its first start, a channel per pre-release kind (alpha, beta,
rc), and publishing a preview from every push to `main`.
