# Plan: ARIA on Linux

> Status: proposed · 2026-12-29. Nothing is built. [Tried on Linux](#what-was-tried), without a Copilot sign-in and not on a real machine of
> yours. Two parts of equal weight: the desktop app, and what [ARIA from any device on your network](lan-access-plan.md#not-in-this-plan)
> (D109) left out, ARIA without its window. Once you agree, the choices under [Decisions](#decisions) become a row in
> [the decisions log](../PLAN.md#03-decisions-log).

**In short:** ARIA runs on Linux in two ways. **With a desktop, it's the app you know from Windows**: its own window, tray icon and notifications,
complete by itself. **Without one, it's a service** that starts with the machine, and your laptops and phones use it in their browser. Both are
the same engine and the same screens. Most of the app works on Linux as it is; the service needs a program around the engine that has no
window. **One part comes before both.** ARIA's safety rules read commands as PowerShell does, and Linux uses bash. Until they read bash, ARIA
on Linux would run commands without asking that it should ask about.

## What you get

| The machine | You install | ARIA is |
|---|---|---|
| A Linux PC or laptop with a desktop | **The app**: `aria-desktop`, as `.deb`, `.rpm` or AppImage | A window of its own, as on Windows. It runs while you're signed in |
| A server without a screen | **The service**: `ARIA-Server`, with its installer | Always on. You use it in the browser of any device |
| A machine with a desktop that has to run ARIA with nobody signed in | The service | The same, also in that machine's own browser |

[One of the two on a machine](#one-aria-on-a-machine), not both.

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

A laptop then has the window's layout in its browser, a phone the phone's, both installable as an app. Tasks run on the server and go on when
every device is off.

**What's different from ARIA on Windows**

| | The app on Linux | The service |
|---|---|---|
| Your click that lets a device in | In the window | At the server's terminal |
| Being told something | Toasts, and your phone if you set that up | Your phone: ntfy, Pushover or Telegram, as today |
| Open in VS Code | On the PC | On the laptop you're at, over SSH |
| Signing in to an MCP server | The browser on the PC | The browser you're at, [with one extra step](#what-needs-a-screen) |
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
| The scripted UI specs, in the desktop app | 76 of 78 pass. The other two save a key, and that desktop had no keyring (16) |
| The app in a desktop with a keyring (X11) | The window, keys kept in the keyring, access from other devices, the tray icon, closing to the tray, the hotkey, a toast and the click on it, knowing you're idle, and a second start that brings the window back |
| Packages | `electron-builder` makes an AppImage (203 MB) and a `.deb` (157 MB) from today's settings plus a few lines. The `.deb` installs with `apt`, adds ARIA to the menu, and the packaged app starts |
| The unit tests | 3,321 of 3,357 pass, 29 fail, 7 are skipped. Many of the 29 use Windows paths; [each needs a look](#phase-a-read-bash-l) |

**What's in the way.** 1 to 4 and 6 are what ARIA's rules say when they're asked about such a command. A task on Linux has no shell yet to run
one with (7), so nobody is at risk today; they would be as soon as it gets one.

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
```

### One engine, two hosts

[index.ts](../apps/desktop/src/main/index.ts) does two jobs: it's the window, the tray and the toasts, and it puts ARIA together (which runtime,
where secrets go, GitHub, updates, the server for devices). The second job moves to a package both hosts use, `packages/host`:

| Piece | Shared (`packages/host`) | The app gives, on Windows and Linux | The service gives |
|---|---|---|---|
| Secrets | The slots, as in `secret-settings.ts`, and a key of ARIA's own | `safeStorage` | [A key from systemd](#secrets) |
| Requests to GitHub | The rules of `github-fetch.ts` | Chromium's | Node's `fetch`, with `HTTPS_PROXY` |
| What needs a screen (`Shell`) | | `pc-shell.ts` | A version that answers with what to do instead |
| Whether you're there | The rules of `presence.ts` | Window, idle, lock, devices | Devices only |
| Updates | The check and the download | The installer | [The updater](#installing-and-updating) |
| Events | To devices | Window, toasts, tray | The log |

ARIA learns what it runs on once, as `host`: `{ kind: "desktop" | "service", os: "windows" | "linux" | "macos" }`. It's in `getState`, so the
page can say the right words. Core gets it as an option, so tests can be either system on any machine. Today 14 files ask
`process.platform` for themselves.

### Reading bash

`scanCommand` in [tasks/policy.ts](../packages/core/src/tasks/policy.ts) turns a line into commands with their arguments, and says when it
can't tell (`unreadable`). Everything else builds on that: the fixed refusals, destructive commands, your rules, *Always allow*. So bash gets
a reader of its own with the same answer, and the rules above it stay one set.

- **Which reader** comes from the request: the runtime says `shellType`, `bash` or `powershell`. An unknown one is unreadable. A shell inside
  another (`bash -c "…"`, `pwsh -Command "…"`) is read by its own reader, on both systems.
- **Unknown means ask.** The reader knows a list of bash's forms, and everything outside it is unreadable. An unreadable command never runs by
  itself outside the sandbox, never matches an Auto rule, and is refused for `git` and `gh`, as today.

| Bash | How it's read |
|---|---|
| `'…'`, `"…"`, `\x`, a `\` at the end of a line, `$'…'` | Decoded as bash does |
| `;` `&` `&&` `\|\|` `\|` `\|&`, line ends, `( … )`, `{ …; }` | Between commands. Each is read |
| `if`, `for`, `while`, `case`, `!`, `time` | Passed over. The commands in them are read |
| `$x`, `${…}`, `$((…))`, `{a,b}` | The word is computed: unreadable where it matters |
| `$(…)`, `` `…` ``, `<(…)` | The same, and the commands inside are read too |
| `*`, `?`, `[…]` | Fine for a command that only reads in the worktree. Computed for `git`, `gh` and anything destructive |
| `~`, `~name` | Your home folder: outside the worktree |
| `<`, `>`, `>>`, `>\|`, `<<<`, `&>` | Not an argument, but its **file is kept**, as something read or written, since the runtime doesn't say it (5) |
| `<<EOF` | Text. Read as commands when it goes to a shell |
| `A=b cmd` | A variable for that command. Refused for `git` and `gh` when it changes what they read (`GIT_*`, `GH_*`, `HOME`, `XDG_CONFIG_HOME`, `PATH`, `LD_PRELOAD`), also through `export`, `declare` and `env` |
| `command`, `env`, `nohup`, `nice`, `timeout`, `xargs`, `find -exec` | Followed to the program they start |
| `eval`, `source`, `.`, `exec`, `trap`, `alias`, a function | Unreadable |

- **Paths by the system's own rules.** `destructive.ts` and `command.ts` work with `path.win32` whatever the machine. On Linux they use POSIX paths,
  letter case counts, `/x` is a path and not a switch, and a backslash is no separator.
- **Where a link leads (6).** For a read, a write and each path in a command, ARIA first finds the real place and decides on that. On both
  systems, since Windows has links too. The card shows both: *notes, which leads to ~/.ssh/id_rsa*. Between the check and the read a task could
  still swap the link; only the sandbox closes that.
- **Destructive on Linux:** `rm` with `-r`, `-R` or `--recursive` (from `--r`), also from `xargs` and `find`; `shred`; `dd` with `of=`; `mkfs*`,
  `wipefs`; `chmod` and `chown` with `-R`; `truncate`; `crontab -r`; `shutdown`, `reboot`; stopping or disabling a service; and any command
  through `sudo`, `su`, `doas` or `pkexec`. They ask every time, as `rm -rf` does. The default rule
  *Remove-Item -Recurse* reads *rm -r* on Linux.
- **What runs by itself outside the sandbox** is a list per shell. For bash: `cat`, `head`, `tail`, `wc`, `ls`, `pwd`, `grep`, `diff`, `cut`,
  `tr`, `echo`, `printf`, `test`, `stat`, `file`, `mkdir`, and the tests, builds and git commands of today. Not `rg`, `sed`, `awk`, `sort`,
  `uniq`, `find` or `tee`: each can write a file or start a program through an argument.

**Bash itself is the test.** For thousands of made-up lines, a test asks a real bash what arguments the program gets (a stand-in program that
prints them, in an empty folder), and compares. The reader may say *unreadable* more often than needed. It may never read something else than
bash does.

### The sandbox

The runtime uses Bubblewrap on Linux. What a task may reach stays as it is ([sandbox-access-plan.md](sandbox-access-plan.md)); how it's set up changes:

- **Bash's own start.** No process flags: the runtime's default for bash is `--norc --noprofile`. The init script gets a bash version
  (`aria-env.sh`, `shell: "bash"`) with the same cache folders, and without the encoding lines, which are for PowerShell 5.1.
- **`TMPDIR`** goes to ARIA's own folder too. Tried: `/tmp` in the sandbox is then empty and the task's own.
- **Tools on `PATH`.** A link inside a folder that's granted as well is granted as the place it leads to. Any other link is granted by both names,
  since `PATH` has the link's. The folder above a `bin` isn't granted when it's in your home, unless it's a toolchain ARIA knows (`~/.cargo`, a
  version folder of `nvm` or `pyenv`). A folder that holds secrets or ARIA's data never is.
- **Linux's places for secrets** join the list: `~/.local/share/keyrings`, `~/.local/share/kwalletd`, `~/.password-store`, `~/.config/gcloud`,
  `~/.config/op`, `~/.terraform.d`, the browsers under `~/.config`, shell histories, ARIA's own folders, and Docker's socket.
- **A short environment.** The runtime, and so every task, gets a list of known variables (`PATH`, `HOME`, `LANG`, `TZ`, proxies, toolchains), plus the
  ones you name. Not ARIA's: `CREDENTIALS_DIRECTORY` and `NOTIFY_SOCKET` least of all. On Windows this stays as it is for now.
- **Tried, not assumed.** At each start ARIA runs one small command in the sandbox and looks at what it could and couldn't do. The runtime has a
  call for that which needs no model (`shell.executeUserRequested`, tried). Only then the sandbox counts as there. The doctor says what's
  wrong and the command that fixes it:

| It says | What's wrong | Fix |
|---|---|---|
| Bubblewrap isn't installed | | `apt install bubblewrap slirp4netns` (or `dnf`, `pacman`) |
| The system doesn't allow sandboxes for normal users | Ubuntu 24.04 [limits user namespaces](https://discourse.ubuntu.com/t/understanding-apparmor-user-namespace-restriction/58007) with AppArmor | Its profile for `bwrap` (`bwrap-userns-restrict`), not the setting that lifts the limit for every program |
| No network in the sandbox | `/dev/net/tun` is closed, usual in a container | Open it to ARIA's user |

**What Bubblewrap can't do:** close the local network for a task while the internet is open
([GitHub's documentation](https://docs.github.com/en/copilot/concepts/about-cloud-and-local-sandboxes)). In the default mode
(Workspace) a task can reach the server's address in your network, as on Windows. It couldn't reach `127.0.0.1` in the test. ARIA's own server
already refuses what comes from its own machine, and a test will hold that for a sandboxed task.

### The desktop app

The same [apps/desktop](../apps/desktop/src/main/index.ts), built for Linux. The screens, the engine and access from other devices stay as they are.
What touches the desktop itself:

| Part | Tried on Linux | What changes |
|---|---|---|
| **Keyring** | GNOME's works. KDE's should, says Electron | ARIA asks for it once at start, with the call that doesn't wait. While it's locked a bar says *Your keyring is locked: ARIA can't reach its keys yet*, and the rest works. **Without one**, Customize offers a key file only you can read, [as the service has](#secrets), and says what's weaker about it. Never by itself |
| **Tray** | Works in Xfce's panel | ARIA looks whether the desktop shows tray icons at all. If not, closing the window asks once: keep running (starting ARIA again brings the window back, tried) or quit. A setting keeps the answer |
| **Start at login** | Does nothing | The switch writes and removes a file in `~/.config/autostart`, with *start hidden* as today |
| **Are you there?** | Idle works on X11 | Locked and asleep come from systemd's `logind`, which most desktops tell. Idle on Wayland too where it's known; where not, ARIA goes by the window in front, and Customize says so |
| **Hotkey** | Works on X11. On Wayland Electron says yes, but a key press couldn't be tried | `aria-desktop --quick-prompt` opens the same bar, so you can put it under a key in the desktop's own settings. Customize shows that where the hotkey can't be had |
| **Toasts** | Shown, and the click on one arrives | The words around them |
| **Needs you** | The red dot is for Windows' taskbar | The tray icon has it, as today, and the number goes on the dock's icon where a desktop shows one |
| **Icon and name** | Not linked | A PNG, and one name for the program, the window and the menu entry (`desktopName`) |
| **A terminal to sign in to Copilot or GitHub** | Only a hint | Opens the desktop's terminal (`xdg-terminal-exec`, then the known ones), else the hint |
| **Firewall**, for other devices | *Check* only knows Windows' | *Check* knows `ufw` and `firewalld`. **Allow in the firewall** makes the one rule, after the desktop asked for your password |
| **Voice** | No system voice | Says that `speech-dispatcher` gives one. Cloud voice and `whisper.cpp` work as on Windows |
| **Words** | Windows' | One place that names things per system: *when you sign in*, the doctor's commands (`apt`, `dnf`), folders |

ARIA's data goes to `~/.config/ARIA`, worktrees to `~/.aria-wt`, both readable by you only. Projects are looked for in `~/Documents/GitHub`, and on
Linux also in `~/projects`, `~/src`, `~/code` and `~/repos`.

### One ARIA on a machine

The app and the service each have an engine, so both on one machine would watch GitHub twice, tell you everything twice and want the same
port (tried: the second says that another program uses it). So:

- The service's installer sees a desktop and says that the app may be what you want. The app sees a running service at its start and asks: open that
  one in the browser, or go on as an ARIA of its own.
- Whoever wants both gets both: they have different users, folders and worktrees. Only one can let other devices in.
- The service can't run as you (`--user`) where the app is installed. Both would use the same Copilot sessions in your home.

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

- **`PATH` needs care.** A service doesn't read `.bashrc`, so a Node from `nvm` isn't there. The installer looks for the usual tools and writes
  them into `aria.env`. The doctor lists what a task finds: git, gh, node, dotnet, python, and where.
- **Hardening systemd offers, one by one.** `NoNewPrivileges` and `ProtectSystem=full` are expected to work. `PrivateDevices`, `RestrictNamespaces`,
  `ProtectKernelTunables` and `ProtectProc` are expected to break Bubblewrap. Each is kept only if a sandboxed command still runs.
- **Logs** go to ARIA's log files as today, and to the journal: `aria logs`, or `journalctl -u aria`.

### Secrets

The app encrypts with the desktop's keyring. A server has none, so ARIA does it with Node's own AES-256-GCM, behind the same `SecretCipher`.
What's asked is where the key is:

1. **systemd hands it over**, as a credential: `LoadCredentialEncrypted`, bound to the machine (its TPM when it has one). From systemd 250.
2. **On an older systemd**, a file only `root` can read (`/etc/aria/secret.key`), handed over in the same way.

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
| Open in VS Code | On a laptop: a link that opens VS Code there, over SSH (`vscode://vscode-remote/ssh-remote+<server>/<worktree>`). You give the server's SSH name once. Not shown on a phone |
| Open the logs or the trackers folder | Shows the path, with a copy button |
| Sign in to Copilot or GitHub CLI | *Run `sudo aria sign-in` on the server*. Later perhaps on the page: the runtime has calls for it (`login.begin`) |
| Start at login, start hidden, the hotkey, toasts, *Allow in Windows Firewall*, *Keep this PC awake* | Not shown |

**Signing in to an MCP server.** The sign-in page sends your browser back to `http://localhost:<port>`, where ARIA waits. On a laptop that's
the laptop, so the page can't be reached. ARIA then asks for its address: you copy it from the address bar and paste it in ARIA, which opens
it on the server. It takes only an address that starts with exactly what this sign-in is waiting for (the port, and the `state` where it can
be known), for five minutes, once. It's sensitive, so it needs the PIN. ARIA's own sign-in with a code (D95) needs none of this.

**The words.** *The PC* becomes *the server* on a service. There are some 60 such texts in about 30 files. They go through the same place as the
app's words per system, next to `onThePc` in [pc.ts](../apps/desktop/src/renderer/src/pc.ts), and a test finds the ones that don't.

### Time

ARIA's day is that of the machine: routines, the brief, working hours, the timesheet. A setting, **Time zone**, takes its place on a service. The
first device you add proposes its own when the server's is another. ARIA sets it for its own process (`TZ`), so every place that asks for the
time follows, and so do its tasks.

### Installing and updating

**The app** comes in three forms, for x64 and arm64, next to the Windows installer in the same release:

| | For | Update now |
|---|---|---|
| `.deb` | Debian, Ubuntu, Mint | Asks for your password, as every install there does |
| `.rpm` | Fedora, openSUSE | The same |
| AppImage | Everything else | Replaces its own file, without a password |

The first two bring git, Bubblewrap and `slirp4netns` along, so the sandbox is there from the start, and suggest GitHub CLI and a keyring. The
`.deb` also brings an AppArmor profile that lets ARIA start on Ubuntu 24.04 (`electron-builder` adds it).
[Phase 0](#phase-0-the-rest-of-the-spike-s) finds out whether that covers the tasks' sandbox too. An AppImage can't bring any of this: there
the doctor says what to install. On Ubuntu 24.04 it's expected not to start without extra steps, so the `.deb` is the way there.

**The service** is one file per kind of machine, `ARIA-Server-<version>-linux-x64.tar.gz` and `-arm64`: the bundled program, Node, the page, and
Copilot's runtime, about 290 MB unpacked. With its own Node it doesn't depend on the distribution's. It needs git, GitHub CLI, Bubblewrap and
`slirp4netns` from the distribution, and a glibc system with systemd: Debian 12, Ubuntu 22.04 or newer, and Fedora are the aim. The installer
(`install.sh`, in the download) says what's missing, and changes nothing until it can finish.

**One updater for what needs `root`.** A package and the service's folder belong to `root`, and ARIA must not decide what `root` installs. So both have
the same small program for it, which ARIA can only ask for *a version*:

1. ARIA asks. The service writes the version down, and systemd starts the updater. The app starts it through the desktop's password question
   (`pkexec`), which names the version.
2. The updater reads GitHub's release itself, takes only a newer version of the same app, and checks size and SHA-256 with the code ARIA has
   ([download.ts](../packages/core/src/releases/download.ts)).
3. It waits for ARIA to stop and copies the database. Then it installs the package with `apt` or `dnf`, or points the service's `current` folder to
   the new version, and starts ARIA.
4. **The service goes back by itself.** If it isn't up within a minute, the old version returns **with the copy of the database**, since an older ARIA
   refuses a newer one, and ARIA says what happened. For the app the README says how, as on Windows.

So a task that gets hold of ARIA's user can at most ask for a real, newer ARIA. *Update when they're done*, the 6-hour check and ARIA Preview work the
same. Preview stays an app, or a service, of its own next to ARIA: `aria-preview-desktop` and `aria-preview`, with their own folders and port 47801.

## Phases

Each phase ends with something that works, and goes to ARIA Preview first. S, M and L compare the phases with each other. **Windows changes** only
where a phase says so.

```
 0 ─┐
 A ─┴► B ─┬► C ─► D ──────────► the app on your Linux PC
          │        └────┐
          └► E ─► F ─► G ─► H ► the service on your server          I: before each release
```

**The app comes first.** Most of it works already, so it's the shorter way to ARIA on Linux. It also lets you try the bash rules and the sandbox
with you sitting next to them, before a server runs them on its own. And the service takes over its updater and its words. If the server is
more urgent, E to H can come before C and D: they need little of each other.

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

The one that decides whether ARIA on Linux is safe. Nothing that starts tasks on Linux ships before it.

1. `host` as an option of the engine, and the shell's kind from the request to the policy.
2. PowerShell's reader moves to `policy/shell/powershell.ts`, unchanged. The rules above take a reader.
3. Bash's reader, with [real bash as its test](#reading-bash).
4. Paths, options and program names by system. Destructive commands and the list of what runs by itself, per shell.
5. Links are followed before a decision, on both systems. **Windows changes:** a link that leads out of the worktree asks.
6. *Always allow* and *Approve for this task* with bash commands: a rule names only words that need no quoting in bash.
7. The unit tests on Linux: the 29 failures looked at one by one. A test of Windows' behaviour says so and gets its Linux counterpart; one that
   shows a real difference is a bug to fix. Then CI runs on Ubuntu as well as on Windows.

**Done when** numbers 1 to 6 [above](#what-was-tried) each have a test on Linux, the comparison with bash finds nothing, the tests of the
policy pass unchanged for PowerShell, and `/security-review` of the change is clean.

### Phase B: Tasks and the sandbox (M)

1. The bash tools for tasks on Linux (`bash`, `read_bash`, `stop_bash`, `list_bash`), and their steps in the session view.
2. The sandbox's settings: start, init script, `TMPDIR`, `PATH`, secret places, environment.
3. The check at start and what the doctor says. On a desktop a task without a sandbox asks more, as on Windows.
4. The brief, the prompts and the repair message for bash. The rules about PowerShell 5.1 and encodings only where they apply.
5. Ending what a task or a push started, as `taskkill` does on Windows: by process group.
6. A CI job with the real runtime, its real sandbox and the scripted model, on Ubuntu. It costs no credits, and
   is ARIA's first test of a real sandbox that runs by itself.

**Done when** that job shows every row of [Testing](#testing) about the sandbox, and a real task, started from source on your Linux PC, commits
a tested change.

### Phase C: The desktop app (M)

1. The keyring: asked without waiting, locked, none, and the key file of ARIA's own.
2. The tray and closing without one, start at login, whether you're there, the quick prompt by command, the icon and the name.
3. The words per system, the doctor's advice, the first start, the project folders. On Windows no word changes: a test compares them.
4. *Check* and *Allow in the firewall* for `ufw` and `firewalld`. A terminal to sign in with.
5. The UI specs in CI on Ubuntu, in a desktop with a keyring.

**Done when** you use the app from its folder on your Linux PC for a day, from the first start to a merged pull request, and find nothing that speaks
of Windows.

### Phase D: Installing and updating the app (M)

1. `.deb`, `.rpm` and AppImage, for x64 and arm64, from the release workflow, under the same tag as the Windows installer.
2. The check for updates by kind of machine and package, and the updater.
3. ARIA Preview for Linux, next to ARIA.
4. README, [SECURITY.md](../SECURITY.md) and `CONTRIBUTING.md` for Linux.

**Done when** a preview installs on a clean Ubuntu, Debian and Fedora, runs a sandboxed task without another step, and updates itself to the next one.
**This is the first release with ARIA on Linux.**

### Phase E: One engine, two hosts (M)

1. `packages/host`, taken out of `index.ts` [as above](#one-engine-two-hosts). No change for the app.
2. `host` in `getState` says *service* too.

**Done when** the app's tests and UI specs pass unchanged on both systems, and `index.ts` is the window, the tray and Electron.

### Phase F: The service (L)

1. `apps/server`: the service, its `Shell`, secrets, presence from devices, the time zone, private files.
2. The control socket and the `aria` command.
3. Choosing the network. *No sandbox, no task.*
4. The unit file and a first `install.sh`, from a build of your own. What happens when [the app is there too](#one-aria-on-a-machine).

**Done when**, on your server, after a restart of the machine and with nobody signed in, a phone and a laptop open ARIA, and a device was
added, limited and removed from the terminal.

### Phase G: The page, for a server (S)

1. The words for a server, what isn't shown, onboarding.
2. Pasting the address of an MCP sign-in. VS Code over SSH.

**Done when** no page of ARIA on a server asks for something a server can't do.

### Phase H: Installing and updating the service (S)

1. The download, from the same workflow.
2. The updater of Phase D, started by systemd, and going back by itself.
3. ARIA Preview as a service.

**Done when** a preview installs on a clean Debian and Ubuntu, updates itself from a phone, and comes back by itself from a version made to fail.

### Phase I: Try it, and look for a way in (S, twice)

- **Before the app's release:** `/security-review` of A to D, a week of daily use on ARIA Preview, and a second user of the same PC.
- **Before the service's:** the same for E to H, and a try from a container on the server, a task in each sandbox mode and another device on the
  WireGuard network. The week includes days away from home.

## Testing

| What | How |
|---|---|
| The bash reader | Against real bash, with made-up lines and the ones of this page. Each form of the table, and each way around a fixed refusal known from PowerShell's tests |
| The rules on both systems | The same tests with `host` as either one, on either machine |
| The desktop | The UI specs on Ubuntu, and new ones for: a locked keyring (ARIA goes on), none, the key file, no tray, the autostart file, a second start, the quick prompt by command |
| The sandbox | The real runtime with a scripted model, on Ubuntu: a secret in the home folder, a folder next to the worktree, `/tmp`, git's hooks and config, `~/.local`, a link out, ARIA's environment, the control socket, ARIA's own server, Strict's network; and that commits, `npm ci` and a dev server work |
| A sandbox that doesn't work | Bubblewrap missing, too old, no namespaces, no `/dev/net/tun`: the app asks more, the service starts no task, and the doctor says why |
| Secrets | The key missing, another key, a key that comes back. Nothing readable in the database, the logs or a task's environment |
| The control socket | Who may open it, broken requests, two terminals at once, the service stopping |
| The page of the service | `ui-lan` against the service in place of the app, phone and laptop size |
| The updater | A wrong checksum, an older version, another app's version, a new version that doesn't start, no room on the disk |
| The packages and the service's installer | Clean Ubuntu, Debian and Fedora in CI: install, start, a sandboxed command, update, uninstall |
| Both systems | Every phase runs Windows' tests as well |
| By hand | Phase 0's and I's lists, on your Linux PC and your server |

The rule that unit tests reach nothing off the machine stays. The CI jobs with the sandbox and the installer are their own.

## Risks

- **The bash reader is the hard part.** Bash has more odd forms than PowerShell. That's why unknown means ask, and why bash itself is the test. The
  sandbox stands behind it: with it on, a line that's read wrongly still can't leave the worktree.
- **Linux has many desktops.** GNOME, KDE and Xfce differ in tray, keyring and idle, and Wayland in what a program may know. ARIA asks what's there
  and says what isn't, and the README names the desktops that were tried. Yours comes first.
- **A server is on day and night, and reached from elsewhere.** A lost phone with full control is control of the `aria` user until you remove
  it. A user of its own, no `sudo` and *Look only* limit that.
- **Every distribution is a little different**: AppArmor, SELinux, an old systemd. The check at start finds out.
- **The Copilot SDK is a preview**, and its sandbox too. A new version can change the sandbox on one system only. The CI job shows it, and joins
  [the upgrade checklist](sdk-upgrade-checklist.md).
- **Two systems to keep working**, for every change from now on. CI on both, and one set of rules, keep that small.
- **A container is neither your PC nor your server.** What was tried here ran in one. Phase 0 comes first for that reason.

## Decisions

**Decided** (2026-12-29): Linux gets both, the app with its window where there's a desktop, and the service.

Proposed. Say so if you want one of them otherwise; the first two change the most.

1. **The app first, then the service** ([why](#phases)).
2. **On a service, no sandbox means no task.** On a PC a task then runs and asks more often. A server has nobody next to it, and outside the
   sandbox a task can open the control socket. Turning the sandbox off for one project stays possible, with the confirmation it has.
3. **One ARIA on a machine**: the app or the service. Both is possible, and not what the installers suggest.
4. **Without a keyring the app keeps no keys until you say so**, and then in a file only you can read.
5. **`.deb` and `.rpm` first**, and an AppImage for the rest. Not Flatpak or Snap ([why](#not-chosen)).
6. **The service: a user `aria` of its own**, not your account.
7. **On the service, a device is let in at its terminal only**, not from another device, not even with the PIN.
8. **The service runs with systemd, not in Docker** ([why](#not-chosen)).
9. **From outside only over a VPN**, as [decided for the PC](remote-access-plan.md#decided).

**What I need from you**

- For the app: your Linux PC's distribution and version, its desktop (GNOME, KDE, another), and Wayland or X11.
- For the service: the server's distribution and version, x64 or arm64, whether WireGuard runs on it or on the router, and whether Docker runs
  there too.

## Not in this plan

- **Several people.** One ARIA is one person, on a server too: one GitHub account set, one budget, one memory. A second person needs a second
  service with a user of its own.
- **Taking your ARIA from Windows to Linux.** The database would open, but its projects are at Windows paths and its secrets are locked to that
  PC. It starts fresh. Taking rules, memories, trackers and routines along can follow, if you miss it.
- **Two ARIAs that know each other.** With one on the PC and one on the server, both watch GitHub and your mail, and both tell you. Turn the
  watchers off on one.
- **The app as a window onto the service.** The browser does that, installed as an app. A window of ARIA's own for it, with a tray and toasts, could
  follow: the control socket has every action.
- **macOS.** The bash reader and the host's kind bring it closer. Nobody has asked for it.
- **ARIA on a public address**, and a proxy in front of it: [why not](remote-access-plan.md#not-built-a-reverse-proxy).

## Not chosen

- **The app on a virtual screen as the service** (Xvfb). It starts, but needs a keyring faked, a window driven to add a device, and Electron's
  285 MB for a page nobody sees.
- **Only the service, with the browser as its window on every PC.** It would save Phases C and D. A PC would lose the tray, toasts, the hotkey and
  start at login, and you'd add a device and sign in from a terminal.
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
| E. One engine, two hosts | M | B | Nothing you see |
| F. The service | L | E | **ARIA on your server, from phone and laptop** |
| G. The page, for a server | S | F, the words of C | No loose ends on the page |
| H. Installing and updating the service | S | F, the updater of D | A service that keeps itself up to date |
| I. Try it, look for a way in | S, twice | D, then H | A release each time |

A is the largest, and nothing ships before it and B. C and E can be built alongside. C and D are mostly known work: most of what they change
was tried.
