# Plan: ARIA without Copilot

> Status: proposal · 2026-12-25. Nothing here is decided. Built so far: the conversation replay fix (Phase 1). Written against ARIA Preview v0.6.0-beta.5 (the `preview`
> branch), from reading the code and the docs; only Work IQ's CLI was tried (Phase 0). It takes over where
> [standalone-harness-plan.md](standalone-harness-plan.md) stops, and changes three choices of
> [D92](../PLAN.md#03-decisions-log): see [Open decisions](#open-decisions).

## Goal

ARIA does everything it offers with an Anthropic API key, on a PC with no Copilot subscription, no Copilot CLI, no
`~/.copilot` folder and no `@github/copilot*` package. GitHub itself stays: git, `gh` and GitHub's API aren't Copilot.

One feature can't come along: **cloud tasks and remote sessions** run on Copilot's Mission Control. This plan drops them.

**Work IQ** (Outlook mail, calendar, Teams) can come along. ARIA reaches it today through the sign-in of Copilot's runtime,
but Microsoft also ships it for other clients: see [Work IQ without Copilot](#work-iq-without-copilot).

## Where it stands

`runtime/...` paths below are under `packages/core/src/`. Those under `runtime/native/`, and `runtime/routing.ts`, are on
`preview` only.

| What | On ARIA's own runtime today |
|---|---|
| Utility summaries, Draft a config, timesheet drafts, ARIA's conversation | Built, behind ARIA Preview's switch. Tested against scripted models only (as of 2026-12-06) |
| Tasks (workers) | Not built: `openWorker` throws |
| Starting ARIA | Needs Copilot: `RoutingRuntime` starts both runtimes and lists both runtimes' models |
| `runMcpAction`, `inventory`, `signIn` | Copilot only |
| Sandbox, plugin and marketplace installs, cloud and remote tasks | Copilot only |
| None of it is in main | The harness pull requests (#12 to #36) are open |

## Everything that still leans on Copilot

| Dependency | Where | Replacement | Phase |
|---|---|---|---|
| Startup, health, status texts | `runtime/routing.ts`, `engine.ts` | A missing Copilot is a state, not an error | 2 |
| Doctor and Getting Started | `doctor/doctor.ts`, `Onboarding.tsx` | Checks of the key, git, `gh` and the sandbox | 2 |
| Model list, defaults, saved picks | `runtime/models.ts`, profiles, settings | Claude models only; saved picks are migrated | 2, 7 |
| Credit rate, taken from Copilot's prices | `runtime/native/credits.ts` | Budgets in dollars | 2 |
| The worker agent loop and its tools | `runtime/copilot.ts` | Workers on the native loop | 3 |
| Splitting shell commands for the policy | `commandSegments` from the runtime | PowerShell's own parser | 3 |
| Plan and autopilot modes, steering, `ask_user`, sub-agents | `runtime/copilot.ts` | The same in the native loop | 3 |
| `plan.md` in `~/.copilot/session-state` | `tasks/manager.ts`, `policy/worker.ts` | Kept in ARIA's store | 3 |
| The worker sandbox | `applySandbox`, `sandboxSupport` | [MXC](https://github.com/microsoft/mxc), driven by ARIA | 4 |
| The git the sandbox runs (Copilot's bundled one) | `policy/sandbox.ts` | Git for Windows | 4 |
| MCP sign-ins held by Copilot | `integrations/aria-sign-in.ts` | ARIA's sign-in, with self-registration | 5 |
| `~/.copilot/mcp-config.json` | `integrations/config.ts` | A one-time import into ARIA's config | 5 |
| Plugin, skill and agent installs | `integrations/plugins.ts` | ARIA installs from git, or the feature goes | 5 |
| GitHub's MCP server at `api.githubcopilot.com` | `runtime/native/mcp.ts` | Kept if it works without Copilot (Phase 0) | 0 |
| Old transcripts, kept by Copilot's runtime | `getTranscript` in `tasks/manager.ts` | Exported into ARIA's store | 6 |
| Work IQ, signed in by Copilot's runtime | plugin, `integrations/` | Microsoft's own server, started by ARIA | 5 |
| Timesheet reads of the Work IQ Calendar and Teams servers | `timekeeper/scope.ts` | The same reads through Work IQ's `fetch` | 5 |
| Cloud tasks, remote sessions | `tasks/manager.ts`, D71, D72 | Removed | 7 |
| The SDK, its packaging rule, its tests, `spike/` | `package.json`, `electron-builder.yml` | Removed | 7 |

## Work IQ without Copilot

The plugin is only a pointer to a Microsoft server. The client that loads it does the sign-in and keeps the token, and today
that client is Copilot's runtime.

ARIA's own sign-in (D95) needs a client ID, and spike 18 concluded that your organization would have to register one. There
is a way it didn't cover: [`@microsoft/workiq`](https://github.com/microsoft/work-iq) is Microsoft's own local MCP server
(`npx -y @microsoft/workiq mcp`). It signs in by itself (Windows account broker, else the browser), and ARIA's runtime can
already start command servers. It offers `ask`, `fetch` and write tools.

Checked on 2026-12-25 with your work account, without an app of your own: `workiq ask` answers, and `workiq fetch` returns
data for `/me/messages`, `/me/events` and `/me/chats`.

Not verified: that it works as ARIA's command server (`workiq mcp`), and the reads timesheet drafts need beyond those three
(calendar view, chat messages, your time zone).

Its license (in the npm package, 1.0.1) calls it pre-release and says you may not use it "in a live operating environment
unless Microsoft permits you to do so under another agreement". For work or school accounts it says your organization's
agreements with Microsoft may apply instead. Check with your admin which holds before relying on it.

The other route is the hosted server, `https://workiq.svc.cloud.microsoft/mcp`. Microsoft's plugin names a client ID for it.
Using that ID from ARIA would go against D95 (ARIA never signs in as another client), so this plan doesn't.

## The harness for workers: ARIA's own loop, or the Claude Agent SDK

The [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) is Claude Code as a library. It has most of what
a worker needs (file and shell tools, sub-agents, plan mode, MCP, skills, plugins, sessions), so it could replace much of
Phases 3 and 5.

| | ARIA's loop (recommended) | Claude Agent SDK |
|---|---|---|
| Work left | The worker tools and modes | Mapping ARIA's policy, events, transcripts and modes onto the SDK |
| Sandbox on native Windows | ARIA runs commands through MXC | [Not supported](https://code.claude.com/docs/en/sandboxing); commands would need a shell tool of ARIA's own anyway |
| The policy sees every call | Yes | Read-only commands and reads in the working folder skip `canUseTool`: needs a `PreToolUse` hook |
| Depending on someone's runtime | No | Yes, which is what D92 set out to end |
| Other providers later (D92) | Yes | Claude only |

Both sign in with an API key. Take the SDK instead if getting to Claude-only workers soon matters more than D92's reasons.

## The sandbox

This is what held workers on Copilot (D92). It no longer has to.

[MXC](https://github.com/microsoft/mxc) is Microsoft's MIT-licensed sandbox library, with a Node SDK
(`@microsoft/mxc-sdk`, 1.3.0). Its Windows backend is ProcessContainer, the kind [spike 10](spike-notes.md) found under
Copilot's sandbox. What differs for ARIA:

- **Files**: read-write, read-only and denied path lists, so D20's `.git` rules should carry over. To be proven.
- **Network**: MXC filters by address, not host name. ARIA has to run its own proxy on this PC that allows the package
  registries, and let the container reach only that proxy.
- **Windows**: Windows 11 24H2 or later, from builds 26100.9278 and 26200.9278. Hosting a local server inside the
  container needs 26100.9550 or 26200.9550, which matters for tests that start one.
- **Tools outside the container**: `view`, `create` and `edit` run in ARIA's process, so ARIA enforces the sandbox's paths
  in them, links and junctions included.

Not chosen: Anthropic's [sandbox-runtime](https://github.com/anthropics/sandbox-runtime) is alpha on Windows, needs an
admin install, and its Windows notes say .NET's `HttpClient` and `dotnet restore` can't complete TLS inside it. WSL2 or a
container per task changes the toolchain your builds run on.

## Phases

### Phase 0: Answers that can change the plan (S)

1. **Work IQ.** Sign-in and the basic reads work (see above). Left: add `npx -y @microsoft/workiq@latest mcp` to ARIA
   Preview as a command server with Copilot's Work IQ servers off, check that the Outlook watcher reads through it, and ask
   your admin about the license.
2. **A sandbox spike.** Rerun spike 10's cases on MXC: writes outside the worktree, the `.git` paths, `npm ci`,
   `dotnet restore` with a private feed, git commit, and the network allowlist through a proxy of our own.
3. **GitHub's MCP server** with a `gh` token of an account without Copilot. If it refuses, run GitHub's server locally.
4. **A week on a real key** in ARIA Preview with the four switches on. It also covers the comparisons
   standalone-harness-plan.md still lists as not started.

Done when each of the four has an answer written down.

### Phase 1: The harness into main, and safe on current models (M)

- **Fix how the conversation is replayed, before anything else.** *Built 2026-12-25, and checked against
  the real API the same day* (`packages/core/scripts/check-thinking-replay.ts`, all six checks passed). Anthropic's newer models check that nothing before
  a thinking block changed, and ARIA rebuilt the system prompt, with the date in it, at every turn. A conversation now keeps
  the prompt it started with and says what's new in system messages (`runtime/native/prefix.ts`). A removed line (a
  forgotten memory) restarts the prompt, so it's no longer sent. That, and changed tools, drop the earlier thinking instead
  of failing the request.
- Add `claude-sonnet-5-6` and `claude-opus-5-6` to the model list and price table (`runtime/native/anthropic.ts`, dated
  2026-11-03).
- A real-model test run, billed to the key, next to the offline tests.
- Merge the harness pull requests into main in order, then #20.

Done when main has the native runtime, and a conversation survives a day change, a skill change and a restart on each
listed model.

### Phase 2: ARIA starts without Copilot (M)

- `RoutingRuntime` starts and lists each runtime on its own. A Copilot that is missing or signed out leaves the status
  ready, with its features marked unavailable.
- A setting, **Use Copilot** (on by default until Phase 7). Off: the native runtime for every kind it runs, and nothing of
  Copilot's is started.
- The key field, the switches and the native runtime move from ARIA Preview into stable ARIA (replaces D96's limit).
- The setup check at start lists tools with ARIA's own MCP client: `inventory` is Copilot's only.
- Doctor and Getting Started check the key, git, `gh` and the sandbox.
- **Budgets in dollars.** Without Copilot there's no credit rate, and spending goes uncounted. Stored budgets and costs are
  converted once, at a rate you confirm.
- Saved Copilot model picks move to the same Claude model (`sameModelOn`). Others (GPT, Gemini) move to the Claude model of
  their price class, and ARIA says which.

Done when, with the setting off and no Copilot on the PC, ARIA starts, chats, writes summaries and drafts timesheets, and a
new task is refused with the reason.

### Phase 3: Workers on ARIA's loop, unsandboxed (L)

- **Tools**: `create`, `edit`, `powershell` with `read_powershell`, `stop_powershell` and `list_powershell`, `sql`,
  `task_complete`, `ask_user`, `exit_plan_mode`. Sub-agents (`task` and the rest) come last.
- **Command splitting** with PowerShell's parser, in the same PowerShell that will run the command. A command it can't parse
  is refused. Every policy test also runs against these asks. This gets a security review of its own.
- **Modes**: plan, autopilot, and steering (your message joins the running turn, after the tool results).
- **A turn long enough for a task.** Today a turn stops after 25 model calls, a cut-off answer fails it, and the
  conversation is only summarized at the start of a turn. A task is one long turn: let its budget limit it, continue a
  cut-off answer, and make room in the middle of a turn (Anthropic's compaction, or a summary that replaces the whole
  history).
- Rate limits: queue and retry, since parallel tasks share one key.
- **Repo instructions**: `AGENTS.md`, `CLAUDE.md` and `.github/copilot-instructions.md`.
- Workers join the runtime contract suite (`runtime-contract.test.ts`, on `preview`).

Until Phase 4, a native task runs only where you turned the sandbox off for its project (D20 stays).

Done when such a task goes from brief to pull request, with plan mode, questions, budgets and crash recovery working.

### Phase 4: The sandbox on MXC (L)

- `sandboxSpec` (`policy/sandbox.ts`) becomes an MXC request; the shell tool runs through it, background shells included.
- ARIA's network proxy, with D20's allowed and blocked hosts.
- Git for Windows instead of the bundled git, and drop `sandboxToolPaths` (`glob` and `grep` run in ARIA's process).
- `request_access` and D79's one-time and lasting exceptions on the new sandbox.
- The probe ([probe-sandbox-access.spec.ts](../apps/desktop/e2e/probe-sandbox-access.spec.ts)) runs on it, plus attempts to
  break out: hooks, `core.fsmonitor`, junctions, loopback, private addresses.

Done when the probe passes, the escape attempts fail, and sandboxed tasks run natively by default.

### Phase 5: Integrations, plugins and agents (M)

- **Sign-in with self-registration** (dynamic client registration) in ARIA's sign-in. Today it needs a client ID you enter,
  so servers that Copilot signs in to on its own would be lost. Each needs one new sign-in.
- Import `~/.copilot/mcp-config.json` once, then stop reading it.
- **Work IQ** through Microsoft's local server. The Outlook watcher already reads a unified `workiq` server with `fetch`.
  Timesheet drafts read the separate Calendar and Teams servers (D59): move those reads, and the Timekeeper's policy, to
  `fetch`.
- Retire `runMcpAction`: every approved write goes direct.
- Skills, custom agents and plugins are read from ARIA's own folder, with the installed ones copied over once. Marketplaces:
  see the open decisions.

Done when every server you use connects, and an agent and a skill you use work, with Copilot off.

### Phase 6: Move what Copilot keeps (S)

- Export the transcripts of past tasks and of ARIA's conversations into ARIA's store, and each task's `plan.md`.
- Running and paused Copilot tasks can't move: ARIA lists them, for you to finish or restart. Branches and worktrees stay.

Done when every past task still opens with Copilot signed out. It has to run while Copilot still works.

### Phase 7: Take Copilot out (M)

After a month of daily use with **Use Copilot** off, and Phase 6 run.

- Delete `runtime/copilot.ts`, `sdk-transcript.ts`, `fallback.ts`, `routing.ts`, the setting, cloud and remote tasks, and
  their UI.
- Remove `@github/copilot-sdk` and its `asarUnpack` rule; unpack MXC's binaries instead.
- Port or delete the tests that use a stand-in Copilot client. Retire the
  [SDK upgrade checklist](sdk-upgrade-checklist.md) and `spike/`.
- README, SECURITY.md, and a decision in PLAN.md that supersedes D5.

Done when no installed package is named `@github/copilot*` and the goal above holds on a clean PC.

## Sizes

| Phase | Size | What you get |
|---|---|---|
| 0. Answers | S | Whether Work IQ and MXC work without Copilot |
| 1. Harness into main | M | Claude for chat and drafts, without the replay risk |
| 2. Starts without Copilot | M | ARIA usable with only a key, except tasks |
| 3. Workers, unsandboxed | L | Tasks on Claude in trusted projects |
| 4. Sandbox | L | Tasks on Claude, sandboxed |
| 5. Integrations | M | MCP, skills, agents and plugins without Copilot |
| 6. Move data | S | History survives |
| 7. Removal | M | Decoupled |

Phases 4 and 5 don't depend on each other. Phases 3 and 4 hold most of the work and nearly all of the security risk.

## Risks

- **Work IQ**: the local server's license may not allow daily use, and it hasn't run inside ARIA yet.
- **Security ARIA now owns**: command splitting, path checks in tools, the network proxy and the sandbox rules. A mistake in
  any of them lets a command past the policy or out of the sandbox.
- **MXC is young** and may not reproduce a rule spike 10 proved. Then sandboxed tasks stay on Copilot until it does.
- **Cost.** Every model call is billed per token to your key. Long tasks cost the most; the daily budget is the guard.
- **Answer quality.** Copilot's prompt and tool descriptions are tuned; ARIA's need tuning on real tasks.
- **Upkeep**: models, prices and API changes become ARIA's to follow.

## Open decisions

| # | Question | Recommended | Changes |
|---|---|---|---|
| 1 | Work IQ through Microsoft's local server, or ARIA's own sign-in with an app of your organization (D95)? | Local server | — |
| 2 | Sandboxed workers on a sandbox of ARIA's own, built on MXC? | Yes, if the spike passes | D92: they stay on Copilot |
| 3 | Cloud tasks and remote sessions? | Drop; look at Claude Managed Agents later if missed | D92: they stay on Copilot |
| 4 | Budgets in dollars or AI credits? | Dollars | D92: AI credits |
| 5 | Plugin marketplaces: ARIA installs from git, or drop them? | Install from git only the plugins you use | Open since D92 |
| 6 | ARIA's loop or the Claude Agent SDK for workers? | ARIA's loop | — |

OpenAI and Ollama (D92's other providers) aren't needed for this goal and aren't in this plan.
