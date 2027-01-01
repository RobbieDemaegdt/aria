# ARIA

**One chat for your development work, built on the GitHub Copilot SDK.**

You tell ARIA what you want in a single conversation. It starts the work in the background, keeps an eye on it, and tells you in
that chat when something is done, needs you, or went wrong. You never have to pick a session from a list, though a sidebar is
there when you want to look inside one. ARIA is a desktop app for Windows and Linux (Electron and React) over a UI-agnostic Node engine, which
also runs without a window, [as a service on a Linux server](#on-a-linux-server).

## Screenshots

All five come from the [scripted demo](#try-it-without-a-copilot-subscription), so every project, task, name and number on them is made up.

![The chat: a finished task's card with its change, and a second task waiting on a question](docs/images/chat.png)

**One chat.** A task that asked a question and finished, and one waiting for your answer, as cards in the same conversation.

![A task's session: its brief, the question and the answer, and the commands it ran](docs/images/session.png)

**A session, when you want to look inside.** The brief, the question and your answer, and what the worker ran.

![My work: pull requests and issues that need you, and the tasks of a task tracker](docs/images/my-work.png)

**My work.** What GitHub and your task tracker say needs you, next to the chat.

![The Time view: a day's draft timesheet, ready to submit to the task tracker](docs/images/time.png)

**A timesheet draft.** The day's entries from your calendar and git history, mapped to tasks, for you to check and submit.

![Customize, Integrations: the task tracker in use, and the MCP servers it talks to](docs/images/integrations.png)

**Integrations.** The task tracker in use, and the MCP servers, plugins and skills your sessions can reach.

## What it does

- **Background tasks.** Each task runs in its own git worktree and branch, in the runtime's sandbox, and its questions and
  approvals come back as cards you answer in place.
- **An attention engine.** Cards, toasts and a focus mode: progress noise stays out of the chat, and only what matters reaches it.
- **GitHub awareness.** Watches on pull requests and CI, a My work view, and flows for opening a pull request and fixing a red CI.
- **Integrations.** MCP servers, plugins and skills, each session getting only the servers and tools in its scope.
- **Work tracking.** A task tracker you configure (none is needed), and a daily timesheet draft you check and submit with a click.
- **Proactive.** Rules you can read say which emails and notifications matter; ARIA plans tracker tasks and drafts replies when you
  ask (or by itself, if you turn that on), and waits for your click before anything is sent or changed.
- **Everyday helpers.** Memory and search, routines, reminders and a morning brief.
- **On more than one computer.** Export your settings to a file and import them in another ARIA: you see what changes first, and can undo it.
- **From your phone.** Optional: [use ARIA in a phone's browser](#use-it-from-your-phone) on your own network, the same chat and cards.
- **Optional extras.** Push to your phone (ntfy, Pushover or Telegram) and voice input (`whisper.cpp`).

## Requirements

- Windows 11 on x64, or Linux with a desktop on x64 or arm64: Ubuntu 24.04, Debian 12 or Fedora, or newer. ARIA is Windows first: that's
  where it's used every day. On Linux it's new, and each of those three is tried with every change.
- Git, and the GitHub CLI signed in (`gh auth login`) for My work, pull requests and CI watches. For a personal and a work
  account, run it once for each: ARIA uses both, and a project's menu in the sidebar says which one is its own.
- A GitHub Copilot subscription. Copilot bills model use in AI credits, and ARIA's tasks spend them.
- To build from source: Node 24 or newer.
- Optional: the Work IQ plugin (Microsoft 365 mail, calendar and Teams), a phone push service, `whisper.cpp`.

On its first start ARIA shows a Getting Started checklist that says what is missing, and `/doctor` in the chat runs the checks again.

## Install

Download `ARIA-Setup-<version>.exe` from the latest release and run it. The installer is **not code-signed**, so Windows
SmartScreen shows "unknown publisher": choose More info, then Run anyway. It installs for your user only. ARIA keeps its data in
`%APPDATA%\ARIA`, and uninstalling leaves that folder alone.

After that, ARIA looks for a new release at start and every 6 hours. When there is one, a bar at the top of the window offers
**Update now**, which downloads the installer, checks it against the checksum GitHub publishes for it and restarts ARIA into
the new version, or **Later**, which hides the bar for a day. While tasks are running, **Update when they're done** downloads
it now and restarts once they finish. The tray menu offers the update too. Customize > General > Updates has **Check
now** and a switch to turn the automatic check off.

The first start asks where your ARIA runs: on this computer, on another one, or both. You can change it later.

### On Linux

Take the file for your system from the same release. `x86_64` and `amd64` are for most PCs, `arm64` and `aarch64` for ARM ones.

| Your system | File | Install |
| --- | --- | --- |
| Ubuntu, Debian, Mint | `aria-desktop_<version>_amd64.deb` | `sudo apt install ./aria-desktop_<version>_amd64.deb` |
| Fedora | `aria-desktop-<version>.x86_64.rpm` | `sudo dnf install ./aria-desktop-<version>.x86_64.rpm` |
| Anything else | `ARIA-<version>-x86_64.AppImage` | Make it executable and start it |

The first two bring what ARIA needs: git, and the programs for the tasks' sandbox (Bubblewrap and `slirp4netns`). The `.deb` also brings
the line that lets ARIA make sandboxes on Ubuntu 24.04. An AppImage can't bring any of that: the doctor says what to install. **On Ubuntu,
take the `.deb`.** Ubuntu doesn't let an AppImage have a sandbox, so its window would run without one.

**On Ubuntu, and what's made from it such as Mint, install one package more:** `sudo apt install libnss-resolve`. Without it a task has the
internet in its sandbox but can't look up an address there, so `npm install` fails. The doctor says so too, and a task then asks you for it.
Debian and Fedora don't need it, and the `.deb` doesn't bring it: on Debian it would change how the whole system looks up names.

You need Copilot's CLI to sign in (`curl -fsSL https://gh.io/copilot-install | bash`), and a keyring for your keys, which GNOME and KDE
have. ARIA keeps its data in `~/.config/ARIA`, and removing the package leaves that folder alone.

**Update now** asks for an administrator's password, as every install on Linux does. ARIA asks only for a version. A small program that came
with the package installs it, after it has checked GitHub's own checksum for that version. An AppImage replaces itself, without a password.

**Going back to an older ARIA.** An older ARIA can't open a newer one's database, so ARIA copies it before an update that changes it. From
0.6 back to 0.5.3: quit ARIA (tray menu), and in `%APPDATA%\ARIA` move `aria.db`, `aria.db-wal` and `aria.db-shm` somewhere else and rename
`aria.db.pre-v17.bak` to `aria.db`. Then install the older version. What you did in ARIA since the update isn't in that copy. The older ARIA
will offer the update again: choose Later, or turn the automatic check off. On Linux the folder is `~/.config/ARIA`, and
`sudo apt install --allow-downgrades ./<the older .deb>` or `sudo dnf install ./<the older .rpm>` installs the older version.

**ARIA Preview.** To try new features before they're in a release, install **ARIA Preview** from a pre-release on
GitHub (such as `v0.5.0-beta.1`, or Get ARIA Preview under Customize > General > Updates). It's a separate app next to
ARIA, with its own data, worktrees and updates: it updates only to newer previews, and ARIA stays as it is, so you can
always fall back to it. More in
[`docs/in-app-update-plan.md`](docs/in-app-update-plan.md#aria-preview).

### On a Linux server

ARIA can run on a server without a screen, always on, and your laptop and phone use it in their browser. **This is new.** It needs systemd, such
as on Ubuntu 22.04 or newer, Debian 12 or Fedora. Take `ARIA-Server-<version>-linux-x64.tar.gz` from a release (from v0.7.0-beta.5 on), or
`-arm64` for an ARM machine, and `SHA256SUMS` next to it:

```bash
sha256sum --check --ignore-missing SHA256SUMS
tar -xzf ARIA-Server-<version>-linux-x64.tar.gz
sudo apt install git gh bubblewrap slirp4netns iptables curl libnss-resolve
sudo "$PWD/ARIA-Server-<version>-linux-x64/install.sh"
```

(v0.7.0-beta.5 wants that whole path. A newer one also takes `./ARIA-Server-…`.)

From a pre-release it's ARIA Preview: a service, a user and a command `aria-preview`, next to ARIA's own. Below, read `aria-preview` for `aria`.

The installer makes a user `aria`, whose files nobody else can read, and a service that starts with the machine. Then, on the server:

1. `sudo aria sign-in` signs in to GitHub and Copilot, with a code you enter in any browser.
2. `sudo aria devices on` asks on which of the server's networks ARIA may answer, and for a PIN. A VPN of your own, such as WireGuard, comes first.
   It never answers on a public address. When a firewall is in the way, it says the line that opens it.
3. `sudo aria devices add` shows a code to scan, an address to open, and a link for [ARIA's app](#an-aria-on-another-computer-in-the-app). Both
   sides show the same four digits, and you say yes there.

`sudo aria status`, `sudo aria doctor` and `aria help` say the rest. Tasks run on the server **only in the sandbox**: where that doesn't work,
none starts, and the doctor says why. Have ARIA clone your repositories: they go in `/var/lib/aria/projects`. Programs your projects need
have to be on the `PATH` in `/etc/aria/aria.env`.

**Signing in to an MCP server** ends on a page your browser can't open, because it's on the server. Copy that page's address and paste it in ARIA,
which asks for it. In ARIA's app you don't have to: it does that for you.

**Updates** work as in the app: a bar on your devices' pages offers **Update now**, which asks for your PIN, and `sudo aria update` does the same
at the terminal. ARIA only asks for a version. A small program that isn't ARIA's checks GitHub's own checksum for it and installs it. **When the
new version doesn't start, or doesn't stay up, the server goes back to the one before by itself**, with your data as it was, and says why.

`sudo aria uninstall` takes ARIA away and leaves your data.

#### A task's folder in VS Code

*Open in VS Code* opens a task's folder with VS Code on your laptop, over SSH. The laptop needs the extension *Remote - SSH*. Only the user `aria`
can read that folder, and nobody can sign in as `aria` until you allow it. This lets in whoever has a key in your own `authorized_keys`:

```bash
sudo usermod --shell /bin/bash aria
sudo install -d -m 0700 -o aria -g aria /var/lib/aria/.ssh
sudo install -m 0600 -o aria -g aria ~/.ssh/authorized_keys /var/lib/aria/.ssh/
```

The first time, ARIA asks what SSH calls the server on that laptop, such as `aria@my-server`. Who signs in this way can do all that ARIA can.
Did you install ARIA with `--user` and your own name? Then you need none of this, and sign in as yourself.

## Build and run from source

```powershell
npm ci
npm run dev      # the app, with hot reload; the first run downloads Electron's binary
npm run build    # a production build into apps/desktop/out
npm run dist     # the installer, in apps/desktop/dist
```

On Linux `npm run dist` makes the `.deb`, the `.rpm` (with `rpmbuild`, from the package `rpm`) and the AppImage. `npm run build -w @aria/server`
makes the service for a server like the machine it's built on, in a folder with its `install.sh`: its last line says where.
`npm run dist -w @aria/desktop -- deb --quick` makes one of them, faster and larger. To run from source on Ubuntu, Electron asks once for a
change to its `chrome-sandbox`: do what it says.

## Try it without a Copilot subscription

A scripted runtime plays a fixed set of conversations and calls no model, so it spends no credits. It is for demos and UI work,
and it only runs in an unpackaged build (`npm run dev`). It still runs git for real: a task makes a branch and a commit in the
project it is started in. So the demo gets everything of its own in one folder, its data, one small project and the worktrees
(`ARIA_DATA_DIR`, `ARIA_PROJECT_ROOTS`, `ARIA_WORKTREE_ROOT`), and never sees or touches your own ARIA data, projects or worktrees:

```powershell
$demo = "$env:TEMP\aria-demo"; $repo = "$demo\projects\demo-app"
$env:ARIA_FAKE_RUNTIME = "ui-cards"
$env:ARIA_DATA_DIR = "$demo\data"
$env:ARIA_PROJECT_ROOTS = "$demo\projects"
$env:ARIA_WORKTREE_ROOT = "$demo\worktrees"
git init -q -b main $repo
git -C $repo -c user.name=Demo -c user.email=demo@example.com commit -q --allow-empty -m "Initial commit"
npm run dev
```

The window title says "ARIA (fake runtime)", and the sidebar holds one project, `demo-app`. Start a task from New session with
a brief such as `Question task: add a theme toggle`: the scripted worker asks a question, then commits to a branch of that
project. To see a task tracker in the demo too, copy the example config into the data folder and name it:

```powershell
New-Item -ItemType Directory -Force "$env:ARIA_DATA_DIR\trackers" | Out-Null
Copy-Item packages\core\test\fixtures\trackers\acme.json "$env:ARIA_DATA_DIR\trackers\"
$env:ARIA_FAKE_TRACKER = "acme"
npm run dev
```

Remove the variables when you are done (`Remove-Item Env:ARIA_FAKE_RUNTIME, Env:ARIA_DATA_DIR, Env:ARIA_PROJECT_ROOTS,
Env:ARIA_WORKTREE_ROOT, Env:ARIA_FAKE_TRACKER -ErrorAction Ignore`).

## Set up a task tracker

ARIA needs none. To use one, give it a config for that tracker's MCP server: open Customize › Integrations, import the config
under Task tracker, then use **Use as task tracker** on the server's card. The config format, with two worked examples, is in
[`docs/trackers.md`](docs/trackers.md).

### An ARIA on another computer, in the app

The app, on Windows and on Linux, can open an ARIA that runs somewhere else: on your server, or on another PC. **This is new.**

1. There, get the link for the app. On a server it's in what `sudo aria devices add` says. On a PC it's under Customize › General › Devices ›
   **Add a device…**.
2. In the app, choose **Add an ARIA…** at its first start, or later under Customize › General › ARIA on other computers. Paste the link.
3. Both sides show the same four digits, and you say yes there.

From the first one on there's a strip at the side of the window, with all your ARIAs. Ctrl+Tab goes to the next. A question there is a toast here
with that ARIA's name in front, and a click on it opens the card. The tray counts what needs you in all of them. The quick prompt goes to the one
you're in, and says which. Nothing asks about a certificate: the link says which ARIA it has to be. Without the link you type the address and the
code, and compare a fingerprint yourself.

**Without an ARIA here.** In the app's settings, at the bottom of the strip, you can turn off *Run ARIA on this computer*. Then no tasks run here and
nothing is watched from here, so it needs no git and no Copilot. What ARIA has here stays, for when you turn it on again.

For the ARIA there, the app is a device like your phone: *Look only*, the PIN and *Remove* are the same. The key to it is in your keychain or
keyring, and its page never has it.

## Use it from your phone

A phone, a tablet or another PC on the same network can use ARIA in its browser, while the PC is on and ARIA runs. It's off until you turn
it on, and nothing goes over the internet.

1. On the PC, open Customize › General › Devices and turn on **Use ARIA from other devices on this network**. **Check** says whether
   Windows lets devices through, and can allow it. Set a PIN if you want to make sensitive changes from a device.
2. Choose **Add a device…** and scan the code with the phone's camera. The browser warns about ARIA's own certificate: choose Advanced and
   go on. Then click Allow on the PC, once both show the same four digits. When nothing arrives, the dialog says what may be in the way.
3. The phone then takes you through installing ARIA's certificate, once, which ends the warning. On Android that's done in the phone's
   Settings, not by opening the file. Later is fine too: More › **This device** has it, and puts ARIA on the home screen. If the phone
   doesn't download it, **Save the certificate…** on the PC's Devices page gives you the file to send.

The code leads to the PC's IP address. If your router ever gives the PC another one, the device's row on that page says so and has **Add
again**; reserving the address in the router prevents it.

Add a device as **Look only** when it should read and change nothing. With full control, a device can do nearly all you can at the PC, so
treat it as you treat the PC, and remove it from the list when it's lost. [`SECURITY.md`](SECURITY.md) says what this does and doesn't
protect, and [`docs/lan-access-plan.md`](docs/lan-access-plan.md) how it works. It's new: tried on one Android
phone so far, next to automated tests. From outside your home it works over a VPN of your own, such as WireGuard
([how](docs/remote-access-plan.md#with-wireguard-at-home)).

## Safety in one paragraph

ARIA asks before it writes anywhere that matters. Every task runs in its own worktree and, where the PC can run it, in a sandbox
that confines the commands to that worktree and its network to package registries. A task reads GitHub with GitHub's read tools,
and ARIA fetches a branch or a pull request for it, so no sign-in enters the sandbox. When the sandbox is the only blocker, ARIA
offers a card to allow that exact resource once, for the task, or (after confirmation) as a narrow persistent read-path or host
exception, for one project or all. These choices do not disable the sandbox or override a fixed refusal. You can turn the
sandbox off for a project you trust, after a confirmation that says what that opens; ARIA's rules still decide each command
there. A few rules hold whatever you approve or set: no push to a default branch, no merging a pull request, no deleting,
mirroring or pruning remote branches, and a sandboxed task doesn't push at all. Destructive commands (a recursive delete, `git
reset --hard`, a force push and the like) ask every time. Other devices get in only after your click on the PC, and access from
them is off by default. Secrets live in the operating system's keychain, never in a plain-text config. The rules are written in
[`PLAN.md`](PLAN.md) §4.8 and in its decision log; [`SECURITY.md`](SECURITY.md) says how to report a flaw in them.

## Tests

```powershell
npm test                              # unit tests of every package; no network, no credits
npm run build
npm run e2e                           # the scripted UI specs (ui-*): they start the built app, use no model, spend no credits
```

On Linux the UI specs want a desktop with a keyring. This gives them one of their own, and keeps them out of yours (it needs `xvfb`, `dbus`
and `gnome-keyring`):

```bash
cd apps/desktop
scripts/in-linux-desktop.sh npx playwright test ui-
```

`npm run e2e:real` runs the specs that use the real Copilot runtime (`phase1`, `phase2` and `perf-*`). **They spend your AI
credits**, so run them on purpose, not by habit. The sandbox access probe (`probe-sandbox-access`) also uses the real runtime and
reads GitHub, so not even `e2e:real` runs it: run it by name, as below, and see its first lines for what it needs.

To run one scripted spec, run Playwright from the desktop app's folder:

```powershell
cd apps\desktop
npx playwright test ui-pr
```

Not `npm run e2e -- ui-pr`: the script is already `playwright test ui-`, Playwright reads several filters as "any of these", and
`ui-` matches every scripted spec, so all of them run.

## Layout

| Folder | What is in it |
| --- | --- |
| `packages/protocol` | the types and zod schemas the window, the main process and the engine share |
| `packages/core` | the engine: tasks, the policy engine, watchers, trackers, the timekeeper, memory |
| `packages/host` | puts an ARIA together without Electron: the engine, where your keys go, the server for your devices. The app and the service use it |
| `apps/desktop` | the Electron app: main process, React window, the end-to-end specs, the installers' settings, and the tries of the Linux packages |
| `apps/server` | the service for a Linux server: the `aria` command, its installer, and the try on real systems |
| `spike/` | the scripts and notes from probing the Copilot SDK before the app was written |
| `tools/lint` | typescript-eslint, pinned to the TypeScript 6 it needs (TypeScript 7 has no compiler API yet) |
| `docs/` | the tracker config format, the SDK upgrade checklist, the notes from the spike, the plan for access from other devices, and proposals for the chat's layout |

## Status

A personal project, and the Copilot SDK it builds on is a technical preview, so things can change under it. ARIA is unofficial
and not affiliated with GitHub or Microsoft. Issues are welcome. There is no support promise and no response time.

## Links

[The ARIA manual](docs/manual/README.md) ([PDF](docs/manual/ARIA-manual.pdf), how to use it, every feature and setting) · [`PLAN.md`](PLAN.md) (the design and the decision log) · [`docs/trackers.md`](docs/trackers.md) ·
[`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`LICENSE`](LICENSE)

## License

MIT, see [`LICENSE`](LICENSE).
