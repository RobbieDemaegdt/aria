# Security policy

## Reporting a vulnerability

Please report a vulnerability privately, not in a public issue. On this repository's **Security** tab, choose **Report a
vulnerability**: GitHub's private vulnerability reporting sends the report to the maintainers only.

Include what you can of:

- what you found and what it lets someone do that ARIA says it won't;
- the steps to reproduce it, and the ARIA version (the What's New window shows it, and so does the installer's file name);
- the version of Windows, or the Linux distribution and desktop, and whether the sandbox was on for the task;
- the command, the request or the file involved, if there is one.

Do not put a token, a password or any other secret in a report or in an issue, and do not paste ARIA's logs without reading them
first: a log can hold paths and names. If a report needs a secret to be understood, say so, and the maintainers will agree how to
share it.

## What counts

ARIA runs commands and edits files on a PC on the strength of a model's output, so what matters most is the code that stands
between the two. In scope:

- the **permission engine**: a request that should have asked and ran, or a rule that matches more than it says;
- the **sandbox**: a task that reaches a file or a host outside its worktree and the package registries;
- the **fixed refusals**: a push to a default branch, a pull request merge, or the deleting, mirroring or pruning of remote
  branches, however it is phrased or reached (an alias, another program, an encoded command), and a destructive command that did
  not ask;
- the **prompt-injection guards**: text in a file, a web page, a tracker task or a message that makes ARIA remember, forget,
  schedule or send something the person never asked for;
- **secret handling**: a token or key stored or written anywhere in plain text, or shown in a card, a log or the chat;
- a **settings file** (Customize › Data › Move your settings): an import that changes anything before you click Import, or anything its preview
  didn't show; something that decides what runs on the PC, who reaches it or where things go, and that **Check these** leaves out or disguises; a key
  that ends up with another address or program than it was for; a key in an export when you left them out, or one that can be read without the
  passphrase; or text, a task, or a device without full control and the PIN that gets ARIA to export, import or undo;
- the **server for other devices** (Customize › General › Devices, off by default): anything it gives to, or does for, a device you
  didn't add; a **Look only** device that changes something; a Full control device that makes a sensitive change without the PIN, or
  does what belongs to the PC, such as adding a device; a task on the PC, or a website open on a phone, that gets in; a removed
  device that still works; or ARIA's certificate vouching for anything but your PC's name and private addresses;
- the **service on a Linux server** (`apps/server`): anyone but `root` and ARIA's own user who opens its control socket, reads its data or its
  key; a sandboxed task that does; a task that starts without a working sandbox; a task, or another process of ARIA's user, that gets in by the
  server for other devices from the same machine; ARIA answering on a network you didn't choose; or `install.sh` and the `aria` command, which run
  as `root`, doing something for ARIA's user that user couldn't do;
- the **service's updates** (`apps/server/install/aria-update.sh`, which runs as `root`): anything ARIA, a task or another user of the server can
  have it install, change or read, other than a newer version of the same ARIA from this repository's releases;
- an **ARIA on another computer in the app** (`apps/desktop/src/main/elsewhere`): anything its page, or whoever answers in its place, gets from the
  computer the app is on, beyond showing a toast, a number and a web page, opening a folder in VS Code over the SSH name you gave, waiting for one
  sign-in's answer, and the microphone once you said yes; its page passing for another ARIA, or for this computer's own; the app opening an ARIA with
  another authority than the one you added, or sending it the key; or the key to it in plain text, or in reach of its page or of a task;
- the **updates**: ARIA installing anything but a newer version of itself from this repository's releases. On Linux that's also
  `aria-update`, the program that installs as root (`apps/desktop/linux/aria-update.sh`): anything ARIA, a task or another user of the PC
  can have it install, change or read.

How these are meant to work is written in [`PLAN.md`](PLAN.md) §4.8 and in its decision log. A report of a gap between that text and
what ARIA does is as welcome as one of a gap in the text.

What the server for other devices doesn't promise, so you can decide what to allow:

- **Full control means control of the PC.** From such a device you can start any task and approve any command that asks, and a command
  can do almost anything you can. The PIN is for changes that loosen ARIA's rules or bring in code, and it stops a slip or a quick
  hand. It isn't a wall against someone who holds the phone unlocked. Add a device you don't fully trust as Look only, and remove a
  lost one: that ends its access at once.
- **A Look only device reads everything** the window shows, the code in your tasks' diffs included.
- **Before a device has ARIA's certificate**, its browser can't tell your PC from another machine on the network that poses as it.
  Add devices on a network you trust, and install the certificate there.

What a settings file doesn't promise:

- **It's as powerful as a script.** It can say which commands run without asking, which programs start and what ARIA's prompts say. ARIA lists those
  under Check these, and can't know whether you wanted them. Import a file you made, or one from someone you'd let run a script on your PC.
- **Everything in it but the keys can be read**: your prompts, notes and rules, and the names of your projects and servers. Untick what you don't want
  to share.
- **The keys are as safe as the passphrase.** Whoever has the file can try as many as they like. ARIA makes each try slow and asks for at least 12
  characters, which doesn't save one that's easy to guess.

An ARIA you add in the app shows you its own page, and that computer decides what's in it. One that was broken into can show you a lie, as a website can,
and gets what you type there. The strip and the window's title are the app's own, and always say which ARIA you're in.

A sign-in to an MCP server that you finish by pasting an address in ARIA goes to one place: the port of the server itself that this sign-in waits
on, with this sign-in's own `state`, and once. An address that gets ARIA to open anything else is worth a report.

On a server, a task you let run **outside** the sandbox is ARIA's own user. It can read what that user can, GitHub CLI's token included, and open the
control socket, which may let a device in. That's why the service has a user of its own, and why it starts no task when the sandbox doesn't work.
With `install.sh --user <you>` that user is you.

Not in scope: a flaw in Electron, the Copilot SDK, Copilot CLI, Git or a dependency that ARIA only uses (report those to their
projects), and anything that needs the attacker to already control the PC or the signed-in user's account.

## Supported versions

Only the latest release is supported. A fix ships as a new release, not as a patch to an old one.

## What to expect

This is a personal project. The maintainers read reports and aim to answer, but promise no response time. When a fix is released,
the report is disclosed with it, and the reporter is named if they wish.
