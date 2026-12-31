# 4. GitHub

ARIA works closely with GitHub. It reads your pull requests, their checks and your review requests. It can start a task from a
branch or pull request, publish a task's work as a pull request, watch the checks, and propose a fix when a check fails. This
chapter explains how to connect GitHub, what **My work** shows, and each pull request flow step by step.

ARIA never signs in to GitHub with a password of its own. It uses the sign-in of the **GitHub CLI** (`gh`) on your computer.
So the first step is always the same.

## Connect GitHub

1. Install the GitHub CLI from [cli.github.com](https://cli.github.com) if you do not have it yet.
2. Open a terminal and run `gh auth login`. Follow the steps: choose GitHub.com, and sign in in your browser.
3. If you have a personal account and a work account, run `gh auth login` once for each. ARIA uses all of them.
4. Open **Customize › Integrations** and look at the **GitHub** section. It says which accounts ARIA can read. If it says
   something needs attention, click **Try again** after you fix it.

On a Linux server, the same sign-in is done with `sudo aria sign-in`. See [chapter 13](13-linux-server.md).

### Several accounts

ARIA can use more than one GitHub account at a time, which suits people with a personal and a work account:

- **Inbox:** the GitHub notifications of every signed-in account are watched, in one list. Each item says which account it is for.
- **Projects:** each project uses one account for its pushes, fetches and clones. To choose it, open the **⋯** menu of the
  project in the sidebar. Under **GitHub account** there is **Automatic (match owner / org)**, which picks the account that
  belongs to the repository's owner or organisation. Below it is one line for each signed-in account. Pick one to pin the
  project to that account.

## What GitHub is used for

| Feature | What ARIA does | Where you see it |
| --- | --- | --- |
| Pull requests and CI | Watches each pull request's checks and reviews, and tells you when a check fails or finishes | Cards in the chat, and **Watches** in the sidebar |
| Review requests | Shows when someone asks you to review a pull request | A card in the chat, and **My work** |
| Your GitHub inbox | Watches your notifications, and can sort the unimportant ones | **My work › Inbox**, and a batch card |
| Starting from GitHub | A task can start from a branch or a pull request | The **Base branch** box on the New session page |
| Publishing | Pushes a task's branch and opens a pull request, after your click | The pull request card |

## My work

**My work** is a view of everything on GitHub, and in your task tracker, that is waiting for you. Open it from the sidebar. It
covers your projects only. It has four parts:

- **Prepared for you**: suggestions ARIA made, such as plans for tracker tasks, ready for your click.
- **My work**: pull requests waiting for your review, your own pull requests, and the items assigned to you.
- **Inbox**: your GitHub notifications, with the unimportant ones sorted out.
- **Watches**: everything ARIA is watching right now.

My work reads GitHub when it opens, then every 10 minutes while it is open and the window is visible. Click **Refresh** to
read it now. GitHub limits how often a search can run, so ARIA waits a minute between two searches.

![My work: pull requests and issues that need you, and the tasks of a task tracker](../images/my-work.png)

*My work, with pull requests that need you, and the tasks of a task tracker.*

Everything from GitHub is shown as plain text, and each link opens the item on github.com. Titles from your inbox are
written by other people, so ARIA shows them to you but never sends them to its model.

### The inbox, and the switch that turns it on

Under **Customize › Integrations › GitHub**, the switch **Watch my GitHub notifications** decides whether ARIA reads your inbox.
A review request appears as a card in the chat, and pops up while you are away. The other notifications do not interrupt you.

To sort the inbox, turn on **Sort my GitHub inbox** in **Customize › Proactive**. Notifications you do not need go onto one card,
where you can mark them as read with a click. Chapter 6 explains the rules that decide what is unimportant, and how to change them.

## Watches

A **watch** is something ARIA keeps an eye on for you: a pull request, its checks, or your inbox. The **Watches** list in the
sidebar shows them. Click a watch to open it on GitHub. Its **Stop watching** button ends it.

A watch on a pull request does four things, every minute while the pull request is open:

- It tells you when the checks of the latest commit finish, with a card for each commit.
- It tells you about each new review that did not come from you.
- It tells you when the pull request is merged or closed, and then ends.
- It shows a red cross next to the project when the checks fail.

You can ask ARIA for a watch in the chat, for example: "watch pull request 42 in acme/web". The command `/watch` lists your
watches (`/watch list`), stops one (`/watch stop W-1`), or asks ARIA to watch something new.

## Publishing a task's work: the pull request steps

Nothing is published until you click. The steps are always the same.

1. **The task finishes.** Its card shows **Open PR**. You can also review the Diff first ([chapter 3](03-background-tasks.md)).
2. **You click Open PR.** ARIA shows a **pull request card**. It lists exactly what will happen: the branch that will be
   pushed, the repository it goes to, the account that pushes, the title, the description, and whether the pull request
   is a draft.
3. **You read and adjust.** You can change the title, the description and the draft switch. Where the card asks you to tick
   that you checked the changes, tick it.
4. **You click Push to <repository> as @<account>, then open it.** Only this click pushes the branch and opens the pull request.
5. **ARIA watches the checks** of the new pull request, as described above.

If the task later makes more commits, for example after a fix, its card shows **Push new commits** instead. The same steps
apply: you see what will be pushed, and you click.

> **Rules that always hold.** ARIA never pushes to a default branch (such as `main`). It never merges a pull request. It never
> deletes or mirrors a remote branch. A task in the sandbox cannot push at all: ARIA does the push for it, after your click.
> These rules hold whatever you set in the command rules ([chapter 11](11-safety-and-permissions.md)).

## When a check fails: Fix it

When a check of a pull request fails, ARIA shows a **CI card** in the chat, with the name of the failing check. Its buttons are:

- **Fix it** (or **Fix it again**, after a first try). ARIA reads the failing jobs' logs and proposes a fix. The logs are given to
  a task as data that cannot change its instructions.
- **Open** opens the pull request or the check on GitHub.
- **Stop watching** ends the watch on this pull request.
- **Dismiss** clears the card from the chat.

Clicking **Fix it** does not change anything yet. ARIA shows a **fix proposal card** first: it says where the fix goes (the
branch of the task that owns the pull request, or a new task for a red default branch) and which profile does the work. Click
**Start** to begin, or **Dismiss** to drop it. The fix works on ARIA's own branches and on your default branch.

The fix's new commits are not pushed by the fix itself. When the fix is finished, the **Push new commits** card appears, and
you publish it as described above.

**Fix it uses** in **Customize › Models & budget** chooses the profile for new fixes. A task that continues an earlier fix
keeps its own profile.

## When a review asks for changes: Address comments

A review card lists a review and its inline comments. Click **Address comments** to give the review to the task that owns
the branch. The task reads the comments as text from another person, and works on them. Click **Address again** to repeat it
later. As with a fix, the new commits are published only through the **Push new commits** card.

## Starting a task from GitHub

On the New session page, the **Base branch** box accepts more than a branch name. You can type:

- a branch name, such as `feature/search`, from the list of branches of the project;
- a link to a branch or a pull request on github.com;
- `pr:` followed by a pull request number, such as `pr:42`.

ARIA fetches that branch or pull request with your own git sign-in, and starts the task from it. This happens outside the
sandbox, so the task itself never needs to sign in to GitHub.

## Read more

- [Chapter 6](06-proactive.md) explains the rules that sort your inbox and your email.
- [Chapter 11](11-safety-and-permissions.md) explains which commands need your approval, and why.
- [SECURITY.md](../../SECURITY.md) describes how ARIA protects your GitHub access.
