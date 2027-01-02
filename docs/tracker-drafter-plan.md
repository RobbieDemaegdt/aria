# Plan: A tracker draft that doesn't time out with nothing

> Status: built · 2026-12-24 · D98 in [PLAN.md](../PLAN.md). Still to do before a tag: one draft against a real tracker with a large task
> list. It changes **Draft a config…** ([trackers.md](trackers.md#drafting-a-config), [tracker-setup-plan.md](tracker-setup-plan.md)).

## What happens

The draft card says "0 drafts proposed, 0 loaded, none tried" and "Timeout after 360000ms waiting for session.idle". The drafting session
has 6 minutes **in total** (not 6 quiet minutes), and it ran out before the model called `propose_tracker_config` once.

## Causes

Reproduced with ARIA's own `runTrackerDrafter` on the runtime bundled with the Copilot SDK (1.0.22), with a stand-in model and a
stand-in MCP server. `v0.6.0-beta.4` has the same drafting session on Copilot's runtime as main.

1. **A large answer doesn't reach the model.** Above about 20 KB the model gets "Output too large to read at once … Saved to: …" and the
   first 500 characters, and is told to use `grep`, `view` or `jq`. The drafter has none of them ("Tool 'view' does not exist"). A list of
   open tasks passes 20 KB easily. ARIA's own readers already handle such answers (they read the result's `contents` blocks); a model in a
   session doesn't.
2. **The read limit doesn't hold for read-only tools.** The runtime runs a tool marked `readOnlyHint: true` without a permission request,
   so `DrafterPolicy` is never asked: neither the 30 reads nor "the draft is done" stops anything. With a limit of 2, five reads ran.
3. **A failure leaves no trace.** The session is deleted, ARIA logs nothing about it, and the card only says it timed out.

The likely chain: the model can't see the data, reads again, nothing stops it, and the clock ends the session. That is an inference. What
the model did in the failed run can't be recovered, and whether that server marks its tools read-only and how fast it answers are unknown.

## The fix

### 1. A sample of each large answer

A post-tool hook on the drafter's session replaces what the model gets. The hook still has the whole answer (checked up to 600 KB). A new
pure module, `packages/core/src/trackers/draft/sample.ts`, makes the replacement:

- Up to 16 KB: the answer as it is.
- Larger JSON (after `resolveJsonRefs`, as ARIA's readers do): every key, the first 3 items of each list with the number left out, long
  texts cut. For short fields, the different values across all items, which the config needs for `closedStatuses` and `statusRank`.
- Larger text that isn't JSON: its start, and a note.
- The result is never over 16 KB.

The drafter's instructions get one line: long answers are shortened, ARIA reads the whole answer itself when it tries the config, so
don't read again to see more. Try it doesn't change.

Not chosen: turning the runtime's large-output handling off (one line, but a 600 KB answer then goes into the model's context whole), or
giving the drafter `view` and `grep` for the saved file (file tools in a session that reads a server's untrusted text, and paging through
a file takes model turns, which is what it is short of).

### 2. Limits that hold

- A pre-tool hook on the drafter's session asks `DrafterPolicy` about every MCP call, read-only or not. A hook that allows a call also
  skips the permission request (checked), so each read counts once.
- After 5 minutes with no proposal, further reads are refused: "Time is nearly up: propose the config with what you have."

### 3. Say what happened

- The hard limit goes from 6 to 10 minutes. Try it runs inside the proposal call, so its reads count against it.
- While it drafts, the card shows the number of reads and the last one.
- A failure says, for example, "No draft after 10 minutes: 14 reads, the last `list_my_issues` (33 KB)".
- Each tool call of the drafter goes to ARIA's log: name, size and time, never the answer.

### 4. The Timekeeper

It runs on the same session code, so its model gets the same 500 characters of a large answer. It needs every item, not a sample: raise
`largeOutput.maxSizeBytes` to 200 KB for its session (checked with 33 KB).

## Where it goes

| File | Change |
| --- | --- |
| [runtime/types.ts](../packages/core/src/runtime/types.ts) | Two optional fields on the drafter's request: `beforeTool` and `shapeResult`. |
| [runtime/copilot.ts](../packages/core/src/runtime/copilot.ts) | `runReadSession` puts them in `hooks`; the Timekeeper's `largeOutput`; the time limit. |
| [trackers/draft/](../packages/core/src/trackers/draft/) | `sample.ts` (new), `drafter.ts` (both fields, progress, the error), `prompt.ts` (the line). |
| `packages/protocol` and the draft card | The progress line. |
| [trackers.md](trackers.md#drafting-a-config) | Shortened answers and the time limits. |

The hooks go in only for the drafter: `TimekeeperPolicy` expects a server name that a pre-tool hook doesn't get. ARIA's own runtime (on
`preview`) cuts an answer at 100,000 characters, not 20 KB; it can use `sample.ts` later.

## Tests

- `sample.ts`: a long list keeps every key and every status value; `$id`/`$ref` answers; plain text; never over 16 KB.
- The drafter: a read past the limit or the 5 minutes is refused, including a read-only one.
- The runtime: only the drafter's session has the hooks; the Timekeeper's has the larger limit.
- One draft against a real tracker with a large task list, before tagging.

## Shipping

Fix on main, merge main into `preview`, tag the next pre-release there (D97). The merge also brings 0.5.3's direct MCP calls to
`preview`: until then, each Try it read on a server ARIA can't reach itself takes a model turn, which eats into the time limit. The change
gets a row in the decisions log when it is built.
