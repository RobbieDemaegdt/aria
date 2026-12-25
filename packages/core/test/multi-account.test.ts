/**
 * Multi-account GitHub support across ARIA:
 * - 4-level smart account resolution (`project` -> `org` -> `owner` -> `default`)
 * - Account-scoped git credential flags (`pushArgs`, `pushTarget`, `refFetchConfigArgs`)
 * - PR confirmation cards: smart account selection, permission/404 fallback prompt (`accountPrompt`),
 *   inline `setPrAccount` preserving edits + optional `rememberProject`
 * - Workflow dispatch cards: smart account selection, fallback prompt, `setWorkflowDispatchAccount` + `rememberProject`
 * - Concurrent multi-account `Watchers` (polling personal + work repos simultaneously without pausing)
 * - Concurrent multi-account `MyWork` (partitioned queries across accounts + deduplication)
 * - An inbox watch per signed-in account (D104), and repositories no account is set for
 * - Conductor tools: `list_repos` (`githubAccount`) and `set_project_account`
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem, Task } from "@aria/protocol";
import { execa } from "execa";
import { describe, expect, it, vi } from "vitest";
import type { AriaEngine } from "../src/engine.ts";
import { ghAccounts, ghCredentialArgs, ghTokenForUser, parseGhAccountsJson, parseGhAccountsText } from "../src/github/access.ts";
import { asFirstAllowed, deniedByGitHub, otherAccounts, promptReasonFromFailure, resolveAccountForRepo } from "../src/github/accounts.ts";
import { GitHubFailure } from "../src/github/client.ts";
import type { FakeRuntime, FakeWorkerStep } from "../src/runtime/fake.ts";
import { Store } from "../src/store/store.ts";
import { PushRefused, pushArgs, pushTarget } from "../src/tasks/push.ts";
import { refFetchConfigArgs } from "../src/tasks/refs.ts";
import type { Watchers } from "../src/watchers/watchers.ts";
import { ariaCalls, cards, cleanUpAfterEach, notices, pause, setupGitHub, until } from "./github-helpers.ts";
import { commitFile, git, makeRepo } from "./helpers.ts";
import { MOCK_TOKEN } from "./mock-github.ts";

cleanUpAfterEach();
vi.setConfig({ testTimeout: 45_000 });

type PrCard = Extract<CardItem, { cardType: "pr_confirm" }>;
type WdCard = Extract<CardItem, { cardType: "workflow_dispatch" }>;

const PERSONAL_TOKEN = MOCK_TOKEN;
const WORK_TOKEN = "gho_workaccounttoken1234567890";

function workSteps(files: Record<string, string>, report = "Implemented feature.", subject = "Implement feature"): FakeWorkerStep[] {
  const commit = `git add -A; git commit -m '${subject}'`;
  return [
    ...Object.entries(files).map(
      ([file, content]): FakeWorkerStep => ({
        tool: "create",
        args: { path: file },
        ask: (cwd) => ({ kind: "write", path: path.join(cwd, file) }),
        run: (cwd) => {
          mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
          writeFileSync(path.join(cwd, file), content);
        },
      }),
    ),
    {
      tool: "powershell",
      args: { command: commit },
      ask: (cwd) => ({ kind: "shell", command: commit, segments: ["git add -A", `git commit -m '${subject}'`], cwd, possiblePaths: [], possibleUrls: [] }),
      run: (cwd) => {
        git(cwd, "add", "-A");
        git(cwd, "commit", "-q", "-m", subject);
      },
    },
    { complete: report },
  ];
}

async function setupMulti(options: { push?: boolean; activeLogin?: "sam-test" | "sam-work"; signedIn?: () => string[] } = {}) {
  let active: "sam-test" | "sam-work" = options.activeLogin ?? "sam-test";
  const tokenOf = (u: string) => (u.toLowerCase() === "sam-work" ? WORK_TOKEN : PERSONAL_TOKEN);
  const gh = await setupGitHub({
    push: options.push ?? true,
    tokens: () => ({ ok: true, token: tokenOf(active), source: "GitHub CLI's keyring" }),
    accounts: async () => ({
      ok: true,
      accounts: [
        { login: "sam-test", active: active === "sam-test" },
        { login: "sam-work", active: active === "sam-work" },
      ].filter((a) => options.signedIn?.().includes(a.login) ?? true),
    }),
    tokenFor: async (user) => {
      if (user.toLowerCase() === "sam-test" || user.toLowerCase() === "sam-work") {
        return { ok: true, token: tokenOf(user), source: "GitHub CLI's keyring" };
      }
      return { ok: false, reason: "signed_out", message: `Unknown account ${user}` };
    },
    engine: { taskSettleMs: 20, autopilotGraceMs: 150 },
  });

  // Register both accounts in MockGitHub:
  // - sam-test (personal, default) sees `me/moonrise`
  // - sam-work (work) sees `acme-corp/work-app`
  gh.mock.addAccount("sam-test", PERSONAL_TOKEN, ["me/moonrise"]);
  gh.mock.addAccount("sam-work", WORK_TOKEN, ["acme-corp/work-app"]);
  gh.mock.addRepo("acme-corp", "work-app");

  // Create a work repository in the projects root + optional bare remote
  const workRepo = makeRepo(gh.projects, "WorkApp", "https://github.com/acme-corp/work-app.git");
  commitFile(workRepo, "README.md", "# WorkApp\n", "Initial commit");
  if (gh.pushRoot) {
    mkdirSync(path.join(gh.pushRoot, "acme-corp"), { recursive: true });
    git(gh.base, "clone", "-q", "--bare", workRepo, path.join(gh.pushRoot, "acme-corp", "work-app.git"));
  }

  return {
    ...gh,
    workRepo,
    setActive: (next: "sam-test" | "sam-work") => {
      active = next;
    },
  };
}

async function finishTaskIn(engine: AriaEngine, runtime: FakeRuntime, projectName: string, steps: FakeWorkerStep[]): Promise<Task> {
  runtime.workerScripts.push({ steps });
  const project = engine.getState().projects.find((p) => p.name === projectName)!;
  const started = await engine.startTask({ repoId: project.id, brief: "Implement feature", title: "Implement feature" });
  await until(() => engine.getState().tasks.find((t) => t.id === started.id)?.state === "done", 10_000);
  return engine.getState().tasks.find((t) => t.id === started.id)!;
}

describe("Smart account resolution & git credential scoping", () => {
  it("parses gh auth status JSON and text fallback and fetches per-user tokens without mutating global gh", async () => {
    const jsonOut = JSON.stringify({
      hosts: {
        "github.com": [
          { login: "sam-personal", active: true, state: "success" },
          { login: "sam-work", active: false, state: "success" },
          { login: "sam-expired", active: false, state: "failed" },
        ],
      },
    });
    // Keyring entries are retained even when `gh auth status` reports `state: "failed"` (e.g. while offline),
    // so GitHubAccountPool can classify each account's token (`offline` vs `token_refused`) instead of reporting signed_out.
    expect(parseGhAccountsJson(jsonOut)).toEqual([
      { login: "sam-personal", active: true },
      { login: "sam-work", active: false },
      { login: "sam-expired", active: false },
    ]);

    const textOut = [
      "github.com",
      "  ✓ Logged in to github.com account sam-personal (keyring)",
      "  - Active account: true",
      "  ✓ Logged in to github.com account sam-work (keyring)",
      "  - Active account: false",
    ].join("\n");
    expect(parseGhAccountsText(textOut)).toEqual([
      { login: "sam-personal", active: true },
      { login: "sam-work", active: false },
    ]);

    const calls: string[][] = [];
    const fakeExec = async (_file: string, args: string[]) => {
      calls.push(args);
      if (args[1] === "status" && args.includes("--json")) {
        // Simulate older gh without --json hosts
        return { exitCode: 1, stdout: "", stderr: "unknown flag: --json", timedOut: false, notFound: false };
      }
      if (args[1] === "status") {
        return { exitCode: 0, stdout: textOut, stderr: "", timedOut: false, notFound: false };
      }
      if (args[1] === "token" && args.includes("sam-work")) {
        return { exitCode: 0, stdout: `${WORK_TOKEN}\n`, stderr: "", timedOut: false, notFound: false };
      }
      return { exitCode: 1, stdout: "", stderr: "not signed in", timedOut: false, notFound: false };
    };
    const fakeDeps = {
      exec: fakeExec,
      env: { PATH: "/usr/bin", GH_TOKEN: "gho_ignoredenvtoken1234567890" },
      exists: (f: string) => f === "/usr/bin/gh",
      platform: "linux" as const,
    };

    const discovered = await ghAccounts(fakeDeps)();
    expect(discovered).toEqual({
      ok: true,
      accounts: [
        { login: "sam-personal", active: true },
        { login: "sam-work", active: false },
      ],
      ignored: ["GH_TOKEN"],
    });

    const tokenRes = await ghTokenForUser(fakeDeps)("sam-work");
    expect(tokenRes).toMatchObject({ ok: true, token: WORK_TOKEN, ignored: ["GH_TOKEN"] });
    expect(calls.some((c) => c.join(" ") === "auth token --hostname github.com --user sam-work")).toBe(true);
    expect(calls.some((c) => c.includes("switch"))).toBe(false);
  });

  it("resolves project override > sibling org binding > owner match > active default", () => {
    const availableLogins = ["sam-personal", "sam-work"];
    const allProjects = [
      { id: 10, host: "github.com", owner: "acme-corp", githubAccount: "sam-work" },
    ];

    // 1. Explicit project override wins even if owner matches another account
    expect(
      resolveAccountForRepo({
        project: { id: 1, owner: "sam-personal", githubAccount: "sam-work" },
        allProjects,
        availableLogins,
        defaultLogin: "sam-personal",
      }),
    ).toEqual({ login: "sam-work", source: "project" });

    // 2. Sibling org binding wins over active default
    expect(
      resolveAccountForRepo({
        owner: "Acme-Corp",
        allProjects,
        availableLogins,
        defaultLogin: "sam-personal",
      }),
    ).toEqual({ login: "sam-work", source: "org" });

    // 3. Exact owner login match
    expect(
      resolveAccountForRepo({
        owner: "sam-work",
        allProjects,
        availableLogins,
        defaultLogin: "sam-personal",
      }),
    ).toEqual({ login: "sam-work", source: "owner" });

    // 4. Fallback to active default
    expect(
      resolveAccountForRepo({
        owner: "unknown-org",
        allProjects,
        availableLogins,
        defaultLogin: "sam-personal",
      }),
    ).toEqual({ login: "sam-personal", source: "default" });

    expect(otherAccounts("sam-personal", availableLogins)).toEqual(["sam-work"]);
  });

  it("classifies permission, not-found, and SSO failures for fallback account prompts", () => {
    expect(promptReasonFromFailure(new PushRefused("no_permission", "denied"))).toBe("no_permission");
    expect(promptReasonFromFailure(new PushRefused("auth", "refused"))).toBe("auth");
    expect(promptReasonFromFailure(new PushRefused("sso", "SAML SSO required"))).toBe("sso");
    expect(promptReasonFromFailure(new PushRefused("push_protection", "secret detected"))).toBeUndefined();
    expect(promptReasonFromFailure(new GitHubFailure("forbidden", "Forbidden", { status: 403 }))).toBe("no_permission");
    expect(promptReasonFromFailure(new GitHubFailure("not_found", "Not Found", { status: 404 }))).toBe("not_found");
    expect(promptReasonFromFailure(new GitHubFailure("sso", "Resource protected by SAML", { status: 403 }))).toBe("sso");
    expect(promptReasonFromFailure(new GitHubFailure("server", "502", { status: 502 }))).toBeUndefined();
  });

  it("passes credential.https://github.com.username=<account> to git push and git ref fetch", () => {
    const target = pushTarget("acme-corp", "work-app", { ghPath: "C:\\Program Files\\GitHub CLI\\gh.exe", account: "sam-work" });
    expect(target.account).toBe("sam-work");
    const args = pushArgs("C:\\tmp\\scratch", "C:\\tmp\\hooks", target, "a".repeat(40), "aria/test", "aria-123456");
    expect(args).toContain("credential.https://github.com.username=sam-work");
    expect(args).toContain('credential.https://github.com.helper=!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential');

    const refArgs = refFetchConfigArgs(
      { hooksPath: "C:/tmp/hooks", ghPath: "C:\\Program Files\\GitHub CLI\\gh.exe", githubAccount: "sam-work" },
      "https://github.com/acme-corp/work-app.git",
    );
    expect(refArgs).toContain("credential.https://github.com.username=sam-work");
    expect(refArgs).toContain('credential.https://github.com.helper=!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential');

    // Non-GitHub remotes never receive github.com credential helpers
    const gitlabRefArgs = refFetchConfigArgs(
      { hooksPath: "C:/tmp/hooks", ghPath: "C:\\Program Files\\GitHub CLI\\gh.exe", githubAccount: "sam-work" },
      "https://gitlab.com/acme-corp/work-app.git",
    );
    expect(gitlabRefArgs.some((a) => a.includes("credential.https://github.com"))).toBe(false);
  });
});

describe("Multi-account PRs & fallback recovery", () => {
  it("auto-probes and selects @sam-work for private acme-corp/work-app without switching global gh account", async () => {
    const { make, runtime, mock } = await setupMulti();
    const engine = make();
    await engine.start();
    await until(() => (engine.getState().github.accounts?.length ?? 0) === 2);

    expect(engine.getState().github.login).toBe("sam-test");
    expect(engine.getState().github.accounts).toEqual([
      expect.objectContaining({ login: "sam-test", active: true }),
      expect.objectContaining({ login: "sam-work", active: false }),
    ]);

    const task = await finishTaskIn(engine, runtime, "WorkApp", workSteps({ "src/index.ts": "export const ok = true;\n" }));
    await engine.proposePr(task.id);

    const card = cards(engine, "pr_confirm").at(-1)! as PrCard;
    expect(card.payload.login).toBe("sam-work");
    expect(card.payload.availableAccounts).toEqual(["sam-test", "sam-work"]);
    expect(card.payload.notes).toEqual(
      expect.arrayContaining([expect.stringContaining("Selected @sam-work because @sam-test couldn't access acme-corp/work-app")]),
    );

    await engine.confirmPr({
      cardId: card.id,
      revision: card.payload.revision,
      title: card.payload.title,
      body: card.payload.body,
      draft: card.payload.draft,
      openOn: card.payload.openOn,
      workflowsChecked: false,
    });

    const updated = cards(engine, "pr_confirm").at(-1)! as PrCard;
    expect(updated.payload.status).toBe("done");
    expect(mock.opened).toHaveLength(1);
    expect(mock.opened[0]).toMatchObject({ owner: "acme-corp", repo: "work-app", account: "sam-work" });
    // Default global login stays untouched!
    expect(engine.getState().github.login).toBe("sam-test");
  });

  it("offers accountPrompt when the selected account lacks permission, and setPrAccount switches + remembers for the project", async () => {
    const { make, runtime, mock, projects, pushRoot, base } = await setupMulti();
    // An external partner repo initially readable by both accounts (e.g. public read, org write), so `proposePr` picks `sam-test`
    const partnerDir = makeRepo(projects, "PartnerRepo", "https://github.com/partner-inc/portal.git");
    commitFile(partnerDir, "README.md", "# Portal\n", "Initial commit");
    mkdirSync(path.join(pushRoot!, "partner-inc"), { recursive: true });
    git(base, "clone", "-q", "--bare", partnerDir, path.join(pushRoot!, "partner-inc", "portal.git"));
    mock.addRepo("partner-inc", "portal");
    mock.addAccount("sam-test", PERSONAL_TOKEN, ["me/moonrise", "partner-inc/portal"]);
    mock.addAccount("sam-work", WORK_TOKEN, ["acme-corp/work-app", "partner-inc/portal"]);

    const engine = make();
    await engine.start();
    await until(() => (engine.getState().github.accounts?.length ?? 0) === 2);

    const task = await finishTaskIn(engine, runtime, "PartnerRepo", workSteps({ "portal.ts": "export const v = 1;\n" }));
    await engine.proposePr(task.id);

    let card = cards(engine, "pr_confirm").at(-1)! as PrCard;
    expect(card.payload.login).toBe("sam-test");
    expect(card.payload.accountSource).toBe("default");

    // Simulate `sam-test` lacking write/PR permission on partner-inc/portal when opening the PR, while `sam-work` has access:
    mock.addAccount("sam-test", PERSONAL_TOKEN, ["me/moonrise"]);

    await engine.confirmPr({
      cardId: card.id,
      revision: card.payload.revision,
      title: "Custom PR Title",
      body: "Custom PR Body",
      draft: false,
      openOn: card.payload.openOn,
      workflowsChecked: false,
    });

    card = cards(engine, "pr_confirm").at(-1)! as PrCard;
    // Instead of failing terminally, the card stays pending with `accountPrompt` offering `sam-work`!
    expect(card.payload.status).toBe("pending");
    expect(card.payload.accountPrompt).toEqual({
      tried: "sam-test",
      candidates: ["sam-work"],
      reason: "not_found",
    });

    // User switches to `sam-work` with `rememberProject: true` and keeps their edited title/body
    await engine.setPrAccount({
      cardId: card.id,
      revision: card.payload.revision,
      account: "sam-work",
      rememberProject: true,
      title: "Custom PR Title",
      body: "Custom PR Body",
      draft: false,
      openOn: card.payload.openOn,
    });

    card = cards(engine, "pr_confirm").at(-1)! as PrCard;
    expect(card.payload.login).toBe("sam-work");
    expect(card.payload.accountSource).toBe("project");
    expect(card.payload.accountPrompt).toBeUndefined();
    expect(card.payload.title).toBe("Custom PR Title");
    expect(card.payload.body).toBe("Custom PR Body");

    // Project now remembers `sam-work`
    const partnerProject = engine.getState().projects.find((p) => p.name === "PartnerRepo")!;
    expect(partnerProject.githubAccount).toBe("sam-work");

    // Confirming now succeeds as `sam-work`
    await engine.confirmPr({
      cardId: card.id,
      revision: card.payload.revision,
      title: card.payload.title,
      body: card.payload.body,
      draft: card.payload.draft,
      openOn: card.payload.openOn,
      workflowsChecked: false,
    });

    card = cards(engine, "pr_confirm").at(-1)! as PrCard;
    expect(card.payload.status).toBe("done");
    expect(mock.opened.at(-1)).toMatchObject({
      owner: "partner-inc",
      repo: "portal",
      account: "sam-work",
      body: expect.objectContaining({ title: "Custom PR Title" }),
    });
  });
});

describe("Multi-account Workflow Dispatches", () => {
  it("dispatches workflows with the project's resolved account and supports fallback switching + rememberProject", async () => {
    const { make, runtime, mock, projects } = await setupMulti({ push: false });
    makeRepo(projects, "PartnerOps", "https://github.com/partner-inc/ops.git");
    mock.addRepo("partner-inc", "ops");
    mock.addWorkflow("partner-inc", "ops", "Release", "release.yml");
    mock.branches.set("partner-inc/ops@main", "a".repeat(40));
    mock.branches.set("partner-inc/ops@v2.0.0", "b".repeat(40));
    mock.addAccount("sam-test", PERSONAL_TOKEN, ["me/moonrise", "partner-inc/ops"]);
    mock.addAccount("sam-work", WORK_TOKEN, ["acme-corp/work-app", "partner-inc/ops"]);

    const engine = make();
    await engine.start();
    await until(() => (engine.getState().github.accounts?.length ?? 0) === 2);

    const res = (await ariaCalls(engine, runtime, "run_workflow", {
      repo: "PartnerOps",
      workflow: "release.yml",
      ref: "main",
      inputs: { environment: "staging" },
    })) as Record<string, unknown>;
    expect(res.proposed).toBeDefined();

    let card = cards(engine, "workflow_dispatch").at(-1)! as WdCard;
    expect(card.payload.login).toBe("sam-test");
    expect(card.payload.availableAccounts).toEqual(["sam-test", "sam-work"]);

    // Restrict partner-inc/ops to sam-work right before confirming dispatch
    mock.addAccount("sam-test", PERSONAL_TOKEN, ["me/moonrise"]);

    await engine.confirmWorkflowDispatch({ cardId: card.id, revision: card.payload.revision });
    card = cards(engine, "workflow_dispatch").at(-1)! as WdCard;
    expect(card.payload.status).toBe("pending");
    expect(card.payload.accountPrompt).toEqual({
      tried: "sam-test",
      candidates: ["sam-work"],
      reason: "not_found",
    });

    await engine.setWorkflowDispatchAccount({
      cardId: card.id,
      revision: card.payload.revision,
      account: "sam-work",
      rememberProject: true,
      ref: "v2.0.0",
    });

    card = cards(engine, "workflow_dispatch").at(-1)! as WdCard;
    expect(card.payload.login).toBe("sam-work");
    expect(card.payload.accountSource).toBe("project");
    expect(card.payload.ref).toBe("v2.0.0");
    expect(card.payload.accountPrompt).toBeUndefined();
    expect(engine.getState().projects.find((p) => p.name === "PartnerOps")?.githubAccount).toBe("sam-work");

    await engine.confirmWorkflowDispatch({ cardId: card.id, revision: card.payload.revision });
    card = cards(engine, "workflow_dispatch").at(-1)! as WdCard;
    expect(card.payload.status).toBe("done");
    expect(mock.dispatched.at(-1)).toMatchObject({
      owner: "partner-inc",
      repo: "ops",
      account: "sam-work",
      body: expect.objectContaining({ ref: "v2.0.0" }),
    });
  });
});

describe("Concurrent multi-account Watchers, My Work & Conductor tools", () => {
  it("polls personal and work watches concurrently using each repo's account without pausing either", async () => {
    const { make, runtime, mock, clock } = await setupMulti({ push: false });

    const personalRun = mock.addRun("me", "moonrise", { name: "ci", status: "in_progress" });
    const workRun = mock.addRun("acme-corp", "work-app", { name: "build", status: "in_progress" });

    const engine = make();
    await engine.start();
    await until(() => (engine.getState().github.accounts?.length ?? 0) === 2);

    // Bind WorkApp to sam-work so Watchers routes its run watch to sam-work concurrently with Moonrise on sam-test
    const workProject = engine.getState().projects.find((p) => p.name === "WorkApp")!;
    await engine.setProjectGitHubAccount(workProject.id, "sam-work");

    await ariaCalls(engine, runtime, "watch", { what: "run", repo: "Moonrise", runId: personalRun.id });
    await ariaCalls(engine, runtime, "watch", { what: "run", repo: "WorkApp", runId: workRun.id });

    expect(engine.getState().watches.filter((w) => w.kind === "run" && w.state === "active")).toHaveLength(2);

    mock.finishRun(personalRun.id, "success");
    mock.finishRun(workRun.id, "failure");
    clock.advance(35_000);

    await until(() => cards(engine, "ci").length === 2);
    const ciPayloads = cards(engine, "ci").map((c) => c.payload);
    expect(ciPayloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ repoName: "Moonrise", outcome: "success" }),
        expect.objectContaining({ repoName: "WorkApp", outcome: "failure" }),
      ]),
    );
  });

  it("queries My Work across both accounts concurrently and merges items with their account attribution", async () => {
    const { make, mock } = await setupMulti({ push: false });

    mock.addPull("me", "moonrise", 11, { title: "Personal PR", author: "sam-test" });
    mock.addPull("acme-corp", "work-app", 22, { title: "Work PR", author: "sam-work" });
    mock.addIssue("acme-corp", "work-app", 33, { title: "Work Issue", assignees: ["sam-work"] });

    const engine = make();
    await engine.start();
    await until(() => (engine.getState().github.accounts?.length ?? 0) === 2);

    const workProject = engine.getState().projects.find((p) => p.name === "WorkApp")!;
    await engine.setProjectGitHubAccount(workProject.id, "sam-work");

    const state = await engine.myWork(true);
    expect(state.status).toBe("ok");
    expect(state.items.map((i) => i.key).sort()).toEqual([
      "acme-corp/work-app#22",
      "acme-corp/work-app#33",
      "me/moonrise#11",
    ]);
    expect(state.items.find((i) => i.key === "me/moonrise#11")?.account).toBe("sam-test");
    expect(state.items.find((i) => i.key === "acme-corp/work-app#22")?.account).toBe("sam-work");
    expect(state.items.find((i) => i.key === "acme-corp/work-app#33")?.account).toBe("sam-work");
  });

  it("exposes githubAccount in list_repos and updates/clears bindings via set_project_account and IPC", async () => {
    const { make, runtime } = await setupMulti({ push: false });
    const engine = make();
    await engine.start();
    await until(() => (engine.getState().github.accounts?.length ?? 0) === 2);

    const setRes = (await ariaCalls(engine, runtime, "set_project_account", {
      repo: "Moonrise",
      account: "sam-work",
    })) as Record<string, unknown>;
    expect(setRes).toMatchObject({ project: "Moonrise", github: "me/moonrise", githubAccount: "sam-work" });

    const listed = (await ariaCalls(engine, runtime, "list_repos", {})) as Array<Record<string, unknown>>;
    expect(listed.find((r) => r.name === "Moonrise")).toMatchObject({ name: "Moonrise", githubAccount: "sam-work" });

    // Clear back to automatic via engine API
    const moonrise = engine.getState().projects.find((p) => p.name === "Moonrise")!;
    const updatedProjects = await engine.setProjectGitHubAccount(moonrise.id, null);
    expect(updatedProjects.find((p) => p.id === moonrise.id)?.githubAccount).toBeUndefined();
    await pause(20);
  });
});

describe("git signs in as the account asked for, whichever gh has active", () => {
  /** gh as it is (2.89): `git-credential` answers for its active account only, `auth token --user` for any signed-in one. */
  const CLI_STUB = `#!/bin/sh
if [ "$1 $2" = "auth git-credential" ]; then
  while read -r line && [ -n "$line" ]; do case "$line" in username=*) want="\${line#username=}";; esac; done
  [ -z "$want" ] || [ "$want" = "sam-test" ] || exit 1
  echo "username=sam-test"; echo "password=personal-token"; exit 0
fi
if [ "$1 $2" = "auth token" ]; then
  case "$*" in *"--user sam-test") echo personal-token;; *"--user sam_acme") echo work-token;; *) echo "no oauth token found" >&2; exit 1;; esac
fi
`;
  const fill = async (account?: string) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "aria sign in "));
    try {
      const stub = path.join(dir, "cli-stub");
      writeFileSync(stub, CLI_STUB);
      chmodSync(stub, 0o755);
      const result = await execa("git", [...ghCredentialArgs(stub, account), "credential", "fill"], {
        input: "protocol=https\nhost=github.com\n\n",
        env: { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(dir, "none"), GIT_ASKPASS: "", SSH_ASKPASS: "" },
        reject: false,
      });
      return { ok: result.exitCode === 0, out: result.stdout };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("the other account's own token (a company's managed login too), the active one's, and none for an account gh doesn't have", async () => {
    const work = await fill("sam_acme");
    expect(work.out).toContain("username=sam_acme");
    expect(work.out).toContain("password=work-token");
    expect((await fill("sam-test")).out).toContain("password=personal-token");
    expect((await fill()).out).toContain("password=personal-token");
    const unknown = await fill("nobody");
    expect(unknown.ok).toBe(false);
    expect(unknown.out).not.toContain("password=");
  });

  it("never puts a login that isn't one in the command", () => {
    const args = ghCredentialArgs("gh", 'x"; rm -rf /; "');
    expect(args.join(" ")).not.toContain("rm -rf");
    expect(args.filter((a) => a.includes(".helper="))).toHaveLength(2);
  });

  it("a repository no account is set for: the next account only when the first is denied, and the first's error when all are", async () => {
    const denied = Object.assign(new Error("git failed"), { stderr: "remote: Repository not found.\nfatal: repository 'https://github.com/acme-corp/work-app.git/' not found" });
    const missing = Object.assign(new Error("git failed"), { stderr: "fatal: couldn't find remote ref refs/heads/nope" });
    expect(deniedByGitHub(denied)).toBe(true);
    expect(deniedByGitHub(missing)).toBe(false);
    const tried: Array<string | undefined> = [];
    const as = (fails: Record<string, Error>) => async (account: string | undefined) => {
      tried.push(account);
      const error = fails[account ?? ""];
      if (error) throw error;
      return account;
    };
    expect(await asFirstAllowed(["sam-test", "sam-work"], as({ "sam-test": denied }))).toBe("sam-work");
    expect(tried.splice(0)).toEqual(["sam-test", "sam-work"]);
    await expect(asFirstAllowed(["sam-test", "sam-work"], as({ "sam-test": missing }))).rejects.toBe(missing);
    expect(tried.splice(0)).toEqual(["sam-test"]);
    await expect(asFirstAllowed(["sam-test", "sam-work"], as({ "sam-test": denied, "sam-work": missing }))).rejects.toBe(denied);
  });

  it("a company's managed login (name_company) is an account ARIA knows", () => {
    expect(parseGhAccountsJson(JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, host: "github.com", login: "sam_acme" }] } }))).toMatchObject([{ login: "sam_acme" }]);
  });
});

describe("An inbox per signed-in account (D104)", () => {
  const inboxes = (engine: AriaEngine) => engine.getState().watches.filter((w) => w.kind === "inbox" && w.state === "active");
  /** The watcher's ticks, 5 s apart on the manual clock, until `check` holds. */
  const steps = (clock: { advance: (ms: number) => void }, check: () => boolean) =>
    until(() => {
      clock.advance(5_000);
      return check();
    });
  const accountsOf = (engine: AriaEngine) => inboxes(engine).map((w) => w.account).sort();

  it("both are watched from the first start: a review request to either account is a card, and each keeps its own items", async () => {
    const { make, mock, clock } = await setupMulti({ push: false });
    mock.addNotification({ repo: "me/moonrise", reason: "mention", title: "Old one", number: 1, account: "sam-test" });
    mock.accounts.get("sam-work")!.notifications = [];
    const engine = make();
    await engine.start();
    await until(() => inboxes(engine).length === 2);
    expect(accountsOf(engine)).toEqual(["sam-test", "sam-work"]);
    expect(notices(engine, "github_inbox")).toHaveLength(1);
    await until(() => notices(engine, "github_inbox_account").length === 1);

    mock.addNotification({ repo: "acme-corp/work-app", reason: "review_requested", title: "Work review", number: 22, account: "sam-work" });
    mock.addNotification({ repo: "me/moonrise", reason: "review_requested", title: "Personal review", number: 11, account: "sam-test" });
    clock.advance(125_000);
    await until(() => cards(engine, "pr").length === 2);
    expect(cards(engine, "pr").map((c) => `${c.payload.owner}/${c.payload.repo}#${c.payload.number}`).sort()).toEqual(["acme-corp/work-app#22", "me/moonrise#11"]);
    const items = Object.fromEntries(inboxes(engine).map((w) => [w.account, w.inbox?.map((i) => i.title)]));
    expect(items).toEqual({ "sam-test": ["Personal review", "Old one"], "sam-work": ["Work review"] });
  });

  it("stopping one keeps the other, also after a restart; the switch off ends both, and on again brings both back", async () => {
    const { make, clock } = await setupMulti({ push: false });
    let engine = make();
    await engine.start();
    await until(() => inboxes(engine).length === 2);
    engine.unwatch(inboxes(engine).find((w) => w.account === "sam-work")!.id);
    expect(accountsOf(engine)).toEqual(["sam-test"]);
    expect(engine.getState().github.inbox).toBe(true);
    await engine.stop();

    engine = make();
    await engine.start();
    await steps(clock, () => (engine.getState().github.accounts?.length ?? 0) === 2);
    await pause(150);
    expect(accountsOf(engine)).toEqual(["sam-test"]);

    await engine.setInboxWatch(false);
    expect(inboxes(engine)).toHaveLength(0);
    expect(engine.getState().github.inbox).toBe(false);
    await engine.setInboxWatch(true);
    await until(() => inboxes(engine).length === 2);

    // The last one stopped turns the switch off.
    for (const w of inboxes(engine)) engine.unwatch(w.id);
    expect(engine.getState().github.inbox).toBe(false);
  });

  it("an account signed in while ARIA runs gets its inbox; `gh auth switch` pauses neither", async () => {
    let signedIn = ["sam-test"];
    const { make, clock, setActive } = await setupMulti({ push: false, signedIn: () => signedIn });
    const engine = make();
    await engine.start();
    await until(() => inboxes(engine).length === 1);
    await pause(100);
    expect(accountsOf(engine)).toEqual(["sam-test"]);
    expect(notices(engine, "github_inbox_account")).toHaveLength(0);

    signedIn = ["sam-test", "sam-work"];
    clock.advance(31 * 60_000);
    await steps(clock, () => inboxes(engine).length === 2);
    expect(accountsOf(engine)).toEqual(["sam-test", "sam-work"]);

    setActive("sam-work");
    clock.advance(31 * 60_000);
    await steps(clock, () => engine.getState().github.login === "sam-work");
    await pause(100);
    expect(accountsOf(engine)).toEqual(["sam-test", "sam-work"]);
    expect(inboxes(engine).every((w) => w.paused === undefined)).toBe(true);
    expect(cards(engine, "github_account")).toHaveLength(0);
  });

  it("the one inbox from before (its key without an account) goes on as its account's, and the other account's joins it", async () => {
    const { make, clock, dataDir } = await setupMulti({ push: false });
    let engine = make();
    await engine.start();
    await until(() => inboxes(engine).length === 2);
    const before = inboxes(engine).find((w) => w.account === "sam-test")!.id;
    await engine.stop();
    const store = new Store(path.join(dataDir, "aria.db"));
    for (const row of store.listWatches({ state: "active" })) {
      if (row.id === before) store.saveWatch({ ...row, targetKey: "inbox" });
      else store.saveWatch({ ...row, state: "ended", endedAt: Date.now() });
    }
    store.close();

    engine = make();
    await engine.start();
    await steps(clock, () => inboxes(engine).length === 2);
    expect(accountsOf(engine)).toEqual(["sam-test", "sam-work"]);
    expect(inboxes(engine).find((w) => w.account === "sam-test")!.id).toBe(before);
  });

  it("signed out of one: its inbox waits; let it go on as the other, and there's still one inbox for that one", async () => {
    let signedIn = ["sam-test", "sam-work"];
    const { make, clock, setActive } = await setupMulti({ push: false, signedIn: () => signedIn });
    const engine = make();
    await engine.start();
    await until(() => inboxes(engine).length === 2);
    signedIn = ["sam-work"];
    setActive("sam-work");
    clock.advance(31 * 60_000);
    await steps(clock, () => inboxes(engine).find((w) => w.account === "sam-test")?.paused !== undefined && engine.getState().github.login === "sam-work");
    expect(inboxes(engine).find((w) => w.account === "sam-work")!.paused).toBeUndefined();
    (engine as unknown as { watchers: Watchers }).watchers.rebind(inboxes(engine).map((w) => w.id));
    expect(accountsOf(engine)).toEqual(["sam-work"]);
    expect(engine.getState().github.inbox).toBe(true);
  });
});

describe("Sorting two accounts' inboxes (D100, D104)", () => {
  const rule = { id: "r", enabled: true, live: true, outcome: "read" as const, conditions: [{ field: "title", value: "chatter" }] };
  const start = async (more?: (gh: Awaited<ReturnType<typeof setupMulti>>, ids: { personal: string; work: string }) => void) => {
    const gh = await setupMulti({ push: false });
    const personal = gh.mock.addNotification({ repo: "me/moonrise", reason: "subscribed", title: "Personal chatter", account: "sam-test", updatedAt: "2026-12-01T00:00:00Z" });
    const work = gh.mock.addNotification({ repo: "acme-corp/work-app", reason: "subscribed", title: "Work chatter", account: "sam-work", updatedAt: "2026-12-02T00:00:00Z" });
    more?.(gh, { personal, work });
    const engine = gh.make();
    await engine.start();
    const unread = () => engine.getState().watches.filter((w) => w.kind === "inbox" && w.state === "active").flatMap((w) => (w.inbox ?? []).map((i) => i.title)).sort();
    await until(() => unread().length === 2);
    return { ...gh, engine, unread, personal, work };
  };
  const useRule = (engine: AriaEngine) => {
    engine.proactive.set({ github: { rules: [{ ...rule, live: false }] } });
    engine.proactive.set({ github: { rules: [rule] } });
  };
  const marks = (mock: Awaited<ReturnType<typeof setupMulti>>["mock"]) => mock.requests.filter((r) => r.method === "PATCH").map((r) => [r.path.split("/").at(-1), r.account]);

  it("marks each as the account whose it is", async () => {
    const { engine, mock, unread, personal, work } = await start();
    useRule(engine);
    await until(() => unread().length === 0);
    expect(marks(mock).sort()).toEqual([[personal, "sam-test"], [work, "sam-work"]].sort());
    expect(mock.markedRead.slice().sort()).toEqual([personal, work].sort());
  });

  it("your click on one in My work goes to its own account", async () => {
    const { engine, mock, unread, work } = await start();
    await engine.proactive.feedback("github", work, false);
    expect(marks(mock)).toEqual([[work, "sam-work"]]);
    expect(unread()).toEqual(["Personal chatter"]);
  });

  it("GitHub refusing one account's doesn't hold back the other's, and that one stays, on the card", async () => {
    const { engine, mock, unread, personal } = await start(({ mock: m }, { work }) => m.failures.push({ path: new RegExp(`/notifications/threads/${work}$`), method: "PATCH", status: 403, times: 100 }));
    useRule(engine);
    await until(() => unread().length === 1);
    expect(mock.markedRead).toEqual([personal]);
    expect(unread()).toEqual(["Work chatter"]);
    await until(() => cards(engine, "inbox_batch").at(-1)?.payload.items.map((i) => i.title).join() === "Work chatter");
    expect(engine.getState().proactive?.github.problem).toBeDefined();
  });
});

describe("A work repository no account is set for", () => {
  it("its run, its default branch and its PR are watched as the account that can read it", async () => {
    const { make, runtime, mock, clock } = await setupMulti({ push: false });
    const run = mock.addRun("acme-corp", "work-app", { name: "build", status: "in_progress" });
    mock.addPull("acme-corp", "work-app", 22, { title: "Work PR", author: "sam-work" });
    const engine = make();
    await engine.start();
    await until(() => (engine.getState().github.accounts?.length ?? 0) === 2);
    await ariaCalls(engine, runtime, "watch", { what: "run", repo: "WorkApp", runId: run.id });
    await ariaCalls(engine, runtime, "watch", { what: "branch", repo: "WorkApp", branch: "main" });
    await ariaCalls(engine, runtime, "watch", { what: "pr", repo: "WorkApp", pr: 22 });
    const watches = engine.getState().watches.filter((w) => w.state === "active" && w.repoName === "WorkApp");
    expect(watches.map((w) => [w.kind, w.account]).sort()).toEqual([["branch", "sam-work"], ["pr", "sam-work"], ["run", "sam-work"]]);

    mock.finishRun(run.id, "failure");
    clock.advance(35_000);
    await until(() => cards(engine, "ci").some((c) => c.payload.repoName === "WorkApp" && c.payload.outcome === "failure"));
  });
});
