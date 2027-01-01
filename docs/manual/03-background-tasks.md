# 3. Background tasks

A **background task** is ARIA's way of doing a piece of work for you while you carry on. You describe the work once. The task
then runs on its own, asks you when it needs a decision, and tells you in the chat when it is done. This chapter covers the
whole life of a task: starting it, what the states mean, answering its questions and approvals, planning, budgets, finishing,
and the rarer cases such as a task that was interrupted.

## What happens when a task runs

Every task gets its own working copy of your project, called a **worktree**, and its own branch. For example, a task called
"Add dark mode" works on a branch called `aria/add-dark-mode`. Your own checkout, with your own branch and your uncommitted
changes, is not touched.

Where the PC can, the task runs in the **sandbox**. The sandbox means the task can only change files in its own copy, and its
network reaches only the places you allow, such as package registries. [Chapter 11](11-safety-and-permissions.md) explains
the sandbox in detail.

A task works like this:

1. It reads your brief and the project's own instructions.
2. It works: it reads code, edits files, runs commands and tests, and commits its work on its own branch.
3. Whenever it needs you, it stops and waits. It shows a card in the chat: a question, a command that needs approval, a plan
   to approve, or a budget pause.
4. When it is finished, it says so, with a card. The task then waits for your review.

A task **never pushes** its work to GitHub on its own, and it never merges anything. Publishing its work is always your click
(see [chapter 4](04-github.md)).

![A task's session: its brief, the question and the answer, and the commands it ran](../images/session.png)

*A task's session: its brief, the question and your answer, and the commands it ran.*

## Start a task

You can start a task in several ways:

- Click **New session** in the sidebar, or press **Ctrl+N**. This opens the page described below.
- Click the **+** next to a project in the sidebar. The page opens with that project already chosen.
- Ask ARIA in the chat, for example "start a task that fixes the failing test in the billing project". If you have chosen
  **Ask me** for who picks a task's profile (in **Customize › Models & budget**), ARIA proposes the task on a card, and it
  starts only when you press **Start** there. See below for how to say which project you mean.
- Click **Rerun with…** on a finished or failed task, to run the same brief again with another profile or prompt.

### Say which project you mean

While you type a message to ARIA, the projects in it are marked:

| You see | It means |
| --- | --- |
| A **dotted underline** under a project's name | ARIA recognises this project. It is a hint: ARIA still decides. |
| A **filled label**, for example `#billing` | You chose this project. A task for this message starts there, and in no other project. |
| Nothing | ARIA found no project in your words. It may still work it out, or ask you. |

Type **#** anywhere in the message to pick a project from a list, or click **Use #billing** below the text field to turn a
recognised name into a label. The line there also says in words which project it will be. A few things to know:

- Use more than one label for the same change in several projects: "update the footer in `#shop` and `#blog`".
- A label counts for that one message.
- A space in a project's name becomes a dash: `#Garden-Castle-Defense`. If two projects have the same name, the list shows the
  owner or the folder as well, for example `#acme/billing`.
- A project named after an everyday word, such as *docs* or *test*, is only recognised without **#** when you write "the docs
  project" or "the docs repo".
- `#123` stays an issue or task number.

### Say which profile you want

A task runs with a [profile](10-models-and-budget.md#background-tasks-profiles). Type **!** anywhere in your message to ARIA to
pick one from a list, for example `!deep`. It gets the same filled label as a project: you chose it, for that one message, and
ARIA can't change it.

Once your message names a project, or has a `!` label, the line below the text field also says which profile a task for it
starts with:

| The line shows | It means |
| --- | --- |
| The profile you asked for, for example **Deep** | You asked for it, with `!deep` or in your words. |
| **Default**, then buttons such as `!quick` and `!deep` | Nothing in your message asks for another profile. Click a button to use one. |
| **Sounds like Deep:** and the button `!deep` | A word sounds like that profile. Nothing changes unless you click. |
| **ARIA picks** it, or **proposes** it | You let ARIA choose the profile. A button still makes your own choice. |

When you pick the profiles yourself (**Me**, the default, in [chapter 10](10-models-and-budget.md#who-picks-the-profile)), you
can also say it in words: "use Deep", "with the Deep profile", "(deep)" or ", deep" at the end, or just "Deep" when ARIA asks
which one. A word somewhere in a sentence doesn't switch: "the deep copy loses the dates" and "make it fast" stay on the
default profile. A few things to know:

- A space in a profile's name becomes a dash: `!ci-fix`.
- Only the name of a profile you have becomes a label, so "Done!" and "!important" stay text, and so does code such as
  `if !quick`.
- A `!` on its own picks nothing, so **Enter** still sends a message such as "Merci !".
- Two labels in one message allow both: "`!quick` for the footer in `#shop`, `!deep` for the search in `#blog`".

### See where it started, and move it

When ARIA starts a task for your message, a line under the message says so: "New session in billing · Fix the invoice test". Click
it to open the session. The task's card shows the project as a label in front of its title.

Click that label to see two more things:

- **Show in the list** opens the project in the sidebar (on a phone, under **Tasks**).
- **Wrong project?** Choose the right one and click **Start in …**. The same brief starts there from the project's default branch,
  and the session in the wrong project stops. What it did there stays until you discard it, so nothing is lost.

You can move a task that ARIA started. You can't move one you started yourself, one that fixes a check or a review, or one that
already has a pull request.

### The New session page

The page asks for a brief and has a few settings. Everything you enter stays on the page if you leave it, so you can come
back to it later.

**The brief** is the large box at the top. Describe the result you want, and anything the task must check. Good briefs say
what should change, where, and how to know it is finished. For example:

> Add a dark mode toggle to the settings page. Store the choice in the user's settings. Run the tests and fix anything that
> fails before you finish. Do not change the public API.

Press **Enter** to start (Shift+Enter starts a new line). Use **Attach files…** to add files or images. You can also paste
them with Ctrl+V or drop them on the page.

**The settings under the brief** are shown as small boxes:

| Setting | What it does | Default |
| --- | --- | --- |
| **Project** | The repository or folder the task works in. **Chats** starts a conversation with no project. | The project you opened the page from |
| **Base branch** | The branch the task starts from. Pick one from the list. You can also type a branch name, a link to a branch on GitHub, or `pr:<number>` for a pull request. | The project's default branch |
| **Where to run** | **Local worktree (on this PC)**, or **GitHub Cloud (Mission Control)**, which keeps running when your PC sleeps. Cloud needs a GitHub remote. | Local |
| **Profile** | Which model, effort, mode and budget the task uses. See [chapter 10](10-models-and-budget.md). | The default profile |
| **Model** | Use another model for this task only. **Use the profile's** goes back. | The profile's model |
| **Reasoning effort** | How hard the model thinks. Only shown for models that have it. | The profile's effort |
| **Mode** | How the task works with you (see below). | From the profile, Autopilot |

Under **More options** you find the rest: **Agent** (a specialised helper from your plugins, see [chapter 7](07-integrations.md)),
**Title** (filled in from the first line of the brief if you leave it empty), **Task tracker task** (links the task to a
ticket, when you use a tracker), **Extra context** (background, constraints or logs), **Add a file by its path**, and, for a
local task, **Share session to GitHub web & mobile**, which lets you follow the task from GitHub.

### Modes

The mode decides how much the task asks you.

| Mode | How it works | Good for |
| --- | --- | --- |
| **Autopilot: works until it's done** | It works through the whole brief and only stops for what its rules require. | Well-understood work with a clear brief. |
| **Interactive: stops after each reply** | It stops after each step so you can read and steer. | Work you want to supervise closely. |
| **Plan first: you approve its plan before it starts** | It writes a plan, and waits for your approval before it touches anything. | Bigger changes, or work in unfamiliar code. |

The mode is part of the profile, and you can change it for one task on the page.

## The states of a task

A task's card and its session always show one of these states:

| State | What it means | What you do |
| --- | --- | --- |
| **Queued** | It waits its turn. | Nothing. |
| **Starting** | It is setting up its copy and its session. | Nothing. |
| **Running** | It is working. | Nothing, or send a message. |
| **Waiting for your answer** | It has a question. | Answer the question card. |
| **Waiting for your approval** | It wants to run something that needs a yes. | Answer the approval card. |
| **Waiting for your plan approval** | It has a plan. | Approve it, or revise it. |
| **Paused at its budget** | It reached the credit limit of its profile. | Add credits and continue, or stop. |
| **Done (needs review)** | It finished. | Review its work, then continue, publish or discard it. |
| **Failed** | It stopped with an error. | Read the transcript, then rerun or discard. |
| **Cancelled** | You stopped it. | Continue it from its session, or discard it. |
| **Interrupted** | ARIA was closed, or the Copilot runtime stopped, while it ran. | Resume it, or stop it. |

The chat shows a card for each change that needs you. The sidebar marks a project that has something to look at, with a red
dot when you are needed and a spinning circle while work runs.

## Answering a question

A question card shows the question, with the choices the task offers, and a box for your own answer. Click a choice, or
type your answer and send it. The task then goes on from where it stopped.

If the answer is something you want the task to remember next time, use **Save as memory** on your reply in the session
(see [chapter 8](08-memory-automations-search-prompts.md)).

## Approving a command

Some things a task does need your permission: installing a package, publishing a branch, or running a command that changes
things outside its copy. For these, an **approval card** shows exactly what it wants to do, and why. You can choose:

| Button | What it does |
| --- | --- |
| **Approve once** | Allows this one time. |
| **Approve for this task** | Allows it again for the rest of this task. It ends when the task ends. |
| **Always allow…** | Allows matching commands in the future, by saving a rule. You choose the command pattern, and whether it must match exactly, before it is saved. |
| **Always allow this…** | Saves a permission for a specific folder or host, for sandboxed tasks. You confirm first. |
| **Reject…** | Refuses. You can add a note to say why. The task carries on without it. |

The rules behind these choices are explained in [chapter 11](11-safety-and-permissions.md). If several of you can answer
the same card, for example from a phone and from the PC, the first answer counts. The second person sees who answered first.

## Plans

A task in **Plan first** mode, or one you asked to plan, shows a **plan card** before it starts. Read the plan, then choose:

- **Approve**: the task carries out the plan in Autopilot.
- **Approve, step by step**: the task carries out the plan in Interactive mode.
- **Revise…**: write what to change, and send it. The task writes a new plan.
- **Stop**: the task stops. You can continue it later from its session.

Plans can also be made for tasks in your tracker, before you start them. This is explained in [chapter 5](05-tracker-and-time.md)
and [chapter 6](06-proactive.md).

## Budgets: pausing a task at its credit limit

Every profile can have a **budget**, which is a number of AI credits. When a task reaches it, the task pauses and a **budget
card** appears. Click **Continue** and add the credits you want to allow, or click **Stop**. You can also use the command `/budget +20 @<task>`
in the chat to add credits to a paused task.

ARIA also has a **daily budget**, which warns you as you approach it. It does not pause tasks by itself. The limits are set in
[chapter 10](10-models-and-budget.md).

## When a task is finished

A finished task shows a card with four buttons:

- **Open** shows its session: the transcript, its plan and its **Diff**. Read the Diff before you accept the work. It lists
  every file changed and how.
- **Continue** lets you ask for more. Write what to add in the box. The task goes on in its own copy, and its new commits are
  added to the same branch.
- **Rerun with…** starts the same brief again in a fresh copy made from the same starting commit, with another profile or prompt.
  This is how you compare two results side by side.
- **Open PR** starts the pull request steps. Chapter 4 explains them.

Use the box at the bottom of the session to say anything to the task. A message sent while it works waits in the queue,
and it reaches the task at its next step.

### Discard: remove a task you do not want

**Discard** removes the task from ARIA. It deletes the task's worktree, its local branch (unless another task now uses that
branch), its session and its transcript. ARIA asks you to confirm first. **Discard does not touch anything on GitHub**, so a
branch or pull request that was already published stays there. Discard only what you are sure you do not need.

## Stopping and pausing

- **Stop** on a running task cancels it. A cancelled task can be continued later from its session.
- **/pause-all** in the chat stops every running and queued task at once.
- Closing ARIA stops its tasks too. When you open ARIA again, the tasks that were running show the **Interrupted** card (see below).

## Interrupted tasks

If ARIA is closed while a task runs, or the Copilot runtime stops, the task is **interrupted**. When ARIA starts again, a card
tells you how many tasks were interrupted and why. Click **Resume it** (or **Resume all**) to carry on from where each one
stopped, or **Stop it** (or **Stop them**) to end them.

## Failed tasks

A failed task shows a card with the reason. Open its session, read the last messages in the transcript, and decide:

- **Rerun with…** tries again with another profile or a changed brief.
- **Discard** removes it, as described above.

If the reason mentions the sandbox, a name lookup, or a missing program, look at the doctor's checks in
[chapter 15](15-data-updates-and-troubleshooting.md). Those problems are usually fixed by a setting or a package, not by the brief.

## Chats and folders

Not every task works on code.

- A **chat** is a general conversation with no project. Use it for questions, brainstorming or notes. Chats are listed under
  **Chats** in the sidebar. A chat has no worktree and no branch, and so no Diff.
- A **folder** task works in a folder that is not a Git repository. It works directly in that folder, with no branch. Its
  approvals, questions and plans appear in the chat as usual, and it has no Diff.

## Cloud tasks

Under **Where to run**, you can choose **GitHub Cloud (Mission Control)**. The task then runs on GitHub's servers, so it keeps
going when your PC sleeps. It needs a GitHub remote for the project. When it is done, its card has **Open in GitHub Mission
Control** to see it there. A local task can also be shared to GitHub's web and mobile apps with the setting under **More
options**.

## Tips for steady results

- **Write the brief for someone who has never seen the code.** Name the files or the feature, and say how to check the result.
- **Start with Interactive mode** for a new kind of work. Switch to Autopilot once you trust the profile.
- **Read the Diff before you publish.** The pull request card shows the same changes, but the Diff is the detail.
- **Use Rerun with…** instead of arguing with a failed task. A fresh copy with a better brief usually does better.
- **Keep briefs in memory.** Facts that every task should know belong in your memory notes ([chapter 8](08-memory-automations-search-prompts.md)).
