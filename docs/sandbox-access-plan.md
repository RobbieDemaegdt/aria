# Plan: Tasks that can reach what they need

> Status: Phase A built · 2026-12-02, as D87 in [the decisions log](../PLAN.md#03-decisions-log). C3 and C4 done the same day; the rest
> of Phase C waits for decisions 3 and 4 (see [What was built](#what-was-built)).
> Phases B and C need the choices under [Decisions to make](#decisions-to-make) first.

## Context

A task runs in the runtime's sandbox (D20, [PLAN.md](../PLAN.md) §4.8 and Phase 10). Its commands can change only its worktree, its
network reaches the hosts in Customize › Permissions (package registries, `github.com` and `api.github.com` by default), loopback is
blocked, and the user's credentials can never be granted ([sandbox.ts](../packages/core/src/policy/sandbox.ts) `CREDENTIAL_LOCATIONS`,
`reachesSecrets`). Since Phase 10, a blocked path or host can become a card: allow once, for the task, or always.

That keeps a task from doing harm. It also keeps a task from getting things it needs, and the task then asks you to do the work for it.
Two tasks from 2026-11-30 and 2026-12-01 show how:

1. **A pull request comment.** The message linked a comment on a pull request in the upstream repository of the project, which is a fork,
   and asked for a plan to resolve it. The task answered: *"GitHub is unavailable in this sandbox … Please paste the text of the linked
   comment"*.
2. **A branch to review.** The message, sent in Chats, linked a branch of a repository that isn't a project in ARIA, and asked for a
   summary. The task started in an empty folder, ran `gh api …/branches/<branch>`, got *"open …\GitHub CLI\hosts.yml: Access is denied"*,
   and asked you to *"update that path's policy"* and to *"provide a checkout of the branch inside this workspace"*.

## What went wrong

The transcripts of those two tasks show five causes. Only the second and third are sandbox limits. The others are ARIA telling the task
the wrong thing or starting it in the wrong place.

1. **The brief says there is no GitHub access, but there is.** `environmentRules` ([brief.ts](../packages/core/src/tasks/brief.ts)) tells
   every sandboxed task *"the network only reaches package registries (so there's no GitHub access …)"*. Yet `workerScope`
   ([scope.ts](../packages/core/src/integrations/scope.ts)) gives tasks the GitHub MCP server's read tools (`pull_request_read`,
   `issue_read`, `get_file_contents`, …; D35). These tools run in the runtime, outside the sandbox. Neither task tried them. One reasoned
   that using them would be *bypassing* the sandbox. The first task would have found the comment with `issue_read`.
2. **`gh` can't start in the sandbox.** gh reads `hosts.yml` when it starts, and that file sits in a credential location the sandbox never
   grants. So every `gh` command fails, even though the default hosts and rules ([defaults.ts](../packages/core/src/policy/defaults.ts):
   `api.github.com`, `gh workflow run`, `gh run rerun`) are written as if it works. The runtime then adds *"ask the user to review their
   sandbox policy"*, which sends you to change a policy ARIA will refuse to change.
3. **A task can only get a ref that is already local.** `createWorktree` ([worktrees.ts](../packages/core/src/tasks/worktrees.ts)) starts
   from `refs/heads/<base>` or `refs/remotes/origin/<base>` and never fetches. Inside the sandbox, `git fetch` has no credentials and can't
   write `refs/remotes`. A branch or pull request head that isn't fetched yet can't be reached at all.
4. **A message that names a repository still starts in Chats.** Chats is an empty scratch folder with no repository. The brief still says
   *"working in a dedicated worktree on branch (new) (base: default)"* ([templates.ts](../packages/core/src/prompts/templates.ts)), so the
   task looks for a checkout that was never made.
5. **Other blocks in the same transcripts, beyond GitHub:**
   - The built-in `glob` and `grep` tools returned *"No files matched"* and *"No matches found"* 15 times inside the worktree, while
     PowerShell listed the same files. The likely cause is that the runtime's search program can't be read in the sandbox, but that
     isn't checked yet. A tool that silently finds nothing is worse than a tool that fails.
   - `dotnet test` waited 300 s and failed: *"vstest.console process failed to connect to testhost process"*. VSTest talks over a
     loopback socket, and the sandbox blocks loopback (`blockedHosts` in `sandboxSpec`).
   - A private NuGet feed on `nuget.pkg.github.com` was unreachable. Restore fell back to nuget.org (`RestoreIgnoreFailedSources`).

## The concept

**The sandbox confines what a task runs. ARIA fetches what a task needs.**

Today there are only two answers: a task reaches a thing from inside the sandbox, or it asks you. This plan adds a third way and fixes
how the task is told about all three:

| Lane | What it covers | Who does it | What the sandbox gives up |
| --- | --- | --- | --- |
| **Brokered** | GitHub content (PRs, comments, reviews, issues, files, CI logs) and git refs (branches, PR heads) | ARIA, outside the sandbox, as you, through a fixed set of read-only operations | Nothing: no token or git credential enters the sandbox, and results come back as text marked untrusted |
| **Granted** | Exact paths and hosts | The sandbox, after a card (Phase 10), now also per project | The one path or host you approved |
| **Trusted project** | Loopback for tests and dev servers, or no runtime sandbox at all | You, per project, with a confirmation | What that project's profile says. ARIA's rules and the hard rules still apply |

The task is also told, in its brief, which lane covers what. When something is blocked, it asks ARIA through a tool, not you in free
text.

## Phase A: Tell the truth, start in the right place (S)

This phase adds no new trust boundary. It covers most of the two reported cases on its own.

- **A1. A brief that matches the task's sandbox.** `environmentRules` gets told what the task really has, and replaces the GitHub sentence
  with one like this: *"GitHub: read pull requests, comments, issues and files of any repository with the GitHub tools (`pull_request_read`,
  `issue_read`, `get_file_contents`, …). `gh` isn't signed in here and `git fetch` can't run; don't ask the user to change the sandbox."*
  When you've set GitHub's tools to Never for tasks (Customize › Integrations), the sentence says that instead. The default template gets a
  `{{workspace}}` line, so a Chats or folder task reads *"an empty scratch folder, no repository"* rather than "a dedicated worktree on
  branch (new)". A custom template without the variable keeps working.
- **A2. `gh` fails clearly.** The init script sets `GH_CONFIG_DIR` to an empty folder of ARIA's under `dirs.sandbox`, which is read-only to
  the task so it can't plant aliases there. gh then starts and says it isn't signed in, instead of *"Access is denied"* on a credential
  path. The policy keeps resolving aliases from your own gh config (`ghConfigFile` in ARIA's process), so the hard rules read gh the
  stricter way, as they do now.
- **A3. Start in the project the message names.** When a `start_task` in Chats has a brief that names a GitHub repository, ARIA doesn't
  start it there. It looks for a project with that `owner/repo` (or that is a fork of it: the fork parent comes from ARIA's GitHub client
  and is kept in the repo registry). Found, the task starts there. Not found, the tool answers the Conductor: *"clone it first
  (`clone_repo`), then start the task there with `base`"*. `clone_repo` already checks that your own message named the repository.
- **A4. What to do when blocked.** The brief adds: *"If something you need is outside the worktree, use the GitHub tools (later also
  `fetch_ref` and `request_access`); don't ask the user to paste content or make a checkout. If you still can't get it, say what you
  couldn't reach in your summary."*
- **A5. A doctor check, "Tasks' sandbox".** It reports: the sandbox is supported and on; GitHub's read tools are in the worker scope and
  not set to Never; gh is signed in for ARIA itself.
- **Tests.** `environmentRules` and `renderBrief` for sandboxed, unsandboxed, Chats and folder tasks; `workerScope` keeps GitHub's read
  tools; `start_task` from Chats with a repository URL goes to the project, or answers with the clone hint; the init script has
  `GH_CONFIG_DIR` pointing at a read-only folder.

## Phase B: ARIA as the broker (M)

- **B1. `read_github`, a worker tool.** It is a custom tool that runs in the engine through `GitHubClient`
  ([client.ts](../packages/core/src/github/client.ts)), so the token stays in [access.ts](../packages/core/src/github/access.ts)'s memory.
  - Input: a github.com URL (a pull request, `#issuecomment-…`, `#discussion_r…`, `#pullrequestreview-…`, an issue, a commit, a compare,
    `tree/<ref>`, `blob/<ref>/<path>`, an Actions run or job) or the same as fields (`owner`, `repo`, `kind`, `number`, `id`, `ref`, `path`).
  - Output: the text that matters, size-capped and wrapped in the untrusted markers ([untrusted.ts](../packages/core/src/tasks/untrusted.ts)).
    For a comment, that is author, date, body, and for a review comment the file, the line and its thread. A job log comes through
    [logs.ts](../packages/core/src/github/logs.ts).
  - Only GET, only `api.github.com`, with the client's existing offline, rate-limit and account-switch handling.
  - Scope (decision 1): reads are automatic for the project's own repository, its fork parent, and repositories your own message to ARIA
    named (the same grounding as `groundedPaths`). Any other repository gets a card: once, or for this task.
  - Why a tool when GitHub's MCP server is already there: it fills gaps (one comment by its id, a review thread with its file and line,
    job logs), it works when you've set the MCP tools to Never for tasks, and it lets ARIA apply the narrower scope above.
- **B2. `fetch_ref`, a worker tool.** ARIA runs `git fetch --no-tags --no-recurse-submodules <remote> <ref>` in the project's repository,
  outside the sandbox, with your git credentials.
  - Allowed remotes: the project's own remotes, or its fork parent.
  - Destination: `refs/remotes/<remote>/<branch>`, or `refs/aria/pull/<n>` for a pull request head. Never `refs/heads`, never a config
    change.
  - Hardening: the ref name is checked with `git check-ref-format`, and the fetch runs with `-c core.hooksPath=<empty ARIA folder>`,
    `-c protocol.file.allow=never` and `-c protocol.ext.allow=never`.
  - Result: the commit SHA and how to read it (`git log`, `git diff`, `git show <ref>`). The objects land in the shared object store the
    task can already read.
- **B3. Fetch before the start.** When your message has GitHub links, ARIA resolves them before the task's first turn. A comment, pull
  request or issue goes into the brief's Extra context, quoted, untrusted, with its URL. A `tree/<branch>` or pull request link is fetched
  (B2) and becomes the base. `start_task`'s `base` then also takes `origin/<branch>`, `pr:<n>` or a URL. A review-only task can start
  detached on that ref.
- **B4. `request_access`, a worker tool.** It gives a task one structured way to say what it needs: `{ kind: github | ref | path | host,
  target, why }`. ARIA serves it itself (B1, B2), or turns it into the Phase 10 card (a path or host: once, for the task, always). This
  replaces an `ask_user` asking you to paste something or make a checkout. A fixed refusal (credentials, protected `.git` files, too
  broad) comes back with its reason and what to do instead.
- **Tests.** Built on the existing ones: the mocked client ([mock-github.ts](../packages/core/test/mock-github.ts)), injection cases like
  [github-injection.test.ts](../packages/core/test/github-injection.test.ts), fetches into temporary repositories like
  [worktrees.test.ts](../packages/core/test/worktrees.test.ts), scope (own repo, fork parent, named, other → card), and refusals (a ref
  outside the namespace, a `file://` or `ext::` remote, a hooks path). [no-network.test.ts](../packages/core/test/no-network.test.ts)
  stays green.

## Phase C: A sandbox profile per project (M)

- **C1. Task sandbox, per project.** There are three profiles:
  - **Strict**, today's sandbox and the default.
  - **Strict + local connections**: loopback, for `dotnet test`, dev servers and Playwright.
  - **Off**, for a trusted project: no runtime sandbox, ARIA's rules decide each command, and the hard rules hold.

  The global switch in Customize › Permissions becomes the default for new projects. The task card and session header show the profile.
  A looser profile needs a confirmation that says what it opens. The code notes that Windows needs local-network access to allow
  loopback, so on Windows this profile may also open the LAN; the spike checks this.
- **C2. Hosts and read paths per project.** Phase 10's persistent exceptions get an optional project scope, for example one org's private
  package feed for that org's repositories only.
- **C3. The runtime's own tools work in the sandbox, or aren't offered.** A spike finds why `glob` and `grep` return nothing in a sandboxed
  worktree, and grants read-only what they need. If that can't be done, they leave `WORKER_BUILTINS` for sandboxed tasks, and the brief
  points at `Select-String` and `Get-ChildItem`.
- **C4. The spike first.** Without model calls where possible, it checks four things:
  1. What the runtime's sandbox can allow for loopback alone.
  2. Whether `dotnet test` passes with it.
  3. What `glob` and `grep` need.
  4. That a project's profile reaches a resumed session.

  The findings go in [spike-notes.md](spike-notes.md).

## Phase D: Check and roll out (S)

- Scripted UI specs (no credits) for both cases. A pull request comment link: the task reads it and asks nothing. A branch link in Chats:
  the task starts in the right project, or after a clone, on that ref. Also one spec where a fixed refusal still refuses.
- One real-runtime probe of each case, run on purpose only, because it spends credits.
- Update §4.8, §5.4, the README's safety paragraph, and add the decisions to §0.3. Each phase gets a switch while it rolls out. Turning
  it off brings back the behaviour before that phase, without touching your rules or sandbox settings.

## Decisions to make

1. **Broker scope.** Automatic for related and named repositories, with a card for any other (recommended). Or every repository your
   account can see, as GitHub's MCP reads do today (D35).
2. **GitHub's MCP reads for tasks.** Keep D35 as it is (recommended for now), or narrow it to the same scope as `read_github` once B1 is
   built.
3. **Sandbox Off per project.** Allowed, with a confirmation and a visible badge (recommended), or only the global switch.
4. **Local connections.** Offered per project after the spike says exactly what it opens (recommended), or not at all.
5. **Default hosts.** Drop `github.com` and `api.github.com` from the sandbox's default hosts once the broker is there. Nothing in the
   sandbox can sign in to them, so they only widen where a task can send data (recommended).

## Considered and not chosen

- **Give the sandbox gh's sign-in** (`hosts.yml`, Credential Manager) **or a `GH_TOKEN`.** Your token can push and merge, so "a sandboxed
  task doesn't push" and "no merging" would rest on the model behaving, and a token inside the sandbox can be sent to any allowed host.
  A fine-grained read-only token is narrower. But ARIA can't create one, you'd rotate it by hand, and it still leaks if a task sends it
  out.
- **Let tasks open github.com pages** (`web_fetch`, which isn't in `WORKER_BUILTINS` today). A PR page is large and loads its comments
  late, so a task gets less than the API gives, and a page fetch can't be limited to a repository scope.
- **Turn the sandbox off globally.** That is possible today, but it gives up the confinement for every project to fix one. C1's per-project
  profile is the narrow version.

## What was built

### Phase A

Built as planned, with these differences:

- **A1 and A4 are one set of brief lines.** `environmentRules` ([brief.ts](../packages/core/src/tasks/brief.ts)) gets the GitHub read
  tools from the tasks' scope (`githubTools` in `computeScopes`, [rules.ts](../packages/core/src/integrations/rules.ts): GitHub's read
  tools whose rule for Tasks is Auto or Ask). It names them by the names the worker sees (`<server>-<tool>`), at most four, usual
  readers first. An unsandboxed brief names them too, without the sandbox's lines. When the scope isn't known, the brief says nothing
  about GitHub either way.
- **A2 also takes a grant away.** Your gh `config.yml` was readable to sandboxed tasks so that their gh could read it. Nothing reads it
  there any more, so it's no longer granted.
- **A3 refuses code links only.** A link to a repository's page, a branch (`tree/…`) or a file (`blob/…`) in a Chats brief is refused,
  in `start_task` and in New session ([repo-links.ts](../packages/core/src/tasks/repo-links.ts)). A link to a pull request, an issue or a
  comment isn't, since a task reads those with its GitHub tools. A fork is found by the `upstream` remote ARIA already reads
  (`Project.upstream`), not through the GitHub API. `start_task`'s `repo` says that Chats has no repository. A base branch that isn't
  there now says to fetch it ([worktrees.ts](../packages/core/src/tasks/worktrees.ts)).
- **A5 is one new check, GitHub for tasks** (`task_github`, [doctor.ts](../packages/core/src/doctor/doctor.ts)), read from the
  integrations state. Whether the sandbox is on and whether gh is signed in were already the Task sandbox and GitHub CLI checks.
- **Not checked with a real task.** [sandbox-access.test.ts](../packages/core/test/sandbox-access.test.ts) and the updated tests cover the
  brief, the init script, the links, the refusals and the doctor's check. The scripted runtime has no GitHub server, and no real Copilot
  session ran.

### C4: the spike

Spike 17 ([17-sandbox-access.ts](../spike/src/17-sandbox-access.ts)) made no model calls. It ran the runtime's tools itself, in a worktree
sandboxed by ARIA's own `sandboxSpec`. The findings, in [spike-notes.md](spike-notes.md#sandbox-access-17):

1. **Loopback alone.** Taking loopback out of `blockedHosts` opens this PC's loopback services to a task, on any port, through the
   sandbox's proxy. It doesn't open the LAN: with `allowedHosts` set, a LAN address stays blocked, both directly and through the proxy.
   So the worry in C1 doesn't hold. `allowLocalNetwork: false` can't be used on Windows while there are host rules, because the proxy
   itself needs local-network access.
2. **`dotnet test` doesn't pass with it.** vstest.console and its testhost both run in the sandbox and talk over loopback. With any
   host rules, the sandbox refuses direct connections, including one sandboxed process connecting to another. Only "no host rules at
   all" let the test pass, and that also opens the LAN and every internet host. So "Strict + local connections" as C1 describes it
   wouldn't run `dotnet test`. A task's own dev server, and the tests or browser that talk to it, need the same connections between
   sandboxed processes, so they are likely blocked the same way (not tried).
3. **`glob` and `grep`** need read access to the runtime's own ripgrep folder, nothing else (C3, below).
4. **Resume.** The runtime doesn't keep sandbox settings with a session. ARIA already sends them every time it opens one, so a profile
   reaches a resumed task.

For decision 4, that leaves two different things to offer: loopback to this PC's services (narrow, and it works), and processes in the
sandbox talking to each other (which today's runtime can only give with no host rules). The default and the profiles are unchanged.

### C3: `glob` and `grep` in the sandbox

Built as planned: the sandbox grants what they need.

- **The cause.** Both tools run the runtime's own ripgrep, which the sandbox didn't grant. They then report "No files matched" or "No
  matches found" as a successful result.
- **The grant.** `AgentRuntime.sandboxToolPaths()` finds the ripgrep folder of the runtime ARIA runs (`runtimeSearchDirs`,
  [copilot.ts](../packages/core/src/runtime/copilot.ts)). `sandboxSpec` grants it read-only, through its new `runtimeTools` option
  ([sandbox.ts](../packages/core/src/policy/sandbox.ts)). Where the folder is:
  - the bundled runtime, in packaged ARIA, a checkout, or the SDK's own default: `<package>\ripgrep`;
  - a Copilot CLI install: each version's folder under `%LOCALAPPDATA%\copilot\pkg`.
- **The fallback.** If ARIA finds no such folder, for example after the runtime package changes its layout, a sandboxed task isn't
  offered `glob` and `grep` (`withoutSandboxSearch`, [scope.ts](../packages/core/src/integrations/scope.ts)). Its brief then says to use
  `Get-ChildItem -Recurse -File -Filter` and `Select-String` (`SHELL_SEARCH_RULE`, [brief.ts](../packages/core/src/tasks/brief.ts)).
  An unsandboxed task keeps both tools.
- **Checked** with the real runtime by spike 17's search group: ARIA's spec with the grant finds the files and lines. Also covered by
  [sandbox-access.test.ts](../packages/core/test/sandbox-access.test.ts): the lookup for both layouts, the read-only grant (also for a
  folder project), the dropped missing folder, and a task's tools and brief with and without the folder.
- **Not checked:** a real task with a model, and the Copilot CLI install's layout, which this SDK can't run (protocol 4).
  [sdk-upgrade-checklist.md](sdk-upgrade-checklist.md) now reruns the search group after an SDK bump.

## Until Phase B

A task still can't fetch a branch itself. For a branch that isn't in the project yet:

1. Ask ARIA to clone the repository (`clone_repo`), if it isn't a project.
2. Fetch the branch in a terminal (`git fetch origin <branch>`).
3. Start the task in that project with the branch name as its base. Once the branch is fetched, ARIA finds it as `origin/<branch>`.
