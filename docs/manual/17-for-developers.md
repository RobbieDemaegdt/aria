# 17. For developers: building, running and testing

This chapter is for people who want to build ARIA from its source, run the demo without a Copilot subscription, or run its tests. You
do not need it to use ARIA. The contribution rules are in [`CONTRIBUTING.md`](../../CONTRIBUTING.md).

## The parts of the project

| Folder | What is in it |
| --- | --- |
| `packages/protocol` | The types and schemas shared by the window, the main process and the engine |
| `packages/core` | The engine: tasks, the policy engine, watchers, trackers, the timekeeper, memory |
| `packages/host` | Puts an ARIA together without Electron: the engine, the key store and the server for your devices |
| `apps/desktop` | The Electron app: the main process, the React window, the end-to-end specs and the installers |
| `apps/server` | The service for a Linux server: the `aria` command, its installer and its tests |
| `spike/` | Scripts and notes from probing the Copilot SDK before the app was written |
| `tools/lint` | The lint setup (typescript-eslint, pinned to the TypeScript version it needs) |
| `docs/` | The tracker configuration format, the plans for each feature, and the notes behind them |

The design and the decision log are in [`PLAN.md`](../../PLAN.md), and the plans for individual features are in `docs/`.

## Build from source

You need **Node 24 or newer**.

```bash
npm ci
npm run dev      # the app, with hot reload; the first run downloads Electron's binary
npm run build    # a production build into apps/desktop/out
npm run dist     # the installer, in apps/desktop/dist
```

On Linux, `npm run dist` makes the `.deb`, the `.rpm` (with `rpmbuild`, from the `rpm` package) and the AppImage. To make only one of
them, faster, use `npm run dist -w @aria/desktop -- deb --quick`.

To build the server service for a Linux machine, run `npm run build -w @aria/server`. It makes a folder with its `install.sh`, and its
last line says where.

To run from source on Ubuntu, Electron asks once for a change to its `chrome-sandbox` file. Do what it says.

## The demo: ARIA without a subscription

A scripted runtime plays a fixed set of conversations and calls no model, so it spends no AI credits. It is meant for demos and for
working on the user interface. It only runs in an unpackaged build (`npm run dev`).

The demo still runs Git for real, so a task makes a branch and a commit in the project it starts in. To keep the demo apart from your own
ARIA data, projects and worktrees, it uses three folders of its own, set with environment variables. On Linux or macOS:

```bash
demo="$HOME/aria-demo"; repo="$demo/projects/demo-app"
mkdir -p "$demo/data" "$demo/worktrees"
git init -q -b main "$repo"
git -C "$repo" -c user.name=Demo -c user.email=demo@example.com commit -q --allow-empty -m "Initial commit"
export ARIA_FAKE_RUNTIME=ui-cards
export ARIA_DATA_DIR="$demo/data"
export ARIA_PROJECT_ROOTS="$demo/projects"
export ARIA_WORKTREE_ROOT="$demo/worktrees"
npm run dev
```

The window's title then says "ARIA (fake runtime)", and the sidebar holds one project, `demo-app`. Start a task from **New session**
with a brief such as `Question task: add a theme toggle`. The scripted worker asks a question, and then commits to a branch of that
project.

To see a task tracker in the demo as well, copy the example configuration into the data folder and name it:

```bash
mkdir -p "$ARIA_DATA_DIR/trackers"
cp packages/core/test/fixtures/trackers/acme.json "$ARIA_DATA_DIR/trackers/"
ARIA_FAKE_TRACKER=acme npm run dev
```

Unset the variables when you are done (`unset ARIA_FAKE_RUNTIME ARIA_DATA_DIR ARIA_PROJECT_ROOTS ARIA_WORKTREE_ROOT ARIA_FAKE_TRACKER`).

The screenshots in this manual come from this demo, so every project, task and name on them is made up.

## Development switches

Some environment variables change how a development build behaves. A packaged build ignores them.

| Variable | What it does |
| --- | --- |
| `ARIA_FAKE_RUNTIME` | Uses the scripted runtime instead of Copilot |
| `ARIA_FAKE_TRACKER` | Names a configuration in the trackers folder to use as the tracker |
| `ARIA_DATA_DIR` | Stores ARIA's data in this folder instead of the usual one |
| `ARIA_PROJECT_ROOTS` | The project folder to scan for repositories |
| `ARIA_WORKTREE_ROOT` | The folder for task worktrees |
| `ARIA_APPDATA_DIR` | Replaces the system's per-user data folder, to test where data goes |
| `ARIA_NATIVE_RUNTIME` | Decides where the preview's own runtime applies, so the switches in Models & budget change nothing while it is set |
| `ARIA_NATIVE_CREDITS_PER_USD` | Sets the AI-credit rate for the preview's own runtime, so the field in Models & budget changes nothing while it is set |

## Tests

```bash
npm test                     # the unit tests of every package: no network, no credits
npm run build
npm run e2e                  # the scripted UI specs (ui-*): they start the built app, use no model, spend no credits
```

The UI specs on Linux need a desktop with a keyring. This gives them one of their own, so they stay out of yours. It needs `xvfb`,
`dbus` and `gnome-keyring`:

```bash
cd apps/desktop
scripts/in-linux-desktop.sh npx playwright test ui-
```

`npm run e2e:real` runs the specs that use the real Copilot runtime (`phase1`, `phase2` and `perf-*`). **They spend your AI credits**,
so run them on purpose. The sandbox access probe (`probe-sandbox-access`) also reads GitHub, so run it by name, as the project's README
describes.

To run one scripted spec, run Playwright from the desktop app's folder. Use the name of the spec, not `npm run e2e -- <name>`:

```bash
cd apps/desktop
npx playwright test ui-pr
```

## Rebuild the PDF

The PDF copy of this manual, [`ARIA-manual.pdf`](ARIA-manual.pdf), is made from the Markdown files of `docs/manual/` by
`docs/manual/build-pdf.mjs`. The script needs two packages that the project does not depend on, and a Chromium:

```bash
npm install --no-save markdown-it pdf-lib
node docs/manual/build-pdf.mjs
```

Chromium comes from Playwright (`npx playwright install chromium`), or from the file named in the `ARIA_CHROMIUM` variable. Rebuild
the PDF whenever a chapter changes, and commit it with the chapter.

## Where to read more

- [`PLAN.md`](../../PLAN.md): the design, the rules and the decision log.
- [`docs/trackers.md`](../trackers.md): the format of the task tracker configurations.
- [`docs/lan-access-plan.md`](../lan-access-plan.md): how access from phones and other PCs works.
- [`docs/linux-plan.md`](../linux-plan.md): the Linux work, step by step.
- [`CONTRIBUTING.md`](../../CONTRIBUTING.md) and [`SECURITY.md`](../../SECURITY.md).
