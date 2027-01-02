# 5. Task tracker and time

Many teams keep their work items in a **task tracker**, such as Jira or Azure DevOps. ARIA can connect to one. Then it can
show your tasks in **My work**, link a task's branch and pull request to its ticket, plan a ticket before you start it, and
prepare your **timesheet** from what you actually did. You can then submit the timesheet to the tracker with one click.

A task tracker is **optional**. ARIA works fully without one. This chapter shows how to connect one and how to use the
**Time** view.

## What a tracker connection needs

ARIA does not know any tracker by itself. A connection has two parts:

1. **An MCP server for your tracker.** An MCP server is a small program that gives ARIA access to a service. Your tracker's
   MCP server must already work with GitHub Copilot's command line. Your team's IT or the tracker's documentation usually
   explains how to install one. Add it in ARIA as described in [chapter 7](07-integrations.md), and sign in on its card.
2. **A configuration file** that tells ARIA how that server works: which tool lists your tasks, what a task's fields are called,
   and how a time entry is written. The file is a short JSON document. It holds no passwords, and it can be shared with
   colleagues who use the same tracker.

The full format is explained in [`docs/trackers.md`](../trackers.md). This chapter shows the steps you follow.

## Connect a tracker, step by step

1. **Get the configuration.** Either a colleague gives you the file, or ARIA drafts one from your server. To draft one, go
   to **Customize › Integrations**, find your tracker's server under **Servers in your Copilot CLI setup**, and click
   **Draft a config…**. ARIA reads a few of your tasks, proposes a configuration, and shows what it found. Nothing is saved
   until you click **Import**.
2. **Import it.** In **Customize › Integrations › Task tracker**, click **Import config…** and pick the file. To use a file
   someone published on the web, click **From link…** and paste the link. ARIA checks the file first, and shows you its name
   and a short fingerprint (a hash). Click **Import** to keep it. You can open the folder of configurations with **Open folder**.
3. **Use it.** On the card of your tracker's server, click **Use as task tracker**, choose the configuration, then click
   **Try it**. ARIA reads your tasks and shows what it made of the answers. It reads only; it changes nothing in your
   tracker. When the report looks right, click **Use**.
4. **Check the result.** Open **My work**. Your open tasks should be listed under the tracker's name.

In the chat you can do the same with commands: `/tracker` lists the configurations and the one in use, `/tracker <id>`
switches to one, and `/tracker none` turns the tracker off. **Stop using** on the server card takes it away again.

> **Good to know.** If the tracker's answers change shape, the **Try it** report says which field is missing. Send that
> report to whoever maintains the configuration. The **Task tracker** check in `/doctor` shows the same warning.

## What the tracker gives you

- **My work**: your open tracker tasks, refreshed about every 10 minutes. A card tells you when a task is assigned to you, changes
  status or priority, or gets a new comment.
- **Task links**: when a branch name, a commit, a pull request or a brief contains a task's number, ARIA links the work to that
  task. Cards and the Time view open the task on its page.
- **Plans**: press **Plan** on a tracker task, and ARIA reads the task and the project's code, then writes a plan you can start
  from. ARIA can also plan new tasks by itself, which is off until you turn it on in **Customize › Proactive › Task plans**.
- **Timesheets**: the Time view, described next.

## The Time view

Open **Time** in the sidebar. The view has four parts: a week strip at the top, the selected day's **draft** entries, the
**registered** entries (the ones already in your tracker), and the activities ARIA collected for the day.

![The Time view: a day's draft timesheet, ready to submit to the task tracker](../images/time.png)

*The Time view: a day's draft, ready to submit to the tracker.*

### The week strip

The strip shows the seven days of the week. **Prev** and **Next** move a week. **Today** goes back to today. Each day shows how
many minutes are registered and how many are still drafts. Weekends without entries say so.

### Prepare the draft

For the selected day, click **Prepare draft**. ARIA shows **Preparing timesheet draft…** while it works, and then the entries
it proposes. If the day already has a draft, the button says **Refresh draft**, which works the day out again from the
latest activity.

The draft is built from the day's activities:

- your **tasks** (the background tasks you worked on that day),
- your **commits** and the **pull requests** you opened or changed,
- your **Teams** activity, your **sent emails** and your **meetings**, if you connected Microsoft 365 (see
  [chapter 7](07-integrations.md)),
- and the **local Git history** of your projects. Click **Scan local git** to read it again.

ARIA maps each activity to a tracker task, using your **mapping rules** (see below). A block it is unsure about is marked
as uncertain, with the reason. Plain code then checks the draft: it rounds the times, looks for overlaps and duplicates, and
checks that each task is linked to a project and a customer in your tracker.

### Check and edit the draft

Each draft entry has a start time, an end time, the task, the project, the customer and a comment. Click an entry to edit it,
then click **Save**. To add one, click **Add row**. A gap in the day that no entry covers can be filled by clicking it.

Nothing is sent to your tracker until you say so. A draft is only a plan. Check it, correct it, and then submit.

### Submit to your tracker

Click **Submit to <tracker>**. It sends the draft rows you approved to your tracker, one time log at a time. Before the
first submit, the Time view shows the exact content that will be sent, so you can see it. Submitting only creates new time logs
for the entries you approved. It never touches time logs that are already registered.

If some entries cannot be sent, a card in the chat says so, with **Retry failed**. If your tracker and ARIA disagree about a
day, the card **Refresh & check** reads your tracker again and shows the difference.

### Registered entries

Below the draft, the view lists what is already in your tracker for that day. For an entry that ARIA registered, you can:

- **Edit** it, which sends an update to the tracker, and
- **Delete** it. ARIA asks you to tick a box with the time log's number before the entry is removed, so you cannot delete
  one by accident.

Time logs that were registered with a different tracker than the one now in use appear as history only. ARIA does not change
them.

### Mapping rules

A mapping rule tells ARIA where an activity belongs. Open **Mapping rules** at the bottom of the Time view. Each rule looks at
one thing about an activity:

- its **project** (the repository it was made in),
- its **branch** name,
- a **meeting's** title or organiser,
- a **Teams channel**,
- the **subject** of a sent email, or
- a **recipient** of an email.

It then compares the text with the pattern you wrote, in one of three ways: **Exact** (the same text), **Contains** (the text
appears inside it), or **Prefix** (the text starts with it). When it matches, the activity goes to the tracker task you chose.
A rule for something like a sent email can also set a fixed length, between 15 and 480 minutes.

Click **Save rule** to keep it. When you correct a mapping in a draft, ARIA offers to remember the correction as a rule, so the
next draft gets it right. The option **AI-assisted clustering** lets the model group related activities. It uses AI credits,
and you can leave it off.

## When the timesheet is prepared for you

You can have the draft prepared automatically each working day. This is a built-in routine, the **Daily timesheet draft**,
which runs at the **Daily draft time** you set (16:30 by default). Its result waits for you on the Time view, and you still
submit it yourself. A second routine, **Friday week time overview**, summarises the week on Friday afternoon. Both are in
[chapter 8](08-memory-automations-search-prompts.md).

## Settings for time

All of these are in **Customize › Models & budget › Timekeeper (daily timesheet)**:

| Setting | What it does | Default |
| --- | --- | --- |
| **Model** and **Reasoning effort** | The model that reads the day and proposes the draft | Set by you |
| **Expected hours / day** | Your usual working day, from 1 to 24 hours | 8 |
| **Rounding (minutes)** | Times are rounded to this step: 1, 5, 10, 15 or 30 minutes | 15 |
| **Workday start** and **Workday end** | Your usual working day, used when ARIA lays out the draft | 09:00 and 17:00 |
| **Daily draft time** | When the daily draft is prepared | 16:30 |
| **Other commit authors that count as yours** | Extra names or email addresses that belong to you, one per line, for example a work identity or a bot account you use | Empty |

Your own git name and email, your GitHub login and the branches of your tasks always count as yours. A line in the author box
has to match the commit author's name or email exactly, capitals aside.

In **Customize › Proactive**, you can also set when ARIA works at all: the hours, the workdays and the daily limit of AI credits.
[Chapter 6](06-proactive.md) explains those limits.
