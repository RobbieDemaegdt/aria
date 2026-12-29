# Plan: ARIA on Linux

> Status: proposed · 2026-12-29. Nothing is built. [Tried on Linux](#what-was-tried), without a Copilot sign-in and not on a real server.
> Picks up what [ARIA from any device on your network](lan-access-plan.md#not-in-this-plan) (D109) left out: ARIA without its window, on a
> server. Once you agree, the choices under [Decisions](#decisions) become a row in [the decisions log](../PLAN.md#03-decisions-log).

**In short:** ARIA runs on your Linux server as a service, starts with the machine, and your laptops and phones use it in their browser. The
engine, the web server and the page for other devices run on Linux as they are. What's missing is everything around them: a program that
starts without a screen, a place for its secrets, a way to add a device from a terminal, and an installer. **One part comes before all
that.** ARIA's safety rules read commands as PowerShell does, and Linux uses bash. Until they read bash, ARIA on Linux would run commands
without asking that it should ask about. The desktop app on Linux is a last, optional phase.

## What you get

**On the server**

1. You unpack one download and run its installer. It makes a user `aria`, a service, and the `aria` command.
2. `sudo aria sign-in` signs that user in to GitHub and Copilot, with a code you enter in any browser.
3. `sudo aria devices on` asks where ARIA may be reached (your WireGuard, your home network) and for a PIN.
4. `sudo aria devices add` shows a QR code in the terminal. Both sides show the same four digits, and you say yes there.

**On a laptop or a phone**, the same ARIA as today in the browser: the window's layout on a laptop, the phone's on a phone, installable as an
app. Tasks run on the server and go on when every device is off.

**What's different from ARIA on the PC**

| | On the PC | On the server |
|---|---|---|
| Your click that lets a device in | In the window | At the server's terminal |
| Being told something | Toasts | Your phone: ntfy, Pushover or Telegram, as today |
| Open in VS Code | On the PC | On the laptop you're at, over SSH |
| Signing in to an MCP server | The browser on the PC | The browser you're at, [with one extra step](#what-needs-a-screen) |
| A task when the sandbox doesn't work | Runs, and asks more | [Doesn't start](#decisions) |

## What was tried

On 2026-12-28 and 29, in a Linux container (Ubuntu 24.04's tools, Node 24.24, Bubblewrap 0.9), on the code of 0.6.0. The real Copilot runtime
ran with a scripted model on the same machine, so no sign-in and no credits. The SSH key in these tests was a made-up one.

**What works**

| What | Result |
|---|---|
| The engine and the server in plain Node, without Electron | Runs. A second machine (a network namespace) opened the page, was added with its code and read ARIA's state |
| The same as one bundled file of 3.4 MB, with the real runtime | It listens 0.2 s after the start. About 200 MB of memory for ARIA and the runtime together, idle. Stops cleanly |
| The database | `node:sqlite`, part of Node: no native module to build |
| Copilot's runtime | Packages for Linux on x64 and arm64, in the lock file already |
| Copilot's sandbox | Works with Bubblewrap and `slirp4netns`, once ARIA's settings for it are right ([below](#the-sandbox)) |
| The scripted UI specs, in the desktop app on a virtual screen | 76 of 78 pass. The other two save a key, which needs a keychain (14) |
| The unit tests | 3,321 of 3,357 pass, 29 fail, 7 are skipped. Many of the 29 use Windows paths; [each needs a look](#phase-a-read-bash-l) |

**What's in the way.** 1 to 4 and 6 are what ARIA's rules say when they're asked about such a command. A task on Linux has no shell yet to run
one with (7), so nobody is at risk today; they would be as soon as it gets one.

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
| 14 | The desktop app stops without a display. With a virtual one it can't turn on access from devices | No keychain to keep the certificate's key in | D |
| 15 | Turning access on, the PIN and adding a device can only be done in the window | Level `pc` in [the table](../packages/core/src/api/actions.ts), as it should be | D |
| 16 | The database and the logs can be read by every user of the machine | Windows keeps a profile private. Linux needs to be told | D |
| 17 | Routines, the morning brief and the timesheet use the server's time zone, often UTC | On a PC that's yours | D |
| 18 | An MCP sign-in ends on `http://localhost:<port>`, which is the laptop, not the server | It's made for a browser on the same machine | E |
| 19 | Settings, hints and the doctor speak of Windows, the tray, `winget` and `C:\wt` | | E |
| 20 | The installer, Update now and the release workflow are Windows' | | F |

Numbers 1 to 6 are why Phase A comes first. In the same tests the sandbox, set up right, kept a task away from the SSH key, a folder next to
its worktree, git's hooks and config, and in Strict mode from the network around it, while commits worked.

**Not tried:** a real sign-in, a real task, a real server with systemd, WireGuard, an arm64 machine, and a phone against ARIA on Linux.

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
 On the PC, apps/desktop has the same middle, with the window over IPC in place of the terminal.
```

### One engine, two hosts

[index.ts](../apps/desktop/src/main/index.ts) does two jobs: it's the window, the tray and the toasts, and it puts ARIA together (which runtime,
where secrets go, GitHub, updates, the server for devices). The second job moves to a package both hosts use, `packages/host`:

| Piece | Shared (`packages/host`) | The desktop gives | The service gives |
|---|---|---|---|
| Secrets | The slots, as in `secret-settings.ts` | `safeStorage` | [A key from systemd](#secrets) |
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

Electron encrypts with the desktop's keychain. A server has none, so ARIA does it with Node's own AES-256-GCM, behind the same `SecretCipher`.
What's asked is where the key is:

1. **systemd hands it over**, as a credential: `LoadCredentialEncrypted`, bound to the machine (its TPM when it has one). From systemd 250.
2. **On an older systemd**, a file only `root` can read (`/etc/aria/secret.key`), handed over in the same way.

ARIA reads the key once at start. It isn't in the environment or the data folder, and `/run`, where systemd puts it, isn't in the sandbox.

**What that protects:** a copy or backup of the data folder tells nobody your keys. **What it doesn't:** `root`, and a task you let run outside the
sandbox, which is the same user. On Windows it's the same.

Two tokens aren't ARIA's to keep. On a machine without a keychain, GitHub CLI writes its token to `~/.config/gh`, and Copilot asks whether it may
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

**The words.** *The PC* becomes *the server* on a service. There are some 60 such texts in about 30 files. They go through one helper next to
`onThePc` in [pc.ts](../apps/desktop/src/renderer/src/pc.ts), and a test finds the ones that don't.

### Time

ARIA's day is that of the machine: routines, the brief, working hours, the timesheet. A setting, **Time zone**, takes its place on a service. The
first device you add proposes its own when the server's is another. ARIA sets it for its own process (`TZ`), so every place that asks for the
time follows, and so do its tasks.

### Installing and updating

**The download** is one file per kind of machine, `ARIA-Server-<version>-linux-x64.tar.gz` and `-arm64`: the bundled program, Node, the page, and
Copilot's runtime, about 290 MB unpacked. With its own Node it doesn't depend on the distribution's. It needs git, GitHub CLI, Bubblewrap and
`slirp4netns` from the distribution, and a glibc system with systemd: Debian 12, Ubuntu 22.04 or newer, and Fedora are the aim. The installer (`install.sh`, in the
download) says what's missing, and changes nothing until it can finish.

**Update now** works from any device with the PIN, as today. ARIA can't write its own program, so another small service does it, as `root`:

1. ARIA writes down *which version* it wants, and nothing else.
2. The updater starts on that. It reads GitHub's release itself, takes only a newer version of the same app, and checks size and SHA-256 with the
   code ARIA has ([download.ts](../packages/core/src/releases/download.ts)).
3. It waits for ARIA to stop, copies the database, points `current` to the new version and starts it.
4. If ARIA isn't up within a minute, it puts back the old version **with the copy of the database**, since an older ARIA refuses a newer one, and
   ARIA says what happened.

So a task that gets hold of ARIA's user can at most ask for a real, newer ARIA. *Update when they're done*, the 6-hour check and ARIA Preview work the
same: Preview is a service of its own, `aria-preview`, with its own user, folders and port 47801.

### The desktop app on Linux

Optional, and last. With the service in place, a Linux laptop has ARIA in its browser. For ARIA with its window on a Linux PC, without a server:
an AppImage and a `.deb` from `electron-builder`, start at login as an autostart file, the desktop's keyring (with a clear message when there's
none, as in *What was tried*), and Update now for the AppImage. Three things depend on the desktop and are to be tried: the tray (GNOME needs
an extension), the hotkey on Wayland, and whether idle and lock are known there.

## Phases

Each phase ends with something that works, and goes to ARIA Preview first. S, M and L compare the phases with each other. **Windows doesn't change**
until Phase E's words, except where a phase says so.

### Phase 0: The rest of the spike (S)

What only a real server and a real account can answer. On your server, with throwaway code, before anything is built on it:

1. Is `gh auth login` enough for Copilot's runtime, or does it need a sign-in of its own? Where does it keep that, and do MCP sign-ins
   (`mcpOAuthTokenStorage: "persistent"`) survive a restart without a keychain?
2. Does a sandboxed command run as `aria` under systemd, and with which of the hardening options? On your distribution, AppArmor included.
3. One real task on the cheapest model: a small change, a test, a commit. What do its permission requests look like?
4. Where does an MCP sign-in of Copilot's runtime send the browser, and does the pasted address finish it?
5. Does TypeScript, .NET or whatever your projects need build inside the sandbox?

**Done when** each has an answer in [spike-notes.md](spike-notes.md). Answers 1 and 4 can change this plan; 2 decides the unit file.

### Phase A: Read bash (L)

The one that decides whether ARIA on Linux is safe. Nothing that starts tasks on Linux ships before it.

1. `host` as an option of the engine, and the shell's kind from the request to the policy.
2. PowerShell's reader moves to `policy/shell/powershell.ts`, unchanged. The rules above take a reader.
3. Bash's reader, with [real bash as its test](#reading-bash).
4. Paths, options and program names by system. Destructive commands and the list of what runs by itself, per shell.
5. Links are followed before a decision, on both systems. **Windows changes here:** a link that leads out of the worktree asks.
6. *Always allow* and *Approve for this task* with bash commands: a rule names only words that need no quoting in bash.
7. The unit tests on Linux: the 29 failures looked at one by one. A test of Windows' behaviour says so and gets its Linux counterpart; one that
   shows a real difference is a bug to fix. Then CI runs on Ubuntu as well as on Windows.

**Done when** each line of the table above has a test on Linux, the comparison with bash finds nothing, the tests of the policy pass unchanged
for PowerShell, and `/security-review` of the change is clean.

### Phase B: Tasks and the sandbox (M)

1. The bash tools for tasks on Linux (`bash`, `read_bash`, `stop_bash`, `list_bash`), and their steps in the session view.
2. The sandbox's settings: start, init script, `TMPDIR`, `PATH`, secret places, environment.
3. The check at start, what the doctor says, and *no sandbox, no task* on a service.
4. The brief, the prompts and the repair message for bash. The rules about PowerShell 5.1 and encodings only where they apply.
5. Ending what a task or a push started, as `taskkill` does on Windows: by process group.
6. A CI job with the real runtime, its real sandbox and the scripted model, on Ubuntu. It costs no credits, and
   is ARIA's first test of a real sandbox that runs by itself.

**Done when** that job shows every row of [Testing](#testing) about the sandbox, and a real task on your server commits a tested change.

### Phase C: One engine, two hosts (M)

1. `packages/host`, taken out of `index.ts` [as above](#one-engine-two-hosts). No change for the desktop.
2. `host` in `getState`.

**Done when** the desktop's tests and UI specs pass unchanged and `index.ts` is the window, the tray and Electron.

### Phase D: The service (L)

1. `apps/server`: the service, its `Shell`, secrets, presence from devices, the time zone, private files.
2. The control socket and the `aria` command.
3. Choosing the network.
4. The unit file and a first `install.sh`, from a build of your own.

**Done when**, on your server, after a restart of the machine and with nobody signed in, a phone and a laptop open ARIA, and a device was
added, limited and removed from the terminal.

### Phase E: The page, for a server (M)

1. The words, what isn't shown, the doctor's advice per system, onboarding for a server.
2. Pasting the address of an MCP sign-in. VS Code over SSH.
3. README, [SECURITY.md](../SECURITY.md) and `CONTRIBUTING.md` for Linux.

**Done when** no page of ARIA on a server speaks of Windows or asks for something a server can't do.

### Phase F: Installing and updating (M)

1. The download for x64 and arm64, made by the release workflow next to the Windows installer, under the same tag.
2. The check for updates by kind of machine, the updater, and going back.
3. ARIA Preview as a service.

**Done when** a preview installs on a clean Debian and a clean Ubuntu, updates itself from a phone, and comes back by itself from a version made to
fail.

### Phase G: Try it, and look for a way in (S)

- `/security-review` of the whole, and a try from a container on the server, a task in each sandbox mode, a second user of the machine, and another
  device on the WireGuard network.
- A week of daily use from a phone and a laptop, away from home too, on ARIA Preview. Then a release.

### Phase H: The desktop app on Linux (M, optional)

[As above](#the-desktop-app-on-linux). Needs A, B and F's workflow, not the service.

## Testing

| What | How |
|---|---|
| The bash reader | Against real bash, with made-up lines and the ones of this page. Each form of the table, and each way around a fixed refusal known from PowerShell's tests |
| The rules on both systems | The same tests with `host` as either one, on either machine |
| The sandbox | The real runtime with a scripted model, on Ubuntu: a secret in the home folder, a folder next to the worktree, `/tmp`, git's hooks and config, `~/.local`, a link out, ARIA's environment, the control socket, ARIA's own server, Strict's network; and that commits, `npm ci` and a dev server work |
| A sandbox that doesn't work | Bubblewrap missing, too old, no namespaces, no `/dev/net/tun`: no task starts, and the doctor says why |
| Secrets | The key missing, another key, a key that comes back. Nothing readable in the database, the logs or a task's environment |
| The control socket | Who may open it, broken requests, two terminals at once, the service stopping |
| The page | `ui-lan` against the service in place of the desktop app, phone and laptop size |
| The updater | A wrong checksum, an older version, another app's version, a new version that doesn't start, no room on the disk |
| The installer | A clean Debian and Ubuntu in CI, with systemd: install, restart, update, uninstall |
| By hand | Phase 0's and G's lists, on your server |

The rule that unit tests reach nothing off the machine stays. The CI jobs with the sandbox and the installer are their own.

## Risks

- **The bash reader is the hard part.** Bash has more odd forms than PowerShell. That's why unknown means ask, and why bash itself is the test. The
  sandbox stands behind it: with it on, a line that's read wrongly still can't leave the worktree.
- **A server is on day and night, and reached from elsewhere.** A lost phone with full control is control of the `aria` user until you remove
  it. A user of its own, no `sudo` and *Look only* limit that.
- **Every distribution is a little different**: AppArmor, SELinux, an old systemd. The check at start finds out, and the README names the ones that
  were tried.
- **The Copilot SDK is a preview**, and its sandbox too. A new version can change the sandbox on one system only. The CI job shows it, and joins
  [the upgrade checklist](sdk-upgrade-checklist.md).
- **Two systems to keep working**, for every change from now on. CI on both, and one set of rules, keep that small.
- **A container isn't a server.** What was tried here ran in one. Phase 0 comes first for that reason.

## Decisions

Proposed. Say so if you want one of them otherwise; the first two change the most.

1. **The service first, the desktop app later or never.** The service is what you asked for, and a Linux laptop has the page.
2. **On a service, no sandbox means no task.** On Windows a task then runs and asks more often. A server has nobody next to it, and outside the
   sandbox a task can open the control socket. Turning the sandbox off for one project stays possible, with the confirmation it has.
3. **A user `aria` of its own**, not your account.
4. **A device is let in at the server's terminal only**, not from another device, not even with the PIN.
5. **Native, with systemd. Not Docker** ([why](#not-chosen)).
6. **From outside only over a VPN**, as [decided for the PC](remote-access-plan.md#decided).

**What I need from you:** the server's distribution and version, whether it's x64 or arm64, whether WireGuard runs on it or on the router, and
whether Docker runs there too.

## Not in this plan

- **Several people.** One ARIA is one person, on a server too: one GitHub account set, one budget, one memory. A second person needs a second
  service with a user of its own.
- **Taking your ARIA from the PC to the server.** The database would open, but its projects are at Windows paths and its secrets are locked to that
  PC. It starts fresh. Taking rules, memories, trackers and routines along can follow, if you miss it.
- **Two ARIAs that know each other.** With one on the PC and one on the server, both watch GitHub and your mail, and both tell you. Turn the
  watchers off on one.
- **macOS.** The bash reader and the host's kind bring it closer. Nobody has asked for it.
- **ARIA on a public address**, and a proxy in front of it: [why not](remote-access-plan.md#not-built-a-reverse-proxy).

## Not chosen

- **The desktop app on a virtual screen** (Xvfb). It starts, but needs a keychain faked, a window driven to add a device, and Electron's 285 MB
  for a page nobody sees.
- **Docker.** A task's sandbox inside a container needs part of the container's own protection taken down: user namespaces, and
  `/dev/net/tun`. The worktrees and your toolchains would have to go in as well. It could follow as a second way to install.
- **PowerShell on Linux**, to keep one reader. The runtime uses bash there, models write bash better, and it would be one more thing to install.
- **A ready-made bash parser.** They answer what a line's structure is. ARIA needs what each program gets, and to know when that can't be
  told, which is most of the work either way. A parser would also be a new dependency in the most sensitive place. If the comparison with
  bash keeps finding mistakes, `sh-syntax` (mvdan's parser, as WebAssembly) is the one to try.
- **Windows in a virtual machine on the server.** It would probably do today, with nothing to build, at the price of a Windows to run and
  keep up to date.
- **One program for the desktop and the service.** Electron would come along to every server.

## Sizes

| Phase | Size | Needs | What you have then |
|---|---|---|---|
| 0. The rest of the spike | S | Your server | Answers |
| A. Read bash | L | – | Rules that hold on Linux |
| B. Tasks and the sandbox | M | A | Real tasks on Linux, from source |
| C. One engine, two hosts | M | – | Nothing you see |
| D. The service | L | 0, B, C | **ARIA on your server, from phone and laptop** |
| E. The page, for a server | M | D | No loose ends on the page |
| F. Installing and updating | M | D | A download that keeps itself up to date |
| G. Try it, look for a way in | S | E, F | A release |
| H. The desktop app on Linux | M | A, B | Optional |

A and C don't depend on each other, and neither does 0. After D you can use it yourself; E to G make it fit for others.
