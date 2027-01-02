/**
 * Every kind of card at its busiest, for the phone checks (ui-phone.spec.ts): waiting for you, with all of its buttons, long
 * titles and long text. The record's type asks for each card type, so a new card can't miss the check. All of it is made up.
 */
import type { CardItem, CardType, EngineEvent, Suggestion, Task } from "@aria/protocol";

type Payload<Type extends CardType> = Extract<CardItem, { cardType: Type }>["payload"];
type CardStates = { [Type in CardType]: Array<Payload<Type>> };

const LONG = "Rename the customer settings page and move its form into the shared component library";
const PATH = "packages/customer-portal/src/features/settings/components/CustomerSettingsFormContainer.tsx";
const COMMAND = `npm run migrate -- --workspace @northwind/customer-portal --from ${PATH} --to packages/shared/src/forms/SettingsForm.tsx --dry-run=false`;
const LONG_COMMAND = Array.from({ length: 24 }, (_, i) => `Copy-Item -Path "${PATH}" -Destination "backup/${i}/CustomerSettingsFormContainer.tsx"`).join("\n");

const at = Date.now();
const task = (id: string, state: Task["state"], over: Partial<Task> = {}): Task => ({
  id,
  slug: id,
  title: `${LONG} (${id})`,
  brief: "A made-up task",
  repoId: 9_001,
  repoName: "northwind-customer-portal",
  repoPath: "C:\\GitHub\\northwind-customer-portal",
  worktreePath: "C:\\wt\\northwind-customer-portal\\phone",
  branch: "aria/rename-the-customer-settings-page-and-move-its-form",
  mode: "autopilot",
  startedBy: "you",
  state,
  profileId: "p1",
  profileName: "Default",
  model: "fake-light",
  costCredits: 0.12,
  createdAt: at,
  startedAt: at,
  updatedAt: at,
  ...over,
});

const question = { id: "q1", shortId: "Q-91", question: "Should the form keep its own **validation**, or use the shared one?", choices: ["Keep its own validation, and only move the markup", "Use the shared validation"], allowFreeform: true, askedAt: at };
const permission = { id: "p1", shortId: "P-91", kind: "shell" as const, what: COMMAND, where: "C:\\wt\\northwind-customer-portal\\phone", why: "Move the form", reason: "Runs a script that isn't on the list of safe commands.", scope: "run this command", offerId: "o1", askedAt: at };
const plan = { id: "l1", shortId: "L-91", summary: `${LONG}. Then update the imports, the tests and the docs.`, plan: "1. Move the file\n2. Update the imports", askedAt: at };

const prepared = { by: "aria" as const, title: LONG, credits: 1.4, createdAt: at, updatedAt: at };
/** What the card with ARIA's suggestions is about: the window keeps these apart from the card. */
export const phoneSuggestions: Suggestion[] = [
  {
    ...prepared,
    id: "plan",
    kind: "task_plan",
    state: "ready",
    stale: true,
    trackerTaskId: "ACME-123",
    trackerId: "acme",
    url: "https://acme.example/browse/ACME-123",
    repoId: 9_001,
    repoName: "northwind-customer-portal",
    brief: LONG,
    plan: { asked: LONG, approach: `Split \`${PATH}\` first.`, files: [{ path: PATH, why: "Holds the form" }, { path: "packages/shared/src/forms/SettingsForm.tsx", why: "The form's new home", isNew: true }], testing: "Run the portal's tests.", risks: [`${PATH} is imported in many places`], questions: ["Does the form keep its own validation?"], size: "M" },
  },
  { ...prepared, id: "where", kind: "task_plan", state: "needs_project", trackerTaskId: "ACME-456", trackerId: "acme", url: "https://acme.example/browse/ACME-456", trackerProject: "Northwind Connector" },
  { ...prepared, id: "broken", kind: "task_plan", state: "failed", error: "The model gave no plan.", trackerTaskId: "ACME-789", trackerId: "acme", url: "https://acme.example/browse/ACME-789" },
  { ...prepared, id: "reply", kind: "mail_draft", state: "ready", messageId: "m1", from: "Alice from the platform team", url: "https://outlook.office.com/mail/id/1", draft: { text: `Hi Alice,\n\nI'll look at ${PATH} today.\n\nSam`, to: ["alice@example.com"], all: ["alice@example.com", "northwind-platform-team@example.com"], elsewhere: true } },
];

/** The tasks the cards are about, in the state that shows all of a card's buttons. */
export const phoneTasks: Task[] = [
  task("running", "running", { intent: "Reading the settings page and everything that imports it", agent: "northwind-reviewer" }),
  task("asking", "waiting_input", { question }),
  task("blocked", "waiting_permission", { permissions: [permission, { ...permission, id: "p2", shortId: "P-92", what: LONG_COMMAND }] }),
  task("planning", "waiting_plan", { mode: "plan", plan }),
  task("paused", "waiting_budget", { budgetCredits: 20, costCredits: 24, budgetShortId: "B-91" }),
  task("finished", "done", { commits: 3, finishedAt: at, pr: { owner: "northwind", repo: "customer-portal", number: 1234, url: "https://github.com/northwind/customer-portal/pull/1234", head: "aria/x", base: "main", draft: true, openedAt: at } }),
  task("broken", "failed", { finishedAt: at, error: "The model is overloaded." }),
  task("stopped", "interrupted"),
];

const fix = { how: "continue" as const, taskId: "finished", taskTitle: LONG, profile: "CI fix", model: "fake-strong", reasoningEffort: "high", budgetCredits: 20, sha: "0123456789abcdef", branch: "aria/rename-the-customer-settings-page", notes: ["The branch moved on since this run: the fix starts from its newest commit."], needsTick: "@someone-from-outside isn't a member of this repository." };
const day = (n: number) => ({ date: `2026-10-2${n}`, dateLabel: `Mon 2${n} Oct`, registeredMinutes: 60, draftMinutes: 30, expectedMinutes: 480, missingMinutes: 390 });
const entry = { id: "e1", date: "2026-10-23", start: "09:00", end: "10:30", minutes: 90, trackerTaskId: "ACME-123", trackerId: "acme", trackerTaskTitle: LONG, comment: "Moved the settings form", sources: [{ source: "git" as const, title: LONG, repoName: "northwind-customer-portal", branch: "aria/x" }], mappedBy: "suggestion" as const, confidence: "uncertain" as const, uncertaintyReason: "Two tasks fit this branch.", state: "draft" as const, createdAt: at, updatedAt: at };

const STATES: CardStates = {
  task: phoneTasks.map((t) => ({ taskId: t.id })),
  task_question: [{ taskId: "asking", questionId: "q1", shortId: "Q-91", question: question.question, choices: question.choices }],
  task_permission: [
    { ...permission, taskId: "blocked", permissionId: "p1", sandboxed: false },
    { ...permission, taskId: "blocked", permissionId: "p2", shortId: "P-92", what: LONG_COMMAND, sandboxed: true },
  ],
  conductor_permission: [
    {
      permissionId: "cp1",
      shortId: "C-91",
      kind: "shell",
      what: COMMAND,
      where: "C:\\GitHub\\northwind-customer-portal",
      why: "Run migration dry-run",
      reason: "This command runs unsandboxed on your PC and isn't on the automatic read-only list.",
      scope: `run ${COMMAND}`,
      revision: 1,
    },
  ],
  conductor_command: [
    {
      toolCallId: "cc1",
      toolName: "powershell",
      command: "git status --short",
      cwd: "C:\\GitHub\\northwind-customer-portal",
      status: "done",
      output: "M packages/shared/src/forms/SettingsForm.tsx",
      durationMs: 120,
      startedAt: at,
      finishedAt: at + 120,
    },
  ],
  task_plan: [{ taskId: "planning", planId: "l1", shortId: "L-91", summary: plan.summary, plan: plan.plan }],
  task_budget: [{ taskId: "paused", shortId: "B-91", usedCredits: 24, budgetCredits: 20 }],
  task_done: [{ taskId: "finished", summary: `Done.\n\n| File | Change |\n|---|---|\n| \`${PATH}\` | moved |\n\n\`\`\`\n${COMMAND}\n\`\`\``, commits: 3, filesChanged: 12, additions: 1_234, deletions: 567, uncommitted: 2, encodingDamage: { files: 1, lines: 3, paths: [PATH] } } as Payload<"task_done">],
  task_failed: [{ taskId: "broken", error: `Command failed: ${COMMAND}` }],
  tasks_interrupted: [{ taskIds: ["stopped"] }],
  profile_proposal: [{ repoId: 9_001, repoName: "northwind-customer-portal", title: LONG, brief: `Move the form.\n\n${COMMAND}`, profileId: "p1", profileName: "Deep", model: "fake-strong", reasoningEffort: "high", reason: "It touches many files.", allowedPaths: ["C:\\Users\\sam\\Documents\\design\\settings-page.md"] }],
  away_digest: [
    {
      since: at - 7_200_000,
      until: at,
      awayMs: 7_200_000,
      lines: [
        { kind: "needs_you", taskId: "asking", title: LONG, repoName: "northwind-customer-portal", text: "asks something", cardId: "phone-task_question-0", shortId: "Q-91", waits: "question", itemId: "q1", isNew: true },
        { kind: "done", taskId: "finished", title: LONG, repoName: "northwind-customer-portal", text: "is done", cardId: "phone-task_done-0" },
        { kind: "github", watchId: 1, title: "Checks on PR #1234", repoName: "northwind-customer-portal", text: "1 of 3 failed", cardId: "phone-ci-0" },
      ],
    },
  ],
  ci: [{ watchId: 1, owner: "northwind", repo: "customer-portal", repoName: "northwind-customer-portal", source: "checks", title: "Checks on PR #1234", outcome: "failure", conclusion: "mixed", summary: "1 of 3 failed", branch: "aria/x", headSha: "0123456789abcdef", prNumber: 1234, failed: [{ name: "Lint, typecheck and unit tests (windows-latest, Node 24)", conclusion: "failure", url: "https://github.com/northwind/customer-portal/actions" }], url: "https://github.com/northwind/customer-portal/pull/1234" }],
  pr: [{ watchId: 1, owner: "northwind", repo: "customer-portal", repoName: "northwind-customer-portal", number: 1234, title: LONG, event: "changes_requested", by: "alice-from-the-platform-team", body: `Please keep ${PATH} where it is.`, reviewId: 5, url: "https://github.com/northwind/customer-portal/pull/1234" }],
  github_account: [{ from: "sam", to: "sam-northwind", watchIds: [1, 2], requested: true, status: "pending", note: "The repository belongs to Northwind." }],
  watch_ended: [{ watchId: 1, title: "Checks on PR #1234", repoName: "northwind-customer-portal", reason: "timed_out", text: "Nothing changed for 24 hours, so ARIA stopped watching.", url: "https://github.com/northwind/customer-portal/pull/1234" }],
  pr_confirm: [
    {
      taskId: "finished",
      taskTitle: LONG,
      repoName: "northwind-customer-portal",
      proposedBy: "aria",
      status: "pending",
      revision: 1,
      pushTo: { owner: "sam", repo: "customer-portal" },
      choices: [{ owner: "sam", repo: "customer-portal" }, { owner: "northwind", repo: "customer-portal" }],
      openOn: { owner: "sam", repo: "customer-portal" },
      remoteBranch: "aria/rename-the-customer-settings-page-and-move-its-form",
      tip: "0123456789abcdef",
      base: "main",
      draft: true,
      title: LONG,
      body: "What changed and why.",
      login: "sam",
      availableAccounts: ["sam", "sam-northwind"],
      commits: 3,
      filesChanged: 12,
      additions: 1_234,
      deletions: 567,
      uncommitted: 1,
      subjects: [LONG, "Fix the tests"],
      paths: [PATH],
      workflows: [".github/workflows/deploy-the-customer-portal.yml"],
      flagged: ["package.json"],
      notes: ["PR #1200 of this task was merged before."],
    },
  ],
  fix_proposal: [{ kind: "review", cardId: "phone-pr-0", watchId: 1, repoName: "northwind-customer-portal", target: "@alice's review of PR #1234", plan: fix, status: "pending", revision: 1 }],
  action_request: [
    { shortId: "A-91", server: "Work IQ Mail", tool: "send_mail", wireName: "workiq-mail-send_mail", cls: "destructive", title: "Mail the release notes to the customer portal team", argsJson: JSON.stringify({ to: ["portal-team@example.com"], subject: LONG }, null, 2), requiresConfirmTick: true, status: "pending", revision: 1 },
    { shortId: "A-92", server: "Work IQ Mail", tool: "send_mail", wireName: "workiq-mail-send_mail", cls: "write", title: "Mail the whole report", argsJson: JSON.stringify({ to: ["portal-team@example.com"], body: LONG_COMMAND.split("\n") }, null, 2), status: "pending", revision: 1 },
  ],
  workflow_dispatch: [{ shortId: "WD-91", repoId: 9_001, repoName: "northwind-customer-portal", owner: "northwind", repo: "customer-portal", workflowId: 1, workflowName: "Deploy the customer portal", workflowPath: ".github/workflows/deploy-the-customer-portal.yml", ref: "main", inputs: { environment: "staging", version: "1.24.0-beta.3" }, login: "sam", availableAccounts: ["sam", "sam-northwind"], accountPrompt: { tried: "sam", candidates: ["sam-northwind"], reason: "no_permission" }, status: "pending", revision: 1, url: "https://github.com/northwind/customer-portal/actions" }],
  timesheet_draft: [
    {
      date: "2026-10-23",
      dateLabel: "Fri 23 Oct",
      timeZone: "Europe/Brussels",
      status: "draft",
      revision: 1,
      draftMinutes: 90,
      registeredMinutes: 60,
      dayTotalMinutes: 150,
      expectedMinutes: 480,
      uncertainCount: 1,
      overlapCount: 1,
      duplicateCount: 0,
      gaps: [{ start: "10:30", end: "17:00", minutes: 390 }],
      entries: [entry, { ...entry, id: "e2", start: "10:00", end: "11:00", minutes: 60, overlap: true, confidence: "certain", mappedBy: "you" }],
      registered: [{ id: "r1", start: "08:00", end: "09:00", minutes: 60, trackerTaskId: "ACME-456", trackerId: "acme", trackerTaskTitle: "Design sync" }],
      ruleOffers: [{ id: "ro1", entryId: "e1", kind: "branch", pattern: "aria/x", matchMode: "prefix", trackerTaskId: "ACME-123", prompt: `Always map branch "aria/x" to task #ACME-123 (${LONG})?` }],
    },
  ],
  time_registered: [{ date: "2026-10-23", dateLabel: "Fri 23 Oct", status: "partial", revision: 1, totalMinutes: 150, registeredMinutes: 60, entries: [{ entryId: "e1", start: "09:00", end: "10:30", minutes: 90, trackerTaskId: "ACME-123", trackerTaskTitle: LONG, trackerProjectId: "1", trackerCustomerId: "1", comment: "Moved the form", status: "failed", error: "The task is closed." }], rawResponse: JSON.stringify({ errors: [{ task: "ACME-123", message: "closed" }] }), error: "1 of 2 entries failed." }],
  reminder: [{ reminderId: "rm1", shortId: "R-91", text: LONG, dueAt: at, firedAt: at, status: "fired", snoozedCount: 0 }],
  morning_brief: [
    { variant: "morning_brief", date: "2026-10-23", dateLabel: "Fri 23 Oct", headline: "2 need you, 1 done", unregisteredDays: [day(1), day(2)], tasks: [{ taskId: "asking", title: LONG, repoName: "northwind-customer-portal", kind: "needs_you", detail: "asks something", cardId: "phone-task_question-0" }], github: [{ cardId: "phone-ci-0", repoName: "northwind-customer-portal", title: "Checks on PR #1234", detail: "1 of 3 failed" }], reminders: [{ reminderId: "rm1", shortId: "R-91", text: LONG, dueAt: at }], generatedAt: at },
    { variant: "weekly_time_overview", date: "2026-10-23", dateLabel: "Week of 19 Oct", headline: "32h of 40h registered", unregisteredDays: [day(1)], weekDays: [day(0), day(1), day(2), day(3), day(4)], tasks: [], github: [], reminders: [], generatedAt: at },
  ],
  tracker_update: [{ taskId: "ACME-123", title: LONG, event: "comment_added", status: "In Progress", priority: "High", comment: `Can this wait until ${PATH} is split?`, commentBy: "Alice", projectName: "Northwind Connector", customerName: "Northwind", url: "https://acme.example/browse/ACME-123" }],
  tracker_draft: [
    { server: "Acme Cloud", status: "drafting", revision: 1, startedAt: at, attempts: { proposed: 1, loaded: 0, tried: 0 }, reads: { count: 14, last: "list_my_issues", bytes: 33_000 } },
    { server: "Acme Cloud", status: "ready", revision: 2, startedAt: at, endedAt: at, attempts: { proposed: 2, loaded: 1, tried: 1 }, draft: { text: "{}", id: "acme", label: "Acme Tracker", file: "acme.json", hash: "c003d432", reads: ["list_my_issues"], reserved: ["add_worklogs"], taskLink: "https://acme.example/browse/{id}" }, exists: { file: "acme.json", existingHash: "abcd1234", active: true } },
  ],
  outlook_mail: [{ messageId: "m1", subject: LONG, fromName: "Alice from the platform team", fromAddress: "alice@example.com", receivedAt: at, urgency: "urgent", reason: "She asks for a decision before noon.", preview: `Hi Sam, can you look at ${PATH}?`, trackerTaskId: "ACME-123", webLink: "https://outlook.office.com/mail/id/1" }],
  filter_rule: [{ source: "mail", why: "You hid 3 emails from this sender.", rule: { conditions: [{ field: "from", value: "northwind-build-notifications@example.com" }, { field: "subject", value: LONG }], outcome: "hide" }, aiText: `Hide mails about ${LONG}`, status: "open" }],
  suggestions: [{ ids: phoneSuggestions.map((s) => s.id) }],
  inbox_batch: [{ status: "open", items: [1, 2, 3].map((n) => ({ threadId: `${n}`, title: LONG, repo: "northwind/customer-portal", number: 1230 + n, url: `https://github.com/northwind/customer-portal/pull/${1230 + n}`, reason: "Merged, and you only follow the repository", by: "rule" as const })) }],
  whats_new: [{ fromVersion: "0.5.0", toVersion: "0.6.0", releases: [{ version: "0.6.0", date: "2026-10-23", headline: "A phone layout", features: [{ title: LONG, description: "One screen at a time.", action: { kind: "view", view: "customize", customizePage: "general", label: "Open Customize" } }], fixes: ["A fix"] }] }],
};

export const phoneCards: CardItem[] = (Object.keys(STATES) as CardType[]).flatMap((cardType, i) =>
  STATES[cardType].map((payload, k) => ({ kind: "card", id: `phone-${cardType}-${k}`, cardType, payload, createdAt: at + i }) as CardItem),
);

/** What the engine would send for all of them. */
export const phoneCardEvents: EngineEvent[] = [...phoneTasks.map((t): EngineEvent => ({ type: "task", task: t })), ...phoneCards.map((item): EngineEvent => ({ type: "timeline", item }))];
