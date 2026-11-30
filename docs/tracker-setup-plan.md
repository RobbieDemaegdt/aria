# Plan: A task tracker you can set up and check

> Status: phases 1, 2 and 3 built · 2026-11-30 (the next step, Try it, the last read and the doctor's check, as D82; drafting a config,
> as D83; importing from a link, as D84, with Check link again, as D85; Try it after Use and Registered time's 14-day read, as D86; see
> [What was built](#what-was-built)) in [the decisions log](../PLAN.md#03-decisions-log).

## Context

ARIA reads tasks and registers time through one task tracker, described by a config file
([`docs/trackers.md`](trackers.md); [PLAN.md](../PLAN.md) §4.13 and §4.14). What's there today:

- **The file.** A config is `<id>.json` in the trackers folder. The loader ([load.ts](../packages/core/src/trackers/config/load.ts),
  [schema.ts](../packages/core/src/trackers/config/schema.ts)) takes it whole or not at all, and says what's wrong as `path: message` lines.
- **Customize › Integrations.** The Task tracker panel has Import config… and Open folder, and lists each config with its hash or its errors
  ([CustomizeTracker.tsx](../apps/desktop/src/renderer/src/components/CustomizeTracker.tsx)). On a server's card, **Use as task tracker**
  shows which of the config's tools that server has, part by part ([setup.ts](../packages/core/src/trackers/setup.ts)). **Test** lists the
  server's tools and calls `tools.testConnection`, which checks the sign-in ([mcp-client.ts](../packages/core/src/integrations/mcp-client.ts)).
- **The chat.** `/tracker` lists the configs and switches between them.
- **Once in use.** The watcher polls `tasks.myTasks` every 10 minutes ([watchers/tracker.ts](../packages/core/src/watchers/tracker.ts)).
  My work lists the tasks, or says "No open … tasks assigned to you", or shows the watcher's error.

Setting up a real tracker's config (2026-11-29) showed what's missing:

1. **"None" doesn't say what to do next.** If a config loads but isn't in use, the panel says "None. ARIA works without one; pick an MCP server
   below…", and the config is listed under that line. The engine already knows which servers the config matches (`suggestedServers`), but only
   the dialog uses that. The panel also doesn't say when two servers in the CLI setup have the same address. ARIA keeps the one with more tools
   (`duplicates` in [rules.ts](../packages/core/src/integrations/rules.ts)) and leaves the other out without saying so.
2. **Nothing shows that the config can read your data.** The dialog checks that the tool names exist, and Test checks the sign-in. Neither one
   calls the reads and shows what ARIA got from them. The only way to find out is to look at My work, the Time view and the Timekeeper's draft.
3. **Partial misreads go unnoticed.** `tasks.parse` ([config/tracker.ts](../packages/core/src/trackers/config/tracker.ts)) fails only when it
   reads no task at all ("Unrecognized response from … tasks API"). It drops items without a title or without an ID that fits `ids.task`, and says
   nothing. Optional fields whose paths don't match (status, project, customer, due date) are simply missing. With `requiresProjectCustomer`,
   that shows up much later as rows that Submit refuses, a long way from the real cause.
4. **Writing a config means writing about 150 keys by hand.** [`docs/trackers.md`](trackers.md) is a complete reference, but nothing gets you
   from "I have an MCP server" to a file. You need to know what each tool returns. The loader tells you what's invalid, not what reads wrong.
5. **The doctor says nothing about a tracker in use.** [doctor.ts](../packages/core/src/doctor/doctor.ts) reports only "No task tracker
   (optional)".

## What changes for the user

### 1. The panel says what's next

The Task tracker panel's first line depends on the state:

| State | The panel says |
| --- | --- |
| No tracker, a config that loads, a server it matches | **Not in use yet.** `acme.json` matches **Acme Cloud**. [Use it] |
| No tracker, a config that loads, no server it matches | `acme.json` matches no server in your setup (it looks for: acme). Import the tracker's server from Copilot CLI, or add it below. |
| No tracker, no config | As now: None, with Import config… |
| In use | As now ("Acme Tracker, through Acme Cloud — acme.json (3f2a9c1e)"), plus the last read (see 3). |

**Use it** opens the Use as task tracker dialog for that server, with that config already picked. If a matching server has a duplicate at the same
address, a second line says so: "Acme API has the same address as Acme Cloud and is left out."

### 2. Try it

The Use as task tracker dialog gets a **Try it** button, next to Use. The panel gets one too once a tracker is in use. Try it runs the config's
reads once. It uses the built-in MCP client, the same way the watcher and the Timekeeper do, with no model involved:

- **My work:** `tasks.myTasks`.
- **Task details:** `tasks.byId`, with the first ID that My work returned.
- **Registered time:** `timeLogs.byRange` for today. If today is empty, it tries the previous workday. If that is empty too, it reads the
  last 14 days once and shows the newest day that has time logs (D86).
- **Project search:** `projects.search`, with the project name of the first task that has one.
- **Connection test:** `tools.testConnection`.

**It never writes.** Submit, Update and Delete can't be tried without registering time. Try it shows instead what Submit *would* send: the
config's create template, filled with one sample row on the first task. That shows a template mistake, or a project or customer that won't
fill in, before your first real Submit.

```
┌ Try Acme Tracker on Acme Cloud ─────────────────────────────────────────────────────────────┐
│ My work          list_my_issues            23 items → 23 tasks                              │
│                  ACME-412 · Fix login timeout · In progress · Web app · Globex Corp         │
│                  status 23/23 · priority 23/23 · project 23/23 · customer 0/23 ⚠            │
│                  due date 4/23 · comment 11/23                                              │
│ Task details     get_issues (ACME-412)     1 task, the same ID                              │
│ Registered time  list_worklogs (2026-11-30 → 2026-12-01)  3 entries, 3 read                 │
│                  09:00–10:30 · ACME-412 · "Standup and triage"                              │
│ Submit would send  add_worklogs {"worklogs":[{"issueKey":"ACME-412",…}]}   (not sent)        │
│ Connection test  get_current_user          ok                                               │
│                                                                     [Copy report]  [Close] │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **The field counts** ("customer 0/23") catch a wrong path. A field that's found on none of the tasks gets a warning, together with the config
  key that reads it (`tasks.fields.customerId`).
- **Dropped items** are counted, with the reason: "5 of 23 items have no ID that fits `ids.task`", "2 items have no title at `Title`, `title`,
  `Name`…".
- **An answer ARIA can't read at all** is shown as its first 2,000 characters, as untrusted text (control characters as spaces, the way errors
  are shown now), next to the config keys that should have read it (`tasks.lists`, `tasks.fields.id`). That's usually all it takes to fix the path.
- **A part ARIA can't call** gets one line saying why, the same reasons the watcher has: the server needs a sign-in, a read is set to Ask or
  Never for ARIA, or the tool is reachable only through direct access.
- **Copy report** copies the report as Markdown, to paste into a question or an issue.

### 3. The last read, kept

After each watcher poll, and after Try it, the panel shows one line: "Last read 10:42: 23 tasks, all fields found", or "Last read 10:42: 23
tasks; customer found on none". The watcher already has the parsed tasks, so counting the fields costs nothing.

The doctor gets a **Task tracker** check, built from the same data:

- **ok:** the last read worked and every field the config names was found on at least one task.
- **warning:** a field was found on none of the tasks, items were dropped, or the last poll failed.
- **error:** the config the setting names didn't load.

### 4. Drafting a config

`/tracker new <server>` in the chat, or **Draft a config…** on the card of a server that isn't the tracker. It's for a tracker that has an MCP
server but no config yet.

1. **Plain code gathers what it can**, with no model: the server's tools, their descriptions and input schemas (from Test and the catalog), and
   each tool's class by its name (D33).
2. **A short-lived drafting session** gets that server's *read* tools, without the generic request tools such as `api_get`, plus one tool of its
   own: `propose_tracker_config`. It has no write tools at all. It calls the reads it needs (my tasks, a task by ID, a day's time logs) and looks
   at what they return.
3. **`propose_tracker_config` runs the loader.** If the draft doesn't load, the `path: message` lines go back to the session as the tool's
   result, and it tries again, up to 5 times.
4. **Once a draft loads, plain code runs Try it with it**, before it is in the trackers folder, and gives the report back. "customer 0/23" sends
   the session back to fix that path, up to 3 times.
5. **You get a card** with the draft, its Try it report, the reads ARIA would make without asking, the writes reserved for the Time view, and
   **Import** and **Discard**. Nothing goes into the trackers folder without your click. Import goes through the same checks as Import config…
   now.

**What the model may not write.** Some of a config's text goes into prompts: `timekeeper.steps`, the `timekeeper` hints and `messages`. The
Timekeeper's instructions are made from these. A drafted config gets them from plain code, filled in from the tool names it chose ("The user's
open Acme Tracker tasks ({prefix}list_my_issues)…"). The schema of `propose_tracker_config` leaves them out. The reason: the server's tool
descriptions and answers are untrusted text, and a model that has read them mustn't write instructions that another session will follow. You can
still add these keys by hand after Import.

**What the loader already guarantees for a draft.** Every tool the draft reads with must be named like a read. Every time-log write must be in
`tools.reserved`. A draft can't widen what ARIA calls on its own, whatever the session read.

**What a draft can't check.** Submit, Update and Delete are never tried. The card says so, and the Time view's exact-payload card shows the first
real Submit before it runs, as it does now.

### 5. Sharing a config

A config holds no secrets: tokens stay in ARIA's MCP configuration. People who use the same tracker can share one file, and each of them uses
Import config…. As with a plugin, they should only import a file from a source they trust, because its steps go into the Timekeeper's
instructions. Import config… already says this. Phase 3 adds importing from a link (see [What was built](#phase-3)).

## Where the code goes

- **`packages/core/src/trackers/try.ts`** (new, pure): turns the raw results of the reads into a `TrackerTryReport`: per part, the tool, the
  arguments, the counts, the field coverage, the dropped items with their reasons, a sample, and the error or the start of the raw text. The
  readers ([read.ts](../packages/core/src/trackers/config/read.ts)) get an `explainTask(item)` next to `readTask`, which names the piece an
  item is missing, and the same for time logs.
- **The engine:** `tryTracker(choice)` picks the server the way the watcher's `resolveTarget` does, calls the reads through
  `NativeMcpClient.callTool`, and hands the results to `try.ts`. A draft that isn't in the folder yet goes in as a `TaskTracker`, with no file.
- **The watcher** keeps the field coverage of its last poll in its state, next to `status` and `message`.
- **`packages/protocol`:** `TrackerTryReport`, a `tryTracker` channel, and the coverage in `MyWorkTrackerState`.
- **The window:** the panel's next-step line ([trackerSetup.ts](../apps/desktop/src/renderer/src/trackerSetup.ts), which stays pure), Try it in
  the dialog and the panel, and the draft card.
- **The drafter:** a short-lived session with an exact `availableTools` list, like the Timekeeper's
  ([timekeeper/session.ts](../packages/core/src/timekeeper/session.ts)). What the tools return is fenced as `<untrusted_data>`, as the Utility
  summary does (D66). It has a turn limit. It counts toward the daily AI-credit budget (D75).

## Tests

- **Core, `try.ts`**, on the Acme and Globex fixtures: a clean read; a wrong field path (coverage 0/n); dropped items with their reasons; an
  answer it can't read; an empty answer; a read set to Never; "Submit would send" with `requiresProjectCustomer` and a missing customer.
- **Core, watcher:** the coverage of a poll, and the doctor's three states.
- **Core, drafter**, with the scripted runtime: an invalid draft gets its errors back; a valid one gets its Try it report; the steps and hints are
  plain code's whatever the model sends; `availableTools` holds no write tool and no generic request tool; nothing is written to the folder
  without Import.
- **Window:** the panel's four states ([customize-tracker.test.tsx](../apps/desktop/test/customize-tracker.test.tsx)), the Try it report, the
  draft card.
- **End to end:** [ui-tracker.spec.ts](../apps/desktop/e2e/ui-tracker.spec.ts) (no tracker, a server called Acme Cloud): Use it from the panel,
  Try it, then Use.

## Phases

1. **Next step and Try it.** The panel's line, Try it in the dialog and the panel, the last read, the doctor's check. Small to medium. This
   answers "is it working?".
2. **Draft a config.** `/tracker new`, Draft a config…, the session, the propose-and-try loop, the card. Medium. It uses Try it from phase 1.
3. **Optional: import from a link.** See the open questions.

## What was built

### Phase 1

The next step, Try it, the last read and the doctor's check, as planned, with these differences:

- **The reads are the watcher's and the Timekeeper's.** The inspector
  ([config/inspect.ts](../packages/core/src/trackers/config/inspect.ts)) reads an answer with the same readers as `parse` (`readTrackerTask`
  is shared), and says, per item left out, why and which key; Try it ([try.ts](../packages/core/src/trackers/try.ts)) takes its tools from
  `readToolCandidates` ([servers.ts](../packages/core/src/trackers/servers.ts)), which the Timekeeper's direct reads now use too, and calls
  them with the engine's `callTrackerRead`, the Timekeeper's. A tool your rules keep from Auto, or the server's tools filter leaves out, is
  named in the step and not called.
- **A config of the folder, not a draft.** In the dialog, Try it tries the config you picked, on that server, before Use; trying isn't using.
  A draft that isn't in the folder comes with phase 2.
- **The report as text, not a Copy button.** The window only grants the audio permission, so the report is in a read-only text box under the
  report, to select and copy.
- **The last read** is a summary (items, tasks, left out, the fields found on none) kept by the watcher since ARIA started, not stored.
- **An empty list in an envelope that arrives as text** (`{"issues": []}`, as an MCP answer does) now reads as no tasks. Before, `parse`
  read it as an answer it couldn't read, so a tracker with no open tasks for you showed as an error.

### Phase 2

Drafting a config, as planned ([docs/trackers.md, Drafting a config](trackers.md#drafting-a-config)), with these choices and differences.
The code is in [trackers/draft/](../packages/core/src/trackers/draft/): `scope.ts` (what the session may call), `prompt.ts`, `own.ts` (the
keys plain code writes) and `drafter.ts` (the session, the card, Import).

- **The model is the Timekeeper's**, which already reads tracker answers (the first open question). Its cost counts toward the daily
  budget (D75), and it doesn't start when today's budget is used up.
- **The session picks the reads' arguments** (the fourth open question): it may call any of the server's reads that ARIA may call on its
  own, with the arguments it chooses, at most 30 times; they are reads, and the policy refuses everything else.
- **Plain code writes more than the plan said.** Besides the Timekeeper's steps and hints and `messages`, it writes `id` and `label` (from
  the server's name), `servers` (that server) and `info.taskRefPlaceholder` and `info.serverHint`: the label and the placeholder reach the
  Timekeeper's and the Conductor's instructions too. The steps name only tools the server has.
- **One session, one turn.** The session proposes, gets the loader's errors or the Try it report as the tool's answer, and proposes again
  in the same turn; the tool says when it's done (a draft that reads well, 5 drafts that don't load, or 3 tries), and the policy refuses
  more reads after that. The card shows the best draft that loaded.
- **The card opens the chat at its end**, where it keeps to the card as it grows. Draft a config… is on a server that isn't the tracker;
  `/tracker new <server>` takes the server's exact name, or a part of it that only one server's name has.
- **The id** is the server's name, made into an id (`acme-cloud`), and one the folder doesn't have yet. Import asks before it replaces a
  file of the same name (when one was added since), with Replace.

### Phase 3

Importing from a link, as the open question put it: https only, with the same checks and the hash shown
([docs/trackers.md, Sharing a config](trackers.md#sharing-a-config)). **From link…** in the Task tracker panel takes a link; **Check**
reads the file and checks it, and shows the config, its hash, where it was read from, what it reaches and the file; **Import** (or
**Replace**) writes it. The choices:

- **Check, then Import.** A link's file isn't on your PC to look at first, so nothing is written on Check. Import writes the text that was
  checked, kept in the engine under a token for 30 minutes (the last 5 checks), and doesn't read the link again: the hash you saw is the
  one written.
- **How it reads.** [link.ts](../packages/core/src/trackers/link.ts): https only, no user name or password in the link, redirects checked
  and followed by hand (at most 5, each https), no cookies, credentials or token, at most 256 KB as it arrives, UTF-8, 20 seconds. A web
  page is refused with a word about the raw link, and a `github.com/<owner>/<repo>/blob/…` page is read as its raw file. In the app the
  request goes through Chromium's network stack (the proxy settings and certificate store, as GitHub's requests do), in a session of its
  own that keeps nothing on disk.
- **The link, kept for Check link again (D85).** The config file has no key for its source, so ARIA keeps each file's link, and its
  hash when it was imported, in its own settings. The panel lists it on the config's row, says when the file changed in the folder since,
  and has **Check link again**, which runs Check on that link: the same config says there is nothing newer to import, and another
  version is offered with its hash and Replace. ARIA reads a link only on your click, never in the background, and never replaces a
  config on its own. Import config… or a draft's Import into that file forgets the link, and so does the file leaving the folder.
- **A hash to compare** is shown, not asked for.

### Try it after Use and the 14-day read (D86)

Two of the open questions, decided on 2026-11-30 and built as D86:

- **Try it after Use.** Use in the dialog asks the engine to try the config once after the switch, on the server it was chosen for,
  unless Try it ran there on that config (and answered) before Use. The Task tracker panel shows "Trying it once after Use…", then the
  report, with Try it off meanwhile; a report of the panel's own Try it is newer and takes its place. The chat gets one warning line
  when the report isn't OK, naming the steps that need a look, or when Try it couldn't run; an OK report says nothing there. The report
  is about that Use: another Use, even of the same config on another server, drops it, and a Try it overtaken by another Use before it
  ran doesn't run. The chat's `/tracker <id>` doesn't try (it has no panel to show the report in).
- **Registered time's 14-day read.** Today, then the previous workday, then, when both are empty, one read of the last 14 days (today
  and the 13 days before it): the step shows the newest day with time logs ARIA reads, and says it read the last 14 days. Time logs on
  the other days of that answer don't count as left out. When there are none, it says nothing is registered in those 14 days; when that
  read fails, the step keeps today's empty answer and says why. At most 3 reads.

## Open questions

- **Which model drafts?** The Timekeeper's model (it already reads tracker answers), the Conductor's, or a slot of its own in Customize › Models.
  Phase 2 uses the Timekeeper's.
- **Should Try it run on its own after Use**, once, with its report in the chat? It makes the first check automatic. It costs one round of reads.
  Decided (2026-11-30): yes, once after Use, unless that config was just tried in the dialog. The report goes in the Task tracker panel,
  and a line in the chat only when it finds items left out or a field found on none. Built (D86).
- **Registered time on a Monday morning:** is "today, then the previous workday" right (what phase 1 does), or should it be the last day that
  has entries? Decided (2026-11-30): today, then the previous workday, then, when both are empty, one read over the last 14 days, showing
  the newest day that has entries (at most 3 reads). Built (D86).
- **Which reads may the drafter call with arguments?** The time-log read needs dates. The session would pick them, checked against the tool's
  input schema. The alternative is to call only reads that take no arguments, and then guess the time-log shape from the tool's description.
  Phase 2 lets the session pick them, for reads only, at most 30.
- **Import from a link**, https only, with the same checks and the hash shown, so a team can publish one file? Phase 3 builds it.
- **Should ARIA keep a config's link** and say when a newer version is published there? It keeps it for **Check link again** (D85), on
  your click only: no check in the background.
- **Starter configs** for common trackers in `docs/`, as well as the drafter? MCP servers for the same tracker differ, so a drafter that reads
  the real server probably does better than a starter file. Decided (2026-11-30): no. Draft a config… reads the real server, From link…
  shares a team's file, and the docs keep to fictional trackers.
