# Plan: A runtime of ARIA's own, next to Copilot's

> Status: going ahead as option D · 2026-12-02 ([D92](../PLAN.md#03-decisions-log)). Phases 0 to 2 are built (Phase 2's week
> of comparison with Copilot's runtime is still to do), and ARIA Preview has a switch for what's built (D96). Phase 3 has
> started: its sessions are kept in ARIA's store. See [Where it stands](#where-it-stands). D5 stays in force for every session still on Copilot.

## Where it stands

As of 2026-12-07. Nothing here is in main or in stable ARIA yet.

| Step | Status | Pull request |
|---|---|---|
| [Phase 0](#phase-0-decisions-and-the-routing-runtime-s--built): decisions and the routing runtime | Built | [#12](https://github.com/RobbieDemaegdt/aria/pull/12) |
| [Phase 1](#phase-1-the-loop-and-the-utility-summary-sm--built): the loop, and the Utility summary on Anthropic | Built | [#13](https://github.com/RobbieDemaegdt/aria/pull/13), on #12 |
| [Phase 2](#phase-2-mcp-in-native-sessions-and-the-helper-sessions-m--built): MCP in native sessions, Draft a config, ARIA's own sign-in (D95) | Built | [#14](https://github.com/RobbieDemaegdt/aria/pull/14), on #13 |
| [ARIA Preview's switch](#aria-previews-switch-d96) (D96) | Built | [#19](https://github.com/RobbieDemaegdt/aria/pull/19), merged into #14 |
| [Phase 2](#phase-2-mcp-in-native-sessions-and-the-helper-sessions-m--built): the Timekeeper on ARIA's own runtime | Built | [#21](https://github.com/RobbieDemaegdt/aria/pull/21), on #14 |
| [Phase 2](#phase-2-mcp-in-native-sessions-and-the-helper-sessions-m--built): the setup checks and approved writes for the servers ARIA reaches itself | Built | [#22](https://github.com/RobbieDemaegdt/aria/pull/22), on #21 |
| [ARIA Preview's switch](#aria-previews-switch-d96): a field for the Anthropic key, kept in the OS keychain | Built | [#23](https://github.com/RobbieDemaegdt/aria/pull/23), on #22 |
| [Phase 2](#phase-2-mcp-in-native-sessions-and-the-helper-sessions-m--built): a week of drafts on both runtimes, compared | Not started | |
| [Phase 3](#phase-3-the-conductor-m--built): sessions in ARIA's store | Built | [#28](https://github.com/RobbieDemaegdt/aria/pull/28), on #23 |
| [Phase 3](#phase-3-the-conductor-m--built): context, the conversation summarized to make room | Built | [#29](https://github.com/RobbieDemaegdt/aria/pull/29), on #28 |
| [Phase 3](#phase-3-the-conductor-m--built): the Conductor's built-in tools (`view`, `glob`, `grep`, `skill`) | Built | [#30](https://github.com/RobbieDemaegdt/aria/pull/30), on #29 |
| [Phase 3](#phase-3-the-conductor-m--built): attachments, a picture as a picture and a PDF as a document | Built | [#31](https://github.com/RobbieDemaegdt/aria/pull/31), on #30 |
| [Phase 3](#phase-3-the-conductor-m--built): the whole system prompt, the runtime's part written by ARIA | Built | [#32](https://github.com/RobbieDemaegdt/aria/pull/32), on #31 |
| [Phase 3](#phase-3-the-conductor-m--built): prompt caching, the Conductor's kept for an hour | Built | [#33](https://github.com/RobbieDemaegdt/aria/pull/33), on #32 |
| [Phase 3](#phase-3-the-conductor-m--built): GitHub's MCP server, reached with gh's token | Built | [#34](https://github.com/RobbieDemaegdt/aria/pull/34), on #33 |
| [Phase 3](#phase-3-the-conductor-m--built): the sessions that borrow the Conductor's model | Built | [#35](https://github.com/RobbieDemaegdt/aria/pull/35), on #34 |
| [Phase 3](#phase-3-the-conductor-m--built): the switch moves ARIA's conversation, in a fresh one | Built | [#36](https://github.com/RobbieDemaegdt/aria/pull/36), on #35 |
| [ARIA Preview's switch](#aria-previews-switch-d96): a field for the AI-credit rate | Built | [#37](https://github.com/RobbieDemaegdt/aria/pull/37), on #36 |
| [Phase 1](#phase-1-the-loop-and-the-utility-summary-sm--built): OpenAI's models, offered with a key, and a field for it | Built | [#39](https://github.com/RobbieDemaegdt/aria/pull/39), on #37 |
| [Phase 1](#phase-1-the-loop-and-the-utility-summary-sm--built): local models from Ollama, and a switch for them | Built | [#41](https://github.com/RobbieDemaegdt/aria/pull/41), on #39 |
| [Phase 3](#phase-3-the-conductor-m--built): a week of daily use on the native Conductor | Not started | |
| [Phase 4](#phase-4-workers-lxl-optional--not-started): workers | Not started | |
| [Phase 5](#phase-5-plugins-skills-and-agents-m-optional--not-started): plugins, skills and agents | Not started | |

**How it ships.** The pull requests above stay open, and unmerged into main, until they've been tried in ARIA Preview (D94).
When main moves, it's merged down the stack (into #12, then #12 into #13, and so on to #41), so each pull request stays
current with main. Previews are tagged on the `preview` branch, which is main plus the top of the stack (#41's branch) and
[#20](https://github.com/RobbieDemaegdt/aria/pull/20) (D97, releases from main only):

- ARIA Preview v0.6.0-beta.1 had Phases 0 to 2, but nothing could turn them on (a packaged build drops `ARIA_NATIVE_RUNTIME`).
- ARIA Preview v0.6.0-beta.2 adds the switch (D96), so you can try the Utility summaries and Draft a config on ARIA's own runtime.
- ARIA Preview v0.6.0-beta.3 (2026-12-06) is built on ARIA v0.5.1 and has the whole stack: it adds the Timekeeper on ARIA's
  own runtime, the setup checks and approved writes for the servers ARIA reaches itself, and the field for the Anthropic key.

When a preview has been tried, #12 goes into main first, then each pull request after it, and #20 last.

**Built, but checked only offline.** Every step above is tested with scripted models and servers. ARIA Preview v0.6.0-beta.3
is the first build where all of them can be tried. Not yet tried for real:

- Summaries, config drafts and timesheet drafts on Anthropic's API, with a real key (Phases 1 and 2, D96).
- Anything on OpenAI's API with a real key. The official SDK is checked against a stand-in on this PC; whether OpenAI takes
  an answer's items back as they came, with nothing stored there, is not.
- Local models from a real Ollama. The SDK is checked against a stand-in on this PC; how well Qwen, Mistral or Llama call
  ARIA's tools, and how fast they answer on an ordinary PC, is not.
- ARIA's own sign-in against Entra, with an app an organization registered (D95).

**Still to do in what's built.**

- Comparing both runtimes on the same inputs, and a run against a real model ([Testing](#testing)).

## Context

ARIA runs every model session on the Copilot CLI runtime, through `@github/copilot-sdk` (D5). Only
[copilot.ts](../packages/core/src/runtime/copilot.ts) and [sdk-transcript.ts](../packages/core/src/runtime/sdk-transcript.ts)
import the SDK. The rest of ARIA talks to the `AgentRuntime` interface in [types.ts](../packages/core/src/runtime/types.ts), and
the desktop app picks the runtime in one place ([index.ts](../apps/desktop/src/main/index.ts): `new CopilotRuntime()`, or the
scripted `FakeRuntime` for UI tests).

That boundary has held. The runtime behind it has cost something:

1. **The SDK is a technical preview.** [sdk-upgrade-checklist.md](sdk-upgrade-checklist.md) lists 14 places where it broke or
   surprised us, and a version bump needs a five-stage check.
2. **The CLI updates itself past the SDK.** Since 2026-11-17 the CLI on PATH speaks a wire protocol the pinned SDK doesn't, so
   ARIA falls back to the runtime bundled with the SDK.
3. **ARIA patches SDK internals.** `configureEntraClient` wraps the SDK's private `connect` call to send the Copilot CLI's Entra
   client ID, and `listModels()` uses a second client to get around a caching bug.
4. **Some behavior can't be changed.** The runtime writes the base system prompt and ARIA's is appended to it. It adds instruction
   updates on resume, and one model can't continue a conversation that has them (`UNFINISHED_ANSWER` in
   [engine.ts](../packages/core/src/engine.ts)). It also decides how tools, compaction and sub-agents work.
5. **One way to pay.** Every model call counts against your Copilot plan's AI credits. The SDK accepts a provider's API key
   (BYOK), but ARIA doesn't use it yet.

This plan says what it would take to run sessions on a harness of ARIA's own: an agent loop that calls model providers
directly. It moves one kind of session at a time, and some things stay on Copilot whatever happens.

## What the runtime does for ARIA today

| Job | What ARIA relies on | What a native runtime needs |
|---|---|---|
| Models and sign-in | `useLoggedInUser`, `listModels()` with token prices | A client per provider, API keys, a model list of ARIA's own |
| Cost | `assistant.usage` → `nanoAiu`, behind per-task costs and the daily budget ([daily-budget.ts](../packages/core/src/attention/daily-budget.ts)) | Tokens × the provider's prices, in one unit with Copilot's |
| The agent loop | Streaming, tool calls, retries, abort, steering (`mode: "immediate"`), `sendAndWait` | A loop of ARIA's own |
| Sessions | Create and resume, `getEvents()` transcripts, crash recovery (`interrupted_tools`), compaction (`infiniteSessions`) | Session events in ARIA's store, compaction of its own |
| Base system prompt | `systemMessage: { mode: "append" }` ([prompt.ts](../packages/core/src/conductor/prompt.ts)) | The whole prompt, written by ARIA |
| Built-in tools | 4 for the Conductor (`CONDUCTOR_BUILTINS`), 18 for workers (`WORKER_BUILTINS`, both in [scope.ts](../packages/core/src/integrations/scope.ts)) | Each one, written by ARIA |
| Splitting shell commands | `commandSegments` in shell permission requests; the policy checks every segment ([worker.ts](../packages/core/src/policy/worker.ts)) | ARIA parses PowerShell itself |
| MCP host | Servers in sessions, `<server>-<tool>` wire names, OAuth sign-in and token storage, the built-in GitHub server | [mcp-client.ts](../packages/core/src/integrations/mcp-client.ts), plus sign-in of ARIA's own |
| Modes | `rpc.mode.set`, `onExitPlanModeRequest`, `onUserInputRequest`, `task_complete` | Inside ARIA's loop |
| Sub-agents | The `task` tool, with pinned models | ARIA's own |
| Worker sandbox | A Windows process container with file and network rules ([sandbox.ts](../packages/core/src/policy/sandbox.ts) builds them; `applySandbox` in copilot.ts sets them) | The hard part: see Phase 4 |
| Plugins, skills, agents | `rpc.plugins.*`, marketplaces, `skillDirectories`, `agentDirectories`, `enableConfigDiscovery` | Read the installed folders; installing stays with Copilot or goes |
| Repo instructions | `.github/copilot-instructions.md` and `AGENTS.md` in workers | Read them |
| Cloud tasks, remote sessions | Mission Control (Phase 8A, D71, D72) | None: Copilot only |
| Sessions in the Copilot app | The shared session store | None |

## What ARIA already has

- **The permission policy.** The runtime only asks; ARIA decides, through `PolicyDecider` and the rules in
  [worker.ts](../packages/core/src/policy/worker.ts) and [destructive.ts](../packages/core/src/policy/destructive.ts).
- **Worktrees** ([worktrees.ts](../packages/core/src/tasks/worktrees.ts)).
- **A direct MCP client** with the exact-payload check and connection tests
  ([mcp-client.ts](../packages/core/src/integrations/mcp-client.ts)). Approved writes already skip the model when ARIA holds the
  server's credentials ([actions.ts](../packages/core/src/integrations/actions.ts)).
- **GitHub through Octokit**, with the token from gh ([access.ts](../packages/core/src/github/access.ts)).
- **Its own transcript format**: `TranscriptEntry` in [@aria/protocol](../packages/protocol/src/index.ts). The window and the
  inspector never see an SDK event.
- **Encrypted secrets** in the OS keychain ([secret-settings.ts](../apps/desktop/src/main/secret-settings.ts)).
- **A runtime without the SDK.** `FakeRuntime` ([fake.ts](../packages/core/src/runtime/fake.ts)) implements `AgentRuntime`, and
  49 test files run on it.

## Options

| Option | What it is | Gains | Costs |
|---|---|---|---|
| A. BYOK on the same runtime | A `provider` (OpenAI, Azure or Anthropic key) in the session config | Pay a provider directly; nothing else changes | Still the preview SDK and its churn |
| B. ACP | `copilot --acp` ([PLAN.md](../PLAN.md) Appendix A.11) | A published protocol instead of the SDK's API | Still the Copilot CLI; whether ACP reaches the sandbox, modes, MCP sign-in and plugins needs a spike |
| C. Native, all at once | Replace `CopilotRuntime` | One runtime | Workers and the sandbox hold everything else up; cloud tasks are lost |
| D. Native next to Copilot | A routing runtime picks a runtime per kind of session | Each step ships alone and can be undone; workers can stay on Copilot | Two runtimes for a long time, and two sources of cost |

**Recommended: D.** If the only goal is to pay a provider directly, A does that for a fraction of the work.

## Phase 0: Decisions and the routing runtime (S) — built

- ~~Settle the [open decisions](#open-decisions), at least the provider and the cost unit.~~ Done in D92, except plugin
  marketplaces.
- **`RoutingRuntime`** ([routing.ts](../packages/core/src/runtime/routing.ts)) implements `AgentRuntime`. It holds Copilot's
  runtime and, once there is one, the native runtime, and sends each method to the runtime set for its kind of session
  (`SESSION_KINDS`: utility, drafter, timekeeper, helper, action, conductor, worker). `start`, `stop` and `isAlive` go to both,
  and `listModels` merges both lists. Sandbox checks, plugins, marketplaces and the CLI's fallback stay Copilot's. An optional
  method is only there when the runtime behind it has it, because callers check for them. The desktop app builds it where
  `new CopilotRuntime()` was, around the scripted runtime too, so the UI tests run through it.
- **A session stays where it started.** Each runtime answers for its own sessions (`sessionExists`), so the routing asks the
  native runtime first and then Copilot's. A stored id resumes where it was created, whatever the switch says now, and only a
  new session goes where the switch sends its kind. This replaces recording the runtime next to every stored id: nothing in
  ARIA's store changes, and every existing id stays on Copilot. A worker in the sandbox, in the cloud or shared to GitHub always
  starts on Copilot's (D92). Phase 3 uses `nameFor("conductor")` and `sessionRuntime(id)` to start a fresh native Conductor
  when the stored one is Copilot's.
- **Model ids say their runtime** (`modelRuntime`). Native models get a prefix (`<provider>/<model>`: `anthropic/…`,
  `openai/…`, `ollama/…`, `copilot/…`), and Copilot's keep their bare ids. Opening a session, a one-shot session and a handle's
  `setModel` all refuse a model of the other runtime, with a message that says so.
- **A switch per kind of session.** A development variable (`ARIA_NATIVE_RUNTIME=utility,conductor`; dropped in a packaged
  build like every `ARIA_` switch), and in ARIA Preview a choice in Customize › Models & budget
  ([below](#aria-previews-switch-d96)). It moves only the kinds the native runtime runs (`NATIVE_KINDS`: `utility` since
  Phase 1, `drafter` and `timekeeper` since Phase 2, `conductor` since Phase 3) and warns about the rest, which stay on
  Copilot's.
- **A contract suite** ([runtime-contract.test.ts](../packages/core/test/runtime-contract.test.ts)): start and stop, the model
  list, creating and resuming a session, a message and its history, ARIA's own tools and the policy, deleting a session, and the
  Utility summary. It runs on `FakeRuntime`, `CopilotRuntime` on a stand-in SDK client that plays a scripted model, and
  `RoutingRuntime` with every session on Copilot's or every one on a native runtime, and since Phase 1 on `NativeRuntime` with a
  scripted model. Workers join it with Phase 4. [routing.test.ts](../packages/core/test/routing.test.ts) covers the routing itself.

Done when ARIA runs exactly as today through `RoutingRuntime`, with every kind of session set to Copilot.

## Phase 1: The loop, and the Utility summary (S–M) — built

In [runtime/native/](../packages/core/src/runtime/native/):

- **`model.ts`**: one interface for every provider. Messages go in; streamed text, tool calls, why it stopped, the model that
  answered and what it cost come out. An answer keeps its provider's own content, thinking included, and goes back to that
  provider unchanged: the conversation only grows, until it's summarized to make room (Phase 3, context).
- **`anthropic.ts`**: Anthropic's models through the official SDK (`@anthropic-ai/sdk`), as `anthropic/claude-haiku-5-5`,
  `…/claude-sonnet-5-5`, `…/claude-opus-5-5` and `…/claude-fable-5-2`. Answers stream with `max_tokens` 64,000; thinking is
  left to the model (adaptive), and the effort goes in `output_config.effort`. A tool's input streams as it's written
  (`eager_input_streaming`), so the loop checks every input against the tool's schema, and an input the SDK can't parse at all
  is asked for again, twice at most. Where a model has one, a request it declines is retried server-side on its default
  fallback model (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`; Haiku has none), and the loop warns that
  another model answered. It signs in with the key saved in ARIA Preview's runtime section (D96), kept in the OS keychain and
  read before each request: a key saved, changed or removed applies to the next one, with a new client. With no key saved,
  and in stable ARIA, which has no such field, the credentials are what the SDK finds itself: `ANTHROPIC_API_KEY`, or the
  profile `ant auth login` saved. A refused key, or none found, is said in words that point at the field where there is
  one.
- **`openai.ts`**: OpenAI's models through the official SDK (`openai`) and its Responses API, as `openai/gpt-6-luna`
  (lightweight), `…/gpt-6.1-terra` and `…/gpt-6.2-sol` (versatile) and `…/gpt-6.2-astra` (powerful). Answers stream with
  `max_output_tokens` 64,000, and the effort goes in `reasoning.effort`. Nothing is kept at OpenAI (`store: false`): ARIA
  keeps the conversation, and an answer's items go back as they came, its encrypted reasoning included. The system prompt
  goes first as a developer message, then the environment, then the conversation; tools are functions. It signs in with
  the key saved in ARIA Preview's runtime section (D96), read before each request like Anthropic's, else with
  `OPENAI_API_KEY`. With neither, its models are listed but not offered (`ModelProvider.ready`, so `enabled` is false):
  ARIA never picks one by default, the pickers show them greyed out, and a kind's model doesn't follow to one
  (`sameModelOn` skips them). With a key, the cheapest model of a category is the default as before, so the native
  versatile default becomes GPT-6.1 Terra. A refused key, an account with no credit, a rate limit and a model the key
  can't use are each said in words that point at the field.
- **`ollama.ts`**: local models through Ollama, with its official SDK (`ollama`) and its own chat API (not its
  OpenAI-compatible one, which can't set the context window). They run on this PC and cost nothing. Off until ARIA
  Preview's runtime section turns them on (D96): until then ARIA doesn't connect to Ollama. On, its models are the ones
  pulled into Ollama, as `ollama/<name>` (`ollama/qwen3:8b`), found each time the runtime lists its models
  (`ModelProvider.refresh`): Ollama's list, then what each model can do. Ollama is at `OLLAMA_HOST`, else
  127.0.0.1:11434.
  - **What each can do.** A model that only embeds text isn't offered. One that can't call tools is marked so
    (`tools: false`) and runs only the kinds that call none (`TOOLLESS_KINDS`: the Utility summaries), in the pickers
    (`kinds`) and in each pick and check of a saved choice. A model with thinking levels (`gpt-oss`) takes them as its
    efforts; another's thinking is left to the model. A model that sees pictures gets yours and a tool's; another is told
    a picture wasn't shown. No model gets a PDF; it's told so.
  - **Never a default.** Local models have no category, and ARIA's picks look for one, so ARIA never picks one for you.
  - **The context window.** Ollama's own may be as small as 4,096 tokens, and it drops a conversation's oldest messages
    to fit it. So ARIA asks for a window of its own (`num_ctx`): the model's, up to 32,768 tokens (8,192 when Ollama
    doesn't say). It keeps a quarter of that for the answer (`num_predict`) and summarizes a conversation at 60% of it.
  - **Tool calls.** Ollama's have no ids, so ARIA gives each one its own, and a tool's result goes back with the tool's
    name (`tool_name`). An answer goes back as it came, its thinking included. The system prompt and the environment go
    as one system message.
  - **Errors** in words: Ollama isn't running there, a model that isn't pulled, a model that can't call tools, and a
    model that took too long to answer.
- **Cost**: tokens × ARIA's price table (Anthropic's list prices of 2026-11-03, with cache reads and writes, Haiku's long-prompt
  price, and each attempt of a fallback at its own model's price from `usage.iterations`; OpenAI's list prices of 2026-12-07,
  with cache reads and writes and the long-prompt price over 272,000 input tokens), converted to AI credits
  ([credits.ts](../packages/core/src/runtime/native/credits.ts)) at a rate in AI credits per US dollar: the one set in ARIA
  Preview's runtime section ([D96](#aria-previews-switch-d96)), else Copilot's own prices for the models both runtimes list
  (Copilot's `claude-haiku-5.5` is `anthropic/claude-haiku-5-5`, and its `gpt-6.2-sol` is `openai/gpt-6.2-sol`), the middle
  one when several match.
  `ARIA_NATIVE_CREDITS_PER_USD` sets it by hand in development, and wins over both (`creditRate` says which one counts).
  Without a rate the runtime says so once and counts nothing. A local model costs nothing (priced at 0).
- **Summaries count in the daily budget, on both runtimes.** `runUtilitySummary` reports what it cost (`onUsage`), and the engine
  records it. Copilot's summaries weren't counted before either.
- **Model picks by runtime.** `listModels` mixes both runtimes' models. The engine gives each pick (seeded profiles, the
  Conductor, the Timekeeper, the Utility model) and each check of a saved choice only the models of its kind's runtime
  (`nameFor`, `modelRuntime`). Each model in the catalog says which kinds it's for (`kinds`, set only when not every kind can
  run on it), so the pickers in Customize › Models, the chat's model menu and a task's model menu offer only those.
- **`loop.ts`**: a turn calls the model, runs each tool call through the policy (a read-only tool doesn't ask) and then the tool,
  sends the results back, and repeats until the model answers, 25 model calls, the timeout, or an abort. A declined or cut-off
  answer runs none of its tool calls, and each of them still gets a result, so the history stays one the provider accepts. It
  emits the same `RuntimeEvent`s and `TranscriptEntry`s as the Copilot adapter, permission entries included.
- **`tools.ts`**: an `AriaTool`'s zod schema becomes JSON schema (`z.toJSONSchema`). An input that doesn't fit returns an
  `INVALID_JSON` error to the model, and a tool that throws returns its error; the session goes on.
- **`scripted.ts`**: a scripted model for tests. Tests stay offline ([no-network.ts](../packages/core/test/no-network.ts)).
- **`NativeRuntime`** ([runtime.ts](../packages/core/src/runtime/native/runtime.ts)) runs `runUtilitySummary`: no tools, no
  session left behind, 60 seconds unless the caller says otherwise. Its Conductor sessions lived in memory then, so the contract
  suite runs the loop through them; Phase 3 keeps them in ARIA's store, and the switch moves `conductor` once the rest of Phase 3
  is built. Everything else says it runs
  on Copilot's. The desktop app builds it when `ARIA_NATIVE_RUNTIME` names a kind it runs, and always in ARIA Preview (D96);
  a scripted run (`ARIA_FAKE_RUNTIME`) keeps every session on its script unless ARIA Preview's switch moves one.

Done when the summaries (the morning brief and the others) run natively and their cost shows in the daily budget. Built and
tested offline ([native-runtime.test.ts](../packages/core/test/native-runtime.test.ts),
[native-engine.test.ts](../packages/core/test/native-engine.test.ts), and the contract suite); not yet run against Anthropic's
API with a real key. ARIA Preview v0.6.0-beta.2 can try it (D96).

## Phase 2: MCP in native sessions, and the helper sessions (M) — built

**Built**: what doesn't wait on Work IQ, ARIA's own sign-in (D95), and the setup checks. Comparing the drafts with Copilot's
for a week is still to do (below).

- **MCP tools in the loop** ([mcp.ts](../packages/core/src/runtime/native/mcp.ts)). A native session connects to the servers in
  its config (`mcpServers`): the ones ARIA reaches itself, a command it starts, or an `https://` address (`http://` only on this
  PC) with the headers ARIA holds for it. Only a server whose tools the scope names is started. The model gets the tools the
  scope names (`mcp:<server>-<tool>`, or a pattern ending in `*`) that the server's own tools filter lets through, each by its
  wire name, so the rules, the inspector and the `mcp` permission asks stay as they are: the policy gets
  `{ kind: "mcp", server, tool: <wire name>, args }`, as from Copilot's runtime, and the transcript shows `<server>/<tool>`. An
  input is checked against the tool's schema before the policy is asked. A server that can't be reached is left out and said
  (a warning in a conversation, the log for a helper session); the session goes on with the others. A result over 100,000
  characters is cut. It doesn't go through `NativeMcpClient`, which is built around ARIA's stored configs and the checks of an
  approved write; it shares that client's helpers (the address check, how a result reads, a 401, the SSE fallback).
- **Draft a config… natively** (`runTrackerDrafter`, and `drafter` in what `ARIA_NATIVE_RUNTIME` can move). The drafter uses
  the Timekeeper's model. While the Timekeeper stays on Copilot's runtime, a native drafter takes the same model on ARIA's own
  (Copilot's `claude-sonnet-5.5` is `anthropic/claude-sonnet-5-5`, `sameModelOn`), with the Timekeeper's effort when that model
  has it; when there's no such model, it uses that runtime's default, and ARIA Preview's switch says so (D96). On Copilot's
  runtime, the servers of your Copilot CLI setup come by themselves; a native drafter gets them in its config. A server that
  needs a sign-in ARIA doesn't hold yet isn't reachable natively. A large answer reaches a native drafter's model as the
  same sample as on Copilot's (D98).
- **The Timekeeper natively** (`runTimekeeper`, and `timekeeper` in what the switch can move). The same session as the
  drafter's, on ARIA's own loop: one turn with `propose_timesheet` and the read tools its scope names, the Timekeeper's policy
  asked for every MCP call, at most 180 seconds (as on Copilot's) and 40 model calls. Each MCP result goes to the Timekeeper
  whole (`onMcpToolResult`), not the copy the model gets, which is cut at 100,000 characters, so it reads the meetings, chats
  and logged time as it does on Copilot's runtime.
  - **Where a run goes**, decided per run like a draft (`TimekeeperSessionRequest.runtime`; the engine's
    `timekeeperRuntime`): natively only when ARIA reaches every server in the Timekeeper's scope itself, else on Copilot's.
    So with Work IQ in its scope, it runs natively only once ARIA has its own sign-in to Work IQ (D95). GitHub's server of
    Copilot's runtime doesn't hold it back: natively the Timekeeper goes without GitHub's tools until Phase 3 reaches GitHub's
    server with gh's token, and the GitHub work it drafts from is collected by ARIA itself anyway.
  - **Its model** is on the Timekeeper's runtime: the one you picked, as the same model there (`sameModelOn`), else that
    runtime's default. A run that goes to the other runtime takes the same model there too, or that runtime's default.
  - **Its cost** counts in the daily budget, on both runtimes (`onUsage`). Copilot's Timekeeper runs weren't counted before.
- **The setup checks and approved writes stay on Copilot's runtime, for the servers only it reaches.** The `helper` kind
  (`inventory`, `signIn`, `testMcpServerDirect`) and the `action` kind (`runMcpAction`) don't move. They're for what only
  Copilot's runtime reaches: your Copilot CLI setup as that runtime sees it, its plugins and skills, GitHub's built-in server,
  and its own sign-ins. ARIA's own runtime reaches no server that ARIA's own MCP client doesn't, and that client already
  tests, lists and calls those with no session at all, so native versions of these would add nothing. What was missing was
  that a sign-in Copilot's runtime lacks still held back a server ARIA reaches with its own:
  - **A check of your setup** (at start, after a sign-in, on Refresh) lists the tools of each server ARIA reaches with its
    own sign-in that Copilot's runtime didn't connect to, with that sign-in (`listWithOwnSignIns`), so its own sessions and
    calls find the tools the server has now.
  - **The status stays Copilot's.** What ARIA's own client finds with its own sign-in (that check, a Test, a server
    refusing its token) doesn't change it: it's about Copilot's sign-in, which Copilot's sessions still need. Customize ›
    Integrations says *Needs Copilot's sign-in* when ARIA is signed in itself and Copilot's runtime isn't.
  - **An approved write** (an action card, a timesheet's Submit, Update or Delete) to a server ARIA reaches itself goes
    there directly even when Copilot's runtime needs a sign-in. So `runMcpAction` runs only for the servers only Copilot's
    runtime reaches.
  - **The tracker's reads with no model in between** (the Timekeeper's duplicate checks and task lookups, Try it) use
    ARIA's own sign-in too.
- Tested offline with in-memory MCP servers ([native-mcp.test.ts](../packages/core/test/native-mcp.test.ts),
  [native-engine.test.ts](../packages/core/test/native-engine.test.ts): a timesheet draft stays on Copilot's runtime until
  ARIA signed in to Work IQ itself, then runs natively from the server's own answer), and over HTTP with a server that takes
  only ARIA's own token ([own-sign-in-reach.test.ts](../packages/core/test/own-sign-in-reach.test.ts): listed at a check,
  an action card and a timesheet's Submit run directly, the status stays Copilot's).

**Work IQ's sign-in** ([spike 18](../spike/src/18-native-signin.ts), 2026-12-03). Work IQ Mail, Calendar and Teams
(`agent365.svc.cloud.microsoft`) and the `workiq` plugin's server (`workiq.svc.cloud.microsoft`) all sign in through
Microsoft Entra ID (`login.microsoftonline.com/organizations/v2.0`). Entra offers no dynamic client registration and no client
ID metadata documents. It does offer the device code flow, but that needs a registered client too. So ARIA can sign in to Work
IQ itself only as an app registered for it, which not everyone can do. ARIA won't sign in as the Copilot CLI's app or as Work
IQ's own (`fdcc1f02-…`, which its 401 names), D92. (The spike's first run said there was no device code flow: the MCP SDK's
discovery drops metadata fields it doesn't know, so the spike now reads the published metadata itself.)

So both ways are built, and you choose per server (D95):

- **Copilot's sign-in**, as before, is the default. Sessions on Copilot's runtime use it. A session that would run on ARIA's own
  runtime but needs a server ARIA can't reach itself runs on Copilot's: the tracker drafter, per draft, and the Timekeeper, per
  run (`TimekeeperSessionRequest.runtime`; the engine's `drafterRuntime` and `timekeeperRuntime`).
- **ARIA's own sign-in** ([aria-sign-in.ts](../packages/core/src/integrations/aria-sign-in.ts)), in addition to Copilot's, as an
  app your organization registered: in Customize › Integrations, under a remote server, *ARIA's own sign-in…* takes the app's
  client ID and, for Entra, the directory of an app of one organization (its authority replaces `organizations`). It signs in
  in the browser (authorization code with PKCE, back to `http://localhost:<port>`, on IPv4 and IPv6) or with a code (device code
  flow). The scopes come from the server's protected resource metadata, plus `offline_access` where the provider lists it, so
  there's a refresh token. RFC 8707's `resource` goes along except to Entra, whose v2.0 endpoints take it from the scopes.
  Tokens are kept in the OS keychain (`ariaSignIns`), bound to the server's address, and refreshed two minutes before they
  expire, once for callers at the same time; a refresh the provider refuses signs ARIA out. ARIA's own MCP client uses it (Test,
  approved writes with no model in between, the tracker's and Outlook's direct reads: `canCallDirectly`), and so do sessions on
  ARIA's own runtime (`mcpAccessToken`, asked on each request so a long session gets fresh tokens). Sessions on Copilot's
  runtime keep Copilot's sign-in, which this doesn't touch. When ARIA signs in, it tests the server with its own token, so the
  tools it lists are what that sign-in reaches.
- What an admin registers, for Entra: a public client ("Mobile and desktop applications") with the redirect URI
  `http://localhost`, delegated permissions for the servers (Agent 365's Mail, Calendar and Teams tools, Work IQ's
  `WorkIQAgent.Ask`), and admin consent. For a code instead of the browser, *Allow public client flows* on. To try it outside
  ARIA first: `npx tsx src/18-native-signin.ts --url <address> --sign-in --client-id <id>` (add `--device` for a code).
- Tested offline ([aria-sign-in.test.ts](../packages/core/test/aria-sign-in.test.ts): both flows against a scripted MCP server and
  Entra, with a real loopback; refresh; address binding; [native-engine.test.ts](../packages/core/test/native-engine.test.ts): a
  draft stays on Copilot's runtime until ARIA signed in itself, and a code sign-in from Customize › Integrations). Not yet run
  against Entra with a registered app.

**Still to do**: nothing to build. What's left is the comparison below.

Done when the Timekeeper's drafts and Draft a config… give the same results natively as on Copilot, compared side by side for a
week. Not started. Both can run natively now; with Work IQ in its scope, the Timekeeper needs ARIA's own sign-in to it (D95).

## ARIA Preview's switch (D96)

Built, and in ARIA Preview v0.6.0-beta.2. ARIA Preview v0.6.0-beta.1 carried Phases 0 to 2, but nothing could turn them on: a
packaged build drops `ARIA_NATIVE_RUNTIME`. So ARIA Preview has a switch of its own, in Customize › Models & budget,
*ARIA's own runtime (preview)*:

- One dropdown (GitHub Copilot or Claude) for each kind the native runtime runs (`NATIVE_KINDS`, and the protocol's `NATIVE_RUNTIME_KINDS`, held to it by
  a test): Utility summaries, Draft a config, Timesheet drafts (since the Timekeeper went native) and ARIA's conversation
  (since Phase 3), on Copilot's runtime or on ARIA's own. The section says that its calls go to your own Anthropic or OpenAI
  account and count in AI credits, and that OpenAI's models are offered only with a key. For
  Timesheet drafts it names the servers ARIA can't reach itself, which keep the drafts on Copilot's runtime; it's told again
  when an integration changes, such as ARIA's own sign-in.
- An *Everything* toggle above them moves every kind in one change; when the kinds differ, neither side is on.
- The chat's header names the engine ARIA's conversation runs on, and its menu has that kind's dropdown too, with a line
  saying that switching starts a fresh conversation.
- A field for the Anthropic API key ARIA's own signs in with, kept in the OS keychain (`anthropicApiKey`, next to the voice
  and Telegram keys): you can replace it or remove it, not read it back. The engine trims it, refuses one with spaces or
  special characters, and tells the section whether one is saved (`anthropicKey`); the Anthropic provider reads it before each
  request. A saved key wins over `ANTHROPIC_API_KEY` and the profile `ant auth login` saved, which it signs in with when
  there's none. It works whatever decides where the kinds run, `ARIA_NATIVE_RUNTIME` included.
- A field for the OpenAI API key, the same way (`openaiApiKey`, `openaiKey`); a saved key wins over `OPENAI_API_KEY`. Since
  OpenAI's models are offered only with a key, saving or removing one lists the models again, so the pickers offer them
  or grey them out at once, with no restart.
- A switch for local models from Ollama (`native.ollama` in ARIA's store, off by default; `setLocalModels`, `ollama`).
  Off, ARIA doesn't connect to Ollama. On, it looks for Ollama's models now, at each start and each time it lists its
  models, and when you press Look again; the pickers offer them with no restart. The section says how many it found and
  where, or why it found none (Ollama isn't running there, or has no model ARIA can use), and that a model that can't
  call tools runs only the Utility summaries.
- A field for the rate it counts what it spends at, in AI credits per US dollar (`native.creditsPerUsd` in ARIA's store).
  Empty, it's Copilot's prices' ([Phase 1's cost](#phase-1-the-loop-and-the-utility-summary-sm--built)), and the field shows
  that rate as its hint. The section says the rate it counts at and where it comes from; with none at all (none of its
  models has a Copilot price), that what it spends isn't counted in the daily budget, so you can set one. The engine
  refuses a rate that isn't above 0 and up to 100,000, gives it to the runtime at start and whenever it changes
  (`setCreditsPerUsd`), and lists the models again, so their prices in the pickers follow. It counts at a new rate from its
  next cost on, in a running session too; what it counted before stays. In a development build `ARIA_NATIVE_CREDITS_PER_USD`
  wins over it, and the section says so and locks the field.
- The setting is `nativeRuntimeKinds` in the attention settings. The engine gives it to the routing (`setNativeKinds`) at
  start and whenever it changes; the routing picks a summary's, a draft's and a timesheet draft's runtime when each starts, so
  a change applies to the next one with no restart, and a running session stays where it started (D92). The pickers, the
  Utility model, the Timekeeper's model and the section hear of it at once.
- A kind's model follows it: the Utility model and the Timekeeper's to the same model on the other runtime (`sameModelOn`),
  and the drafter already borrows the Timekeeper's that way. When that runtime doesn't have it, the runtime's default is used,
  and the section says so. What you picked stays stored, also when you save that kind's other settings there (the work
  hours, say), so it's back when the kind moves back; only another pick replaces it.
- Only ARIA Preview: stable ARIA hides the section and its search entry, and the engine ignores the setting. ARIA Preview
  always has the native runtime, which costs nothing until a session starts on it. In a development build
  `ARIA_NATIVE_RUNTIME`, when set, wins over the setting, and the section says so.
- Tested offline ([native-runtime-setting.test.ts](../packages/core/test/native-runtime-setting.test.ts),
  [routing.test.ts](../packages/core/test/routing.test.ts),
  [customize-layout.test.tsx](../apps/desktop/test/customize-layout.test.tsx), and the key and the rate in
  [native-runtime.test.ts](../packages/core/test/native-runtime.test.ts), the key against a stand-in for Anthropic's API on
  this PC that shows which key the SDK sent; OpenAI's key, and the request and answer, in
  [native-openai.test.ts](../packages/core/test/native-openai.test.ts), the same way; Ollama's models, the request and
  answer, against a stand-in for Ollama on this PC, in [native-ollama.test.ts](../packages/core/test/native-ollama.test.ts))
  and end to end as ARIA Preview
  ([ui-native-runtime.spec.ts](../apps/desktop/e2e/ui-native-runtime.spec.ts), `ARIA_APP_VERSION=99.0.0-beta.1`).

## Phase 3: The Conductor (M) — built

**Built**: sessions in ARIA's store ([#28](https://github.com/RobbieDemaegdt/aria/pull/28)), context
([#29](https://github.com/RobbieDemaegdt/aria/pull/29)), the built-in tools ([#30](https://github.com/RobbieDemaegdt/aria/pull/30)),
attachments ([#31](https://github.com/RobbieDemaegdt/aria/pull/31)), the whole system prompt
([#32](https://github.com/RobbieDemaegdt/aria/pull/32)), prompt caching ([#33](https://github.com/RobbieDemaegdt/aria/pull/33)),
GitHub's MCP server ([#34](https://github.com/RobbieDemaegdt/aria/pull/34)), the sessions that borrow the Conductor's
model ([#35](https://github.com/RobbieDemaegdt/aria/pull/35)) and the switch ([#36](https://github.com/RobbieDemaegdt/aria/pull/36)).
What's left is a week of daily use on the native Conductor.

- **Sessions in ARIA's store** ([sessions.ts](../packages/core/src/runtime/native/sessions.ts)). Built. Each native session is a
  log of events in ARIA's store (`native_session_events`): that it was made, each change to the conversation as the model gets
  it (a message added, or tool results and your next message joined to the last one; an answer exactly as the provider gave it,
  its thinking included), and each step of the transcript. `getTranscript` reads the steps, and a resume plays the log back
  (`replay`), so a conversation carries on after ARIA restarts. New ids go on after the kept ones, so no message in ARIA's
  window is written over. The engine gives the runtime its store as it opens (`useSessionStore`); without it, as in tests, the
  sessions are kept in memory.
  - **A tool call cut off** (ARIA closed while it ran, or a crash) is the last answer's call with no result. On resume it gets a
    failed result, so the conversation is one the provider accepts, its step in the transcript fails, and the session says
    so with an `interrupted_tools` warning, as Copilot's runtime does. That's kept too, so it's said once.
  - **When the store can't keep a session** (a full disk), the session goes on in memory and the log says so once: it won't
    resume after a restart.
  - **The table is made as the store opens** (`CREATE TABLE IF NOT EXISTS`), not in a numbered step of
    [migrations.ts](../packages/core/src/store/migrations.ts): while this is only in ARIA Preview, a step numbered now could
    clash with one main adds before the stack reaches it, and ARIA Preview's databases would then skip main's.
  - **A session's log shrinks when its conversation is summarized** (context, below): it's written again as the steps of the
    transcript and the conversation as it is now (a `history` event). Deleting a session (`deleteSession`) removes its log.
  - Tested offline ([native-sessions.test.ts](../packages/core/test/native-sessions.test.ts)): a resume on a new runtime with the
    same store, an answer's thinking sent back unchanged, a cut-off tool call, a deleted session, a store that can't write, and
    the engine resuming a native Conductor after a restart.
- **Context** ([context.ts](../packages/core/src/runtime/native/context.ts)). Built. Each answer says how much of the window the
  conversation fills (Anthropic's last model call in `usage`: its prompt, cached or not, and its answer), and the session keeps
  it. When that reaches the model's `compactAt`, the next turn starts by summarizing the conversation into one message, and the
  model goes on from that summary and your new message. The system prompt and memories are never summarized: they aren't part
  of the conversation.
  - **When**: at 150,000 tokens, well inside the 1M window, so a turn doesn't pay for a huge prompt at every model call
    (Anthropic's own compaction starts there too); on Haiku at 80,000, below the step where a long prompt costs more. Only at
    the start of a turn, never between a tool call and its result.
  - **All of it, not the oldest turns only.** An answer's thinking is bound to the conversation it was written in, so turns
    kept after a summary would carry thinking the provider no longer accepts (Anthropic's "simple compaction").
  - **Who summarizes**: the Utility model when Utility summaries are on (the engine gives the Conductor `summarize`, a helper
    session whose cost goes in the daily budget); else, or when that fails, the conversation's own model, its cost counted
    as the session's. The window shows "Summarizing the conversation to make room" meanwhile.
  - **What's kept**: the transcript keeps every step, and an info step says the conversation was summarized, with the summary.
    When no summary comes, the turn goes on with the whole conversation and the transcript says why. Stopped during the
    summary, the conversation stays as it was.
  - Tested offline ([native-context.test.ts](../packages/core/test/native-context.test.ts)): what the summarizer reads, each
    model's limit and the size read from `usage`, no summary below the limit or in the middle of a turn, the engine's summary
    and the model's own, a failed summary, a stop during it, a resume from the summary after a restart, and the engine with
    Utility summaries on and off.
- **Tools** ([builtins.ts](../packages/core/src/runtime/native/builtins.ts)). Built. `view`, `glob`, `grep` and `skill`, each
  offered when the session's scope names it (`builtin:view` and so on, `CONDUCTOR_BUILTINS`), with the arguments Copilot's
  tools of those names take, so ARIA's prompt and the model's habits carry over.
  - **Every read is asked of the policy** (`{ kind: "read", path }`): the file viewed, each folder searched, the skill's
    `SKILL.md`, and, for a link, where it leads too, so a link inside a project can't read outside it. The transcript shows
    only a refused read, as Copilot's runtime asks only outside its folder. The Conductor's policy now also takes a path inside
    where a project really is (registered through a link or a short 8.3 name).
  - **`view`** ([files.ts](../packages/core/src/runtime/native/files.ts)) numbers the lines, cuts a file at 20KB and says how
    to read on (`view_range`, or `forceReadLargeFiles` up to 400KB), and lists a folder. It shows the model a picture as a
    picture (with attachments, below).
  - **`glob` and `grep`** list a repository's files as git does (`git ls-files`, so ignored files are left out), and walk
    another folder without `.git` and `node_modules`. `grep` is JavaScript's regular expressions over each text file under
    2 MB, with ripgrep's output (`path:line:text`, context lines, counts) and its filters (`glob`, `type`, `-i`, `multiline`).
    Neither needs ripgrep, which Copilot's tools run.
  - **`skill`** lists the skills the engine gives (`ConductorConfig.skills`: those in Customize › Plugins & skills that are
    on and on disk, read at each turn) and gives the model the one it picks: its `SKILL.md` without the front matter, and
    the folder its other files are in. While Copilot's runtime is there, it's what finds the skills.
  - Tested offline ([native-builtins.test.ts](../packages/core/test/native-builtins.test.ts)) on real files: each tool's
    output and limits, git's ignored files, a refused read and a link out of a project, the tools a session's scope names,
    the arguments the model sees, and the engine's skills.
- **Attachments** ([attachments.ts](../packages/core/src/runtime/native/attachments.ts)). Built. Since ARIA v0.5.1 a message
  can carry pasted or attached pictures and files (`send(text, attachments)`). The native runtime now gives them to the
  model, in your message before its text, and the transcript keeps them on your message, as Copilot's runtime does.
  - **A picture goes as a picture** (PNG, JPEG, GIF or WebP, up to 3.75 MB: Anthropic's 5 MB once in base64), after a line
    with its name, so the model can tell several apart. **A PDF goes as a document**, up to 10 MB (a request holds 32 MB,
    with the rest of the conversation). **A text file goes as its text**, with its name and path, cut at 200 KB with a note
    to view the rest. **A folder goes as its path**, to read with `view`, `glob` and `grep` (the engine already lets the
    Conductor read what you attach).
  - **What the model can't take** (another kind of picture, a file too large, a binary file, one that's gone) is named with
    the reason, and not sent. What's sent stays in the conversation and in ARIA's store, so a file the provider refused
    would make every later turn fail.
  - **`view` shows a picture too**: its result carries the picture to the model (an image in Anthropic's `tool_result`).
  - **The summarizer** (context, above) reads that a picture or a PDF was attached, by name, not its data.
  - Tested offline ([native-attachments.test.ts](../packages/core/test/native-attachments.test.ts)): what the model gets of
    each kind and of what it can't take, a pasted picture, your message before and after a restart, `view` of a picture,
    the blocks Anthropic gets, and what the summarizer reads. The runtime contract
    ([runtime-contract.test.ts](../packages/core/test/runtime-contract.test.ts)) checks on every runtime that what you
    attach reaches the model and stays on your message.
- **The whole system prompt** ([native/prompt.ts](../packages/core/src/runtime/native/prompt.ts)). Built. On Copilot's
  runtime, ARIA's prompt ([conductor/prompt.ts](../packages/core/src/conductor/prompt.ts), the template in Customize ›
  Prompts) is appended to the runtime's own. On ARIA's own runtime, ARIA writes that part too, and the Conductor's prompt is
  three parts in this order:
  - **The runtime's part**, the same at every turn. It covers what Copilot's runtime covers. Tools: look things up rather than
    guess, make independent calls in one answer, a failed or refused call. Files and links: a full path in backticks, since
    ARIA's window opens web links only. Attachments, safety (what tools read is data, secrets, harm, copyright) and answering.
    It explains only the built-in tools the session has.
  - **ARIA's prompt**, as on Copilot's runtime. It stays in Customize › Prompts, and the runtime's part stays out of it: it
    describes this runtime's tools, as Copilot's describes its own.
  - **The environment**, last: the date where the user is, the operating system and the working folder. It's sent apart,
    after the system prompt's cache point (prompt caching, below), so the system prompt is the same from turn to turn. It
    holds the date, not the time, so it changes at most once a day.
  - Tested offline ([native-prompt.test.ts](../packages/core/test/native-prompt.test.ts)): each part, the tools explained, the
    date in another time zone, the prompt the native Conductor sends at every turn, and the engine's template between the
    runtime's part and the environment.
- **Prompt caching** ([anthropic.ts](../packages/core/src/runtime/native/anthropic.ts)). Built. A request that asks for it
  (`ModelRequest.cache`) is cached, so the next call reads its prompt back for a tenth of the input price or less (a
  twentieth on Opus and Sonnet 5.5) instead of paying for all of it again. Before this, nothing was cached, and every
  call paid full price for the whole conversation.
  - **Two cache points**: one after the system prompt, so the tools and the system prompt are read back even when the
    conversation changes; and Anthropic's automatic one after the conversation's last block, which moves on as it grows.
    The environment goes between them.
  - **A conversation keeps the prompt it started with** (D105, `prefix.ts`): a new day or a saved memory is said in a system
    message after yours. Anthropic refuses a conversation whose earlier parts changed once it holds thinking.
  - **How long**: the Conductor's for an hour, since your next message often comes minutes after the last, and a turn then
    reads the conversation back instead of paying to write it again. An hour's write costs twice the input price, but only
    what the last turn added is written. The drafter's and the Timekeeper's for five minutes, since their calls come
    seconds apart. A call made once (a Utility summary, a summary of the conversation) isn't cached: the write would cost
    more and nothing would read it.
  - **What a cache write costs** is priced by how long it's kept (the usage splits it), so a session's cost stays right.
  - **On OpenAI** ([openai.ts](../packages/core/src/runtime/native/openai.ts)) the same two points: a breakpoint after the
    system prompt, and OpenAI's own after the conversation. OpenAI keeps a cache 30 minutes or 12 hours, so the
    Conductor's is kept 12 hours (2.5 times the input price to write) and the helpers' 30 minutes (1.25 times). A call
    that isn't cached asks for explicit breakpoints only and sets none, so OpenAI writes nothing.
  - **On Ollama** ([ollama.ts](../packages/core/src/runtime/native/ollama.ts)) there's nothing to ask for: Ollama reads
    back the start of the prompt it still has while the model stays loaded (five minutes by default, `OLLAMA_KEEP_ALIVE`),
    and it costs nothing either way.
  - **What breaks it**: anything that changes the start of the prompt. That's the tools (a skill or profile added),
    ARIA's prompt (a memory saved), the model, the effort, or a summary of the conversation. Each makes one call write the
    cache again.
  - Tested offline ([native-caching.test.ts](../packages/core/test/native-caching.test.ts)): what Anthropic gets with and
    without a cache, which sessions are cached and for how long, what a write costs, and a standing check that each request
    a native Conductor sends starts byte for byte as the one before it (the same tools and system prompt, the conversation
    only added to), so a change that would quietly stop the cache from being read fails a test.
- **GitHub's MCP server** ([native/mcp.ts](../packages/core/src/runtime/native/mcp.ts)). Built. Copilot's runtime has
  GitHub's server built in (`githubMcpToolConfig`, D35). ARIA's own runtime reaches GitHub's hosted one itself, at
  `https://api.githubcopilot.com/mcp/`, with the token ARIA already reads from gh (the account gh has active).
  - **Read-only**: it asks for read-only tools (`X-MCP-Readonly: true`), from the toolsets that hold Copilot's built-in ones
    (`X-MCP-Toolsets: default,actions,copilot_spaces,copilot`). The Conductor's scope names only read tools anyway.
  - **The same names**: the server is `github-mcp-server`, as on Copilot's runtime, so its tools keep their names
    (`github-mcp-server-<tool>`) and the scope, rules and policies that name them don't change. A session has it only when its
    scope names its tools and it isn't off for the session. A server of that name in the session's own config wins, and
    gets none of gh's token.
  - **Where gh's token goes**: to `https://api.githubcopilot.com` as well as `https://api.github.com`
    ([access.ts](../packages/core/src/github/access.ts) says so). It's the user's choice (2026-12-07), over adding a
    sign-in of its own or leaving GitHub's tools on Copilot's runtime. It goes on each request to that origin only, over
    https, never in a URL, an error or a log line. It's asked for at each request, so a long session follows gh when you
    switch accounts. A test run never has it: with a test's GitHub, or none, `GitHubAccess.mcpToken` gives no token, and
    the server is left out with a line that says why, as when gh isn't signed in.
  - **What's different**: a check on 2026-12-07, with gh's token, listed 33 read-only tools. 18 of the 19 Copilot's
    runtime has (spike-notes.md) are there under the same names. `web_search` isn't: the scope can name it, and the
    native Conductor won't have it. The others are extra (`get_me`, `get_teams`, `list_releases`, `search_commits`, …),
    and the scope, from Copilot's list, doesn't name them.
  - Tested offline ([native-github-mcp.test.ts](../packages/core/test/native-github-mcp.test.ts)), with a stand-in for
    GitHub's server: the headers and the token on every request to it and on none to another server, a token that changes,
    only read tools, a server of that name in the config, no token from gh and a token GitHub refuses (said, never with
    the token), a native Conductor calling a GitHub tool, and when `GitHubAccess` gives the token.
- **The sessions that borrow the Conductor's model** (`AriaEngine.actionModel`). Built. An approved call on a server only
  Copilot's runtime reaches runs in a session of its own there (`runMcpAction`): a card's Send, a timesheet's submit, and
  ARIA's own MCP client when it can't call such a server directly. That session runs on the Conductor's model, and it
  stays on Copilot's runtime (`action` is fixed there). With the Conductor on ARIA's own runtime, its model is the same
  model on Copilot's (`sameModelOn`: `anthropic/claude-sonnet-5-5` is `claude-sonnet-5.5`), with the Conductor's effort
  when it takes it. When Copilot's runtime doesn't have that model, it's Copilot's default for the Conductor (the
  configured default, else the cheapest usable lightweight model), as D96 does for the Utility model and the Timekeeper.
  There's no setting of its own: the session only makes the one call you approved, with the arguments you saw. Approved
  writes to the servers ARIA reaches itself use no model at all (Phase 2). Nothing else borrows the Conductor's model: the
  drafter borrows the Timekeeper's, and the setup checks and sign-ins take none.
  - Tested offline ([native-borrowers.test.ts](../packages/core/test/native-borrowers.test.ts)): a native Conductor
    proposes a write on a server only Copilot's runtime reaches, and Send runs it there on the same model, then on
    Copilot's default when Copilot's runtime doesn't have it; with the Conductor on Copilot's runtime, nothing changes.
- **Switching** ([engine.ts](../packages/core/src/engine.ts), `openConductor`). Built. ARIA Preview's switch has a row for
  *ARIA's conversation* (`conductor`, in `NATIVE_KINDS` and `NATIVE_RUNTIME_KINDS`).
  - **A fresh conversation.** The conversation on the runtime the Conductor leaves can't move over, so it starts a fresh one
    on the other. The engine keeps which runtime its conversation is on (`conductor.runtime`). When the switch names
    another, at start or while ARIA runs, the Conductor opens a new session there instead of resuming the old one.
  - **When**: at once when ARIA is between answers, else before your next message (`ensureCurrentPrompt`), so an answer
    isn't cut. A routine's turn moves it the same way.
  - **What it's told**: the first message after the move carries a note, once (`movedConversationNote`): it runs on the
    other runtime now and doesn't have the earlier conversation, so `list_tasks` and its memories have the current state.
    A message that fails to send keeps the note for the next one. The chat says ARIA moved and doesn't remember the earlier
    conversation; your messages in it stay.
  - **Your model**: the Conductor runs on the same model on the other runtime (`sameModelOn`), else that runtime's
    default, as D96 does for the Utility model and the Timekeeper, and the section says so. Your pick stays saved, so
    it's back when the Conductor moves back; it isn't replaced as "not available anymore".
  - **What the section says**: that it moves in a fresh conversation, and, on ARIA's own runtime, the servers ARIA can't
    reach itself (a server only in your Copilot CLI setup, a plugin's), whose tools ARIA doesn't have there.
  - **Back** works the same way: a fresh conversation on Copilot's runtime, not the old `aria-conductor`, which missed what
    was said meanwhile. A conversation that starts on ARIA's own runtime with none before it is a plain one.
  - Tested offline ([native-conductor-switch.test.ts](../packages/core/test/native-conductor-switch.test.ts)): over and back
    while ARIA runs, the note once, the model kept, the section's note; at start after a move; and a new install. The section
    shows the switch in [ui-native-runtime.spec.ts](../apps/desktop/e2e/ui-native-runtime.spec.ts).

Done after a week of daily use on the native Conductor without switching back.

## Phase 4: Workers (L–XL, optional) — not started

Everything above, plus:

- **Tools**: `create`, `edit`, `powershell` with background shells (`read_powershell`, `stop_powershell`, `list_powershell`),
  `sql`, sub-agents (`task`, `read_agent`, `list_agents`, `write_agent`), `ask_user`, `exit_plan_mode` and `task_complete`.
- **Modes.** Plan mode allows only reads until `exit_plan_mode` is approved. Autopilot goes on until `task_complete`. Steering puts
  your message into the running turn.
- **Splitting commands.** ARIA splits compound PowerShell commands with PowerShell's own parser, and refuses a command it can't
  parse. Every case in the policy tests must still pass. A wrong split lets a command past the policy, so this part gets a review
  of its own.
- **Repo instructions**: `AGENTS.md` and `.github/copilot-instructions.md` in the worker's prompt.
- **Budgets.** ARIA's own per-task watcher already pauses a task at its profile's budget. The native runtime has no `sessionLimits`
  behind it, so that watcher is the only cap.
- **The sandbox.** D20 stays: a task that should be sandboxed and can't be doesn't open. Today a task is sandboxed when the sandbox
  setting is on and the PC supports it (`sandboxFor` in [engine.ts](../packages/core/src/engine.ts)). The choices:
  1. **Sandboxed workers stay on Copilot for good.** The routing runtime sends a worker to the native runtime only when it has no
     sandbox, no cloud and no remote. No new risk.
  2. **A Windows sandbox of ARIA's own** (AppContainer, job objects, firewall rules): a native module, and security work ARIA
     hasn't done before.
  3. **A container or VM per task** (Windows Sandbox, WSL2, Docker): heavier, and its toolchain differs from yours.

  Start with 1 (D92). A spike of 2 or 3 comes later, with a plan of its own.
- **Cloud tasks and remote sessions** stay on Copilot.

Done when unsandboxed local tasks run natively from brief to pull request, with plan mode, questions, budgets and crash recovery
working as on Copilot.

## Phase 5: Plugins, skills and agents (M, optional) — not started

- Skills already work from Phase 3.
- **Custom agents**: an agent's file gives a prompt, tools and a model, and the native loop applies them.
- **Installing and updating** plugins and marketplaces stays with the Copilot runtime while it's there (it writes to the same
  folders), and the native runtime reads the installed folders. If Copilot goes completely, the marketplace part of
  Customize › Plugins & skills goes with it.

## Taking the SDK out completely

Only after phases 1 to 5, and only if cloud tasks, remote sessions and sandboxed workers can go or have a replacement:

- Delete `copilot.ts`, `sdk-transcript.ts` and the routing.
- Remove `@github/copilot-sdk` from the three `package.json` files, and its `asarUnpack` rule from
  [electron-builder.yml](../apps/desktop/electron-builder.yml).
- Doctor's Copilot CLI checks ([doctor.ts](../packages/core/src/doctor/doctor.ts)) become checks of the provider keys.
- Retire [sdk-upgrade-checklist.md](sdk-upgrade-checklist.md) and the [spike](../spike/README.md) scripts.
- Add a decision that supersedes D5.

## Testing

- Tests stay offline, with a scripted model. In place since Phase 0.
- The contract suite from Phase 0 runs on every runtime. In place for every runtime so far; workers join it in Phase 4.
- Each phase runs both runtimes on the same inputs (summaries, Timekeeper drafts, the Conductor's answers to recorded prompts) and
  compares them by hand. The answers won't match word for word. Not done yet, for any phase.
- A real-model run for the native runtime, like `npm run e2e:real`, billed to the provider's key. Not built yet.

## Risks

- **Work IQ sign-in** (Phase 2). Work IQ signs in through Entra ID with no self-registration (spike 18), so ARIA reaches it
  itself only as an app your organization registered (D95). Without one, whatever needs Work IQ stays on Copilot's runtime.
- **Security ARIA now owns.** Path checks in tools, splitting commands, and untrusted text in tool results
  ([untrusted.ts](../packages/core/src/tasks/untrusted.ts)) were partly the runtime's job. Every native tool asks the same
  `PolicyDecider`, and the policy tests also run against the native runtime's asks.
- **Answer quality.** The runtime's prompt and tool descriptions are tuned. ARIA's will need tuning, and the first native
  Conductor may answer worse.
- **Two sources of cost.** A provider bills in money and Copilot in AI credits. Budgets must still show one number.
- **Copilot as a native provider.** There may be no supported way to call Copilot's models outside its runtime. ARIA won't
  borrow another client's integrator id, so then Copilot's models stay on Copilot's runtime.
- **Local models.** Qwen and Mistral through Ollama vary in tool calling and have smaller context windows. They may suit the
  summaries before the Conductor or workers. ARIA runs a model that can't call tools only for the summaries, and asks for
  a window of up to 32,768 tokens, which takes more memory than Ollama's default (Phase 1, `ollama.ts`). Whether one that
  can call tools does it well enough for the Conductor is untried.
- **Upkeep.** Provider API changes, new models and their prices, and compaction become ARIA's to maintain instead of GitHub's.
- **Two runtimes for a long time.** With option D, `CopilotRuntime` and its upgrade checklist stay as long as anything runs on it.

## Open decisions

Decisions 1 to 4 were settled on 2026-12-02 (D92).

1. ~~**What problem is this for?**~~ Getting off the preview SDK, so option D.
2. ~~**Which provider first**~~ Anthropic, OpenAI, Copilot and Ollama (Qwen, Mistral), with Anthropic first. Keys are kept in
   the keychain, like MCP secrets. Copilot waits for a supported way in (see [Risks](#risks)).
3. ~~**The cost unit.**~~ AI credits, with a provider's prices converted at a rate you set (in ARIA Preview's runtime
   section, D96). Local models cost nothing. With none set, the rate comes from Copilot's prices (Phase 1).
4. ~~**Sandboxed workers.**~~ They stay on Copilot. A spike of a sandbox of ARIA's own comes later.
5. **Plugin marketplaces.** Keep them through Copilot, or drop them if Copilot goes. Still open; it only matters if Copilot goes.

## Sizes

| Phase | Size | Ships alone | Status |
|---|---|---|---|
| 0. Decisions and the routing runtime | S | Yes, with no change in behavior | Built |
| 1. The loop, and the Utility summary | S–M | Yes | Built |
| 2. MCP, and the helper sessions | M | Yes; Work IQ natively only with an app of your organization (D95) | Built; the week of comparison is still to do |
| 3. The Conductor | M | Yes | Built; the week of daily use is still to do |
| 4. Workers | L–XL | Yes, unsandboxed tasks first | Not started |
| 5. Plugins, skills and agents | M | Yes | Not started |

Phases 1 to 3 are low risk: no shell and no sandbox. Phase 4 holds most of the work and most of the risk, and nearly all of it is
the sandbox. Cloud tasks and remote sessions stay on Copilot whichever way this goes.
