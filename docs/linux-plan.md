# Plan: ARIA on Linux

> Status: [Phase A](#phase-a-read-bash-l), the safety rules for bash (D116), [Phase B](#phase-b-tasks-and-the-sandbox-m), tasks and their
> sandbox (D117), [Phase C](#phase-c-the-desktop-app-m), the desktop app (D118), [Phase D](#phase-d-installing-and-updating-the-app-m),
> installing and updating it (D119), [Phase E](#phase-e-one-engine-two-hosts-m), an engine that needs no window (D120),
> [Phase F](#phase-f-the-service-l), the service (D121), [Phase G](#phase-g-the-page-for-a-server-s), its pages (D123),
> [Phase H](#phase-h-installing-and-updating-the-service-s), its download and updates (D124), and
> [Phase I](#phase-i-the-app-on-another-aria-m), the app on another ARIA (D125), are built (2026-12-30), and
> [Phase J](#phase-j-try-it-and-look-for-a-way-in-s-each-time)'s reading pass is done (D126). The days of real use are the user's. ARIA
> Preview v0.7.0-beta.3 is the first release with ARIA on Linux, and v0.7.0-beta.5 the first with a download for a server.
> Nobody has used it there for real work yet. [Tried on Linux](#what-was-tried), without a Copilot sign-in and not on a real machine of yours.
> Three parts: the desktop app; what [ARIA from any device on your network](lan-access-plan.md#not-in-this-plan) (D109) left out, ARIA
> without its window; and [the app as the window of an ARIA elsewhere](#the-app-on-another-aria). Once you agree, the choices under
> [Decisions](#decisions) become a row in [the decisions log](../PLAN.md#03-decisions-log).

**In short:** ARIA runs on Linux in two ways. **With a desktop, it's the app you know from Windows**: its own window, tray icon and notifications,
complete by itself. **Without one, it's a service** that starts with the machine, and your laptops and phones use it in their browser. Both are
the same engine and the same screens. **And the app, on Windows and Linux, can open an ARIA that runs elsewhere**, next to its own or instead of
it, with toasts and the tray as if it ran here. Most of the app works on Linux as it is; the service needs a program around the engine that has
no window. **One part came before all of it, and is there.** ARIA's safety rules read commands as PowerShell does, and Linux uses bash. Now they
read both.

## What you get

| The machine | You install | ARIA is |
|---|---|---|
| A Linux PC or laptop with a desktop | **The app**: `aria-desktop`, as `.deb`, `.rpm` or AppImage | A window of its own, as on Windows. It runs while you're signed in |
| A server without a screen | **The service**: `ARIA-Server`, with its installer | Always on. You use it in the app on your PC, or in the browser of any device |
| A laptop that only has to reach the server | The app, on Windows or Linux, [with no ARIA of its own](#the-app-on-another-aria) | The server's ARIA in a window. Needs no git, Copilot or sign-in on the laptop |
| A machine with a desktop that has to run ARIA with nobody signed in | The service, and the app as its window | [One engine on a machine](#one-engine-on-a-machine) |

**The app, on a Linux PC**

1. You open the package, or `sudo apt install ./aria-desktop_<version>_amd64.deb`. What the sandbox needs comes with it.
2. ARIA is in the applications menu. Its first start shows the same checklist as on Windows.
3. Everything of the window is there: chat, tasks, My work, Time, Customize, the tray, toasts, the quick prompt, start at login, Update now. Phones
   and laptops can use it too, as today with the PC.

**The service, on a server**

1. You unpack one download and run its installer. It makes a user `aria`, a service, and the `aria` command.
2. `sudo aria sign-in` signs that user in to GitHub and Copilot, with a code you enter in any browser.
3. `sudo aria devices on` asks where ARIA may be reached (your WireGuard, your home network) and for a PIN.
4. `sudo aria devices add` shows a QR code in the terminal. Both sides show the same four digits, and you say yes there.

Tasks run on the server and go on when every device is off.

**From a laptop or a phone**

- **With the app**, on Windows or Linux: *Add an ARIA…*, paste the link that `aria devices add` shows, compare the four digits. It's then one click
  away from ARIA on this PC, and its questions arrive as toasts.
- **With a browser**, as today: the window's layout on a laptop, the phone's on a phone, nothing to install.

**What's different from ARIA on Windows**

| | The app on Linux | The service |
|---|---|---|
| Your click that lets a device in | In the window | At the server's terminal |
| Being told something | Toasts, and your phone if you set that up | Toasts in the app on your PC, and your phone (ntfy, Pushover, Telegram) |
| Open in VS Code | On the PC | On the laptop you're at, over SSH |
| Signing in to an MCP server | The browser on the PC | The browser you're at. [One extra step](#what-needs-a-screen) without the app |
| Keys and tokens | The desktop's keyring | [A key from systemd](#secrets) |
| Closing the window | To the tray. [Where a desktop has none](#the-desktop-app), ARIA asks | – |
| A task when the sandbox doesn't work | Runs, and asks more, as on Windows | [Doesn't start](#decisions) |

## What was tried

On 2026-12-28 and 29, in a Linux container (Ubuntu 24.04's tools, Node 24.24, Bubblewrap 0.9), on the code of 0.6.0. The real Copilot runtime
ran with a scripted model on the same machine, so no sign-in and no credits. The SSH key in these tests was a made-up one. The app ran in
small desktops made for it: X11 with Openbox, Xfce's panel and GNOME's keyring, and Wayland with Weston.

**What works**

| What | Result |
|---|---|
| The engine and the server in plain Node, without Electron | Runs. A second machine (a network namespace) opened the page, was added with its code and read ARIA's state |
| The same as one bundled file of 3.4 MB, with the real runtime | It listens 0.2 s after the start. About 200 MB of memory for ARIA and the runtime together, idle. Stops cleanly |
| The database | `node:sqlite`, part of Node: no native module to build |
| Copilot's runtime | Packages for Linux on x64 and arm64, in the lock file already |
| Copilot's sandbox | Works with Bubblewrap and `slirp4netns`, once ARIA's settings for it are right ([below](#the-sandbox)) |
| The scripted UI specs, in the desktop app | 76 of 78 pass. The other two save a key, and that desktop had no keyring (16). [Since Phase C](#phase-c-the-desktop-app-m) all 87 do, in a desktop with one |
| The app in a desktop with a keyring (X11) | The window, keys kept in the keyring, access from other devices, the tray icon, closing to the tray, the hotkey, a toast and the click on it, knowing you're idle, and a second start that brings the window back |
| Packages | `electron-builder` makes an AppImage (203 MB) and a `.deb` (157 MB) from today's settings plus a few lines. The `.deb` installs with `apt`, adds ARIA to the menu, and the packaged app starts |
| A remote ARIA in an app's window, from another machine (a network namespace) | A small Electron app with only the link: it trusted that server's certificate and no other, added itself, started a task there and showed its question. The page kept hearing the server while another view was in front of it. No certificate installed, no warning |
| Knowing who connects from the same machine | Linux names the user behind a connection. You come in as yourself, a sandboxed task as `aria` |
| The unit tests | 3,321 of 3,357 passed, 29 failed, 7 were skipped. [Since Phase A](#phase-a-read-bash-l) none fails |

**What's in the way.** 1 to 4 and 6 are what ARIA's rules said when they were asked about such a command. A task on Linux has no shell yet to run
one with (7), so nobody was at risk; they would have been as soon as it gets one. **1 to 6 are solved** by Phase A, **7 to 13** by Phase B, **14 to 21** by Phase C, **22** by Phase D. The table says how it was.

*For both*

| # | What happens today | Why | Fixed in |
|---|---|---|---|
| 1 | Outside the sandbox, `cat \/home/me/.ssh/id_rsa` may run **without asking**, and so may `echo \" > /home/me/.bashrc \"` | To PowerShell a backslash is part of a path or a text. To bash it takes away the next character's meaning | A |
| 2 | `git push origin ma\in`, which pushes to `main`, is asked about instead of refused | The same | A |
| 3 | `rm --recursive`, `sudo rm -rf /`, `shred` and `dd of=/dev/sda` aren't seen as destructive, so in the sandbox they may run without a card | The list has PowerShell's and cmd's ways | A |
| 4 | `git commit -m 'it'\''s done'` is refused | Everyday bash that PowerShell can't read | A |
| 5 | For a bash command the runtime gives ARIA **no paths and no addresses**, and leaves out `> file` | It splits a line into its commands well, also inside `$(…)`, and says nothing more | A |
| 6 | A link in the repository that leads to your SSH key may be read without asking, outside the sandbox | Git makes real links on Linux. The runtime names the link, not where it leads | A |
| 7 | Tasks have no shell: they can edit, but not test or commit | `WORKER_BUILTINS` names `powershell`; on Linux the tool is `bash` | B |
| 8 | In the sandbox **every command fails**: `/bin/bash: -N: invalid option` | ARIA gives bash PowerShell's `-NoProfile` | B |
| 9 | One link on `PATH` can break every sandboxed command (`/usr/local/go`) | ARIA grants the link and the folder it's in. Bubblewrap can't put one over the other | B |
| 10 | A sandboxed task can read and write all of `/tmp` | ARIA moves the runtime's `TEMP` and `TMP`. Linux looks at `TMPDIR` | B |
| 11 | A sandboxed task can read all of `~/.local`, keyrings and other programs' data included | `~/.local/bin` is on `PATH`, and ARIA grants the folder above a `bin` too | B |
| 12 | "Supported", but no command runs | The runtime looks for programs. Whether they work here (`/dev/net/tun`, AppArmor) shows only when one runs | B |
| 13 | Tasks see every variable of ARIA's own environment, sandboxed too | It's passed on, except GitHub's tokens | B |

*For the app*

| # | What happens today | Why | Fixed in |
|---|---|---|---|
| 14 | **Start at login** does nothing | Electron has it for Windows and macOS only | C |
| 15 | With a locked keyring **the whole app stands still** until you unlock it, as after an automatic sign-in | `safeStorage`'s calls wait for the answer. It has others that don't (tried: ARIA goes on) | C |
| 16 | Without a keyring ARIA works, but keeps no keys, so no access from other devices either | It refuses to write a key as plain text, and rightly so | C |
| 17 | On a desktop without tray icons, closing the window hides it with nothing left to see | ARIA has a tray icon, but nobody shows it. GNOME needs an extension for them | C |
| 18 | On Wayland ARIA may never learn that you left, and nowhere on Linux that you locked the screen | In the Wayland tried, Electron said *active* all along. It has no lock events on Linux | C |
| 19 | Its window has no icon, and the dock doesn't know it's ARIA's | The icon is a Windows `.ico`. The menu entry says `ARIA`, the window `aria-desktop` | C |
| 20 | Settings, hints and the doctor speak of Windows, `winget` and `C:\wt` | | C |
| 21 | No spoken announcements with the system's voice | There are none without `speech-dispatcher` | C |
| 22 | The installer, Update now and the release workflow are Windows' | | D |

*For the service*

| # | What happens today | Why | Fixed in |
|---|---|---|---|
| 23 | The app stops without a display | It's an app | F |
| 24 | Turning access on, the PIN and adding a device can only be done in the window | Level `pc` in [the table](../packages/core/src/api/actions.ts), as it should be | F |
| 25 | The database and the logs can be read by every user of the machine | Electron makes the app's folder private. Plain Node doesn't | F |
| 26 | Routines, the morning brief and the timesheet use the server's time zone, often UTC | On a PC that's yours | F |
| 27 | An MCP sign-in ends on `http://localhost:<port>`, which is the laptop, not the server | It's made for a browser on the same machine | G |
| 28 | Nothing installs or updates a service | | H |
| 29 | ARIA refuses its own machine, so a PC can't open the service that runs on it | A task there has no business with it, and ARIA can't tell you from a task | F |

*For the app on another ARIA*

| # | What happens today | Why | Fixed in |
|---|---|---|---|
| 30 | The app always runs an engine of its own, and knows no other ARIA | It was made for one PC | I |
| 31 | Toasts never reach another device | The PC shows them itself. The stream leaves them out | I |
| 32 | A browser warns until you install the server's certificate | It trusts authorities, not one server. An app can | I |
| 33 | The key to the server lies readable in the browser's storage | A page has no better place. The app has the keyring | I |
| 34 | A view behind another one still says that you're looking at it | Tried: it has to keep running to hear the server. ARIA would hold back your phone's push | I |

Numbers 1 to 6 are why Phase A comes first. In the same tests the sandbox, set up right, kept a task away from the SSH key, a folder next to
its worktree, git's hooks and config, and in Strict mode from the network around it, while commits worked.

**Not tried:** a real sign-in, a real task, GNOME or KDE as you use them, a real server with systemd, WireGuard, an arm64 machine, and a phone
against ARIA on Linux.

## Design

```
 Server: user aria, started by systemd                            Laptop, phone
┌─────────────────────────────────────────────────────┐          ┌───────────────┐
│ apps/server                                         │          │               │
│                                                     │          │               │
│  aria (terminal) ──► control socket                 │ WireGuard│   the page    │
│                            │  every action          │  or LAN  │               │
│                            ▼                        │          │               │
│                     handler table ◄── LanServer ◄───┼── HTTPS ─┤               │
│                            │       by level and PIN │          └───────────────┘
│                            ▼                        │
│                       AriaEngine ──► tasks,         │
│                                      in Bubblewrap  │
└─────────────────────────────────────────────────────┘
 With a desktop, on Windows and on Linux, apps/desktop has the same middle,
 with the window over IPC in place of the terminal.
 The app's window can also show the page of an ARIA elsewhere, over the same HTTPS.
```

### One engine, two hosts

Built. [index.ts](../apps/desktop/src/main/index.ts) did two jobs: it's the window, the tray and the toasts, and it put ARIA together (which
runtime, where secrets go, GitHub, the server for devices). The second job is now one call to a package both hosts use,
[packages/host](../packages/host/src/host.ts). Nothing in it knows Electron, and nothing runs until the host says so. The app calls it once:

| Piece | Shared (`packages/host`) | The app gives, on Windows and Linux | The service gives |
|---|---|---|---|
| Secrets | Where each is kept, and what happens to one that can't be read | What encrypts them: `safeStorage`, or on Linux [ARIA's own key](#secrets) | [A key from systemd](#secrets) |
| Runtimes | Copilot's, ARIA's own, and which session goes to which | | |
| GitHub | Whose token, and that a test never reaches it (`github-options.ts`) | Requests through Chromium | Node's `fetch`, with `HTTPS_PROXY` |
| What needs a screen (`Shell`) | | `pc-shell.ts` | A version that answers with what to do instead |
| Whether you're there | The rules of `presence.ts`, and devices | Window, idle, lock | Nothing: devices only |
| Devices | The server, its certificate, who's let in | The port, the firewall, staying awake | [Where it answers](#phase-f-the-service-l) |
| Updates | The check and the download, in the engine | The installer | [The updater](#installing-and-updating) |
| Events | To devices | Window, toasts, tray | The log |

What ARIA runs on is in `getState`, as `pc`: `platform`, and `kind`, which is `desktop` or `service`. So the page can say the right words, on
another device too. The rules for commands don't need it: they go by [the request and the task's folder](#reading-bash).

### Reading bash

Built. [shell/bash.ts](../packages/core/src/policy/shell/bash.ts) turns a line into commands with their arguments, and says when it can't tell,
as [shell/powershell.ts](../packages/core/src/policy/shell/powershell.ts) does for PowerShell. Everything else builds on that: the fixed
refusals, destructive commands, your rules, *Always allow*. So the rules above it stay one set.

- **Which reader** comes from the request: the runtime says `shellType`, `bash` or `powershell`. Another shell is read by neither, so it asks.
  Without it, the form of the task's folder decides: `C:\…` is PowerShell's, `/…` is bash's. That also covers **cloud tasks started from
  Windows**, whose commands were read as PowerShell until now.
- **A shell inside another** (`bash -c "…"`, `pwsh -Command "…"`) is read by its own reader where ARIA looks for destructive commands, on both
  systems. A push or a merge in there is refused, as before.
- **Unknown means ask.** The reader knows a list of bash's forms, and everything outside it is unreadable. An unreadable command never runs by
  itself outside the sandbox, never matches an Auto rule, and is refused for `git` and `gh`, as before.
- **A command starts fresh.** On Linux the runtime gives each one a new shell in the task's folder (tried). A variable, a function or a folder
  from the command before is gone, so a line can be judged by itself.

| Bash | How it's read |
|---|---|
| `'…'`, `"…"`, `\x`, a `\` at the end of a line, `$'…'` | Decoded as bash does |
| `;` `&` `&&` `\|\|` `\|` `\|&`, line ends, `( … )`, `{ …; }` | Between commands. Each is read |
| `if`, `while`, `!`, `time` | Passed over. The commands in them are read |
| `for`, `case`, `[[ … ]]`, `(( … ))`, a function | The same, and the head of one or the test itself is unreadable, so outside the sandbox the line asks |
| `$x`, `${…}`, `$((…))`, `{a,b}` | The word is computed: unreadable. Only `$?` after `echo` and the like is fine |
| `$(…)`, `` `…` ``, `<(…)` | The same, and the commands inside are read too. `"$(cat <<'EOF' … EOF)"` is read as its text: that's how a commit message of several lines is written |
| `*`, `?`, `[…]` | Fine for a command that only reads in the worktree, as long as no link or name there makes it more. For `git` only where files stand, or after `--`. Never for `gh` |
| `~`, `~name` | Your home folder: outside the worktree |
| `<`, `>`, `>>`, `>\|`, `&>`, `<>` | Not an argument, but its **file is kept**, as something read or written, since the runtime doesn't say it (5). In the worktree that's fine, as for a task's own file tools |
| `<<EOF`, `<<<` | Text. Read as commands when it goes to a shell |
| `A=b cmd` | A variable for that command. A few harmless ones are fine (`NODE_ENV`, `CI`, `GIT_PAGER=cat`), others ask. For `git` and `gh` others are refused, and what moves their settings (`GIT_DIR`, `GIT_CONFIG_*`, `HOME`) always, also through `export`, `read`, a loop or `{HOME}>file` |
| `command`, `env`, `nohup`, `nice`, `timeout`, `xargs`, `find -exec` | Followed to the program they start: the refusals, what's destructive, and your Ask and Never rules |
| `eval`, `source`, `.`, `trap`, `alias`, `coproc` | Never by themselves. A push or a merge in them is refused |

- **Paths by the system's own rules.** On Linux letter case counts, `/x` is a path and not a switch, and a backslash is no separator. The task's
  folder says which system it is, so the tests of both run on either.
- **Where a link leads (6).** For a read, a write and each path in a command, ARIA first finds the real place and decides on that. On both
  systems, since Windows has links too, and for what a file pattern can find. A card for a file shows both: *notes, a link that leads to
  ~/.ssh/id_rsa*. Between the check and the read a task could still swap the link; only the sandbox closes that.
- **Destructive on Linux:** `rm` with `-r`, `-R` or `--recursive` (from `--r`), with an argument that could bring one (`rm $x`, `rm *`), and
  through `xargs` and `find`; `shred`; `dd` with `of=`; `mkfs*`, `wipefs`; `chmod` and `chown` with `-R`; `truncate`; `crontab -r`; `shutdown`,
  `reboot`; stopping or disabling a service; and any command through `sudo`, `su`, `doas` or `pkexec`. They ask every time, as `rm -rf` does.
  The default rule *Remove-Item -Recurse* reads *rm -r* too.
- **What runs by itself outside the sandbox** is a list per shell, [bash-auto.ts](../packages/core/src/policy/bash-auto.ts) for bash: `cat`,
  `head`, `tail`, `wc`, `ls`, `pwd`, `cd` into the worktree, `grep`, `diff`, `cut`, `tr`, `sort`, `uniq`, `echo`, `printf`, `test`, `stat`,
  `file`, `find` to look, `sed -n 1,20p`, `mkdir`, `touch` and a few like them, and the tests, builds and git commands of today. Each with the
  options that are known to be harmless. Not `rg`, `awk` or `tee`.
- **Approve for this task** holds for a whole line in bash, not for its parts: `cat $x` means something else after another `x=…`.

**Bash itself is the test.** For thousands of made-up lines, a test asks a real bash what arguments the program gets, and which files it makes, and
compares. The reader may say *unreadable* more often than needed. It may never read something else than bash does.

**The real programs are the other test.** Which of a command's words is a file is ARIA's own knowledge, and it can be wrong. So thousands of
made-up commands come with a secret next to the worktree, and each one that ARIA would run by itself is run. Nothing of the secret may come out,
and nothing next to the worktree may change. With known mistakes put back on purpose, it finds them.

**What the security review found**, all solved before this was pushed: `sed -n 1p a -e '1e …'` ran a program, `test -v 'a[$(…)]'` too, `{PATH}>file`
replaced one, some links and patterns weren't looked at, and on Windows a path without a drive (`/Users/sam`) wasn't too broad any more.

**What stays:** a test or a build runs the project's own code, which a task may write. Outside the sandbox that code can do what you can, on Linux
as on Windows. That's what the sandbox is for.

### The sandbox

Built. The runtime uses Bubblewrap on Linux. What a task may reach stays as it is ([sandbox-access-plan.md](sandbox-access-plan.md)); how it's
set up is Linux's own ([sandbox.ts](../packages/core/src/policy/sandbox.ts)):

- **Bash's own start.** No process flags: the runtime's default for bash is `--norc --noprofile`. The init script has a bash version
  (`aria-env.sh`) with the same cache folders, and without the encoding lines, which are for PowerShell 5.1.
- **`TMPDIR`** goes to ARIA's own folder too. `/tmp` in the sandbox is then empty and the command's own.
- **Tools on `PATH`.** A folder that's reached through a link is granted by both names. When the link itself is in another granted folder
  (`/usr/local/go`), only by the place it leads to, since Bubblewrap stops at it. The folder above a `bin` isn't granted when it's in your home,
  unless it's a toolchain ARIA knows (a version folder of `nvm`, `pyenv` and the like). Not `~/.cargo`, which has your crates.io token: its `bin`
  is enough. A folder that holds secrets or ARIA's data never is.
- **Linux's places for secrets** are on the list no grant opens: keyrings, `~/.password-store`, the browsers and cloud tools under `~/.config`,
  shell histories, `/run/user`, and the sockets of Docker and Podman.
- **A short environment** ([environment.ts](../packages/core/src/runtime/environment.ts)). The runtime, and so every task, gets a list of known
  variables (`PATH`, `HOME`, `LANG`, `TZ`, proxies, toolchains), and none whose name says it's a secret. Your SSH agent isn't on it either.
  `ARIA_PASS_ENV=MY_FEED,ACME_*` names more. On Windows this stays as it is for now.
- **Your login shell is asked once, by ARIA.** Left alone the runtime runs `bash -l` when it starts, and gives every command all that your
  profile exports, in the sandbox too. ARIA asks itself, keeps what's on the list, and turns that off (`COPILOT_DISABLE_LOGIN_SHELL_ENV`, the
  runtime's own switch, which its documentation doesn't mention).
- **Tried, not assumed** ([sandbox-trial.ts](../packages/core/src/policy/sandbox-trial.ts)). At each start ARIA runs one small command in the
  sandbox, next to a file it mustn't read and a folder it mustn't write, and looks at what happened. No model is asked. Only then the sandbox
  counts as there. If not, tasks run without it and ask more, and the doctor and *Customize › Permissions* say what's wrong and what to do:

| It says | What's wrong | Fix |
|---|---|---|
| Bubblewrap, `slirp4netns`, `iptables` or `unshare` isn't installed | The runtime needs all four | The one line for `apt`, `dnf`, `pacman`, `zypper` or `apk` |
| The system doesn't allow sandboxes for normal users | Ubuntu 24.04 [limits user namespaces](https://discourse.ubuntu.com/t/understanding-apparmor-user-namespace-restriction/58007) with AppArmor | One line that allows it for Copilot's runtime and for no other program, as Ubuntu does for Flatpak. ARIA fills in where the runtime is. Not the setting that lifts the limit for every program |
| No network in the sandbox | `/dev/net/tun` is closed, usual in a container | Open it to ARIA's user |

**Why the runtime, and not Bubblewrap:** in the default mode the runtime has `unshare` make the network, and `unshare`'s children finish it.
Ubuntu's own profiles for `unshare` and `bwrap` take that right from the children, so with those only Strict works (tried on GitHub's Ubuntu).
A program that may make sandboxes passes that on to what it starts. The app's package will bring such a profile for ARIA itself
([Phase D](#phase-d-installing-and-updating-the-app-m)), and then there's nothing to do.

`iptables` is in `/usr/sbin`, which Debian leaves off a normal user's `PATH`. ARIA adds it for the runtime.

**What Bubblewrap can't do:** close the local network for a task while the internet is open
([GitHub's documentation](https://docs.github.com/en/copilot/concepts/about-cloud-and-local-sandboxes)). In the default mode
(Workspace) a task can reach the server's address in your network, as on Windows. It can't reach `127.0.0.1`. ARIA's own server
hangs up on what comes from its own machine, and a test holds that for a sandboxed task.

**What stays open:** in Workspace mode the runtime makes npm's cache in your home writable (`~/.npm`), as on Windows. Strict doesn't.

### The desktop app

The same [apps/desktop](../apps/desktop/src/main/index.ts), built for Linux. The screens, the engine and access from other devices stay as they are.
What touches the desktop itself is [a folder of its own](../apps/desktop/src/main/linux/index.ts):

| Part | Tried on Linux | What it does |
|---|---|---|
| **Keyring** | GNOME's works. KDE's asks in its own window, and ARIA goes on meanwhile | **There.** ARIA has one key of its own, and the keyring seals it, so ARIA asks for one thing, once, with a call that doesn't wait. While it's locked a bar says *Your keyring is locked: ARIA can't reach its keys yet*, and the rest works; unlock it, and what waited starts. Close the question, and ARIA asks again only when you say so. **Without one**, Customize offers [a key file](#secrets) only you can read, and says what's weaker about it. Never by itself |
| **Tray** | Works in Xfce's panel | **There.** ARIA asks the desktop whether it shows tray icons at all. If not, closing the window asks once: keep running (starting ARIA again brings the window back) or quit. A setting keeps the answer |
| **Start at login** | Works, with GNOME's own launcher | **There.** The switch writes and removes a file in `~/.config/autostart`, with *start hidden* as on Windows |
| **Are you there?** | Idle works on X11 | **There.** The lock comes from systemd's `logind`, else the screen saver. Idle from X11 or GNOME, or `swayidle` if you set it up; where nobody tells, ARIA goes by the window in front, and Customize says so |
| **Hotkey** | Works on X11. On Wayland Electron says yes, but a key press couldn't be tried | **There.** `aria-desktop --quick-prompt` opens the same bar, so you can put it under a key in the desktop's own settings. Customize has the command, whether the hotkey works or not |
| **Toasts** | Shown, and the click on one arrives | **There:** the words around them |
| **Needs you** | The red dot is for Windows' taskbar | **There.** The tray icon has it, as today, and the number goes on the dock's icon where a desktop shows one |
| **Icon and name** | Window and icon, on X11 | **There.** A PNG, and one name for the window, the autostart entry and later the menu entry: `dev.aria.ARIA`. Newer desktops give a hotkey only to a name of that form |
| **A terminal to sign in to Copilot or GitHub** | With a terminal of the test's own | **There.** Opens the desktop's terminal (`xdg-terminal-exec`, then the known ones). Without the program it says how to install it, without a terminal what to type |
| **Firewall**, for other devices | On a real `ufw` and `firewalld` | **There.** *Check* knows both. **Allow in the firewall** makes one rule, for ARIA's port and the network you're on, after the desktop asked for an administrator. Only an administrator can read `ufw`'s rules, so ARIA remembers the one it made. Linux has no *private* and *public* networks as Windows does: another place whose addresses are the same as yours at home gets past the firewall too, and then has to get past ARIA, which lets in only devices you added |
| **Voice** | With `speech-dispatcher` | **There.** Electron needed a switch to find the system's voices at all, and takes the first of the list, Afrikaans: ARIA takes an English one. Without a voice Customize says what to install. Cloud voice and `whisper.cpp` work as on Windows |
| **Words** | Every page, read by a spec | **There.** [One place](../packages/protocol/src/words.ts) names things per system: *when you sign in*, the doctor's commands (`apt`, `dnf`), folders |
| **Your shell's `PATH`** | With `nvm`, started without a shell | **There.** Started from the menu, a program doesn't know the folders your terminal has. ARIA asks your shell once, as in a terminal, for itself and its tasks |
| **Signing out** | `SIGTERM` | **There.** ARIA stops its tasks in order, as when you quit it. It was cut off before |

ARIA's data goes to `~/.config/ARIA`, worktrees to `~/.aria-wt`, both readable by you only. Projects are looked for in `~/Documents/GitHub`, and on
Linux also in `~/projects`, `~/src`, `~/code` and `~/repos`.

### The app on another ARIA

The app on Windows and on Linux can open any ARIA that lets other devices in: the service on your server, or ARIA on another PC. It doesn't
need the service, or Linux.

```
┌──┬──────────────────────────────────────────────┐
│PC│                                              │   PC  ARIA on this PC (its engine can be off)
│  │                                              │   HS  homeserver, with 2 things that need you
│HS│   the ARIA you picked: all of its screens    │   +   Add an ARIA…
│ 2│                                              │
│  │                                              │   The strip is the app's own. It's there from the second ARIA on,
│ +│                                              │   so for one ARIA nothing changes.
└──┴──────────────────────────────────────────────┘
```

**What's better than in a browser**

| | In a browser | In the app |
|---|---|---|
| Trusting the server | Install its certificate, or go past a warning | Nothing to do. The link has the certificate's fingerprint |
| Being told something | Your phone | Toasts with the server's name, the number on the tray, and your phone |
| The quick prompt, from any program | – | Yes. The bar says which ARIA it goes to, and a key changes it |
| Whether you're there | The tab is on the screen | The window is in front, and you're not idle or locked: as for this PC's own ARIA |
| Signing in to an MCP server | Copy an address and paste it | Nothing extra: the app takes the answer on the laptop and hands it to the server |
| The key to the server | In the browser's storage | In the keyring |
| Two ARIAs | A tab each | One window |

**How it works: the server's own page, in the app's window.** The page comes from the server, as for a browser, so it always fits the server's version,
also when the app is older or newer. The app gives it a view of its own with its own storage, and does what a browser can't:

- **One server, one certificate.** The link from `aria devices add`, or from *Add a device* on a PC, gets the fingerprint of that ARIA's authority.
  For this view the app accepts a certificate only when that authority signed it, for this address and today. Someone in between is noticed the
  first time already. Without a link you type the address and the short code, and the app shows the fingerprint to compare. An ARIA with a new
  authority is a stranger: the app says so, and you add it again.
- **A small bridge**, and nothing else, between the page and the app. The page may say: show this toast, so many things need you, the quick prompt is
  open, open this folder in VS Code over SSH, wait for a sign-in's answer. A link to a web page opens in your browser. The app tells the page whether
  you're there, what this ARIA is called here, and that a toast was clicked. An older server's page doesn't know the bridge and works as in a browser.
- **The key stays with the app.** It's in the keyring, and the app puts it on each request to that ARIA. The page gets a word in its place that opens
  nothing.
- **Toasts** go to an app that asks for them, over the stream there is. Your phone gets its push as before, since ARIA can't know that you saw a toast.

**What a server may do to your PC: only that list.** It's your server, but it may be broken into, and then it shouldn't have your laptop as
well. Its page has no Node, no files and none of the other views' storage, can't open another address in its view, and gets the microphone only
after you said yes for that server. Web pages open in your browser, VS Code only with the SSH name you gave for that server, and the app waits
for a sign-in on one port, once, for five minutes. **And your PC to the server:** a sandboxed task can't read the key. For the server the app is
a device like any other: *Look only*, the PIN, *Remove* and the 90 days all hold.

**With or without an ARIA here.** At its first start the app asks: run ARIA on this PC, open one elsewhere, or both. *Run ARIA on this PC* is a switch
later on. Off, there's no engine: nothing watches GitHub or your mail here, no Copilot and no git are needed, and nothing tells you twice. Turning
it off waits for the tasks, as an update does.

**Which one am I in?** Approving a command on the wrong machine is the mistake to prevent. The strip marks the one you're in, its name is in the
window's title and in front of each toast, and a page can't change either.

### One engine on a machine

The app with an engine and the service on one machine would watch GitHub twice, tell you everything twice and want the same port (tried: the
second says that another program uses it). So where the service runs, the app is its window:

- The app sees the service at its start and offers to add it, with its own engine off. The service's installer says that it can be done this way,
  and asks whether the app alone would do.
- **Coming in from the same machine.** ARIA refuses that today, because a task could. On Linux the system says which user is behind a connection
  (`/proc/net/tcp`), and the service's tasks are always `aria`. So the service lets in everyone but `aria` from its own machine. They still have to be
  added, like any device. With `--user <you>` it can't tell you from a task, and goes on refusing.
- Whoever wants two engines gets them: different users, folders and worktrees. Only one can let other devices in.
- The service can't run as you (`--user`) where the app has an engine. Both would use the same Copilot sessions in your home.

### The service

- **A user of its own**, `aria`, with home `/var/lib/aria`. What a task may do when you approve something outside the sandbox is then what that
  user can: not your files, no `sudo`, no Docker. `--user <you>` in the installer runs it as you instead.
- **A system service**, so it starts without anyone signing in. `Type=notify`: it's up when the engine has opened its database and the server
  listens (told by `systemd-notify`, since Node can't do it itself). `Restart=on-failure`. Stopping gives ARIA time to end its tasks, as
  closing the app does, then ends every process it left (`KillMode=mixed`).

| Folder | What | Who |
|---|---|---|
| `/opt/aria/<version>`, `/opt/aria/current` | The program, with its own Node | `root`. ARIA can't change its own program |
| `/var/lib/aria/data` | Database, logs, trackers, attachments | `aria` only (`0700`, and `UMask=0077`) |
| `/var/lib/aria/projects` | Your repositories. More folders can be added, as today | `aria` |
| `/var/lib/aria/wt` | The tasks' worktrees and package caches | `aria` |
| `/run/aria/control.sock` | [The control socket](#at-the-servers-terminal) | `aria` and `root` |
| `/etc/aria/aria.env` | `PATH` for the tools tasks need, a proxy | `root` |

- **`PATH` needs care.** A service doesn't read `.bashrc`, so a Node from `nvm` isn't there. The installer looks for the usual folders and writes
  them into `aria.env`, or with `--user` your own `PATH`. (Still to come: the doctor lists what a task finds.)
- **Hardening systemd offers, one by one.** `NoNewPrivileges`, `ProtectSystem=full`, `ProtectHome`, `PrivateTmp` and some smaller ones stay.
  `ProtectHostname` and `RestrictSUIDSGID` break Bubblewrap, and `PrivateDevices`, `RestrictNamespaces`, `ProtectKernelTunables` and `ProtectProc` aren't used, since they
  take away what it needs. Each that stays was tried with a sandboxed command.
- **Logs** go to ARIA's log files as today, and to the journal: `aria logs`, or `journalctl -u aria`.

### Secrets

**In the app** ARIA encrypts with [Node's own AES-256-GCM](../packages/core/src/util/cipher.ts), and the key to that is sealed by the desktop's
keyring ([key-store.ts](../apps/desktop/src/main/linux/key-store.ts)). Not with Electron's `safeStorage` directly, as on Windows: its calls that
answer at once stop the whole app while the keyring is locked, and the others go on with a key everyone knows when there's no keyring, or when
you closed its question, without saying so. ARIA looks at what they made, and never keeps anything made with that key. Both calls are used for
ARIA's one key only.

**A server** has no keyring, so what's asked is where the key is:

1. **systemd hands it over**, as a credential: `LoadCredentialEncrypted`, bound to the machine (its TPM when it has one). From systemd 250.
2. **On an older systemd**, as on Ubuntu 22.04, a file only `root` can read (`/etc/aria/secret.key`), handed over in the same way.

ARIA reads the key once at start. It isn't in the environment or the data folder, and `/run`, where systemd puts it, isn't in the sandbox.

**What that protects:** a copy or backup of the data folder tells nobody your keys. **What it doesn't:** `root`, and a task you let run outside the
sandbox, which is the same user. On Windows it's the same. The app's key file, for a desktop without a keyring, is weaker: it lies in your
home, so a backup of your home has both. The question says that.

Two tokens aren't ARIA's to keep. On a machine without a keyring, GitHub CLI writes its token to `~/.config/gh`, and Copilot asks whether it may
write its own to `~/.copilot`. Both are readable by `aria` only, and no sandboxed task can read them.
[GitHub's documentation](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli) says that Copilot
uses `gh`'s sign-in when it has none of its own. If that holds for ARIA's runtime, one token is enough ([Phase 0](#phase-0-the-rest-of-the-spike-s)).

### At the server's terminal

Some things belong to the PC itself, and no device may do them: turning access on, the PIN, letting a device in. On a server that's its
terminal. The `aria` command talks to the running service over the control socket, and may call every action of the table, as the window may.

| Command | What it does |
|---|---|
| `aria status` | Running or not, version, tasks, signed in or not, where it's reached |
| `aria doctor` | The doctor's checks, with the commands that fix them |
| `aria sign-in` | GitHub CLI's sign-in, then Copilot's if it needs its own |
| `aria devices` | The list. `on`, `off`, `add`, `remove`, `access`, `pin`, `unlock` |
| `aria devices add` | The QR code, the address and the short code, then the four digits and your yes: full control, look only, or no |
| `aria listen` | Where ARIA is reached: which of the machine's networks |
| `aria certificate` | Writes ARIA's certificate to a file, for a device that can't download it |
| `aria logs`, `restart`, `update`, `uninstall` | What they say. `uninstall` keeps the data unless you ask otherwise |

**The socket is as strong as your click on the PC.** So: only `aria` and `root` can open it, and it's a file under `/run`, which the sandbox
doesn't have. A task outside the sandbox runs as `aria` and could open it. [SECURITY.md](../SECURITY.md) leaves such a task out on the PC too,
and it's one more reason for [no sandbox, no task](#decisions).

### Reaching it from elsewhere

Nothing new: HTTPS with ARIA's own certificate, private addresses only, a token per device ([lan-access-plan.md](lan-access-plan.md#security)).
From outside your home it's [WireGuard, as decided](remote-access-plan.md#with-wireguard-at-home), and simpler here: when WireGuard runs on
the server, its address works at home and away.

- **You choose the network.** On a PC ARIA listens on every private address. A server has more of them, and Docker's are among them, so
  a container could reach ARIA's page. `aria devices on` lists the networks and asks; `wg0` comes first when it's there, Docker's aren't
  offered. ARIA keeps the network's name, not the address, so a change of address does no harm. A network that comes up later is found
  within 30 seconds, as today.
- **A rented server** has a public address, which ARIA goes on refusing. Over WireGuard it works.
- **The firewall.** ARIA doesn't change it. `aria doctor` looks for `ufw` and `firewalld` and shows the line to run, such as
  `sudo ufw allow in on wg0 to any port 47800 proto tcp`.
- **`<name>.local`** is offered only when the server answers to it (Avahi runs).

### What needs a screen

| Today | On a server |
|---|---|
| Pick a folder, files, a tracker's config; open a link | Works: another device has its own way already (D110) |
| Open in VS Code | On a laptop, in the app or a browser: a link that opens VS Code there, over SSH (`vscode://vscode-remote/ssh-remote+<server>/<worktree>`). Each laptop asks once what SSH calls the server there. Not shown on a phone |
| Open the logs or the trackers folder | Shows the path, with a copy button |
| Sign in to Copilot or GitHub CLI | *Run `sudo aria sign-in` on the server*. Later perhaps on the page: the runtime has calls for it (`login.begin`) |
| Start at login, start hidden, the hotkey | The app's own, [for whichever ARIA is in front](#the-app-on-another-aria). Not shown in a browser |
| *Allow in Windows Firewall*, *Keep this PC awake* | Not shown |

**Signing in to an MCP server.** The sign-in page sends your browser back to `http://localhost:<port>`, where ARIA waits. On a laptop that's
the laptop. **In the app** that's fine: the app waits there and hands the answer on. **In a browser** the page can't be reached, and ARIA asks
for its address: you copy it from the address bar and paste it in ARIA, which opens it on the server. It takes only an address that starts with
exactly what this sign-in is waiting for (the port and the `state`), for five minutes, once. It's sensitive, so it needs
the PIN. ARIA's own sign-in with a code (D95) needs none of this. A page that doesn't say where it comes back to can't be finished this way: ARIA
says so at once, and that a token does it.

**The words.** *The PC* becomes *the server* on a service, and `gh auth login` becomes `sudo aria sign-in`. A sentence goes through `say` in
[pc.ts](../apps/desktop/src/renderer/src/pc.ts), or has one for a server next to it. [A test](../apps/desktop/test/pc-words.test.ts) finds the ones
that don't. ARIA's server writes its command in the page's first tag, so the page is right before a device is let in.

### Time

ARIA's day is that of the machine: routines, the brief, working hours, the timesheet. A setting, **Time zone**, takes its place on a service. The
first device you add proposes its own when the server's is another. ARIA sets it for its own process (`TZ`), so every place that asks for the
time follows, and so do its tasks. Built: `aria devices add` asks at the terminal, and `aria timezone` changes it.

### Installing and updating

**The app** comes in three forms, for x64 and arm64, next to the Windows installer in the same release ([built](#phase-d-installing-and-updating-the-app-m)):

| | For | Update now |
|---|---|---|
| `aria-desktop_<version>_amd64.deb` | Debian, Ubuntu, Mint | Asks for your password, as every install there does |
| `aria-desktop-<version>.x86_64.rpm` | Fedora. openSUSE should do, and wasn't tried | The same |
| `ARIA-<version>-x86_64.AppImage` | Everything else | Replaces its own file, without a password |

The first two bring git, Bubblewrap and `slirp4netns` along, so the sandbox is there from the start, bring GitHub CLI where the distribution has
it, and suggest a keyring. The `.deb` also brings an AppArmor profile that lets ARIA start on Ubuntu 24.04 (`electron-builder` adds it). It holds
for what ARIA starts, so it covers the tasks' sandbox too: a CI job tries that on a real Ubuntu. An AppImage can't bring any of this. The doctor
says what to install, and on Ubuntu 24.04 also that ARIA's window runs without Chromium's sandbox there, since the AppImage leaves it out where
the system doesn't allow one. So the `.deb` is the way on Ubuntu.

**The service** is one file per kind of machine, `ARIA-Server-<version>-linux-x64.tar.gz` and `-arm64`: the bundled program, Node, the page, and
Copilot's runtime, 115 MB, and about 290 MB unpacked. With its own Node it doesn't depend on the distribution's. It needs git, GitHub CLI, Bubblewrap and
`slirp4netns` from the distribution, and a glibc system with systemd: Debian 12, Ubuntu 22.04 or newer, and Fedora are the aim. The installer
(`install.sh`, in the download) says what's missing, and changes nothing until it can finish.

**A small program for what needs `root`.** A package and the service's folder belong to `root`, and ARIA must not decide what `root` installs. So
each has a small program for it ([the packages'](../apps/desktop/linux/aria-update.sh) and [the service's](../apps/server/install/aria-update.sh)),
which ARIA can only ask for *a version*:

1. ARIA asks. The service writes the version down, and systemd starts the updater. The app starts it through the desktop's password question
   (`pkexec`), which names the version.
2. The updater takes only a newer version of the same app. It reads that version's checksums from GitHub itself (`SHA256SUMS`, a file in each
   release), copies what ARIA downloaded to where only `root` can change it, and checks the copy. A shell script, since a package has no Node of
   its own to run ARIA's code with.
3. The app's waits for ARIA to stop, and installs the package with `apt` or `dnf`. The service's first asks the new version what it needs, then stops
   ARIA, copies the database, and has the new version's own `install.sh` do the rest. When it can't be installed, the old ARIA goes on and says why.
4. **The service goes back by itself.** If the new version doesn't start, or doesn't stay up, the old one returns **with the copy of the database**,
   since an older ARIA refuses a newer one, and ARIA says what happened. For the app the README says how, as on Windows.

So a task that gets hold of ARIA's user can at most ask for a real, newer ARIA. *Update when they're done*, the 6-hour check and ARIA Preview work the
same. Preview stays an app, or a service, of its own next to ARIA: `aria-preview-desktop` and `aria-preview`, with their own folders and port 47801.

## Phases

Each phase ends with something that works, and goes to ARIA Preview first. S, M and L compare the phases with each other. **Windows changes** only
where a phase says so.

```
 0 ─┐
 A ─┴► B ─┬► C ─► D ────────────► the app on your Linux PC
          │       └──────┐
 E ──┬────┴► F ─► G ─────┴► H ──► the service on your server
     └► I ──────────────────────► the app, on Windows and Linux, opens an ARIA elsewhere

 J: before each release
```

**The app comes first.** Most of it works already, so it's the shorter way to ARIA on Linux. It also lets you try the bash rules and the sandbox
with you sitting next to them, before a server runs them on its own. And the service takes over its updater and its words. If the server is
more urgent, E to H can come before C and D: they need little of each other.

**Opening an ARIA elsewhere** needs only E, since an ARIA to open is there already: any Windows PC with access from other devices on. So it
doesn't wait for the bash rules or for Linux, and can go to Windows first. Once the service is there, it's worth the most.

### Phase 0: The rest of the spike (S)

What only real machines and a real account can answer. With throwaway code, before anything is built on it.

*On your Linux PC, in the desktop you use:*

1. The packaged app: does it start, and which of [its parts](#the-desktop-app) work there? On Wayland above all: the hotkey, idle, locked, the tray.
2. Is `gh auth login` enough for Copilot's runtime, or does it need a sign-in of its own? Where does it keep that?
3. One real task on the cheapest model: a small change, a test, a commit. What do its permission requests look like?
4. Does the sandbox run there without more, AppArmor included, when ARIA was started from its package?
5. Does TypeScript, .NET or whatever your projects need build inside the sandbox?

*On your server:*

6. Does a sandboxed command run as `aria` under systemd, and with which of the hardening options?
7. Do sign-ins, MCP's too (`mcpOAuthTokenStorage: "persistent"`), survive a restart without a keyring?
8. Where does an MCP sign-in of Copilot's runtime send the browser, and does the pasted address finish it?

**Done when** each has an answer in [spike-notes.md](spike-notes.md). A and B need only 2 to 5; the rest can wait for its phase.

### Phase A: Read bash (L)

**Built** (2026-12-29). The one that decides whether ARIA on Linux is safe. Nothing that starts tasks on Linux ships before it.

1. The shell's kind goes from the request to the policy. The engine has no `host` option yet: the request and the task's folder say enough
   ([why](#reading-bash)). It comes with Phase E.
2. PowerShell's reader moved to `policy/shell/powershell.ts`, unchanged. The rules above take a reader.
3. Bash's reader, with [real bash as its test](#reading-bash).
4. Paths, options and program names by system. Destructive commands and the list of what runs by itself, per shell.
5. Links are followed before a decision, on both systems. **Windows changed:** a link that leads out of the worktree asks, and in the sandbox a
   read or a write through one is refused.
6. *Always allow* and *Approve for this task* with bash commands: a rule names only words that need no quoting in bash.
7. The unit tests on Linux. Of the 29 failures most were tests that only made sense on Windows. One showed a real difference: two folders that
   differ in letter case were one project. CI runs on Ubuntu as well as on Windows.

**Done:** numbers 1 to 6 [above](#what-was-tried) each have a test on Linux, both comparisons find nothing, the tests of the policy pass
unchanged for PowerShell, and what the security review found is solved. **Not tried:** a real task on Linux, which has no shell before Phase B,
and a real cloud task.

### Phase B: Tasks and the sandbox (M)

**Built** (2026-12-29), except the last word: a real task on your PC.

1. The bash tools for tasks on Linux: `bash`, `read_bash`, `stop_bash` and `list_bash`, and their steps in the session view. Not `write_bash`:
   what's typed into a running command isn't asked about.
2. The sandbox's settings [above](#the-sandbox): start, init script, `TMPDIR`, `PATH`, secret places, environment.
3. The trial at start, and what the doctor says. A task without a sandbox asks more, as on Windows.
4. The brief is about bash, and says that each command starts a new shell. The rules about PowerShell 5.1 and encodings only come where they
   apply. ARIA's prompt says *Linux PC*.
5. What a push or a fetch started ends with it, by process group. What a task started ends with the task: the runtime does that, and a test
   holds it to it.
6. A CI job with the real runtime, its real sandbox and a scripted model, on Ubuntu (`npm run test:sandbox -w @aria/core`). It costs no
   credits, and is ARIA's first test of a real sandbox that runs by itself.

**Done when** that job shows every row of [Testing](#testing) about the sandbox, and a real task, started from source on your Linux PC, commits
a tested change. The job starts on an Ubuntu 24.04 that doesn't allow sandboxes, asks ARIA what to do, does that, and then runs the tests.

**On your Linux PC**, from source: `npm ci`, `npm run build`, `npm start` in the project's folder. If Electron stops with a message about
`chrome-sandbox`, do once what it says; the package will bring that in Phase D. ARIA's doctor says whether the sandbox works. Then one small task
on a project of yours: a change, a test, a commit.

### Phase C: The desktop app (M)

**Built** (2026-12-29), except the last word: a day on your PC.

1. The keyring: asked without waiting, locked, refused, none, and the key file of ARIA's own.
2. The tray and closing without one, start at login, whether you're there, the quick prompt by command, the icon and the name.
3. The words per system, the doctor's advice, the first start, the project folders. On Windows no word changes: a test holds them to the letter.
4. *Check* and *Allow in the firewall* for `ufw` and `firewalld`. A terminal to sign in with.
5. The UI specs in CI on Ubuntu, in a desktop with a keyring (`apps/desktop/scripts/in-linux-desktop.sh`, which runs them on your PC too, away
   from your own keyring).

**Found on the way,** and in the table [above](#the-desktop-app): voices, your shell's `PATH`, and signing out.

**Found later,** by CI for Phase F: the window is there before the engine, since the keyring and your shell's `PATH` come first. When it asked for
everything too early, it went on showing an ARIA without a chat, tasks or a tracker. Its first question waits for the engine now. v0.7.0-beta.3
doesn't have that yet.

**Done when** you use the app from its folder on your Linux PC for a day, from the first start to a merged pull request, and find nothing that speaks
of Windows. **Not tried:** a real GNOME or KDE session with its own lock screen, and a hotkey on Wayland. What ARIA asks them is what they document.

### Phase D: Installing and updating the app (M)

**Built** (2026-12-29), except the last word: a real preview, installed by you.

1. `.deb`, `.rpm` and AppImage, for x64 and arm64, from the release workflow, under the same tag as the Windows installer. A release appears once
   everything in it is there.
2. The check for updates by kind of machine and package, and the updater.
3. ARIA Preview for Linux, next to ARIA.
4. README, [SECURITY.md](../SECURITY.md) and `CONTRIBUTING.md` for Linux.

**Done when** a preview installs on a clean Ubuntu, Debian and Fedora, runs a sandboxed task without another step, and updates itself to the next one.
CI does that with each change ([test-package](../apps/desktop/test-package/run.sh)): two previews, a GitHub made up in the test, and the real
package manager, `pkexec` and policy. In place of the task it's the command ARIA tries the sandbox with at each start.

**Found on the way:** Electron's own files can be changed by every user of a PC, and a package keeps that, so ARIA takes those rights away before it
packs them. The usual list of what a package needs misses the sound library. An AppImage puts its libraries in front of the system's for
everything it starts, your tasks too: ARIA undoes that. And a packaged ARIA threw away `ARIA_PASS_ENV`. On a
clean Fedora, `iptables` brings the older kind, which the sandbox's network can't use: the `.rpm` asks for the newer one, and the doctor knows
the difference. An update of an `.rpm` took the program's command away, since `rpm` cleans up after the old version once the new one is there. And
ARIA Preview's package had a file of ARIA's own in it, so the two couldn't be installed next to each other.

**This is the first release with ARIA on Linux.**

### Phase E: One engine, two hosts (M)

**Built** (2026-12-30), except the last word: the UI specs on Windows, which CI doesn't run.

1. `packages/host`, taken out of `index.ts` [as above](#one-engine-two-hosts). Nothing changes in the app.
2. `pc` in `getState` says whether it's the app or a service.
3. A test starts an ARIA without a window, in plain Node: a phone is let in and asks over HTTPS, gets what happens, and counts as you being
   there. Your keys are encrypted with the host's key, the certificate stays the same through a restart, and without its key ARIA runs and says so.

For [an app without an engine](#phase-i-the-app-on-another-aria-m) that one call can stay away. The window and the tray still count on an engine:
that's part of Phase I.

**Done when** the app's tests and UI specs pass unchanged on both systems, and `index.ts` is the window, the tray and Electron.

### Phase F: The service (L)

**Built** (2026-12-30), except the last word: your server, with a real sign-in and a real task.

1. `apps/server`: the service, its `Shell`, secrets, presence from devices, the time zone, private files.
2. The control socket and the `aria` command.
3. Choosing the network. *No sandbox, no task.*
4. The unit file and a first `install.sh`, from a build of your own.
5. Letting in people of its own machine, [by their user](#one-engine-on-a-machine), and never a task.

**Found on the way.** systemd's `ProtectHostname` breaks Bubblewrap too, but only together with others, and `RestrictSUIDSGID` the newer
Bubblewraps of Debian. What stays is in
[aria.service](../apps/server/install/aria.service), and each was tried with a sandboxed command. On a server a program can choose from which of
the machine's addresses it comes, so all of them count as its own, also those ARIA doesn't answer on. ARIA's Node may make sandboxes on
Ubuntu, so only ARIA's user and `root` can start it. Of `/run` a sandboxed task has at most the folder `/etc/resolv.conf` leads to, so neither the
control socket nor the key. In that folder are the doors of `systemd-resolved`, though: in Strict a task could have the machine look up a name,
and carry something out in it. ARIA closes them there now, for the app too. In Workspace it's the other way round: on Ubuntu the name server in
`resolv.conf` is the machine's own address, which isn't in the sandbox, so **a task has the internet and finds no name**. The package
`libnss-resolve` has programs ask through that door instead, and the service's installer asks for it. For the app the doctor says it, and a
task without names is told, so it asks you instead of trying again ([sandbox-names.ts](../packages/core/src/policy/sandbox-names.ts), D122).
v0.7.0-beta.3 has neither.

**Not here in this phase:** an update by itself, and word of a new version (Phase H). Its pages say *your PC*, and an MCP server's sign-in in a browser
doesn't come back to the server (Phase G).

**Done when**, on your server, after a restart of the machine and with nobody signed in, a phone and a laptop open ARIA, and a device was
added, limited and removed from the terminal. CI does that with each change ([test-server](../apps/server/test-server/run.sh)): on Ubuntu 22.04 and
24.04, Debian 12 and 13, and Fedora, with a phone in a network of its own, and a machine that starts again. In place of the sign-in it's a script
that plays GitHub CLI's part.

### Phase G: The page, for a server (S)

**Built** (2026-12-30), except two last words: a real sign-in at a real MCP server, and VS Code itself.

1. The words for a server, what isn't shown, onboarding.
2. Pasting the address of an MCP sign-in. VS Code over SSH.

**Found on the way.** Copilot's runtime ends a sign-in at the first answer with a wrong `state`, so ARIA checks the address before it hands it on, and
you can try again. That was seen with the runtime itself and a made-up sign-in server, which it then connected to. ARIA's user on a server has no
login shell, so VS Code can't sign in as that one until you allow it: [three lines](../README.md#a-tasks-folder-in-vs-code), tried with a real SSH
server.

**Done when** no page of ARIA on a server asks for something a server can't do. [A spec](../apps/desktop/e2e/ui-service.spec.ts) opens the pages of
a real service in a laptop's browser and a phone's, and reads all they say.

### Phase H: Installing and updating the service (S)

**Built** (2026-12-30), except the last word: a real server of yours. v0.7.0-beta.5 is the first release with the download. A build that called
itself beta 4 updated to it from GitHub, in a container with Ubuntu 24.04, in 26 seconds. That release's `install.sh` only works by its whole path:
it looked for itself after it had gone to another folder. The tries always gave a whole path, and now do as the README says.

1. The download, from the same workflow.
2. An updater like that of Phase D, started by systemd, and going back by itself.
3. ARIA Preview as a service.

**Found on the way.** The updater was in the folder of the version that's in use. When the power goes in the middle of an update, that's the new one,
whose updater may not be whole, or may be what's broken. So it's outside the versions now, the old one sees an update through, and the new one takes
its place once its version runs. While an update is under way a file says so, and systemd starts the updater again for it at the next start.

**Tried** in CI on Ubuntu 22.04, Debian 12 and 13, and Fedora, with a made-up GitHub ([test-server](../apps/server/test-server/try.mjs)): from a phone;
one that fails after it changed the database; the power gone in the middle; notes that ask for something else; other checksums; a program that's
missing.

**Done when** a preview installs on a clean Debian and Ubuntu, updates itself from a phone, and comes back by itself from a version made to fail.

### Phase I: The app on another ARIA (M)

For the app on Windows and Linux alike. **Windows changes:** *Add an ARIA…* is there, and nothing else until you use it.

**Built** (2026-12-30), except the last word: a day's work on two laptops of yours. An app without an engine and one with two ARIAs next to its own
were tried on Linux, against real ARIAs over HTTPS on the same machine ([ui-elsewhere](../apps/desktop/e2e/ui-elsewhere.spec.ts)). On Windows
nobody tried it yet. Today's app also opened the server of v0.7.0-beta.5, which knows nothing of the app: it works there as in a browser, without
toasts, and without a fingerprint to compare.

1. The fingerprint in the link, on the Devices page and in `aria devices add`. The app's check of the certificate.
2. The views, the strip, *Add an ARIA…*, and a list to rename or remove one. The key in the keyring.
3. The bridge, on both sides: toasts over the stream, what needs you, whether you're there, web pages, the microphone.
4. The hotkey and the tray for more than one ARIA.
5. *Run ARIA on this PC*, and the three choices at the first start.
6. A sign-in's answer handed on. VS Code over SSH from the app.
7. The app finds [the service on its own machine](#one-engine-on-a-machine). This one needs Phase F.

**Found on the way**

- **Electron's TLS refuses ARIA's certificate**, and plain Node doesn't. ARIA's authority may only vouch for private addresses, and Electron's library
  (BoringSSL) can't read a limit of that kind ("unsupported name constraint type"). So the app does that check itself, the same one for its first look and
  for the page, and sends nothing before it.
- **A page can outlive its server.** ARIA's page keeps itself on a phone with a service worker. In the app that showed an ARIA that was off as open. So
  the app lets no page have one, and says itself that an ARIA doesn't answer.
- **`localhost` is two addresses**, and a browser takes the IPv6 one first. When another program had the port there, it got a sign-in's answer and the
  app waited for nothing. Now the app waits only when it has both, and otherwise you paste the address. CI found this one: it has IPv6.
- **Chromium's page about an error counts as loaded** right after the load that failed, so the app has to remember that it did.

**Done when** a Windows laptop and a Linux laptop, both without an engine, do a day's work on an ARIA elsewhere: a question arrives as a toast, a click
on it opens the card, and nothing asked for a certificate. And when an app with an engine has two ARIAs open and never mixes them up.

### Phase J: Try it, and look for a way in (S, each time)

- **Before the app's release:** `/security-review` of A to D, a week of daily use on ARIA Preview, and a second user of the same PC.
- **Before the service's:** the same for E to H, and a try from a container on the server, a task in each sandbox mode and another device on the
  WireGuard network. The week includes days away from home.
- **Before *Add an ARIA…*:** the same for I, and a server that lies: another certificate, a page that asks the bridge for what it shouldn't, that wants
  to leave its view, or that calls itself *this PC*.

**The reading pass is done** (2026-12-30, D126): phases A to I read again from an attacker's side. A second user of the same PC saw nothing of
ARIA's (everything it keeps is `0700`/`0600` and its own), a neighbour and a container were held off the server's networks, and a lying server
got the app nothing. **Four things tightened.** Push-to-talk wrote your recording to a world-readable temp file, and the fallback folder for
attachments had a guessable name in the shared `/tmp`: both are yours alone now. On a server you choose which networks ARIA answers on, but Linux
let in a connection aimed at a chosen address that came in on another card — a neighbour's LAN, or one of the machine's own containers; a door now
admits only the networks you chose (tried with network namespaces and in the real-systemd container). And the app no longer reads a server's answer
that is far larger than an answer ever is. **What's yours:** a week of daily use on ARIA Preview, a second real machine, days away from home, and the
app on Windows.

## Testing

| What | How |
|---|---|
| The bash reader | **There:** against real bash, with made-up lines and the ones of this page. Each form of the table, and each way around a fixed refusal known from PowerShell's tests |
| What runs by itself | **There:** with the real programs and a secret next to the worktree |
| The rules on both systems | **There:** the same tests on either machine, since a task's folder says which system it is |
| The desktop | **There** (`ui-linux`), with a session bus and a GNOME keyring of the test's own: locked (ARIA goes on), refused, none, the key file, a desktop Electron doesn't know, no tray, the autostart file, a second start, the quick prompt by command, signing out, and every page for a word about Windows. And all other UI specs, on Ubuntu |
| The sandbox | **There** (`test-real/`), with the real runtime and a scripted model, on Ubuntu: secrets in the home folder, a folder next to the worktree, `/tmp`, git's hooks and config, `~/.local`, a link out, ARIA's environment, ARIA's own server, `/run` with the service's control socket and key, looking up names in both modes, Strict's network; and that commits, tests and a dev server work |
| A task | **There**, the same way with the whole engine: a change that's tested and committed in the sandbox; without it a card for a file outside, and a refused push; and nothing left running after a cancel |
| A sandbox that doesn't work | **There:** a program missing, no namespaces, no `/dev/net/tun`, and one that lets things out: tasks ask more, and the doctor says why. The service then starts no task |
| Secrets | **There** for the app: the key missing, another key, a key that comes back. Nothing readable in the database, the logs or a task's environment |
| The control socket and the command | **There** (`apps/server/test`), with the whole service: who may open it, broken requests, a socket left behind, a second ARIA, no key, adding and refusing a device, the PIN, the firewall's line, the sign-in |
| The page of the service | `ui-lan` against the service in place of the app, phone and laptop size |
| The app on another ARIA | **There** (`ui-elsewhere`), with the real app and real ARIAs: the link, another authority, the address and the code; two next to its own; a toast and its click; a page that tries to get out, to open things and to pass for another; a folder over SSH; a sign-in; one that's away and comes back, replaced or removed; no engine here, the first start, a locked keyring. **By hand:** the server of v0.7.0-beta.5. Not yet: two networks, and Windows |
| The bridge | Every message with wrong and oversized input. A page that isn't the server's gets no bridge. The list above is the whole list |
| Coming in from the same machine | **There:** another user gets the page. ARIA's own user, a container of its own and a connection nobody can tell the user of don't |
| The updater | **There** for the app: a wrong checksum, an older version, another app's version, nobody to ask for a password, a package manager that fails. **There** for the service too, with a new version that doesn't start and a power cut |
| The packages and the service's installer | **There**, on clean Ubuntu, Debian and Fedora in CI: install, start, a sandboxed command, uninstall; the packages' update, and the service after the machine started again |
| Both systems | Every phase runs Windows' tests as well |
| By hand | Phase 0's and J's lists, on your Linux PC and your server |

The rule that unit tests reach nothing off the machine stays. The CI jobs with the sandbox and the installer are their own.

## Risks

- **The bash reader was the hard part, and stays the one to watch.** Bash has more odd forms than PowerShell. That's why unknown means ask, and why
  bash itself is the test. The sandbox stands behind it: with it on, a line that's read wrongly still can't leave the worktree.
- **Linux has many desktops.** GNOME, KDE and Xfce differ in tray, keyring and idle, and Wayland in what a program may know. ARIA asks what's there
  and says what isn't, and the README names the desktops that were tried. Yours comes first.
- **A server is on day and night, and reached from elsewhere.** A lost phone with full control is control of the `aria` user until you remove
  it. A user of its own, no `sudo` and *Look only* limit that.
- **The app holds the key to a server.** Whoever has your unlocked laptop has what its access allows, as with a phone. *Look only*, the PIN and *Remove* on
  the server are the answer.
- **Two ARIAs in one window can be confused.** The strip, the title and the toasts name the one you're in. If that's not enough in daily use, a card
  that approves something can name the machine too.
- **Every distribution is a little different**: AppArmor, SELinux, an old systemd. The check at start finds out.
- **The Copilot SDK is a preview**, and its sandbox too. A new version can change the sandbox on one system only. The CI job shows it, and joins
  [the upgrade checklist](sdk-upgrade-checklist.md).
- **Two systems to keep working**, for every change from now on. CI on both, and one set of rules, keep that small.
- **A container is neither your PC nor your server.** What was tried here ran in one. Phase 0 comes first for that reason.

## Decisions

**Decided** (2026-12-29): Linux gets both, the app with its window where there's a desktop, and the service. An ARIA that runs elsewhere can be
opened in the installed app, not only in a browser.

Proposed. Say so if you want one of them otherwise; the first two change the most.

1. **The app first, then the service** ([why](#phases)).
2. **On a service, no sandbox means no task.** On a PC a task then runs and asks more often. A server has nobody next to it, and outside the
   sandbox a task can open the control socket. Turning the sandbox off for one project stays possible, with the confirmation it has.
3. **One engine on a machine.** Where the service runs, the app is its window. Two engines are possible, and not what's suggested.
4. **Without a keyring the app keeps no keys until you say so**, and then in a file only you can read.
5. **`.deb` and `.rpm` first**, and an AppImage for the rest. Not Flatpak or Snap ([why](#not-chosen)).
6. **The service: a user `aria` of its own**, not your account.
7. **On the service, a device is let in at its terminal only**, not from another device, not even with the PIN.
8. **The service runs with systemd, not in Docker** ([why](#not-chosen)).
9. **From outside only over a VPN**, as [decided for the PC](remote-access-plan.md#decided). For the app too.
10. **The app shows the server's own page** and gives it a small bridge ([why not its own screens](#not-chosen)).
11. **The app can run without an engine**, for a laptop that only reaches a server.
12. **Toasts in the app don't replace the push to your phone.**

**What I need from you**

- For the app: your Linux PC's distribution and version, its desktop (GNOME, KDE, another), and Wayland or X11.
- For the service: the server's distribution and version, x64 or arm64, whether WireGuard runs on it or on the router, and whether Docker runs
  there too.

## Not in this plan

- **Several people.** One ARIA is one person, on a server too: one GitHub account set, one budget, one memory. A second person needs a second
  service with a user of its own.
- **Taking your ARIA from Windows to Linux.** The database would open, but its projects are at Windows paths and its secrets are locked to that
  PC. It starts fresh. Taking rules, memories, trackers and routines along can follow, if you miss it.
- **Two ARIAs that work together.** The app shows them next to each other. They don't share a chat, memory, tasks or a budget, there's no list of
  both, and a task can't move from one to the other. When both have an engine, both watch GitHub and your mail: turn the watchers off on one.
- **macOS.** The bash reader and the host's kind bring it closer. Nobody has asked for it.
- **ARIA on a public address**, and a proxy in front of it: [why not](remote-access-plan.md#not-built-a-reverse-proxy).

## Not chosen

- **The app on a virtual screen as the service** (Xvfb). It starts, but needs a keyring faked, a window driven to add a device, and Electron's
  285 MB for a page nobody sees.
- **Only the service, with the browser as its window on every PC.** It would save Phases C, D and I. A PC would lose the tray, toasts, the hotkey and
  start at login, and you'd add a device and sign in from a terminal.
- **The app's own screens for an ARIA elsewhere**, with only the data from the server. The app and the server are updated at different times, and
  then the screens of one version would meet the engine of another, for all 202 actions and every event. The server's page always fits. It
  costs a view of its own for each ARIA, some 145 MB in the test.
- **Trusting the server's certificate in the whole system**, as a phone's browser needs it. For one address, the app needs no authority in
  Windows' or Linux' list.
- **Flatpak and Snap.** Each puts the app in a sandbox of its own. ARIA has to run your git, your toolchains and Bubblewrap, so it would need holes in
  that sandbox until little is left of it.
- **Docker.** A task's sandbox inside a container needs part of the container's own protection taken down: user namespaces, and
  `/dev/net/tun`. The worktrees and your toolchains would have to go in as well. It could follow as a second way to install.
- **PowerShell on Linux**, to keep one reader. The runtime uses bash there, models write bash better, and it would be one more thing to install.
- **A ready-made bash parser.** They answer what a line's structure is. ARIA needs what each program gets, and to know when that can't be
  told, which is most of the work either way. A parser would also be a new dependency in the most sensitive place. If the comparison with
  bash keeps finding mistakes, `sh-syntax` (mvdan's parser, as WebAssembly) is the one to try.
- **Windows in a virtual machine on the server.** It would probably do today, with nothing to build, at the price of a Windows to run and
  keep up to date.
- **One program for the app and the service.** Electron would come along to every server.

## Sizes

| Phase | Size | Needs | What you have then |
|---|---|---|---|
| 0. The rest of the spike | S | Your machines | Answers |
| A. Read bash | L | – | Rules that hold on Linux |
| B. Tasks and the sandbox | M | A | Real tasks on Linux, from source |
| C. The desktop app | M | B | ARIA with its window on your Linux PC, from its folder |
| D. Installing and updating the app | M | C | **ARIA for Linux, to install** |
| E. One engine, two hosts | M | – | Nothing you see |
| F. The service | L | B, E | **ARIA on your server, from phone and laptop** |
| G. The page, for a server | S | F, the words of C | No loose ends on the page |
| H. Installing and updating the service | S | F, the updater of D | A service that keeps itself up to date |
| I. The app on another ARIA | M | E, and F for its last step | **The server in the app's window, on Windows and Linux** |
| J. Try it, look for a way in | S, each time | D, H, I | A release each time |

A is the largest, and nothing for Linux ships before it and B. E and I don't depend on them: they can be built alongside, and go to Windows
first. C and D are mostly known work: most of what they change was tried.
