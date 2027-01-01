# 2. The window

This chapter walks through what you see when ARIA is open: the columns on the screen, the chat and its cards, the main
views, the keyboard shortcuts, the chat commands and the tray icon.

![The chat: a finished task's card with its change, and a second task waiting on a question](../images/chat.png)

*The chat. A finished task's card, with its change, and a second task waiting for an answer. The screenshots in this manual
come from ARIA's demo, so every project and name on them is made up.*

## The layout

The window has up to three parts, from left to right:

1. **The strip** (a narrow column on the far left). It shows one button for each ARIA you use. If you use only the ARIA on this
   computer, it may not appear at all. See [chapter 12](12-phone-and-other-computers.md) for ARIAs on other computers.
2. **The sidebar.** Your shortcuts to the views, your chats, your projects and the things ARIA watches for you.
3. **The main area.** The chat, or the view you opened: a task's session, My work, Time, Automations, Search, Customize, or the
   page for a new session.

You can hide the sidebar with **Ctrl+B**. It then turns into a small strip at the top of the chat, so you keep the shortcuts
and the count of what needs you.

## The sidebar

From the top:

| Item | What it is for |
| --- | --- |
| **New session** (Ctrl+N) | Opens an empty page where you describe a task. A dot appears here when you have an unfinished draft. |
| **My work** | Pull requests and issues that need you, your tracker's tasks, your inbox, and everything ARIA watches. See [chapter 4](04-github.md). |
| **Automations** | Routines, such as the morning brief, and your reminders. See [chapter 8](08-memory-automations-search-prompts.md). |
| **Time** | The week's timesheet, with drafts you check and submit. See [chapter 5](05-tracker-and-time.md). |
| **Customize** | Every setting ARIA has, on ten pages. See [chapter 14](14-settings-reference.md). |
| **Search** (Ctrl+K) | Searches your tasks, their transcripts, your projects and your memory notes. |
| **Chats** | Conversations that have nothing to do with a project, with **New chat**. |
| **Projects** | Your repositories, each with its sessions. See below. |
| **Watches** | The GitHub pull requests, checks and inboxes ARIA is watching, with a link to each one. |

### Projects

Each project is a repository, or a folder, that ARIA found in your **project folders**. Click a project to open or close it.
Under it you see its sessions. Next to the project's name, small marks say what is going on:

| Mark | Meaning |
| --- | --- |
| A red dot | Something in this project needs you. |
| A spinning circle | A task in this project is running. |
| A red cross | The checks of this project's pull request are failing. |
| A shield with a line | The sandbox is off for this project. See [chapter 11](11-safety-and-permissions.md). |

Each project has a **+** button, which opens a new session in that project, and a **⋯** menu. The menu holds the GitHub account
this project uses (if you have more than one), **Rescan project folder** and **Remove project folder**. The **Add project**
button at the top of the list offers these choices:

- **Local folder or repository…**: adds a folder that is already on your computer.
- **Repository URL…**: clones a repository from its web address into your project folder.
- **New repository…**: creates a new, empty repository.
- **Configure project folders…**: opens the list of folders ARIA searches, in **Customize › Permissions**.
- **Rescan project folder**: looks again for repositories in your folders.

## The chat

The chat is one conversation with ARIA. You can ask it anything about your work, ask it to start tasks, to remind you of
something, to remember a fact, or to look something up in your tracker or on GitHub.

### Writing in the chat

| To do this | Press or type |
| --- | --- |
| Send your message | **Enter** |
| Start a new line without sending | **Shift+Enter** |
| Message a running task | Type **@** and the task's name, then your message |
| Say which project you mean | Type **#** and pick the project. See [chapter 3](03-background-tasks.md). |
| Say which profile a task starts with | Type **!** and pick the profile. See [chapter 3](03-background-tasks.md#say-which-profile-you-want). |
| See all the chat commands | Type **/** |
| Close the list of @, #, ! or / suggestions | **Esc** |
| Attach a file or an image | Paste it with **Ctrl+V**, drop it on the window, or click the paperclip |
| Dictate instead of typing | Hold the **microphone** button, or hold **Ctrl+Shift+Space** (see [chapter 9](09-notifications-and-voice.md)) |
| Open the quick prompt bar | **Ctrl+Space** |

On a phone, Enter starts a new line, since a phone keyboard has no Shift+Enter. You send with the send button.

### Cards

Most of what ARIA does appears as a **card** in the chat. A card says what happened and what you can do about it. You answer
cards where they are. You do not have to open anything else, although every card has a link to the full detail.

| Card | When it appears | What you do |
| --- | --- | --- |
| **Task card** | A task started, is running, or is done | **Open** to see its session. **Stop** to cancel it. When it's done: **Continue**, **Rerun with…**, **Discard**. Click the project in front of its title to find it in the sidebar, or to move the task when ARIA picked the wrong project. |
| **Question card** | A task needs an answer to go on | Choose one of the offered answers, or type your own and send it. |
| **Approval card** | A task wants to run a command or use a resource that needs your OK | **Approve once**, **Approve for this task**, **Always allow…**, or **Reject…**. See [chapter 11](11-safety-and-permissions.md). |
| **Plan card** | A task planned its work and waits for your approval | **Approve**, **Approve, step by step**, **Revise…**, or **Stop**. |
| **Budget card** | A task paused at its limit of AI credits | **Continue** with more credits, or **Stop**. |
| **Pull request card** | ARIA is ready to publish a task's work | Read exactly what will be pushed, then click **Push to … then open it**. See [chapter 4](04-github.md). |
| **CI card** | A check of a pull request failed | **Fix it**, **Open task**, **Stop watching** or **Dismiss**. |
| **Watch cards** | A pull request's checks finished, a new review came in, or it was merged | Open it, or dismiss the card. |
| **Email and inbox cards** | ARIA sorted an email or a batch of GitHub notifications for you | For an email: **Ask ARIA** (draft a reply), **Not for me**, **Dismiss**. For a batch of GitHub notifications: tick the ones to clear and click **Mark N as read**, or **Change the rules**. |
| **Reminder card** | A reminder is due | **Snooze 15 min**, **Snooze 1 h**, or **Done**. |
| **Morning brief card** | Once a day, on workdays | Read the summary of what is waiting for you. |
| **"While you were away" card** | You came back after being away for a while | Read what finished, failed or needs you. See [chapter 9](09-notifications-and-voice.md). |

Some cards wait for an answer and stay until you give one. Others, such as a watch card or a CI card, have a **Dismiss** button
that clears them from the chat. Dismissing a card never changes your project or your GitHub repository.

### Inspect ARIA

The **Inspect ARIA** button in the sidebar opens a view of what ARIA was sent with each message, and what it did in reply: each
turn, and the tools it used. Use it when ARIA did something you did not expect, or when you want to see how it reached an answer.

## The main views

### Session view

Click **Open** on any task card to see the task's session. It has three tabs:

- **Transcript**: the conversation with the task, the commands it ran and the answers you gave.
- **Plan**: its plan, when it has one.
- **Diff**: every change the task made in its own copy, file by file. Tasks in a project that is not a repository have no Diff.

At the bottom is a box to write to the task. While the task is working the button says **Queue**, which sends your message
when the task reaches its next step. When it has finished, the button says **Continue**. The task then goes on in its own
copy. Chapter 3 explains all of this.

**Open in VS Code** opens the task's folder in Visual Studio Code. On a server it opens over SSH on your laptop; see
[chapter 12](12-phone-and-other-computers.md).

### New session page

This is the page where you start a task. It is explained in [chapter 3](03-background-tasks.md). It keeps what you typed
when you leave it, so you can open another page and come back.

### My work, Automations, Time, Search

These are explained in [chapter 4](04-github.md), [chapter 8](08-memory-automations-search-prompts.md) and
[chapter 5](05-tracker-and-time.md).

### Customize

**Customize** holds every setting. It has ten pages, shown in a column on the left of the page: **General**, **Models & budget**,
**Permissions**, **Notifications**, **Proactive**, **Integrations**, **Plugins & skills**, **Prompts**, **Memory** and **Data**.
A search box at the top finds a setting by any word in its name (Ctrl+F while the page is open). The complete list is in
[chapter 14](14-settings-reference.md).

## Keyboard shortcuts

| Shortcut | What it does |
| --- | --- |
| **Ctrl+N** | New session |
| **Ctrl+K** | Search |
| **Ctrl+B** | Hide or show the sidebar |
| **Ctrl+F** | Search settings (while Customize is open) |
| **Ctrl+Tab** | Go to the next ARIA in the strip |
| **Ctrl+Space** | Open the quick prompt bar, while ARIA is in front |
| **Ctrl+Alt+Space** | Open the quick prompt bar from any program. This is on by default, and you can turn it off in **Customize › General**. |
| **Ctrl+Shift+Space** | Push-to-talk. Hold it, or click the microphone button. |
| **Enter** / **Shift+Enter** | Send / new line (in the chat and in forms) |
| **Esc** | Close the @, #, ! or / suggestions, a menu, or the view you opened (a task's session, My work, Time and so on). Nothing you are typing is thrown away. |

## Chat commands

A command is a word that starts with a slash, typed in the chat or in the quick prompt bar. Commands run on your computer
without asking a model, so they cost no AI credits.

| Command | What it does |
| --- | --- |
| `/status` | Shows ARIA's state: active tasks, what is waiting for you, watches and reminders. |
| `/tasks [running \| waiting \| done \| failed \| project]` | Lists background tasks, their state, branch and credit use. You can filter them. |
| `/watch [list \| stop W-n \| target]` | Lists your GitHub watches, stops one, or asks ARIA to watch something new. |
| `/focus [on \| off]` | Turns Focus mode on or off. See [chapter 9](09-notifications-and-voice.md). |
| `/pause-all` | Stops all running and waiting background tasks. |
| `/budget [+credits] [B-n \| @task]` | Shows your budgets, adds credits to a paused task, or sets a daily cap with `/budget daily <credits \| off>`. |
| `/agents [filter \| @task <agent \| default>]` | Lists the installed agents, or changes the agent of one task. |
| `/skills [filter]` | Lists the installed skills. |
| `/doctor` | Runs the checks that tell you what is missing. See [chapter 15](15-data-updates-and-troubleshooting.md). |
| `/tracker [none \| default \| config id \| new server]` | Shows your task tracker configurations, switches between them, or drafts one. See [chapter 5](05-tracker-and-time.md). |
| `/setup` | Opens the Getting Started checklist. |
| `/tour` | Starts a one-minute guided tour of the window. |
| `/whats-new` | Shows the new features and fixes of this version. |

These forms work in the chat too:

- **@task** (for example `@add-dark-mode`) sends your message to a running task, so you can steer it.
- **#project** (for example `#billing`) says which project your message is about. A task for that message starts in that
  project and in no other.
- **!profile** (for example `!deep`) says which [profile](10-models-and-budget.md#background-tasks-profiles) a task for your
  message starts with.
- **B-n**, **W-n**, **Q-n** and **P-n** are short numbers ARIA gives to a budget, a watch, a question and a permission. You can
  use them in a command, or in a Telegram message ([chapter 9](09-notifications-and-voice.md)).

## The quick prompt bar

The quick prompt bar is a small box for one-off requests. Open it with **Ctrl+Space** inside ARIA, or with **Ctrl+Alt+Space**
from any program. You can also open it from the tray menu.

Type a question, a message to a task (`@`), or a command (`/`). `#` and `!` work there too. Press **Enter**. The bar sends it and closes. What you asked
appears in the chat, where ARIA's answer follows. You can also dictate into it with the microphone button.

## The tray icon

ARIA keeps running when you close its window. It stays in the tray (the icons next to the clock) until you choose
**Quit ARIA**. Its menu has:

- **Open ARIA**, or one **Open <name>** item for each ARIA you use. A number in brackets is how many things need you.
- **Quick prompt (Ctrl+Alt+Space)**.
- **Focus mode**, a checkbox for the ARIA on this computer.
- **Start at login**, a checkbox.
- **Quit ARIA**. This really stops ARIA. Closing the window does not.

When an update is ready, its item appears at the top of this menu. On Linux, a desktop without a tray cannot keep ARIA in its
corner. There, ARIA asks once what to do when you close the window: keep running, or quit. You can change that answer in
**Customize › General**.
