# The ARIA manual

This manual explains how to use ARIA, from the first install to the last setting. It is written for people who have never used
ARIA before. You do not need to know anything about AI, Git or GitHub's command line to follow it, because every term is explained
where it first appears, and again in the [glossary](16-glossary.md).

It covers the whole program: the desktop app on Windows and Linux, ARIA on a Linux server, the phone and browser access, and every
page of **Customize**. It describes the **preview** line of ARIA (the 0.7 pre-releases). Features that exist only in **ARIA Preview**
are marked **Preview only**.

A PDF copy with the same content is [ARIA-manual.pdf](ARIA-manual.pdf). It has a contents page with page numbers, bookmarks, and a header and a page number on every page.

![The chat: a finished task's card with its change, and a second task waiting on a question](../images/chat.png)

*The chat, which is where most of your work with ARIA happens. The screenshots in this manual come from ARIA's demo, so all the
projects and names on them are made up.*

## How to read this manual

- **New to ARIA?** Read chapters [1](01-getting-started.md) and [2](02-the-window.md) in order. They take about 30 minutes, and
  they get you to your first task.
- **Looking for one thing?** Use the table below, or the [settings reference](14-settings-reference.md), which lists every setting with its
  default.
- **Something is wrong?** Go to [chapter 15](15-data-updates-and-troubleshooting.md), which covers the doctor's checks and the
  most common problems.

## The chapters

| Chapter | What you learn |
| --- | --- |
| [1. Getting started](01-getting-started.md) | What ARIA is, what you need, how to install it on Windows and Linux, the first start, and your first task |
| [2. The window](02-the-window.md) | The columns of the window, the chat and its cards, the views, the keyboard shortcuts, the chat commands and the tray |
| [3. Background tasks](03-background-tasks.md) | How a task works: starting one, its modes, its states, questions, approvals, plans, budgets, reviewing, discarding |
| [4. GitHub](04-github.md) | Connecting GitHub, several accounts, My work, watches, publishing a pull request, fixing a failing check |
| [5. Task tracker and time](05-tracker-and-time.md) | Connecting a task tracker, the Time view, timesheet drafts, mapping rules, submitting time |
| [6. Proactive](06-proactive.md) | What ARIA sorts, plans and drafts by itself: the limits, email rules, GitHub inbox rules, and how to preview them |
| [7. Integrations](07-integrations.md) | MCP servers, tool rules, Microsoft 365 (Work IQ), plugins, marketplaces, agents and skills |
| [8. Memory, routines and search](08-memory-automations-search-prompts.md) | Memory notes, routines and the morning brief, reminders, search, and the prompts ARIA follows |
| [9. Notifications and voice](09-notifications-and-voice.md) | Focus mode, the away summary, toasts, phone notifications, the Telegram relay, spoken announcements and dictation |
| [10. Models and budget](10-models-and-budget.md) | Models, AI credits, the chat's model, profiles, daily budgets, the utility model and ARIA's own runtime |
| [11. Safety and permissions](11-safety-and-permissions.md) | Project folders, the sandbox, the command rules, the hard rules, approvals and secrets |
| [12. Phone and other computers](12-phone-and-other-computers.md) | Using ARIA from a phone or another PC, managing devices, ARIA on other computers, VS Code over SSH, and VPN access |
| [13. Linux server](13-linux-server.md) | Running ARIA as a service on a server: the install, the first start, every command, updates and rollback |
| [14. Settings reference](14-settings-reference.md) | Every setting, page by page, with its default and where to find it |
| [15. Data, updates and troubleshooting](15-data-updates-and-troubleshooting.md) | Where ARIA keeps its data, backups, moving your settings to another computer, updates and going back, the doctor's checks, common problems |
| [16. Glossary](16-glossary.md) | Every term the manual uses, in plain language |
| [17. For developers](17-for-developers.md) | Building ARIA from source, the demo without a subscription, development switches and the tests |

## Five steps to your first task

1. **Install ARIA** for your system. [Chapter 1](01-getting-started.md) shows how.
2. **Add a project folder** under **Customize › Permissions**, and click **Rescan**.
3. **Sign in to GitHub** with `gh auth login` in a terminal, then look at **Customize › Integrations › GitHub**.
4. **Press Ctrl+N** and describe a small change in your project. Click **Start**.
5. **Answer the cards** in the chat as they come. When the task is done, read its Diff before you open a pull request.

## What is new in the preview

The preview line adds these features to ARIA 0.6.0. Each one has its own chapter.

- **ARIA on Linux.** A full desktop app for Ubuntu, Debian and Fedora, on x64 and arm64: a `.deb`, an `.rpm` and an AppImage, with
  the sandbox, the keyring and the tray handled for Linux. See [chapter 1](01-getting-started.md) and
  [chapter 11](11-safety-and-permissions.md).
- **ARIA as a service on a Linux server.** It runs without a screen, with the `aria` command for status, devices, sign-in, logs and
  updates. Updates go back to the previous version by themselves when the new one does not start. See
  [chapter 13](13-linux-server.md).
- **ARIA on other computers, in the app.** The app can open an ARIA on your server or on another PC, next to your own, with a strip of
  all your ARIAs. See [chapter 12](12-phone-and-other-computers.md).
- **VS Code over SSH.** Open a task's folder on a server in VS Code on your laptop. See
  [chapter 12](12-phone-and-other-computers.md).
- **Start a task from a branch or a pull request.** The **Base branch** box on the New session page lists branches, and accepts a
  link or `pr:` and a number. See [chapter 3](03-background-tasks.md) and [chapter 4](04-github.md).
- **Your settings on another computer (new in 0.8.0).** Export your settings to a file, and import them in ARIA on another computer.
  You see what changes before it does, and you can undo it. See
  [chapter 15](15-data-updates-and-troubleshooting.md#moving-your-settings-to-another-computer).
- **ARIA's own runtime (Preview only).** Some kinds of work can run on Anthropic's or OpenAI's models, or on local models from Ollama,
  instead of GitHub Copilot's. See [chapter 10](10-models-and-budget.md).

## Who wrote this

This manual was written from ARIA's own code and settings, so it describes what the program does. If you find a place where it does
not match what you see, the program is the reference, and the manual should be corrected. Corrections are welcome.

ARIA is unofficial and not affiliated with GitHub or Microsoft. The project's [README](../../README.md) gives the overview for developers,
and [SECURITY.md](../../SECURITY.md) explains how to report a security problem.
