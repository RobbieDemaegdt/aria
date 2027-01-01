# 1. Getting started

This chapter is for someone who has never used ARIA. It explains what ARIA is, what you need, how to install it, and how to
get through the first start. When you are done with it, you will have a project, a model and a first task running.

If you only want a map of the whole manual, go back to the [manual's start page](README.md).

## What ARIA is

ARIA is a desktop app for your development work. You talk to it in one chat. When you ask for something that takes a while,
such as "add a dark mode toggle and run the tests", ARIA does not make you wait in that chat. It starts a **background task**
that does the work, keeps an eye on it, and tells you in the chat when the task is done, when it needs you, or when it went wrong.

Think of it as a colleague who works in parallel with you:

- You describe the work in one place. You never have to hunt for a session in a list.
- Each task works in its own copy of your project and on its own branch. Your main work is never touched by surprise.
- Whatever a task wants to do that matters (asking a question, running a command that changes things, publishing its work)
  comes back to you as a **card** in the chat. You answer it there.
- ARIA also watches things for you: GitHub pull requests and their checks, review requests, and, if you want, your email and
  your task tracker.
- Nothing that sends, publishes, deletes or merges happens without your click. This is a rule of the product, not a setting.

ARIA is built on GitHub Copilot. Its models are billed in **AI credits**, and background tasks spend them. The manual explains
how to keep an eye on that in [chapter 10](10-models-and-budget.md).

> **Words used in this manual.** Every technical word is explained the first time it appears, and again in the
> [glossary](16-glossary.md).

## What you need

| You need | Why | Notes |
| --- | --- | --- |
| Windows 11 (64-bit), or a Linux desktop | ARIA runs here | On Linux: Ubuntu 24.04, Debian 12 or Fedora, on x64 or arm64. Windows is where ARIA is used every day. |
| Git | Background tasks make branches and commits | Install it as you normally would. |
| The GitHub CLI (`gh`), signed in | ARIA reads your pull requests, checks and review requests through it | Run `gh auth login` once in a terminal. If you have a personal and a work account, sign in to both. |
| A GitHub Copilot subscription | Its models and AI credits | ARIA signs in to Copilot through the Copilot CLI, see below. |
| The Copilot CLI (`copilot`) | ARIA's connection to Copilot | Must be installed and signed in once. |

On Linux, install the Copilot CLI with this command, and then run `copilot` once in a terminal to sign in:

```bash
curl -fsSL https://gh.io/copilot-install | bash
```

On Windows, install the Copilot CLI as GitHub's documentation describes, and run `copilot` once to sign in.

Optional extras, which you can add later: a phone push service (ntfy or Pushover), a Telegram bot for two-way chat, the
Microsoft 365 Work IQ server (mail, calendar and Teams), and `whisper.cpp` for voice input. Each one has its own chapter.

## Install on Windows

1. Open the **Releases** page of the ARIA project on GitHub and download the newest `ARIA-Setup-<version>.exe`.
2. Run it. The installer is not code-signed, so Windows shows "unknown publisher". Choose **More info**, then **Run anyway**.
3. It installs for your user only. ARIA keeps its data in `%APPDATA%\ARIA`. Uninstalling leaves that folder in place.

After installing, ARIA checks for newer versions by itself. How updates work is explained in
[chapter 15](15-data-updates-and-troubleshooting.md).

## Install on Linux (desktop)

On the same Releases page, take the file for your system. `x86_64` and `amd64` are for most PCs, `arm64` and `aarch64` for ARM
computers.

| Your system | File | How to install |
| --- | --- | --- |
| Ubuntu, Debian, Linux Mint | `aria-desktop_<version>_amd64.deb` | `sudo apt install ./aria-desktop_<version>_amd64.deb` |
| Fedora | `aria-desktop-<version>.x86_64.rpm` | `sudo dnf install ./aria-desktop-<version>.x86_64.rpm` |
| Anything else | `ARIA-<version>-x86_64.AppImage` | Make it executable, then start it |

Three things matter on Linux:

- **On Ubuntu, use the `.deb`.** An AppImage cannot have the sandbox that protects your system from background tasks on Ubuntu.
  The [sandbox](11-safety-and-permissions.md) is explained in chapter 11.
- **On Ubuntu and its relatives (such as Mint), install one more package:** `sudo apt install libnss-resolve`. Without it, a
  task can reach the internet but cannot look up addresses, so `npm install` fails. ARIA's checks tell you when this is missing.
- **Your keys.** ARIA stores its secrets (tokens and API keys) in your desktop's keyring, such as GNOME Keyring or KDE Wallet.
  If your desktop has none, ARIA can keep them in a file instead, which is weaker. Chapter 11 explains the choice, and
  [chapter 14](14-settings-reference.md) lists where it is set.

ARIA keeps its data in `~/.config/ARIA`. Removing the package leaves that folder in place.

## Install on a Linux server

ARIA can also run as a service on a server without a screen, so that your laptop and phone use it through a browser. This is
new in the current preview and has its own chapter: [chapter 13](13-linux-server.md).

## ARIA or ARIA Preview?

There are two apps with the same features, but different update paths:

- **ARIA** is the stable app. It updates to the newest release.
- **ARIA Preview** is for trying new features before they reach a release. It is a separate app, next to ARIA, with its own
  settings, tasks and worktrees. It updates only to newer previews. Your ARIA stays as it is, so you can always go back.

To get ARIA Preview, open **Customize › General › Updates** and click **Get ARIA Preview**. It opens the pre-release page on
GitHub. Some features in this manual exist only in ARIA Preview. They are marked **Preview only** where they appear.

## The first start

The first time ARIA starts, it asks one question: **where does your ARIA run?**

- **On this computer.** Background tasks work in your projects here. This needs Copilot and Git on this computer.
- **On another computer.** This window opens an ARIA that runs on a server or another PC. Nothing runs here.
- **Both.** One ARIA here, and one or more elsewhere, side by side in the same window.

You can change this later in the app's own settings (the gear at the bottom of the strip on the left, see
[chapter 2](02-the-window.md)). Chapter 12 explains the "another computer" options.

After that, the chat shows a **Welcome to ARIA — Getting Started** panel. It lists what is still missing, such as Copilot,
a GitHub sign-in or a project folder. Work through it from top to bottom. Most items have a button that takes you to the right place.
You can dismiss the panel at any time. You can bring it back with the chat command `/setup`.

**Do you already use ARIA on another computer?** Export your settings there, and click **Import settings…** in this panel. That brings your
project folders, models, rules, servers and notes along, so you do not have to set them again.
[Chapter 15](15-data-updates-and-troubleshooting.md#moving-your-settings-to-another-computer) shows how.

### Check that everything works: the doctor

ARIA has a built-in check called the **doctor**. In the chat, type `/doctor`. It checks the things a task needs and tells you
in plain words what to do when something is missing. Each line has one of four marks:

| Mark | Meaning |
| --- | --- |
| ✓ ok | Works. |
| · info | Something to know, but nothing is broken. |
| ! warning | Works, but something will not, or may not, work as you expect. |
| ✗ error | Broken. Do what the line says. |

Chapter 15 lists every check and what it means.

### Set up the basics in this order

1. **A project folder.** ARIA finds your projects in the folders you name. Go to **Customize › Permissions**, find
   **Project folders**, click **Browse folder…** and choose the folder that holds your repositories. Then click **Rescan**.
   Each repository you can see now appears in the sidebar, under **Projects**.
2. **GitHub.** Go to **Customize › Integrations › GitHub**. It should say that ARIA can read your GitHub account. If not, sign in
   once in a terminal with `gh auth login`, then click **Try again**.
3. **A model.** Go to **Customize › Models & budget**. Choose the model ARIA uses for the chat, and the profile your background
   tasks use. The defaults are sensible; chapter 10 explains each choice.
4. **Copilot.** If ARIA says it couldn't connect to the Copilot runtime, click **Sign in to Copilot CLI**. A terminal opens that
   runs `copilot`: finish the sign-in there, then click **Reconnect** in ARIA.

Optional, when you want them: a task tracker ([chapter 5](05-tracker-and-time.md)), your email ([chapter 6](06-proactive.md)),
your phone ([chapter 12](12-phone-and-other-computers.md)).

## Your first task

This walkthrough takes about ten minutes. It starts a real background task in one of your projects.

1. Click **New session** in the sidebar, or press **Ctrl+N**. An empty page opens. Its title is **New session**.
2. Below the box, pick your project in the **Project** list. Leave the other options as they are for now.
3. In the large box, describe the work in your own words. Be specific about what should change and what must be checked. For
   example: "Add a dark mode toggle to the settings page. Run the tests before you finish."
4. Click **Start**, or press **Enter**. (Shift+Enter starts a new line.)
5. A card for the new task appears in the chat. While it works, you can carry on with anything else.
6. When the task asks a question, or wants to run a command that changes things, a card waits for you in the chat. Read it,
   then click the button you want. Chapter 3 explains each card.
7. When the task is done, its card says so. Click **Open** to see what it did: its messages, the commands it ran, and its
   **Diff**, which shows every change. ARIA has not published anything yet.
8. If you are happy, open the pull request from the card with its button. ARIA shows you exactly what it will push and open
   before it does, and only your click does it. Chapter 4 explains the steps.

> **Good to know.** A background task never pushes its own work. It commits on its own branch. Publishing is always your
> decision, and so are merges. Chapter 11 lists what ARIA never does, whatever you set.

## Where to go next

| If you want to... | Read |
| --- | --- |
| Learn the window, the chat and the commands | [2. The window](02-the-window.md) |
| Understand tasks, questions and approvals | [3. Background tasks](03-background-tasks.md) |
| Work with GitHub, pull requests and CI | [4. GitHub](04-github.md) |
| Connect a task tracker and prepare timesheets | [5. Task tracker and time](05-tracker-and-time.md) |
| Let ARIA sort your email and notifications | [6. Proactive](06-proactive.md) |
| Add tools and servers | [7. Integrations](07-integrations.md) |
| Use notes, routines, reminders and search | [8. Memory, routines and search](08-memory-automations-search-prompts.md) |
| Set up notifications and voice | [9. Notifications and voice](09-notifications-and-voice.md) |
| Choose models and control spending | [10. Models and budget](10-models-and-budget.md) |
| Understand the sandbox and the rules | [11. Safety and permissions](11-safety-and-permissions.md) |
| Use ARIA from a phone or another computer | [12. Phone and other computers](12-phone-and-other-computers.md) |
| Run ARIA on a Linux server | [13. Linux server](13-linux-server.md) |
| Find any setting quickly | [14. Settings reference](14-settings-reference.md) |
| Move your settings to another computer, back up, update, or fix a problem | [15. Data, updates and troubleshooting](15-data-updates-and-troubleshooting.md) |
