# 8. Memory, routines, reminders, search and prompts

These features help ARIA remember what matters to you, do things at the right time, and find what you did before. They are
small on their own, but they make everything else work better.

## Memory: notes ARIA always knows

A **memory note** is a short fact that every relevant task and ARIA's own chat should know. Examples:

- "The billing project uses pnpm, not npm."
- "Our staging server is named after the city it runs in. Never deploy to production from a task."
- "Tests run with `npm test`. Snapshot tests need `npm run update:snapshots`."

You write notes in **Customize › Memory**, or you save them as you work:

- Click **Save as memory** on a message you wrote to a task, or on your answer to its question. The note is pre-filled with the
  text, and you can change it before you save.
- Ask ARIA in the chat: "remember that the billing project uses pnpm". ARIA saves the note. To remove one, say "forget that".

### Where a note goes

Each note has a place, chosen in its **For which tasks** box:

- **Every project**: the note goes into every task, and into ARIA's own chat.
- **One project**: the note goes only into the tasks of that project. ARIA's chat still sees it, marked with the project's name.

### What fits

A task's brief and ARIA's own instructions take at most **30 notes** and **3,000 characters**, newest first. If you have
more, the page says which notes do not fit: **doesn't fit in the briefs (too many notes): it's left out.** Keep your notes short,
and delete the ones you no longer need.

A note is not a secret store. Do not write passwords, tokens or personal data in it. Notes are read by the model, and they are
included in task briefs.

### The template check

Customize › Memory warns you when the brief template or ARIA's instructions do not include the notes (the placeholder
`{{memory}}` is missing). Use the link to **Customize › Prompts** to add it back. See the prompts section below.

## Routines: things ARIA does on a schedule

A **routine** runs at a set time, on a schedule written in **CRON** form. You do not need to know CRON. The page shows the
schedule in words and the next run time.

Open **Automations** in the sidebar. You see three kinds of routine that ARIA ships with, and any you add yourself:

| Routine | When it runs by default | What it does |
| --- | --- | --- |
| **Morning brief** | 09:00 on workdays | Writes a card in the chat with what is waiting for you: tasks, reviews, mail, reminders and the day ahead. |
| **Daily timesheet draft** | At the **Daily draft time** you set (16:30) | Prepares your timesheet draft for the Time view. You still submit it yourself. See [chapter 5](05-tracker-and-time.md). |
| **Friday week time overview** | 16:00 on Fridays | Summarises the week's time. |

The built-in routines can be turned off, but they cannot be deleted. The time of the daily timesheet follows the **Daily draft
time** you set in **Customize › Models & budget**.

### Your own routines

Click **Add a custom routine** and fill in:

- **Routine name**: a name you recognise.
- **CRON schedule**: when it runs. For example `0 9 * * 1-5` runs at 09:00 from Monday to Friday. The page shows what your schedule
  means in words.
- **Prompt sent to ARIA when scheduled**: what ARIA should do, written as you would write to ARIA in the chat. For example:
  "Summarise the open pull requests of the web project and list the ones with failing checks."

Each routine has buttons to **run it now** (the play icon), **edit** it (the pencil) and **delete** it (the bin). A switch turns it
on or off, and the line under it says **Next run** and **Last run**. A routine can be **OK**, **running** or **failed**.

Click the routine's result to see what it did. There are links to **Inspect the prompt and tools ARIA ran for this routine**, to
**open ARIA chat at this routine's card or message**, and, for a timesheet, to **open the Time view for this run**.

A routine runs only while ARIA is running, at its time. The built-in routines can be switched off, but not deleted.

## Reminders

A **reminder** is a message at a time you choose. Two ways to set one:

- **Add a reminder** on the **Automations** page. Give the text and the time.
- In the chat, say what you want: "remind me at 16:00 to send the report", or "remind me in 30 minutes to check the build".
  ARIA sets a reminder only when you ask for one in your own message.

When a reminder is due, a **reminder card** appears in the chat. You can **Snooze 15 min**, **Snooze 1 h**, or click **Done**. ARIA
keeps at most 100 reminders at a time.

## The morning brief

The **Morning brief** is a card, written each workday at 09:00 by default. It sums up what is waiting for you: tasks that need
an answer or an approval, what finished or failed since the last brief, pull requests and reviews, reminders, and mail that
ARIA sorted for you.

On the Morning brief's line on the Automations page, the checkbox **Also run on first open of the day** is on by default. When you
open ARIA on a workday after 05:00 for the first time that day, the brief is posted at once, if there is something new to report,
rather than waiting for 09:00. Untick the box to keep only the scheduled time.

Its summary can be written in prose by a small, cheap model. That is the **Utility model**, which you turn on in
**Customize › Models & budget**. Without it, ARIA writes the summary as a plain list at no cost in AI credits. See
[chapter 10](10-models-and-budget.md).

## Search

Press **Ctrl+K**, or click **Search** in the sidebar. Type a word. Search looks through:

- **Projects**: their names and details.
- **Tasks**: their titles, their briefs and their state.
- **Transcripts**: what each task said and did, and what you asked it. The older parts of a finished task may have been cleaned
  up. The setting **Keep everything for N days** in **Customize › Data** controls how long the full transcript stays
  ([chapter 14](14-settings-reference.md)).
- **Memory notes**: your notes, under the same project names.

Use the scope buttons to limit the results to **All**, **Transcripts**, **Tasks** or **Projects**. Click a result to open it.

## Prompts: the instructions ARIA follows

ARIA writes to the model with three kinds of text. You can read them, and change them, in **Customize › Prompts**.

| Prompt | What it is | When a change applies |
| --- | --- | --- |
| **ARIA's instructions** | The rules ARIA follows in the chat | From your next message. ARIA reopens the conversation with the new text. |
| **Brief template** | What every new task receives as its first message | To the next task you or ARIA start |
| **Profile instructions** | Extra instructions for a worker profile, added where `{{profileInstructions}}` appears in the brief | To the next task that uses the profile |

Choose a prompt from the list to read it. Each version is kept, so you can see the **diff** (what changed, line by line)
and **restore** an older version with its restore button. A prompt also shows the **placeholders** it needs. A placeholder is
written in double braces, such as `{{memory}}`, and ARIA fills it in for each task. A placeholder that is required must stay in
the text, and the page tells you if one is missing or misspelled.

> **Be careful.** Changing these prompts changes how ARIA behaves for everyone who uses this ARIA. Make one change at a time,
> try it on a small task, and keep the old version in mind so you can restore it.

## Good habits

- **Write notes for the next task, not for today.** A note that helps you once a month is worth keeping.
- **Use a routine for anything you do every week**, such as the Friday time overview, instead of remembering to ask.
- **Search before you ask.** The answer to "what did we decide about the cache?" is often already in a past transcript.
