# 16. Glossary

The words ARIA uses, and what they mean in plain language. Words are listed in alphabetical order.

**AI credits.** ARIA's unit of spending on AI models. Every model call costs credits, based on how much text it reads and writes,
and the model's price. See [chapter 10](10-models-and-budget.md).

**Agent.** A specialised helper, with its own instructions, that a background task can use. Agents come from plugins and from
folders you name. See [chapter 7](07-integrations.md).

**Approval card.** A card in the chat that asks you to allow something a task wants to do, such as a command that needs your permission.
You answer with **Approve once**, **Approve for this task**, **Always allow…** or **Reject…**.

**Autopilot.** A task mode in which the task works until it is done, and asks you only what its rules require.

**Background task.** A piece of work ARIA does for you while you carry on. It runs in its own worktree, on its own branch, and asks you
when it needs a decision. See [chapter 3](03-background-tasks.md).

**Branch.** A line of work in Git. Each background task has its own branch, named `aria/…`, so its changes do not mix with yours.

**Budget.** A limit on AI credits. A profile's budget pauses a task at a number of credits. The daily budget warns you about the day's
total. See [chapter 10](10-models-and-budget.md).

**Card.** An item in the chat that tells you what happened and what you can do about it: a task, a question, an approval, a plan, a pull
request, a check, a reminder, and so on.

**CI (continuous integration).** Automatic checks that run on a pull request, such as tests and builds. ARIA watches them, and can propose
a fix when one fails.

**Chat.** The conversation with ARIA. It is the main screen of the window. Its background work appears there as cards.

**Command rule.** A decision about a command that a task may run: **Runs on its own**, **Asks you**, or **Never**. See
[chapter 11](11-safety-and-permissions.md).

**Conductor.** The name used in some places for ARIA's own chat, which understands you and answers. In the manual we call it "ARIA's chat".

**Copilot CLI.** GitHub Copilot's command-line program. ARIA uses it to reach Copilot's models. You sign in to it once.

**CRON.** A short way of writing a schedule, such as `0 9 * * 1-5` for 09:00 from Monday to Friday. Used by routines. See
[chapter 8](08-memory-automations-search-prompts.md).

**Diff.** The list of every change a task made in its own copy, file by file. Shown on the **Diff** tab of a task's session.

**Discard.** Removes a task from ARIA: its worktree, its local branch (unless another task shares it), its session and its transcript.
It does not change anything on GitHub.

**Doctor.** ARIA's built-in check of everything a task needs. Run it with `/doctor` in the chat. See [chapter 15](15-data-updates-and-troubleshooting.md).

**Focus mode.** A setting that holds back progress news, so that only what blocks you interrupts you.

**Hard rule.** A rule for email or GitHub notifications, with conditions and an outcome, that ARIA applies in order, without AI. The first
rule that matches wins. See [chapter 6](06-proactive.md).

**Inbox.** Your GitHub notifications, as ARIA reads them. It can sort the unimportant ones onto a single card.

**Interrupted.** The state of a task that was running when ARIA closed, or when the Copilot runtime stopped. It can be resumed.

**Keychain.** The secure store of your computer's operating system, where ARIA keeps tokens, keys and passwords. On Linux, the desktop's
keyring.

**Mapping rule.** A rule that tells ARIA which tracker task an activity belongs to, for the timesheet. See [chapter 5](05-tracker-and-time.md).

**MCP (Model Context Protocol) server.** A program or web address that gives ARIA a set of tools, such as "list my tasks". Your tracker,
Microsoft 365 and many other services are reached through MCP servers. See [chapter 7](07-integrations.md).

**Memory note.** A short fact that ARIA includes in the briefs of tasks, or in its own instructions. See [chapter 8](08-memory-automations-search-prompts.md).

**Mission Control.** GitHub's service for running and following cloud sessions. A task can run there, and keep running when your PC sleeps.

**Model.** The AI that reads your words and writes the answer or the code. Models differ in power, price and reasoning effort.

**Passphrase.** A long password you make up to lock the keys in a settings file. ARIA does not keep it.

**Plan.** A written outline of how a task will be done, approved by you before the task starts. See [chapter 3](03-background-tasks.md).

**Plan first.** The task mode in which the task writes a plan and waits for your approval before it starts.

**Profile.** A named recipe for a background task: its model, effort, mode, budget and extra instructions. See [chapter 10](10-models-and-budget.md).

**Project.** A repository, or a folder, that ARIA works in. ARIA finds projects in the project folders you name.

**Project folder.** A folder on your computer that ARIA searches for repositories.

**Proactive.** The work ARIA does by itself, within limits: sorting notifications and email, writing plans and drafting replies. It never
sends or changes anything without your click. See [chapter 6](06-proactive.md).

**Pull request (PR).** A proposal on GitHub to merge a branch into another. ARIA publishes a task's work as a pull request after your click.

**Quick prompt bar.** A small box for a one-off request, opened with **Ctrl+Space** in the window, or **Ctrl+Alt+Space** from any program.

**Reasoning effort.** How long a model thinks before it answers: none, low, medium, high or extra high.

**Routine.** A task that ARIA runs on a schedule, such as the morning brief. See [chapter 8](08-memory-automations-search-prompts.md).

**Sandbox.** A protected area for a background task. Inside it, the task changes only its own copy, and reaches only the internet
addresses you allow. See [chapter 11](11-safety-and-permissions.md).

**Session.** The detailed view of one task: its transcript, its plan, and its Diff. You open it with **Open** on the task's card.

**Settings file.** A file with your ARIA settings, made with **Export…** and read with **Import…** on another computer. See
[chapter 15](15-data-updates-and-troubleshooting.md#moving-your-settings-to-another-computer).

**Skill.** A folder with a file called `SKILL.md`, which holds instructions and examples that a task loads when it needs them.

**Strip.** The narrow column on the far left of the window, with one button for each ARIA you use.

**Task tracker.** The service where your work items live, such as Jira or Azure DevOps. ARIA can connect to one through an MCP server and a
configuration file. See [chapter 5](05-tracker-and-time.md).

**Timesheet, or draft.** The time entries ARIA prepares for a day, before you submit them to your tracker. See [chapter 5](05-tracker-and-time.md).

**Toast.** A small pop-up message that appears when you are away from ARIA.

**Token.** A secret text that proves who you are to a service, such as a GitHub or a tracker token. Tokens are kept in the keychain.

**Tool.** One action that an MCP server offers, such as "create a task" or "read a file". Tool rules decide when ARIA may use it.

**Transcript.** The record of what a task said and did, kept for the session view and for search. Old details are cleaned up after the number of days you choose.

**Utility model.** A small, cheap model for short jobs, such as the summary on the morning brief. Off by default.

**Watch.** Something ARIA keeps an eye on for you: a pull request and its checks, or your inbox. See [chapter 4](04-github.md).

**Work IQ.** Microsoft's server for Microsoft 365 (mail, calendar and Teams). ARIA reads it to sort email and to prepare timesheets. See [chapter 7](07-integrations.md).

**Worktree.** A separate working copy of a project, made by Git for one task, so that the task can change files without touching your own checkout.
