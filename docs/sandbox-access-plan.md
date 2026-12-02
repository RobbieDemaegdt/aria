# Plan: Tasks that can reach what they need

> Status: Phases A to D built · 2026-12-02, as D87 to D90 in [the decisions log](../PLAN.md#03-decisions-log) (see
> [What was built](#what-was-built)). [Decisions](#decisions) made · 2026-12-02. Left: taking the rollout switches out once the new
> behaviour has held up in use.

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
| **Brokered** | GitHub content (PRs, comments, reviews, issues, files, CI logs) and git refs (branches, PR heads) | Outside the sandbox, as you, read-only: GitHub's MCP server in the runtime for content (D35), ARIA for refs (Phase B) | Nothing: no token or git credential enters the sandbox |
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

## Phase B: ARIA fetches refs (M)

GitHub's MCP server, which comes with the runtime, already gives tasks what ARIA would otherwise broker for GitHub content: pull requests
with their reviews and review comments (`pull_request_read`), issues with their comments (`issue_read`), files at any ref
(`get_file_contents`), commits, branches and CI job logs (`get_job_logs`). Phase A points tasks at them, and they stay as D35 has them
(decisions 1 and 2). What no tool does is put a ref into the task's repository, so that is what this phase builds.

- **B1. `read_github`: not built** (decision 1). If a real gap shows up (a task that can't get what it needs with the MCP reads), a narrow
  read is added then: automatic for the project's own repository, its fork parent and repositories your own message to ARIA named (the
  same grounding as `groundedPaths`), with a card for any other. See [Considered and not chosen](#considered-and-not-chosen).
- **B2. `fetch_ref`, a worker tool.** ARIA runs `git fetch --no-tags --no-recurse-submodules <remote> <ref>` in the project's repository,
  outside the sandbox, with your git credentials.
  - Allowed remotes: the project's own remotes, or its fork parent.
  - Destination: `refs/remotes/<remote>/<branch>`, or `refs/aria/pull/<n>` for a pull request head. Never `refs/heads`, never a config
    change.
  - Hardening: the ref name is checked with `git check-ref-format`, and the fetch runs with `-c core.hooksPath=<empty ARIA folder>`,
    `-c protocol.file.allow=never` and `-c protocol.ext.allow=never`.
  - Result: the commit SHA and how to read it (`git log`, `git diff`, `git show <ref>`). The objects land in the shared object store the
    task can already read.
- **B3. Fetch before the start.** When your message links a branch (`tree/<branch>`) or a pull request, ARIA fetches it (B2) before the
  task's first turn, and it becomes the base. `start_task`'s `base` then also takes `origin/<branch>`, `pr:<n>` or a URL. A review-only
  task can start detached on that ref. A comment, pull request or issue isn't copied into the brief: the task reads it with the GitHub
  tools, as its brief tells it to.
- **B4. `request_access`, a worker tool.** It gives a task one structured way to say what it needs: `{ kind: ref | path | host, target,
  why }`. ARIA fetches a ref itself (B2), and turns a path or host into the Phase 10 card (once, for the task, always). This replaces an
  `ask_user` asking you to paste something or make a checkout. A fixed refusal (credentials, protected `.git` files, too broad) comes back
  with its reason and what to do instead; for a github.com host, that is to use the GitHub tools.
- **B5. Drop the GitHub hosts from the defaults** (decision 5). Once B2 is built, `github.com` and `api.github.com` leave
  `DEFAULT_ALLOWED_HOSTS` ([defaults.ts](../packages/core/src/policy/defaults.ts)). Nothing in the sandbox can sign in to them (gh isn't
  signed in since A2, and git has no credentials there), so they only widen where a task can send data.
  - A stored host list that is still exactly the shipped defaults loses them on upgrade, the way `LEGACY_DEFAULT_HOSTS` was upgraded
    ([settings.ts](../packages/core/src/policy/settings.ts)).
  - A list you've changed keeps them, since the stored list doesn't say who added a host. Customize › Permissions then says they're no
    longer needed, with a button to remove them.
  - Hosts you allowed on a card stay. The `gh workflow run` and `gh run rerun` rules stay for unsandboxed tasks, and the comment on
    `DEFAULT_ALLOWED_HOSTS` stops saying gh commands need these hosts.
- **Tests.** Fetches into temporary repositories like [worktrees.test.ts](../packages/core/test/worktrees.test.ts); refusals (a ref outside
  the namespace, a `file://` or `ext::` remote, a hooks path); `request_access` for each kind and its fixed refusals; the hosts upgrade (the
  shipped list loses both, a changed list keeps them). [no-network.test.ts](../packages/core/test/no-network.test.ts) stays green.

## Phase C: A sandbox profile per project (M)

- **C1. Task sandbox, per project.** There are three profiles:
  - **Strict**, today's sandbox and the default.
  - **Strict + local connections**: loopback, for `dotnet test`, dev servers and Playwright. Offered only once the spike says exactly
    what it opens (decision 4).
  - **Off**, for a trusted project (decision 3). Only the runtime sandbox goes, the fence around files and network. ARIA's rules still
    decide each command, the approve-as-you-go model of Claude Code and Copilot CLI, the same as the global switch gives today:
    - tests, builds, git basics and read-only commands in the worktree run on their own;
    - other commands, and anything outside the worktree or on the network, ask with a card (once, for this task, or always);
    - destructive commands ask every time;
    - pushing to a default branch, merging and deleting remote branches stay refused (the hard rules).

  The global switch in Customize › Permissions becomes the default for new projects. The task card and session header show the profile,
  and Off shows as a badge. A looser profile needs a confirmation that says what it opens. The code notes that Windows needs local-network
  access to allow loopback, so on Windows the local-connections profile may also open the LAN; the spike checks this.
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

## Decisions

Made 2026-12-02.

1. **No broker for GitHub content.** GitHub's MCP server already reads it for tasks, so ARIA's own `read_github` (B1) isn't built. If a
   gap shows up, a narrow read is added then, with the related-and-named scope (automatic for the project's own repository, its fork
   parent and repositories you named, a card for any other).
2. **GitHub's MCP reads for tasks stay as D35 has them:** every repository your account can see, under your rules for Tasks in
   Customize › Integrations.
3. **Sandbox Off per project: yes,** with a confirmation and a visible badge (C1). Off removes the runtime sandbox only: ARIA's rules and
   the hard rules still decide each command.
4. **Local connections: per project,** offered once the spike says exactly what they open (C1, C4). After the spike: **loopback only**.
   A task reaches this PC's services; `dotnet test` and a dev server the task starts itself need Off.
5. **`github.com` and `api.github.com` leave the default hosts** once ARIA fetches refs for tasks (B5).

## Considered and not chosen

- **ARIA's own GitHub reader for tasks** (`read_github`, through `GitHubClient`, with its own scope and the untrusted markers). It would
  have filled small gaps (one comment by its id, a review thread with its file and line) and worked when you set GitHub's MCP tools to
  Never for tasks. GitHub's MCP server already covers what the two reported tasks needed, so it waits for a gap that shows up in use
  (decision 1).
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

### Phase B

Built as planned, with these differences:

- **The worker gets tools of ARIA's for the first time.** `WorkerConfig.tools` carries them, and the session's `availableTools` names
  them (`custom:fetch_ref`, `custom:request_access`). They run in ARIA's process, outside the sandbox. A local task in a git project gets
  `fetch_ref`, sandboxed or not, and a sandboxed local task (in Chats too) gets `request_access`. Cloud tasks get neither. The brief names
  only the tools the task has ([brief.ts](../packages/core/src/tasks/brief.ts)).
- **B2 lives in [refs.ts](../packages/core/src/tasks/refs.ts)** and takes a github.com link (`tree`, `blob`, `commits`, `pull`),
  `<remote>/<branch>`, a branch name (origin's) or `pr:<n>` / `pr:<remote>/<n>`. A link's repository has to be one of the project's
  remotes. A remote has to be https or ssh, and the fetch runs with `protocol.file.allow=never`, `protocol.ext.allow=never`, an empty
  `core.hooksPath` in ARIA's data, fsmonitor and auto-gc off, and no sign-in prompt (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`).
  A pull request head goes to `refs/aria/pull/<remote>/<n>`, so two remotes' pull requests don't collide. A branch called `HEAD` is
  refused.
- **B3 fetches when the task starts, not when a message has a link.** Only a base that isn't here is fetched: a branch name that is local
  or origin's starts as before, without network. One that isn't is fetched from origin, else from upstream. A task on a pull request
  has the project's default branch as its base (so its own pull request targets that) and starts from the head. There's no detached
  start: the task's `aria/` branch starts at the head, which reads the same for a review. New session takes the same forms as
  `start_task`. A cloud task's base stays a branch name. The A3 refusal for a fork now says `base: "upstream/<branch>"`.
- **B4 asks ahead, for the task.** `request_access` for a path or a host raises the sandbox's card through the task's policy, marked as
  asked ahead (`standing`). There's nothing to approve once, so the card offers this task or always. Once you approve, the path goes into
  the task's `allowedPaths`, or the host into its new `allowedHosts`, and ARIA puts the widened sandbox on the running session
  (`WorkerHandle.updateSandbox`). Loopback and GitHub's hosts are refused with what to do instead, and so are credential folders, ARIA's
  data and too-broad paths. A refusal that used to say "allow this path in Customize › Permissions" now says to use `request_access`.
- **B5 as planned.** A stored host list that is still one of the shipped default lists (with or without GitHub's hosts) follows the
  defaults. Customize › Permissions shows a note with **Remove them** when a list you changed still has them.
- **No rollout switch here.** Phase D added it: Customize › Permissions › Rolling out › Fetch branches and pull requests for tasks.
- **Not checked with a real task.** [sandbox-broker.test.ts](../packages/core/test/sandbox-broker.test.ts) fetches from local
  repositories that stand in for GitHub (a fork with an upstream and a pull request ref), and checks that a repository's hook doesn't
  run. The scripted runtime plays the tool calls and the cards. No real Copilot session ran. `updateSandbox` calls the runtime's
  `options.update` mid-turn, the same call that sets the sandbox when a session opens; no spike checked it mid-turn.

### Phase C: C1 and C2

Built as planned, with these differences:

- **Where you set it.** Customize › Permissions has a new section, **Sandbox per project**: pick a project, then Default, Strict,
  Strict + local connections or Off, and hosts and paths for its tasks only. The settings live in ARIA's settings (`sandbox.projects`,
  [settings.ts](../packages/core/src/policy/settings.ts)), not on the project, so a project ARIA scans again keeps them. A project
  without its own setting follows **Run tasks in the sandbox**, new or not: Default shows which one that is (Strict or Off).
- **Local connections are loopback only** (decision 4, after C4). `sandboxSpec` stops blocking `localhost`, `127.0.0.1` and `::1`
  (`localConnections`, [sandbox.ts](../packages/core/src/policy/sandbox.ts)); the allowed hosts stay a filter, so the LAN stays
  blocked, and with no allowed hosts there's still no network at all. So C1's worry about Windows opening the LAN doesn't apply. The
  brief tells the task what's open and that processes it starts in the sandbox can't connect to each other. `request_access` for
  loopback says it's open already, or that you can allow it for the project.
- **Looser asks first.** Strict → Strict + local connections → Off. The engine refuses a looser setting without `confirm`, and the
  window asks with what it opens (`SANDBOX_PROFILE_OPENS`, one text for both). Going back to Default can be looser too: with the switch
  off, Default is Off. Each change goes in the digest.
- **Shown where you look.** A task records the setting its session opened with (`Task.sandboxProfile`). Its card shows **Sandbox off**
  or **Local connections**; the session header shows **Sandbox off** or **Sandboxed + local connections**. A project whose own setting
  is Off has a shield icon in the sidebar. Strict shows nothing new.
- **A running session keeps its sandbox.** A changed setting applies when a task starts or continues. A path or host you allow through
  `request_access` widens the sandbox the session opened with, not the project's new one.
- **C2 on the card too.** The sandbox card's **Always allow this…** saves for the task's project (the first choice) or for every
  project. The project's own hosts and paths come on top of everyone's, for its tasks only.
- **Not checked with a real task.** [sandbox-profiles.test.ts](../packages/core/test/sandbox-profiles.test.ts) and
  [project-sandbox.test.tsx](../apps/desktop/test/project-sandbox.test.tsx) cover the stored setting, the spec, the tasks' sandboxes,
  the confirmation, the briefs and the window. The local-connections sandbox is spike 17's "loopback not blocked" row, but no real
  Copilot session ran with it from ARIA.

### Phase D

Built as planned, with these differences:

- **The switches are for the behaviours, not the fixes.** Customize › Permissions › **Rolling out** has three, all on
  (`SandboxRollout`, stored as `sandbox.rollout` in [settings.ts](../packages/core/src/policy/settings.ts)):
  - **Start tasks that link code in their project** (A3). Off: a Chats task with a code link starts in Chats again.
  - **Fetch branches and pull requests for tasks** (B2–B4). Off: tasks get neither `fetch_ref` nor `request_access`, a
    base that isn't here isn't fetched (the task says to fetch it first), and no refusal or hint points at the tools.
  - **Sandbox per project** (C1, C2). Off: every project follows **Run tasks in the sandbox**, also one you set to
    Strict: with that switch off, its tasks run without the sandbox again. What you set per project is kept, and
    Customize says it waits; the card's **Save for {project}** and the sidebar's shield go until it's on.

  The fixes stay on whatever the switches say: the brief's GitHub lines (A1, A4), gh's empty config (A2), the doctor's
  check (A5), the default hosts without GitHub's (B5) and `glob` and `grep` in the sandbox (C3). Turning one of those
  off would bring back a known fault or GitHub's hosts in the sandbox, so they have no switch. Each change goes in the
  digest; a running session keeps the tools and sandbox it opened with.
- **The scripted UI spec** ([ui-sandbox-access.spec.ts](../apps/desktop/e2e/ui-sandbox-access.spec.ts)) plays both cases
  and a refusal against the scripted runtime, with no network:
  - The comment: the task reads it with `GitHub-pull_request_read` and finishes, with no question or permission card.
    Its script asks you to paste the comment, as the reported task did, when the brief names no GitHub tool.
  - The branch: ARIA's `start_task` in Chats is refused with the fork's name and `base: "upstream/feature-x"`, and the
    task starts there, on the branch ARIA fetched. The fetch goes to a local repository through a stand-in for ssh
    ([fake-ssh.mjs](../apps/desktop/e2e/fake-ssh.mjs)), so the remotes stay on github.com as a real fork's are.
  - The refusal: `request_access` for `api.github.com` and for `~/.ssh` answers with the reason and raises no card.
  - The Rolling out switch for Sandbox per project, off and on again.
- **The real-runtime probe** ([probe-sandbox-access.spec.ts](../apps/desktop/e2e/probe-sandbox-access.spec.ts)) runs
  on purpose only (`npx playwright test probe-sandbox-access`): neither `npm run e2e` nor `e2e:real` matches it. The
  comment half needs `ARIA_PROBE_COMMENT`, a pull request comment's link, since no stable comment comes with it. The
  branch half fetches `main` of this checkout's GitHub repository into an empty project (or `ARIA_PROBE_BRANCH`).
  Its tasks run on the model ARIA itself answers with (or `ARIA_E2E_MODEL`), not the Quick profile's own: see below.
- **Found on the way:** **Save for {project}** on a Chats task's card stored the exception under Chats, which isn't a
  project, so it was dropped. Chats' cards now offer **Save for every project** only, and the engine refuses a project
  exception for a task without one.
- **The probe, run 2026-12-02** (bundled runtime 1.0.98, tasks on gpt-6.1-terra · low): both halves passed.
  - The comment: asked in the chat what a maintainer's comment on cli/go-gh pull request 281 asks for, ARIA started
    the task in the project, which read the comment with `pull_request_read` (seven calls) and answered correctly,
    with no question or permission card.
  - The branch: asked to summarize the latest commit behind a link to this repository's `main` on GitHub, ARIA
    started the task in the project, not in Chats; ARIA fetched `main` and the worktree started on GitHub's head of
    it (550cd59); the task finished on its own with a correct summary, and no question card came up.
  - Not checked with real tasks: `request_access`, the cards and the per-project sandbox, which the scripted spec and
    the unit tests cover.
- **Found by the probe, not part of this plan:** the Quick profile ARIA makes on a first start takes the runtime's
  cheapest light model (gemini-3.8-flash here), and the bundled runtime refuses it to an SDK app: "400 The requested
  model is not available for integrator "copilot-sdk"". The first run's task failed on that, after its fetch had
  worked. The probe now points Quick at the Conductor's model; ARIA itself still seeds the profile that way.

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
