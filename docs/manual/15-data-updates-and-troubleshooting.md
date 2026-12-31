# 15. Data, updates and troubleshooting

This chapter tells you where ARIA keeps its data, how updates work and how to go back, what the doctor's checks mean, and how to
solve the problems people meet most often.

## Where ARIA keeps its data

| System | ARIA's data folder | Notes |
| --- | --- | --- |
| Windows | `%APPDATA%\ARIA` | Uninstalling ARIA leaves this folder in place. |
| Linux desktop | `~/.config/ARIA` | Removing the package leaves this folder in place. |
| Linux server | `/var/lib/aria`, with the settings in `/etc/aria/aria.env` | Your projects are in `/var/lib/aria/projects`. |

Inside the data folder you find:

- **`aria.db`**, the database. It holds your tasks, their transcripts, your settings, your memory notes and your routines. Two
  companion files, `aria.db-wal` and `aria.db-shm`, belong to it. Never delete them while ARIA runs.
- **`logs`**, the log of what ARIA did. Where the desktop app shows its **Logs** button, it opens this folder.
- **`trackers`**, the task tracker configurations you imported.
- On Linux, when your desktop has no keyring, a key file in your home folder that ARIA uses instead.

Two other places hold data:

- **Your worktrees.** Each background task works in its own copy of a project, in a short folder: `C:\wt` on Windows (or `~/.aria-wt`
  if that is not possible), and `~/.aria-wt` on Linux. ARIA removes a worktree when you discard its task.
- **Your keychain.** Secrets, such as tokens and keys, are in your computer's keychain, not in the data folder.

ARIA Preview keeps its data apart from ARIA. Its folders have "preview" in their names, and its settings, tasks and worktrees are its own.

## Backing up

To back up ARIA, close it completely (use **Quit ARIA** from the tray menu). Then copy the data folder somewhere safe. Keep the copy
private, because it contains your transcripts and your notes.

Secrets are not in the data folder. On a new computer, sign in to GitHub again with `gh auth login`, and enter the tracker tokens,
API keys and bot tokens again in their settings.

On Linux, if ARIA keeps its key in a file rather than in a keyring, a backup of your home folder contains both the data and the file that
opens it. Such a backup needs the same care as the keys themselves.

## Updates

ARIA looks for a newer version when it starts, every six hours, and after your computer wakes up. You can switch this off in
**Customize › General › Updates**, and then use **Check now** whenever you want to look.

When there is a newer version, a bar appears at the top of the window:

- **Update now** downloads the installer, checks it against the checksum GitHub publishes for it, and restarts ARIA into the new version.
- **Update when they're done** (shown while tasks run) downloads the update now, and restarts once the tasks have finished.
- **Later** hides the bar for a day. The tray menu also offers the update.

Tasks that are running stop during the restart. You can resume them afterwards.

On Linux, **Update now** asks for an administrator's password, as every system update does. ARIA asks only for a version number. An
AppImage replaces itself, without a password.

The installer for Windows is not code-signed, so Windows may ask you to confirm it. That is expected for now.

### Going back to an older version

Before an update that changes the database, ARIA copies it to a file called `aria.db.pre-v17.bak`, in its data folder. An older ARIA
cannot open a newer database, so going back means restoring that copy. What you did after the update is not in the copy.

**On Windows:**

1. Quit ARIA from the tray menu.
2. In `%APPDATA%\ARIA`, move `aria.db`, `aria.db-wal` and `aria.db-shm` to another folder.
3. Rename `aria.db.pre-v17.bak` to `aria.db`.
4. Install the older version.

The older ARIA will offer the update again. Choose **Later**, or switch the automatic check off.

**On Linux**, install the older package with `sudo apt install --allow-downgrades ./<the older .deb>` on Ubuntu, Debian or Mint, or
`sudo dnf install ./<the older .rpm>` on Fedora. Restore the database copy in `~/.config/ARIA` in the same way.

**On a server**, `sudo aria update` goes back to the previous version by itself when the new one does not start. See
[chapter 13](13-linux-server.md).

## ARIA Preview

ARIA Preview is the separate app for trying new features before they are in a release. It updates only to newer pre-releases. It does
not replace ARIA, so you can always go back to ARIA. Get it from **Customize › General › Updates › Get ARIA Preview**. On a server, it is
the `aria-preview` command. See [chapter 1](01-getting-started.md).

## What the doctor checks

Type `/doctor` in the chat, or open the **Setup Checklist & Copilot CLI doctor** from the Welcome panel. Each check has a mark: ✓ ok, ·
info, ! warning or ✗ error. Each line that is not ok says what to do.

| Check | What it looks at | What to do when it is not ok |
| --- | --- | --- |
| **Copilot CLI binary** | Whether the Copilot command line is installed | Install the Copilot CLI, then reconnect. |
| **Copilot runtime & models** | Whether ARIA can reach Copilot, and list its models | Sign in to Copilot CLI, then click Reconnect. |
| **Environment variables** | Which variables of your computer ARIA ignored, so that it uses your own command line sign-in | Information only. Nothing needs fixing. |
| **Projects & git worktree folder** | Whether your projects are found, and whether ARIA can create worktrees | Add the project folder, or make the worktree folder writable. |
| **Task sandbox** | Whether this computer can run the sandbox for tasks | Follow the line. On Linux, install the packages it names. |
| **Names in the sandbox** | Whether a sandboxed task can look up internet addresses (Ubuntu) | Install `libnss-resolve`, as the line says. |
| **GitHub CLI (gh)** | Whether `gh` is installed and signed in | Install `gh`, and run `gh auth login`. |
| **GitHub for tasks** | Whether tasks can reach GitHub through ARIA (recommended) | Sign in with `gh`, then try again in Customize › Integrations. |
| **MCP integrations** | Whether your MCP servers answer | Sign in to the server, or use **Test** on its card. |
| **Task tracker** | Whether your tracker's answers are read correctly | Open Try it in the Task tracker panel, and send its report to whoever maintains the configuration. |
| **The window's sandbox** | Whether ARIA's window runs with the protection of Chromium's own sandbox. This is missing in an AppImage. | Install the `.deb` or `.rpm` package instead, as the line says. |
| **Your keys** (Linux) | Whether ARIA's keys are in a keyring | Install a keyring, or accept the key file. |
| **Other devices** (optional) | Whether phones and other PCs are set up | Turn on the device access, or add a device. |

On a server, `sudo aria doctor` runs the same checks in the terminal.

## Common problems

**The chat says ARIA couldn't connect to the Copilot runtime.** Click **Sign in to Copilot CLI**, finish the sign-in in the terminal
that opens, and click **Reconnect**. On a server, run `sudo aria sign-in`.

**GitHub shows that something needs attention.** In a terminal, run `gh auth login` for the account in question. Then click **Try
again** in Customize › Integrations › GitHub.

**A task fails with a message about the sandbox.** Open the task's session and read the last messages. Then run `/doctor`. The usual
causes are a missing package on Linux (`libnss-resolve` on Ubuntu), or a project that needs a host the sandbox does not allow. You can
add the host in **Customize › Permissions**, for that project only, if you trust it.

**A task waits for an approval that you expected to be automatic.** Check the command rules in **Customize › Permissions › Commands**.
A command that is not in the list asks you the first time. Use **Always allow…** on its card to make it automatic.

**A phone cannot open ARIA.** Check, in this order: that the phone is on the same Wi-Fi as the computer (not a guest network, mobile
data or a VPN); that the computer is awake; that **Check** in Customize › General › Devices shows nothing wrong, with **Allow through
firewall** if it offers it. If the phone reports `DNS_PROBE_FINISHED_NXDOMAIN`, open the address with the computer's number instead of
its name. If the computer got a new address, the device's row offers **Add again…**.

**The phone shows a warning about ARIA's certificate.** That is expected until you install the certificate. Chapter 12 explains the
steps.

**Phone notifications do not arrive.** Click **Test phone notification** in Customize › Notifications. Check the provider, the topic and
the token. Check whether Focus mode holds back the kind of news you expect.

**A strip button says "Something else answers at …".** ARIA stops at this point, and does not send your key. It means a different
computer answers at that address, or the other ARIA's certificate has changed. Ask the owner of that ARIA before you add it again.

**My keys are locked.** Unlock your desktop's keyring with its own password prompt, then click **Try again**. ARIA goes on by itself
once the keyring is open.

**My work does not show my latest pull requests.** Click **Refresh**. GitHub limits how often a search can run, so ARIA waits a
minute between two searches.

**A card stays in the chat after it was dealt with.** Click **Dismiss** on it.

**ARIA is slow to answer.** Check the model in **Customize › Models & budget**, and the reasoning effort. A lower effort answers faster.

**The window does not open after a restart.** Look for ARIA in the tray, or start it from the application menu. If it is not running at
all, the logs say why (see below).

## Where the logs are

ARIA writes what it does to its log, in the `logs` folder of its data folder. On a desktop, the panel that appears when ARIA cannot
connect to Copilot has a **Logs** button, which opens the folder. On a server, `sudo aria logs` shows the latest messages, and
`sudo aria logs -f` follows them as they happen.

When you ask for help, the most useful things are: the version (shown in **Customize › General › Updates**), the output of
`/doctor` (or `sudo aria doctor`), and the last few lines of the log. Remove personal details, such as names or addresses, before
you share a log.

## Reporting a problem

Report a bug or ask a question on the project's issue page on GitHub. Describe what you did, what you expected, and what happened.
Include the version and the doctor's output.

If you have found a security problem, do not post it publicly first. Read [SECURITY.md](../../SECURITY.md) for how to report it.
