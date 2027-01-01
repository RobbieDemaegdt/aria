# Contributing

Issues are welcome: a bug, a rough edge, an idea. Pull requests are welcome for bug fixes and small changes. For anything bigger,
open an issue first and talk it through, so nobody builds something that can't be merged. This is a personal project: there is
no promised response time. A security problem goes through [`SECURITY.md`](SECURITY.md), not an issue.

## Before you open a pull request

You need Windows 11 or Linux, Git and Node 24 or newer. Run the checks in the order CI runs them (after `npm ci`):

```powershell
npm run lint        # ESLint, no warnings allowed
npm run typecheck
npm test            # unit tests of every package
```

If you changed the window or the main process, also run `npm run build` and then `npm run e2e`: the scripted UI specs, which
start the built app, use no model and spend no credits.

To run one scripted spec: `cd apps\desktop` and `npx playwright test ui-pr`. Not `npm run e2e -- ui-pr`, which runs every
`ui-` spec, because the script is already `playwright test ui-` and Playwright treats several filters as "any of these".

On Linux the specs want a desktop with a keyring, and get one of their own from `scripts/in-linux-desktop.sh npx playwright test ui-`, in
`apps/desktop`.

If you changed how the Linux packages are made or updated, try them on a clean system. That takes Docker: build two versions with
`node scripts/dist.mjs deb --quick`, then `test-package/run.sh ubuntu:24.04 deb <old> <new>`. CI does it on Ubuntu, Debian and Fedora.

If you changed the service (`apps/server`), its unit or its installer, try it on a server that boots with systemd. That takes Docker too: in
`apps/server`, `npm run build -- --version 99.0.0` and `test-server/run.sh ubuntu:24.04 99.0.0`. With three versions of ARIA Preview, each built
with `--tar`, it also updates one to the next from a made-up GitHub: `test-server/run.sh ubuntu:24.04 99.0.0-beta.1 99.0.0-beta.2 99.0.0-beta.3`.
CI does it on Ubuntu, Debian and Fedora.

**The real-runtime specs spend your AI credits.** `npm run e2e:real` (the `phase1`, `phase2` and `perf-` specs) drives the real
Copilot runtime, so every run is billed to your Copilot account. CI doesn't run them, and a pull request doesn't need them. Run
them only when you mean to.

## Coverage

CI fails a pull request that leaves a file with more lines, functions or branches that no test runs than `main` has, and wants a new file
tested all the way ([D133](PLAN.md#03-decisions-log)). What only a UI spec runs may differ by up to 5 in a file, since two runs do. To see
it on your computer:

```powershell
npm run coverage         # the unit tests, then coverage/html
npm run coverage:ui      # the UI specs, built instrumented: then `npm run coverage:report` adds both up
```

On Linux run the second from the repository's root, in `apps/desktop/scripts/in-linux-desktop.sh`. It leaves an instrumented build in
`apps/desktop/out`, so `npm run build` again before you use that.

Where code can't be tested, say why: `/* istanbul ignore next -- why */`. A test asserts what the code does, not only that it ran. A test
of a screen that clicks or waits for an effect runs in a DOM, as `apps/desktop/test/first-start.test.tsx` does; the older ones render to
text.

## What is unusual here

- **Tests never reach the network.** `packages/core/test/no-network.ts` runs before every test file and refuses outside
  connections, and GitHub CLI never runs. A test that needs GitHub or a model uses a fake.
- **The Copilot SDK is pinned** to an exact version (no `^` or `~`), it is a technical preview, and only
  `packages/core/src/runtime/copilot.ts` and `packages/core/src/runtime/sdk-transcript.ts` import it. Bump it with
  [`docs/sdk-upgrade-checklist.md`](docs/sdk-upgrade-checklist.md), not alone.
- **No secrets in the repository**, in code, tests, fixtures or logs. At run time ARIA keeps tokens in the operating system's
  keychain (Electron `safeStorage`; on Linux a key of its own that the keyring seals); a test that needs a token uses an obviously fake one.
- **Decisions are written down.** [`PLAN.md`](PLAN.md) §0.3 is the decision log. When a change decides something other people
  will rely on, add a row with the next free number (one more than the last row's), and cite it from the code it explains.
- **A new setting says whether it moves** to another computer with **Export…** (D129). `packages/core/test/settings-coverage.test.ts` fails
  until it's in `packages/core/src/transfer/coverage.ts`: with the group of the file it goes in, or with why it stays.
- **A release needs its own note.** Add an entry for it to `RELEASES` in `packages/core/src/releases/releases.ts`, with the
  version and date of its tag: a version with no entry shows no What's New.
- **A preview is a tag with a pre-release part** (`v0.5.0-beta.1`). It builds ARIA Preview, a separate app next to ARIA
  (`electron-builder.preview.yml`), and the release workflow publishes it as a GitHub pre-release, which only ARIA
  Preview offers; it refuses a tag that isn't semver ([ARIA Preview](docs/in-app-update-plan.md#aria-preview)). A name or
  id of either app is written in `identity.ts` and both builder files, and `identity.test.ts` holds them together. A
  preview needs no `RELEASES` entry; one with its own version gives it a What's New.
- **Releases come from main, previews from `preview`** (D97). Pull requests to try first stay open and are merged into
  the `preview` branch, which a preview is tagged on. A release is tagged on main only, and the release workflow refuses
  one whose commit isn't on main.
- **Task tracker configs** follow [`docs/trackers.md`](docs/trackers.md). A new example config goes in its format, and a change to
  the format changes that page: `packages/core/test/trackers-doc.test.ts` fails when the page and the schema disagree.
- **Links are tested.** `packages/core/test/docs-links.test.ts` fails when a Markdown link, an anchor, or a `docs/` or `PLAN.md`
  path written in the code points at something that isn't there.

## Pull request

Say what the change does and why, and which of the checks above you ran. Keep a pull request to one change.
