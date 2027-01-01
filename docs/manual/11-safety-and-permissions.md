# 11. Safety and permissions

ARIA can read code, run commands and publish work, so it needs clear limits. This chapter explains the four layers that set those
limits, and what you can change in each one:

1. **Your choices**: which folders ARIA may look in, and what you approve on each card.
2. **The sandbox**: a wall around a background task, which keeps it inside its own copy and away from the rest of your computer.
3. **Command rules**: a list of commands that run on their own, ask you first, or never run.
4. **Hard rules**: a few things ARIA never does, whatever you set.

You will find the first three in **Customize › Permissions**, and the fourth in no setting at all. That is deliberate.

## 1. Your project folders

ARIA only looks for projects in the folders you name. Go to **Customize › Permissions › Project folders**:

- **Browse folder…** picks a folder with a dialog. **Add folder** adds one by its path.
- The first folder in the list is the **Default target**. A new clone or a new repository goes there.
- **Rescan** looks again for repositories in every folder.
- The trash icon removes a folder from the list. It does not delete anything on disk.

Keep this list to the folders that hold your work. ARIA does not read folders that are not in it.

## 2. The sandbox

A **sandbox** is a protected area for a background task. Inside it, the task works as if it were alone on your computer, and it
cannot reach beyond its limits. Think of it as a room with a window that opens only onto the internet addresses you choose.

On a Windows PC and a Linux desktop that can run it, the sandbox is on by default. The page says so:

> This PC can run the sandbox: a task can only change its own worktree, and its network only reaches the hosts below.

If your PC cannot run the sandbox, the page says why, and what to install or change. A task then runs without it, and any
command outside ARIA's safe list asks you first. On a Linux server, no task runs without the sandbox at all.

### What the sandbox does

In **Customize › Permissions › Sandbox for background tasks**:

- **Run tasks in the sandbox** is the main switch. It applies to tasks that start or continue from then on.
- **Hosts sandboxed tasks may reach** is a list of internet addresses, one per line. A line such as `*.example.com` covers its
  sub-domains. By default, the list holds the package registries that installs need: npm, Yarn and NuGet. GitHub is not on
  the list. Tasks read GitHub through their GitHub tools, and ARIA fetches the branches and pull requests they need. So nothing
  inside the sandbox ever signs in to GitHub. If you add GitHub to the list anyway, the page warns you.
- **Local folders or files sandboxed tasks may read** lets a task read reference files outside its own copy, such as a schema or
  a shared configuration. Add only what you need. A folder that contains passwords or keys should never be on this list.

What a sandboxed task can and cannot do:

| It can | It cannot |
| --- | --- |
| Change files in its own copy of the project | Change files anywhere else on your computer |
| Reach the hosts in the list | Reach other internet addresses |
| Run the project's tests and builds | Push to GitHub. ARIA publishes the work for it, after your click. |
| Install packages from the listed registries | Read your keys or your GitHub sign-in |

### The sandbox for each project

Not every project needs the same protection. In **Customize › Permissions › Sandbox per project**, choose a project and one of
three levels:

| Level | What it means |
| --- | --- |
| **Strict** | The task changes only its own copy. Its network reaches only the allowed hosts. The strictest level. |
| **Workspace** | The task stays inside its own copy on disk, and the credential folders, git hooks and other folders stay protected. It may open local development servers and tests, reach the internet and use the standard caches of development tools. Commands that need access outside the sandbox, such as a signed-in `gh`, ask you first. |
| **Off** | The task runs without the sandbox. It can change files outside its copy and reach any address, with your own access to this computer. Your command rules still decide each command, and the hard rules still hold. |
| **Default** | The project follows the main switch. With the sandbox on, that means **Workspace**. |

A level that is looser than the one before asks you first, and says what it opens. Confirm only if you understand it.
For one project you can also add its own hosts and folders. They apply to that project's tasks only.

The **Rolling out** section lists three newer behaviours, each with a switch. All three are on by default. Turning one off brings
back the way ARIA worked before, and leaves your rules and sandbox settings as they are:

- **Start tasks that link code in their project**. Off: such a task starts in an empty folder, without that code.
- **Fetch branches and pull requests for tasks**. Off: tasks cannot start from a branch that is not on your computer.
- **Sandbox per project**. Off: every project follows the main switch, even one you set to Strict or Off. Your per-project choices are kept.

## 3. Command rules

A command rule decides what a task may run. Go to **Customize › Permissions › Commands**. Each rule has three parts:

- the **command**, such as `npm install <package>`. A word in angle brackets stands for any single argument. The rule matches the
  command even if more arguments follow;
- **What happens**: **Runs on its own**, **Asks you**, or **Never**;
- a **Why (shown on the card)** note, which explains the rule to you when it asks.

Two options make a rule narrower or wider:

- **Only exactly this** makes the rule match only that command, with exactly those arguments in that order, and with the same letter
  case.
- **Which tasks** chooses where the rule applies: **All tasks**, **Sandboxed tasks**, or **Outside sandbox too**.

**The most specific rule wins.** A rule for a particular command overrides a general one. Press **Save rules** to keep your changes.
A rule that runs on its own must be exact, except for tests, builds, linters and formatters (such as `npm test`), where a broad
pattern is fine.

### The default rules

ARIA starts with these rules, which ask you first:

- Adding a package: `npm install <package>`, `npm i <package>`, `npm add <package>`, `pnpm add <package>`, `yarn add <package>`,
  `dotnet add package`, `dotnet add <project> package`, `pip install <package>`.
- Publishing: `git push`.
- Running workflows on GitHub: `gh workflow run`, `gh run rerun`.
- Destroying work: `git reset --hard`, `git clean -f`, `Remove-Item -Recurse` (which deletes a folder and everything in it).

**Reset to the defaults…** brings them back, after a confirmation.

### What happens to a command no rule covers

- In the sandbox, a command with no rule runs on its own, inside the sandbox.
- Without the sandbox, only ARIA's built-in safe list runs on its own, such as `git status`, `npm test` or `dotnet build`, and only
  inside the task's copy. Every other command asks you.

### Commands that always ask

Some commands ask you every time, whatever your rules say. They include the destructive ones: `Remove-Item -Recurse`, `rimraf`,
`robocopy /MIR`, `git reset --hard`, `git checkout .`, `git restore .`, `git clean`, `git stash clear`, forced pushes, and
`git branch -D`.

## 4. The hard rules

Some things ARIA never does, whatever you approve, whatever the rules say, and whatever the sandbox level:

- **It never pushes to a default branch**, such as `main`.
- **It never merges a pull request.**
- **It never deletes or mirrors a remote branch.**
- **A sandboxed task never pushes at all.** ARIA publishes the work for it, after your click on the pull request card.
- **It does not send email, or change your calendar or a tracker task, without your click on a card.** It marks a GitHub
  notification as read only through a rule you have turned on, or by your click ([chapter 6](06-proactive.md)).
- **A task cannot be given a folder that holds passwords, keys or ARIA's own data.**

These rules apply to tasks, to the chat and to routines alike.

## Approvals, and "always allow"

When a task reaches something its rules leave to you, an approval card asks. The buttons are explained in
[chapter 3](03-background-tasks.md). Their effect is:

- **Approve once** allows that one use.
- **Approve for this task** allows it until the task ends.
- **Always allow…** saves a command rule, so matching commands run without asking next time. You choose how wide it is.
- **Always allow this…** saves a permission for one folder or one host, for sandboxed tasks. It is offered only for a narrow
  resource, and you confirm it first. It can apply to one project or to all of them.
- **Reject…** refuses, with an optional note. The task carries on without it.

Be selective with **Always allow**. A rule saved for `git status` is harmless. A rule saved for a broad command can grant more than
you meant. The command rules page lets you see every rule and remove any of them.

## Secrets and keys

ARIA keeps secrets, such as tokens, API keys and passwords for your tracker, Telegram, Pushover or a model provider, in your
computer's **keychain**: the operating system's own secure store. A secret is not written into a plain text file, and once saved
it cannot be read back in ARIA. You can replace it or remove it. A task inside the sandbox does not receive your sign-ins.

To take your keys to another computer, [export your settings](15-data-updates-and-troubleshooting.md#moving-your-settings-to-another-computer)
and choose to include them. The file then holds them locked with a passphrase that you make up. Anyone who has both the file and the
passphrase can use your accounts, so keep the two apart.

On Linux, if your desktop has no keyring, ARIA can keep its key in a file instead. That is weaker: any program you run can read
the file. Install a keyring (GNOME Keyring or KeePassXC, or KDE's wallet) if you can. Chapter 14 shows where this choice is made.

ARIA's tasks read GitHub through GitHub's tools, and ARIA fetches branches for them with your own sign-in. So a sandboxed task
never needs your GitHub token.

## Other devices

A phone or another computer can use ARIA only after you add it and click **Allow** on this computer. A device can be set to **Look
only**, which means it can read and change nothing, or **Full control**. A PIN protects the sensitive changes, such as rules,
the sandbox and keys, from any device. Chapter 12 explains this in full.

## If you are worried about something

- Set the project's sandbox to **Strict**, and turn **Always allow** into single approvals for a while.
- Read the **Diff** of a task before you publish it ([chapter 3](03-background-tasks.md)).
- Look at what ARIA did in **Inspect ARIA** in the sidebar, or in the task's transcript.
- To report a security problem in ARIA itself, read [SECURITY.md](../../SECURITY.md). Do not post it as a public issue first.
