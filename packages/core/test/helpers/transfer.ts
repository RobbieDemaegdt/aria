/** Two computers for the settings transfer: each a home folder with its own ARIA, and one with everything set that a person can set. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SETTINGS_GROUPS, type ImportSettingsRequest, type SettingsCheck, type SettingsGroup, type SettingsImportResult } from "@aria/protocol";
import { AriaEngine, createMemoryMcpSecretStore, FakeRuntime, type EngineOptions, type McpSecretStore } from "../../src/index.ts";
import { SETTINGS } from "../../src/transfer/coverage.ts";
import { makeRepo } from "../helpers.ts";
import { ACME_CONFIG_FILE } from "./acme.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];

export async function cleanUp(): Promise<void> {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

export interface Computer {
  engine: AriaEngine;
  home: string;
  dataDir: string;
  secrets: McpSecretStore;
  runtime: FakeRuntime;
}

/** Stand-ins for keys: none of them may be in a file or a log. */
export const FAKE_KEYS = {
  docs: "not-a-real-docs-token",
  wiki: "not-a-real-wiki-token",
  query: "not-a-real-query-key",
  flag: "not-a-real-flag-key",
  topic: "not-a-real-ntfy-topic",
};

/** A computer with an ARIA that runs. `start: false`: ARIA's database is open, and Copilot isn't signed in yet. */
export async function computer(options: Partial<EngineOptions> & { projects?: Record<string, string | undefined>; signedIn?: boolean } = {}): Promise<Computer> {
  const { projects = {}, signedIn = true, ...rest } = options;
  const home = mkdtempSync(path.join(os.tmpdir(), "aria-transfer-"));
  temps.push(home);
  const dataDir = path.join(home, "aria-data");
  const roots = path.join(home, "Projects");
  mkdirSync(roots, { recursive: true });
  for (const [name, remote] of Object.entries(projects)) makeRepo(roots, name, remote);
  const secrets = rest.mcpSecretStore ?? createMemoryMcpSecretStore();
  const runtime = (rest.runtime as FakeRuntime | undefined) ?? new FakeRuntime();
  if (!signedIn) runtime.models = [];
  const engine = new AriaEngine({ dataDir, runtime, homeDir: home, projectRoots: [], resumeSettleMs: 5, worktreeRoot: path.join(home, "wt"), cliMcpConfigPath: path.join(home, "no-mcp.json"), appVersion: "0.7.0", ...rest, mcpSecretStore: secrets });
  engines.push(engine);
  await engine.start().catch(() => undefined);
  return { engine, home, dataDir, secrets, runtime };
}

/** The same computer's ARIA, started again. */
export async function reopened({ home, dataDir, runtime, secrets }: Computer): Promise<AriaEngine> {
  const { engine } = await computer({ dataDir, homeDir: home, runtime, mcpSecretStore: secrets, worktreeRoot: path.join(home, "wt"), cliMcpConfigPath: path.join(home, "no-mcp.json") });
  return engine;
}

export const ACME_TEXT = readFileSync(ACME_CONFIG_FILE, "utf8");

/** Everything a person can set, set to something else than ARIA's own. */
export async function setUp({ engine, home }: Pick<Computer, "engine" | "home">): Promise<void> {
  for (const folder of ["Plugins", "Skills", "Agents", "Reference", "voice"]) mkdirSync(path.join(home, folder), { recursive: true });
  writeFileSync(path.join(home, "voice", "model.bin"), "");
  await engine.addProjectRoot(path.join(home, "Projects"));
  const shop = engine.getState().projects.find((p) => p.name === "shop")!;
  const scratch = engine.getState().projects.find((p) => p.name === "scratch")!;

  engine.setAttention({
    awayMinutes: 42,
    quickPromptHotkey: false,
    spokenAnnouncements: "blocking",
    ttsVoice: "alloy",
    ttsRate: 1.5,
    whisperModelPath: path.join(home, "voice", "model.bin"),
    phonePushProvider: "ntfy",
    ntfyServerUrl: "https://ntfy.example.com",
    ntfyTopic: FAKE_KEYS.topic,
    telegramEnabled: true,
    telegramChatId: "123456789",
    outlookPollMinutes: 11,
    outlookTriageMode: "rules_only",
    autoUpdateCheck: false,
  });
  engine.setTranscriptRetention({ enabled: false, keepDays: 90 });

  engine.setBudgetSettings({ dailyBudgetCredits: 25, budgetWarningPercent: 70 });
  const night = await engine.saveProfile({ name: "Night", description: "While you sleep.", model: "fake-strong", reasoningEffort: "high", mode: "autopilot", budgetCredits: 12, instructions: "Leave a summary." });
  const careful = await engine.saveProfile({ name: "Careful", model: "fake-light", reasoningEffort: "medium", mode: "plan", agent: "explore" });
  engine.setDefaultProfile(night.id);
  engine.setCiFixProfile(careful.id);
  await engine.setProfilePolicy("ask");
  await engine.setConductorModel({ model: "fake-strong", reasoningEffort: "medium" });
  engine.setTimekeeperSettings({ model: "fake-light", reasoningEffort: "low", workStart: "08:00", workEnd: "16:00", timesheetTime: "15:45", ownAuthors: ["Sam Example"] });
  engine.setUtilitySettings({ enabled: true, model: "fake-light", reasoningEffort: "low" });

  const rules = engine.policySettings().rules;
  engine.savePolicyRules([...rules, { match: "npm run deploy:staging", effect: "auto", exact: true, note: "Mine" }, { match: "terraform apply", effect: "never" }]);
  engine.setSandbox({ allowedHosts: [...engine.policySettings().sandbox.allowedHosts, "packages.example.com"], allowedPaths: [path.join(home, "Reference")] });
  engine.setProjectSandbox({ repoId: shop.id, profile: "strict", allowedHosts: ["shop.example.com"], allowedPaths: [path.join(home, "Reference")] });
  engine.setProjectSandbox({ repoId: scratch.id, profile: "off", confirm: true });
  engine.setProjectGitHubAccount(shop.id, "sam-at-acme");
  engine.setSandboxRollout({ fetchForTasks: false });

  engine.proactive.set({
    mail: {
      addresses: ["sam@example.com"],
      rules: [
        { id: "m1", enabled: true, conditions: [{ field: "from", value: "cto@example.com" }], outcome: "urgent", draft: "always" },
        { id: "m2", enabled: false, conditions: [{ field: "from", value: "newsletter" }], outcome: "hide" },
      ],
      aiRules: [{ id: "a1", enabled: true, text: "Questions about billing are for me." }],
      autoDraft: true,
      writingNotes: "Short. Sign off with Sam.",
    },
    github: { rules: [{ id: "g1", enabled: true, live: true, conditions: [{ field: "reason", value: "subscribed" }], outcome: "read" }], aiRules: [{ id: "a2", enabled: true, text: "Release notes are not for me." }] },
    plans: { mode: "auto", statuses: ["To do"], dailyLimit: 3, profileId: night.id, projects: [{ trackerProject: "Shop", repoId: shop.id }, { trackerProject: "Other", repoId: 0 }] },
    limits: { creditsPerDay: 4, hours: null },
  });

  engine.saveMcpServer({ name: "docs", transport: "stdio", command: "node", args: [path.join(home, "Reference", "docs.js"), "--api-key", FAKE_KEYS.flag], env: { API_TOKEN: FAKE_KEYS.docs, LOG: "1" } });
  engine.saveMcpServer({ name: "wiki", transport: "http", url: `https://wiki.example.com/mcp?key=${FAKE_KEYS.query}`, headers: { "X-Team": "shop" }, bearerToken: FAKE_KEYS.wiki, timeout: 20_000 });
  engine.setAriaSignInApp({ server: "wiki", clientId: "client-1", tenant: "example.com" });
  engine.setIntegrationRule({ server: "Svc", wireName: "Svc-get_items", scope: "tasks", effect: "auto" });
  await engine.addPluginDirectory(path.join(home, "Plugins"));
  await engine.addSkillDirectory(path.join(home, "Skills"));
  await engine.addAgentDirectory(path.join(home, "Agents"));
  await engine.setSkillEnabled({ name: "customize-cloud-agent", enabled: false });
  engine.importTrackerConfig(ACME_TEXT);
  engine.setActiveTracker({ config: "acme", servers: ["wiki"] });

  engine.savePrompt("brief", `${engine.listPrompts().find((p) => p.name === "brief")!.text}\n\nBe brief.`);
  engine.saveMemory({ text: "Always open draft pull requests.", scope: "global" });
  engine.saveMemory({ text: "Staging is on port 8080.", scope: "project", repoId: shop.id });

  engine.saveTimeRule({ kind: "repo", repoId: shop.id, pattern: "shop", trackerTaskId: "ACME-12", trackerTaskTitle: "Shop work" });
  engine.saveTimeRule({ kind: "mail_subject", pattern: "invoice", matchMode: "contains", defaultMinutes: 30 });
  engine.saveRoutine({ name: "Open pull requests", cron: "10 8 * * 1-5", prompt: "Which pull requests wait for me?" });
  const brief = engine.listRoutines().find((r) => r.kind === "morning_brief")!;
  engine.saveRoutine({ id: brief.id, name: brief.name, cron: "30 7 * * 1-5", enabled: false, runOnFirstOpen: false });
}

export const everything = (): SettingsGroup[] => [...SETTINGS_GROUPS];
/** The groups of an export, without what differs per file. */
export const groupsIn = (text: string): Record<string, unknown> => (JSON.parse(text) as { groups: Record<string, unknown> }).groups;

export async function ready(engine: AriaEngine, text: string): Promise<Extract<SettingsCheck, { status: "ready" }>> {
  const check = await engine.checkSettings({ text });
  if (check.status !== "ready") throw new Error(`The check says: ${JSON.stringify(check)}`);
  return check;
}

export async function importInto(engine: AriaEngine, text: string, request: Partial<ImportSettingsRequest> = {}): Promise<Extract<SettingsImportResult, { status: "done" }>> {
  const { token } = await ready(engine, text);
  const result = await engine.importSettings({ token, mode: "add", groups: everything(), keepOther: false, ...request });
  if (result.status !== "done") throw new Error(`The import says: ${JSON.stringify(result)}`);
  return result;
}

/** The folders `setUp` uses, on another computer. */
export function folders(home: string): void {
  for (const folder of ["Plugins", "Skills", "Agents", "Reference", "voice"]) mkdirSync(path.join(home, folder), { recursive: true });
  writeFileSync(path.join(home, "voice", "model.bin"), "");
}

/** An ARIA that has settings of its own, some with a name `setUp`'s has too. Its projects: `mine`, `shop` and `scratch`. */
export async function settle({ engine, home }: Pick<Computer, "engine" | "home">): Promise<void> {
  folders(home);
  await engine.addProjectRoot(path.join(home, "Projects"));
  mkdirSync(path.join(home, "Extra"));
  const mine = engine.getState().projects.find((p) => p.name === "mine")!;
  await engine.saveProfile({ name: "Weekend", model: "fake-light", reasoningEffort: "low", mode: "autopilot" });
  await engine.saveProfile({ name: "Careful", model: "fake-strong", reasoningEffort: "low", mode: "interactive", instructions: "Mine." });
  engine.savePolicyRules([...engine.policySettings().rules, { match: "curl", effect: "never" }, { match: "npm run mine", effect: "auto", exact: true }]);
  engine.setProjectSandbox({ repoId: mine.id, profile: "strict" });
  engine.proactive.set({ mail: { addresses: ["me@example.com"], rules: [{ id: "own", enabled: true, conditions: [{ field: "from", value: "boss" }], outcome: "urgent" }] } });
  engine.saveMcpServer({ name: "old-wiki", transport: "http", url: "https://old.example.com/mcp", bearerToken: "not-a-real-old-token" });
  engine.setAriaSignInApp({ server: "old-wiki", clientId: "old" });
  await engine.addPluginDirectory(path.join(home, "Extra"));
  engine.savePrompt("conductor", "You are my ARIA. {{projectRoots}} {{memory}}");
  engine.saveMemory({ text: "Only here.", scope: "global" });
  engine.saveTimeRule({ kind: "branch", pattern: "feature/", defaultMinutes: 15 });
  engine.saveRoutine({ name: "Mine", cron: "0 12 * * *", prompt: "Lunch?" });
}

const parsed = (text: unknown) => (typeof text === "string" ? (JSON.parse(text) as unknown) : text);
/** Every setting that moves as it's stored, the ids and dates included. Without the sealed ones, and without what a routine did last. */
export function stored(dataDir: string): Record<string, unknown> {
  const db = new DatabaseSync(path.join(dataDir, "aria.db"), { readOnly: true });
  try {
    const all = (sql: string) => db.prepare(sql).all() as Array<Record<string, unknown>>;
    const rows = new Map(all("SELECT * FROM settings").map((row) => [String(row.key), parsed(row.value_json)]));
    const trackers = path.join(dataDir, "trackers");
    return {
      settings: Object.fromEntries(Object.entries(SETTINGS).flatMap(([key, where]) => (typeof where === "string" ? [[key, rows.get(key)]] : []))),
      profiles: all("SELECT * FROM profiles ORDER BY id").map(({ data_json, ...row }) => ({ ...row, data: parsed(data_json) })),
      memories: all("SELECT * FROM memories ORDER BY id"),
      time_rules: all("SELECT * FROM time_rules ORDER BY id"),
      routines: all("SELECT id, name, kind, cron, prompt, enabled, run_on_first_open, created_by, created_at FROM routines ORDER BY id"),
      accounts: all("SELECT id, github_account FROM repos WHERE github_account IS NOT NULL ORDER BY id"),
      trackers: existsSync(trackers) ? Object.fromEntries(readdirSync(trackers).map((file) => [file, readFileSync(path.join(trackers, file), "utf8")])) : {},
    };
  } finally {
    db.close();
  }
}
