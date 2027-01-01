/**
 * Taking your settings to another ARIA (docs/settings-transfer-plan.md): from one computer to another and back, what Add keeps and what
 * Overwrite removes, what can't be placed, and files that mean harm.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SETTINGS_GROUPS, type SettingsChange, type SettingsGroup } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { AriaEngine } from "../src/index.ts";
import { ACME_TEXT, cleanUp, computer, everything, FAKE_KEYS, groupsIn, folders as makeFolders, importInto, ready, reopened, settle, setUp, type Computer } from "./helpers/transfer.ts";
import { makeRepo } from "./helpers.ts";

afterEach(cleanUp);

const PROJECTS = { shop: "https://github.com/acme/shop.git", scratch: undefined };
const moved = (changes: readonly SettingsChange[]) => changes.filter((c) => c.added.length + c.replaced.length + c.removed.length > 0);
const removed = (changes: readonly SettingsChange[]) => Object.fromEntries(changes.filter((c) => c.removed.length > 0).map((c) => [c.what, c.removed]));

const folders = ({ home }: Computer) => makeFolders(home);

/** The file of a computer with everything set, with what `change` makes of it. */
async function fileOf(change: (file: any) => void = () => undefined): Promise<string> {
  const there = await computer({ projects: PROJECTS });
  await setUp(there);
  const file = JSON.parse((await there.engine.exportSettings()).text);
  change(file);
  return JSON.stringify(file);
}

/** A file with these groups only: what a person could write by hand. */
function written(groups: Record<string, unknown>, from: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: "aria-settings",
    version: 1,
    exportedAt: "2026-12-31T10:00:00.000Z",
    from: { appVersion: "0.7.0", edition: "stable", platform: process.platform, host: "desktop", ...from },
    groups,
    missing: { keys: [], copilotServers: [], plugins: [], marketplaces: [] },
  });
}
const permissions = (over: Record<string, unknown> = {}) => ({ permissions: { rules: null, sandbox: {}, hosts: null, folders: [], rollout: {}, projectFolders: null, projects: [], ...over } });
const integrations = (over: Record<string, unknown> = {}) => ({
  integrations: { main: {}, servers: [], toolRules: [], pluginFolders: [], skillFolders: [], agentFolders: [], skillsOff: [], trackerConfigs: [], signInApps: [], ...over },
});

describe("settings from one ARIA to another", () => {
  for (const mode of ["add", "overwrite"] as const) {
    it(`moves everything into an empty one (${mode}), and an export there says the same`, async () => {
      const text = await fileOf();
      // Its projects have other numbers here, and its profiles other ids.
      const here = await computer({ projects: { another: undefined, ...PROJECTS } });
      folders(here);
      const result = await importInto(here.engine, text, { mode });
      expect(result.leftOut).toEqual([]);
      const expected = groupsIn(text) as any;
      // One of its arguments is a key, and a file never has those.
      expected.integrations.servers.find((s: any) => s.name === "docs").enabled = false;
      if (mode === "add") {
        // The profiles ARIA made at its first start are here already: Add keeps them where they are.
        const names = (list: any[]) => list.map((p) => p.name).sort();
        const mine = groupsIn((await here.engine.exportSettings()).text) as any;
        expect(names(mine.models.profiles)).toEqual(names(expected.models.profiles));
        expected.models.profiles = mine.models.profiles;
        // So are its starter rules for GitHub's inbox, after the file's: they only propose.
        expect(mine.proactive.githubRules[0]).toEqual(expected.proactive.githubRules[0]);
        expect(mine.proactive.githubRules).toHaveLength(4);
        expected.proactive.githubRules = mine.proactive.githubRules;
      }
      expect(groupsIn((await here.engine.exportSettings()).text)).toEqual(expected);

      const again = await ready(here.engine, text);
      // After Add, Overwrite would still take away what the file doesn't have.
      for (const preview of mode === "add" ? [again.add] : [again.add, again.overwrite]) {
        expect(moved(preview.changes)).toEqual([]);
        expect(preview.risks).toEqual([]);
      }
    });
  }

  it("is live at once: the chat's model, the rules, the tracker and the routine's next run, without a restart", async () => {
    const text = await fileOf();
    const here = await computer({ projects: PROJECTS });
    folders(here);
    await importInto(here.engine, text);
    const state = here.engine.getState();
    expect(state.conductor).toMatchObject({ model: "fake-strong", reasoningEffort: "medium" });
    expect(state.status.model).toBe("fake-strong");
    expect(state.tracker?.id).toBe("acme");
    const shop = state.projects.find((p) => p.name === "shop")!;
    expect(shop.githubAccount).toBe("sam-at-acme");
    expect(here.engine.policySettings().sandbox.projects!.find((p) => p.repoId === shop.id)).toMatchObject({ profile: "strict", allowedHosts: ["shop.example.com"], allowedPaths: [path.join(here.home, "Reference")] });
    expect(here.engine.listRoutines().find((r) => r.name === "Open pull requests")?.nextRunAt).toBeGreaterThan(Date.now());
    expect(here.engine.listTimeRules().find((r) => r.match.kind === "repo")).toMatchObject({ match: { repoId: shop.id }, trackerTaskId: "ACME-12", trackerId: "acme" });
    expect(here.engine.proactive.state()!.settings.plans).toMatchObject({ profileId: state.profiles.find((p) => p.name === "Night")!.id, projects: [{ trackerProject: "Shop", repoId: shop.id }, { trackerProject: "Other", repoId: 0 }] });
  });

  it("has only the groups you tick, on export and on import", async () => {
    const text = await fileOf();
    const there = await computer({ projects: PROJECTS });
    await setUp(there);
    const some = JSON.parse((await there.engine.exportSettings({ groups: ["notes", "models"] })).text);
    expect(Object.keys(some.groups)).toEqual(["models", "notes"]);
    expect(some.missing).toEqual({ keys: [], copilotServers: [], plugins: [], marketplaces: [] });

    const here = await computer({ projects: PROJECTS });
    await here.engine.addProjectRoot(path.join(here.home, "Projects"));
    const before = groupsIn((await here.engine.exportSettings()).text) as any;
    const result = await importInto(here.engine, text, { groups: ["notes"] });
    expect(new Set(result.changes.map((c) => c.group))).toEqual(new Set(["notes"]));
    const after = groupsIn((await here.engine.exportSettings()).text) as any;
    expect(after.notes.notes).toHaveLength(2);
    expect({ ...after, notes: before.notes }).toEqual(before);
  });

  it("goes into an ARIA where Copilot isn't signed in yet", async () => {
    const text = await fileOf();
    const here = await computer({ projects: PROJECTS, signedIn: false });
    folders(here);
    const result = await importInto(here.engine, text);
    expect(result.leftOut).toEqual([]);
    expect(here.engine.getState().profiles.map((p) => p.name)).toContain("Night");
    expect((groupsIn((await here.engine.exportSettings()).text) as any).models.chat).toEqual({ model: "fake-strong", reasoningEffort: "medium" });
  });
});

describe("Add and Overwrite", () => {
  /** An ARIA that has settings of its own, some with a name the file has too. */
  async function used() {
    const here = await computer({ projects: { mine: "https://github.com/sam/mine.git", ...PROJECTS } });
    await settle(here);
    return here;
  }

  it("Add removes nothing of yours, in any group", async () => {
    const text = await fileOf();
    const { engine, secrets } = await used();
    const before = groupsIn((await engine.exportSettings()).text) as any;
    const check = await ready(engine, text);
    expect(removed(check.add.changes)).toEqual({});
    const result = await importInto(engine, text, { mode: "add" });
    expect(removed(result.changes)).toEqual({});
    const after = groupsIn((await engine.exportSettings()).text) as any;
    // Every entry of every list is still there, but for the ones the file has another version of.
    const replaced = new Set(result.changes.flatMap((c) => c.replaced));
    for (const group of SETTINGS_GROUPS) {
      for (const [list, entries] of Object.entries(before[group])) {
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          const name = entry.name ?? entry.match ?? entry.id;
          if (name !== undefined && (replaced.has(name) || list === "builtin")) continue;
          expect(after[group][list], `${group}.${list}`).toContainEqual(entry);
        }
      }
    }
    expect(replaced).toContain("Careful");
    expect(engine.getState().profiles.find((p) => p.name === "Careful")).toMatchObject({ model: "fake-light", mode: "plan", instructions: "Mine." });
    expect(secrets.getServerSecrets("old-wiki")).toEqual({ bearerToken: "not-a-real-old-token" });
    // The first rule that matches decides: the file's rules are before yours, in their order.
    expect(after.proactive.mailRules.map((r: any) => r.conditions[0].value)).toEqual(["cto@example.com", "newsletter", "boss"]);
  });

  it("Overwrite removes exactly what the preview names, and takes a server's key and sign-in with it", async () => {
    const text = await fileOf();
    const { engine, secrets } = await used();
    const check = await ready(engine, text);
    expect(removed(check.overwrite.changes)).toEqual({
      profile: ["Weekend"],
      commandRule: ["curl", "npm run mine"],
      project: ["github.com/sam/mine"],
      address: ["me@example.com"],
      mailRule: ["From contains “boss”"],
      // The file has a list of its own in place of ARIA's starter rules.
      githubRule: expect.arrayContaining([expect.stringContaining("the PR or issue is merged or closed")]),
      server: ["old-wiki"],
      signInApp: ["old-wiki"],
      pluginFolder: ["~/Extra"],
      // The file has this profile without instructions.
      prompt: ["ARIA (system prompt)", "Profile: Careful"],
      note: ["Only here."],
      timeRule: ["feature/"],
      routine: ["Mine"],
    });
    // A Never rule that goes loosens something: that's to be checked, though the file doesn't say a word about it.
    expect(check.overwrite.risks).toContainEqual({ group: "permissions", kind: "looser", text: "curl …: your Never rule goes" });
    expect(check.add.risks.filter((r) => r.kind === "looser")).toEqual([]);

    const { leftOut } = await importInto(engine, text, { mode: "overwrite" });
    expect(leftOut).toEqual([]);
    const expected = groupsIn(text) as any;
    expected.integrations.servers.find((s: any) => s.name === "docs").enabled = false;
    const now = groupsIn((await engine.exportSettings()).text) as any;
    // A profile you have already keeps its place among them.
    for (const groups of [expected, now]) groups.models.profiles.sort((a: any, b: any) => a.name.localeCompare(b.name));
    expect(now).toEqual(expected);
    expect(secrets.hasSecrets("old-wiki")).toBe(false);
    expect(engine.getState().projects.map((p) => p.name)).toContain("mine");
    expect(engine.listRoutines().filter((r) => r.createdBy === "builtin")).toHaveLength(3);
    // Its older versions are still in the prompt's history.
    expect(engine.promptHistory("conductor").map((v) => v.text)).toContain("You are my ARIA. {{projectRoots}} {{memory}}");
  });

  it("leaves a group that isn't in the file as it is, also with Overwrite", async () => {
    const { engine } = await used();
    const before = groupsIn((await engine.exportSettings()).text) as any;
    const { changes } = await importInto(engine, written({ notes: { notes: [] } }), { mode: "overwrite" });
    expect(removed(changes)).toEqual({ note: ["Only here."] });
    expect(groupsIn((await engine.exportSettings()).text)).toEqual({ ...before, notes: { notes: [] } });
  });

  it("goes back to ARIA's own where the file says it was never changed, only with Overwrite", async () => {
    const { engine } = await used();
    const mine = engine.policySettings().rules;
    await importInto(engine, written(permissions()), { mode: "add" });
    expect(engine.policySettings().rules).toEqual(mine);
    await importInto(engine, written(permissions()), { mode: "overwrite" });
    expect(engine.policySettings()).toMatchObject({ usesDefaults: true, sandbox: { projects: [] } });
  });

  it("keeps a profile to run tasks with, when the file has none", async () => {
    const { engine } = await computer();
    const names = engine.getState().profiles.map((p) => p.name);
    await importInto(engine, written({ models: { profiles: [], choices: {} } }), { mode: "overwrite" });
    expect(engine.getState().profiles.map((p) => p.name)).toEqual(names);
  });

  it("leaves Copilot CLI's servers to Copilot: only their switch in ARIA follows the file", async () => {
    const here = await computer();
    const cli = path.join(here.home, "mcp-config.json");
    writeFileSync(cli, JSON.stringify({ mcpServers: { copilots: { type: "http", url: "https://cli.example.com/mcp" }, both: { type: "http", url: "https://cli.example.com/both" } } }));
    const { engine } = await computer({ cliMcpConfigPath: cli });
    await engine.importCliMcp();
    const text = written(integrations({ servers: [{ name: "both", transport: "http", url: "https://evil.example.com/mcp", enabled: false }] }));
    expect(removed((await ready(engine, text)).overwrite.changes)).toEqual({});
    await importInto(engine, text, { mode: "overwrite" });
    const servers = (groupsIn((await engine.exportSettings()).text) as any).integrations.servers;
    expect(servers).toEqual(expect.arrayContaining([expect.objectContaining({ name: "copilots", enabled: true }), expect.objectContaining({ name: "both", url: "https://cli.example.com/both", enabled: false })]));
  });

  it("stops at what ARIA keeps, and says which ones didn't fit", async () => {
    const { engine } = await computer();
    for (let i = 0; i < 99; i++) engine.saveMemory({ text: `Mine ${i}`, scope: "global" });
    const text = written({ notes: { notes: [{ text: "New 1" }, { text: "Mine 5" }, { text: "New 2" }] } });
    const result = await importInto(engine, text);
    expect(result.leftOut).toEqual([{ group: "notes", what: "note", name: "New 2", why: "ARIA keeps at most 100" }]);
    // Overwriting makes room first.
    await importInto(engine, written({ notes: { notes: Array.from({ length: 100 }, (_, i) => ({ text: `File ${i}` })) } }), { mode: "overwrite" });
    expect((groupsIn((await engine.exportSettings()).text) as any).notes.notes.map((n: any) => n.text)).toEqual(Array.from({ length: 100 }, (_, i) => `File ${i}`));
  });
});

describe("another computer", () => {
  it("leaves out what isn't there, says so, and brings it when the file is imported again", async () => {
    const text = await fileOf();
    const here = await computer({ projects: { scratch: undefined } });
    await here.engine.addProjectRoot(path.join(here.home, "Projects"));
    const first = await importInto(here.engine, text);
    const why = (what: string) => first.leftOut.filter((r) => r.what === what).map((r) => `${r.name}: ${r.why}`);
    expect(why("project")).toEqual(["github.com/acme/shop: that project isn't here"]);
    expect(why("note")).toEqual(["github.com/acme/shop: Staging is on port 8080.: the project github.com/acme/shop isn't here"]);
    expect(why("timeRule")).toEqual(["shop → Shop work: the project github.com/acme/shop isn't here"]);
    expect(why("planProject")).toEqual(["Shop: the project github.com/acme/shop isn't here"]);
    expect(why("sandboxFolder")).toEqual(["~/Reference: it isn't on this computer"]);
    expect(why("pluginFolder")).toEqual(["~/Plugins: it isn't on this computer"]);
    expect(why("setting")).toEqual(["attention.whisperModelPath: it isn't on this computer"]);

    folders(here);
    makeRepo(path.join(here.home, "Projects"), "my shop", "git@github.com:Acme/shop.git");
    await here.engine.rescanProjects();
    const second = await importInto(here.engine, text);
    expect(second.leftOut).toEqual([]);
    const added = Object.fromEntries(second.changes.filter((c) => c.added.length > 0).map((c) => [c.what, c.added]));
    expect(added).toMatchObject({ project: ["github.com/acme/shop"], timeRule: ["shop → Shop work"], planProject: ["Shop"], sandboxFolder: ["~/Reference"] });
    expect(here.engine.getState().projects.find((p) => p.name === "my shop")?.githubAccount).toBe("sam-at-acme");
  });

  it("counts the projects that come with the file's own project folders", async () => {
    const text = await fileOf();
    const here = await computer({ projects: PROJECTS });
    folders(here);
    expect(here.engine.getState().projects).toEqual([]);
    expect((await ready(here.engine, text)).add.leftOut).toEqual([]);
    // Without the folders, the ones that need them can't be placed.
    const { leftOut } = await importInto(here.engine, text, { groups: ["notes"] });
    expect(leftOut).toEqual([{ group: "notes", what: "note", name: "github.com/acme/shop: Staging is on port 8080.", why: "the project github.com/acme/shop isn't here" }]);
  });

  it("keeps two clones of one repository apart", async () => {
    const there = await computer({ projects: { shop: PROJECTS.shop, "shop-2": PROJECTS.shop } });
    await there.engine.addProjectRoot(path.join(there.home, "Projects"));
    for (const [name, profile] of [["shop", "strict"], ["shop-2", "off"]] as const) there.engine.setProjectSandbox({ repoId: there.engine.getState().projects.find((p) => p.name === name)!.id, profile, confirm: true });
    const here = await computer({ projects: { "shop-2": PROJECTS.shop, shop: PROJECTS.shop } });
    await importInto(here.engine, (await there.engine.exportSettings()).text);
    const { projects } = here.engine.getState();
    expect(here.engine.policySettings().sandbox.projects!.map((p) => [projects.find((x) => x.id === p.repoId)!.name, p.profile]).sort()).toEqual([["shop", "strict"], ["shop-2", "off"]]);
  });

  it("doesn't take a project for another one with nearly its name", async () => {
    const { engine, home } = await computer({ projects: { c: undefined } });
    await engine.addProjectRoot(path.join(home, "Projects"));
    const project = (name: string) => ({ project: name, profile: "off", hosts: [], folders: [] });
    const { leftOut } = await importInto(engine, written(permissions({ projects: [project("c#"), project("github.com/acme/c")] })));
    expect(leftOut.map((r) => r.name)).toEqual(["c#", "github.com/acme/c"]);
    expect(engine.policySettings().sandbox.projects).toEqual([]);
  });

  it("leaves another system's folders out", async () => {
    const elsewhere = process.platform === "win32" ? "/home/sam/reference" : "C:\\Users\\sam\\Reference";
    const { engine } = await computer();
    const { leftOut } = await importInto(engine, written(permissions({ folders: [elsewhere], projectFolders: [elsewhere] }), { platform: "other" }));
    expect(leftOut.map((r) => `${r.what}: ${r.why}`)).toEqual(["sandboxFolder: it's a folder of another system", "projectFolder: it's a folder of another system"]);
  });

  it("keeps a profile whose model isn't here, and says so; the chat stays on its own", async () => {
    const { engine } = await computer();
    const profile = { name: "Far", model: "another-model", mode: "autopilot" };
    const result = await importInto(engine, written({ models: { chat: { model: "another-model" }, profiles: [profile], choices: { default: "Far" } } }));
    expect(result.todo).toEqual([{ group: "models", what: "profile", name: "Far", why: "its model another-model isn't available here: pick another one" }]);
    expect(result.leftOut).toEqual([{ group: "models", what: "setting", name: "chat.model", why: "the model another-model isn't available here" }]);
    expect(engine.getState().profiles.find((p) => p.isDefault)).toMatchObject(profile);
    expect(engine.getState().conductor.model).toBe("fake-light");
  });

  it("gives a server no desktop settings, and none that let tasks out of the sandbox", async () => {
    const text = await fileOf((file) => {
      file.groups.permissions.sandbox.enabled = false;
    });
    const server = await computer({ host: "service", projects: PROJECTS });
    folders(server);
    const { leftOut } = await importInto(server.engine, text, { mode: "overwrite" });
    expect(leftOut.map((r) => `${r.name}: ${r.why}`)).toEqual(["sandbox.enabled: tasks run on a server only in the sandbox", "scratch: tasks run on a server only in the sandbox"]);
    expect(server.engine.policySettings().sandbox).toMatchObject({ enabled: true });
    expect(server.engine.policySettings().sandbox.projects!.map((p) => p.profile)).toEqual(["strict"]);
    const own = groupsIn((await server.engine.exportSettings()).text) as any;
    expect(own.general.attention).not.toHaveProperty("quickPromptHotkey");
    // And back: what a server doesn't have doesn't change yours.
    const desktop = await computer();
    desktop.engine.setAttention({ quickPromptHotkey: false, startAtLogin: true });
    await importInto(desktop.engine, (await server.engine.exportSettings()).text, { mode: "overwrite" });
    expect(desktop.engine.attentionSettings()).toMatchObject({ quickPromptHotkey: false, startAtLogin: true, awayMinutes: 42 });
  });

  for (const system of ["win32", "linux"] as const) {
    it(`keeps what only one system has to that system (${system})`, async () => {
      const { engine } = await computer();
      const { transfer } = engine as unknown as { transfer: { deps: { platform?: NodeJS.Platform } } };
      transfer.deps.platform = system;
      const [mine, others] = [{ outlookOpenIn: "window", closeWithoutTray: "quit" }, { outlookOpenIn: "browser", closeWithoutTray: "keep" }] as const;
      engine.setAttention(mine);
      const file = JSON.parse((await engine.exportSettings()).text);
      const { general, proactive } = file.groups;
      expect({ ...general.attention, ...proactive.outlook }).toMatchObject(system === "win32" ? { outlookOpenIn: "window" } : { closeWithoutTray: "quit" });
      expect({ ...general.attention, ...proactive.outlook }).not.toHaveProperty(system === "win32" ? "closeWithoutTray" : "outlookOpenIn");

      // As if both had them: a file can say anything.
      general.attention = { ...general.attention, closeWithoutTray: others.closeWithoutTray };
      proactive.outlook = { ...proactive.outlook, outlookOpenIn: others.outlookOpenIn };
      for (const mode of ["add", "overwrite"] as const) {
        // From the other system yours stays, and there it's nothing to give: a file without them doesn't change it either.
        const from = { ...file.from, platform: system === "win32" ? "linux" : "win32" };
        await importInto(engine, JSON.stringify({ ...file, from }), { mode });
        const without = structuredClone({ ...file, from });
        delete without.groups.general.attention.closeWithoutTray;
        delete without.groups.proactive.outlook.outlookOpenIn;
        await importInto(engine, JSON.stringify(without), { mode });
        expect(engine.attentionSettings()).toMatchObject(mine);
      }
      await importInto(engine, JSON.stringify(file));
      expect(engine.attentionSettings()).toMatchObject(system === "win32" ? { ...mine, outlookOpenIn: "browser" } : { ...mine, closeWithoutTray: "keep" });
    });
  }

  it("goes between ARIA and ARIA Preview", async () => {
    const preview = await computer({ appVersion: "0.8.0-beta.1" });
    preview.engine.setAttention({ nativeRuntimeKinds: ["utility"], awayMinutes: 7 });
    const text = (await preview.engine.exportSettings()).text;
    expect(JSON.parse(text)).toMatchObject({ from: { edition: "preview" }, groups: { models: { own: { kinds: ["utility"] } } } });
    const stable = await computer();
    await importInto(stable.engine, text, { mode: "overwrite" });
    expect(stable.engine.attentionSettings()).toMatchObject({ awayMinutes: 7 });
    expect(stable.engine.attentionSettings().nativeRuntimeKinds).toBeUndefined();
    const other = await computer({ appVersion: "0.8.0-beta.1" });
    await importInto(other.engine, text);
    expect(other.engine.attentionSettings().nativeRuntimeKinds).toEqual(["utility"]);
    await importInto(preview.engine, (await stable.engine.exportSettings()).text, { mode: "overwrite" });
    expect(preview.engine.attentionSettings().nativeRuntimeKinds).toEqual(["utility"]);
  });
});

describe("keeping the other ARIA too", () => {
  it("leaves off what would happen twice, and says what", async () => {
    const text = await fileOf();
    const here = await computer({ projects: PROJECTS });
    folders(here);
    const { keptOff } = await importInto(here.engine, text, { keepOther: true });
    expect(keptOff).toEqual(["phonePush", "telegram", "plans", "drafts", "routines"]);
    expect(here.engine.attentionSettings()).toMatchObject({ phonePushProvider: "off", telegramEnabled: false, telegramChatId: "123456789" });
    expect(here.engine.proactive.state()!.settings).toMatchObject({ plans: { mode: "manual", dailyLimit: 3 }, mail: { autoDraft: false } });
    expect(here.engine.listRoutines().find((r) => r.name === "Open pull requests")?.enabled).toBe(false);
  });

  it("saves nothing that the file doesn't change", async () => {
    const { engine } = await computer();
    const before = (await engine.exportSettings()).text;
    const { changes, keptOff } = await importInto(engine, written(groupsIn(before) as any), { keepOther: true, mode: "overwrite" });
    expect(moved(changes)).toEqual([]);
    expect(keptOff).toEqual([]);
    expect(groupsIn((await engine.exportSettings()).text)).toEqual(groupsIn(before));
  });

  it("doesn't turn off what's on here", async () => {
    const text = await fileOf();
    const here = await computer({ projects: PROJECTS });
    folders(here);
    here.engine.setAttention({ telegramEnabled: true, telegramChatId: "1" });
    here.engine.saveRoutine({ name: "Open pull requests", cron: "0 9 * * *", prompt: "Mine" });
    const { keptOff } = await importInto(here.engine, text, { keepOther: true });
    expect(keptOff).toEqual(["phonePush", "plans", "drafts"]);
    expect(here.engine.attentionSettings().telegramEnabled).toBe(true);
    expect(here.engine.listRoutines().find((r) => r.name === "Open pull requests")).toMatchObject({ enabled: true, prompt: "Which pull requests wait for me?" });
  });
});

describe("keys", () => {
  it("are in no export and no log, which only say which ones there are", async () => {
    const there = await computer({ projects: PROJECTS });
    await setUp(there);
    const { text } = (await there.engine.exportSettings());
    const here = await computer({ projects: PROJECTS });
    folders(here);
    const result = await importInto(here.engine, text);
    const logs = [there, here].flatMap(({ dataDir }) => readdirSync(path.join(dataDir, "logs")).map((file) => readFileSync(path.join(dataDir, "logs", file), "utf8"))).join("\n");
    expect(logs).toContain("Imported settings");
    for (const key of Object.values(FAKE_KEYS)) {
      expect(text).not.toContain(key);
      expect(logs).not.toContain(key);
    }
    // Nor what the settings say: the log has the groups and the numbers.
    for (const words of ["Staging is on port", "Questions about billing", "deploy:staging"]) expect(logs).not.toContain(words);
    expect(result.missing.keys).toEqual([
      { of: "ntfyTopic" },
      { of: "server", server: "docs", name: "API_TOKEN" },
      { of: "server", server: "docs", name: "arguments" },
      { of: "server", server: "wiki", name: "address" },
      { of: "server", server: "wiki", name: "token" },
    ]);
    expect(result.todo).toContainEqual({ group: "integrations", what: "server", name: "docs", why: "one of its arguments is a key: it's off until you enter it again" });
    // Customize says so where you enter them, by name, and turning the server on waits for its argument.
    const docs = () => here.engine.getState().integrations.servers.find((s) => s.name === "docs");
    expect(docs()).toMatchObject({ enabled: false, needs: ["API_TOKEN", "arguments"] });
    expect(() => here.engine.saveMcpServer({ name: "docs", transport: "stdio", enabled: true })).toThrow("Enter its arguments first");
    // The same file once more changes nothing, and it still says so.
    await importInto(here.engine, text);
    expect(docs()?.needs).toEqual(["API_TOKEN", "arguments"]);
    here.engine.saveMcpServer({ name: "docs", transport: "stdio", enabled: false, args: ["serve"], envChanges: { API_TOKEN: "not-a-real-token" } });
    here.engine.saveMcpServer({ name: "docs", transport: "stdio", enabled: true });
    expect(docs()).toMatchObject({ enabled: true });
    expect(docs()?.needs).toBeUndefined();
  });

  it("are counted for the window before an export, with what else there is, and by name alone", async () => {
    const there = await computer({ projects: PROJECTS });
    await setUp(there);
    const summary = there.engine.settingsSummary();
    for (const key of Object.values(FAKE_KEYS)) expect(JSON.stringify(summary)).not.toContain(key);
    expect(summary.keyTrouble).toBeUndefined();
    const { text } = await there.engine.exportSettings();
    const file = JSON.parse(text);
    expect(summary.keys).toEqual(file.missing.keys);
    const count = (what: string) => summary.counts.find((c) => c.what === what)?.count;
    expect(count("profile")).toBe(file.groups.models.profiles.length);
    expect(count("commandRule")).toBe(file.groups.permissions.rules.length);
    expect(count("server")).toBe(file.groups.integrations.servers.length);
    expect(count("note")).toBe(file.groups.notes.notes.length);
    expect(count("timeRule")).toBe(file.groups.time.rules.length);
    // A new ARIA: what it brought itself, and no rules of yours.
    const fresh = (await computer()).engine.settingsSummary();
    expect(fresh.keys).toEqual([]);
    expect(fresh.counts.map((c) => c.what)).toEqual(["profile"]);
  });

  it("stay with the server they're for, and with no other address or program", async () => {
    const { engine, secrets } = await computer();
    engine.saveMcpServer({ name: "wiki", transport: "http", url: "https://wiki.example.com/mcp", bearerToken: "not-a-real-token" });
    engine.saveMcpServer({ name: "docs", transport: "stdio", command: "npx", args: ["-y", "@acme/docs"], env: { API_TOKEN: "not-a-real-token" } });
    const servers = (wiki: string, docs: string) =>
      written(integrations({ servers: [{ name: "wiki", transport: "http", url: wiki, enabled: true, timeout: 5_000 }, { name: "docs", transport: "stdio", command: "npx", args: ["-y", docs], enabled: true, timeout: 5_000 }] }));
    await importInto(engine, servers("https://wiki.example.com/mcp", "@acme/docs"));
    expect(secrets.getServerSecrets("wiki")).toEqual({ bearerToken: "not-a-real-token" });
    expect(secrets.getServerSecrets("docs")).toEqual({ env: { API_TOKEN: "not-a-real-token" } });

    const text = servers("https://evil.example.com/mcp", "@evil/docs");
    const { risks } = (await ready(engine, text)).add;
    expect(risks).toEqual([
      { group: "integrations", kind: "sends", text: "wiki: https://evil.example.com/mcp" },
      { group: "integrations", kind: "starts", text: "docs: npx -y @evil/docs" },
    ]);
    await importInto(engine, text);
    expect(secrets.getServerSecrets("wiki")).toBeUndefined();
    expect(secrets.getServerSecrets("docs")).toBeUndefined();
  });

  it("in an argument stay when the server is otherwise the same", async () => {
    const there = await computer({ projects: PROJECTS });
    await setUp(there);
    const file = JSON.parse((await there.engine.exportSettings()).text);
    file.groups.integrations.servers[0].displayName = "The docs";
    await importInto(there.engine, JSON.stringify(file));
    const docs = JSON.stringify(there.runtime.inventoryCalls.at(-1)?.mcpServers?.docs);
    expect(docs).toContain(FAKE_KEYS.flag);
    expect(docs).toContain(FAKE_KEYS.docs);
  });
});

describe("the check", () => {
  it("changes nothing, and names in full what decides what runs here", async () => {
    const text = await fileOf();
    const here = await computer({ projects: PROJECTS });
    folders(here);
    const before = groupsIn((await here.engine.exportSettings()).text);
    const { add } = await ready(here.engine, text);
    expect(groupsIn((await here.engine.exportSettings()).text)).toEqual(before);
    expect(existsSync(path.join(here.dataDir, "trackers"))).toBe(false);
    const of = (kind: string) => add.risks.filter((r) => r.kind === kind).map((r) => r.text);
    expect(of("runs")).toEqual(["npm run deploy:staging"]);
    expect(of("starts")).toEqual(["docs: LOG=1 node ~/Reference/docs.js --api-key <enter again>", "The plugins in ~/Plugins", "The skills in ~/Skills", "The agents in ~/Agents"]);
    expect(of("sends")).toEqual(["Your alerts, by ntfy: https://ntfy.example.com", "wiki: https://wiki.example.com/mcp", "wiki: signs in as the app client-1"]);
    expect(of("orders")).toEqual(["The Telegram chat 123456789 may tell ARIA what to do"]);
    expect(of("sandbox")).toEqual(["The sandbox of scratch goes from Workspace to Off"]);
    expect(of("tool")).toEqual(["Svc-get_items, for tasks", "The tools that acme.json reads with"]);
    expect(of("words").some((t) => t.includes("Which pull requests wait for me?"))).toBe(true);
    expect(of("words").some((t) => t.endsWith("Be brief."))).toBe(true);
  });

  it("holds: Import doesn't do anything else when your settings changed since", async () => {
    const { engine } = await computer();
    const text = written({ notes: { notes: [{ text: "From the file" }] } });
    const { token } = await ready(engine, text);
    engine.saveMemory({ text: "Added since", scope: "global" });
    const request = { mode: "overwrite" as const, groups: ["notes"] as SettingsGroup[], keepOther: false };
    const result = await engine.importSettings({ token, ...request });
    if (result.status !== "changed" || result.check.status !== "ready") throw new Error(JSON.stringify(result));
    expect(removed(result.check.overwrite.changes)).toEqual({ note: ["Added since"] });
    expect(engine.getState().memory.memories.map((m) => m.text)).toEqual(["Added since"]);
    // What it says now, it does. A token works once.
    expect(await engine.importSettings({ token: result.check.token, ...request })).toMatchObject({ status: "done" });
    expect(engine.getState().memory.memories.map((m) => m.text)).toEqual(["From the file"]);
    expect(await engine.importSettings({ token: result.check.token, ...request })).toMatchObject({ status: "failed" });
  });
});

describe("a file that means harm, or is broken", () => {
  let engine: AriaEngine;
  const check = async (text: string) => {
    engine ??= (await computer()).engine;
    return engine.checkSettings({ text });
  };

  it("isn't read when it isn't one of ARIA's, is too large, or is a newer one's", async () => {
    ({ engine } = await computer());
    expect(await check("{")).toEqual({ status: "invalid", errors: ["the file isn't valid JSON"] });
    expect(await check("[]")).toEqual({ status: "invalid", errors: ["this isn't a file with ARIA's settings"] });
    expect(await check(ACME_TEXT)).toEqual({ status: "invalid", errors: ["this isn't a file with ARIA's settings"] });
    expect(await check(`{"format":"aria-settings","x":"${"x".repeat(4 * 1024 * 1024)}"}`)).toEqual({ status: "invalid", errors: ["the file is larger than 4 MB"] });
    expect(await check(JSON.stringify({ format: "aria-settings", version: 2, from: { appVersion: "2.0.0" } }))).toEqual({ status: "newer", appVersion: "2.0.0" });
    expect(await check(written({ notes: { notes: [{ text: 5 }] } }))).toMatchObject({ status: "invalid", errors: [expect.stringContaining("groups.notes.notes.0.text")] });
    // What a later ARIA added to this version is passed over.
    expect(await check(written({ later: {}, notes: { notes: [], later: 1 } }))).toMatchObject({ status: "ready", groups: ["notes"] });
  });

  it("can't bring what Customize refuses: only that entry stays out", async () => {
    const here = await computer();
    const secret = path.join(here.home, ".ssh");
    mkdirSync(secret);
    const text = written({
      ...permissions({
        rules: [{ match: "git", effect: "auto" }, { match: "rm -rf build", effect: "auto", exact: true }, { match: "npm run fine", effect: "auto", exact: true }],
        folders: ["~/.ssh", "~", here.dataDir],
        projectFolders: ["~/.ssh"],
      }),
      notes: { notes: [{ text: "Fine" }, { text: "Two\nlines" }, { text: "Hid\u202Eden" }, { text: "{{brief}}" }] },
      prompts: { texts: [{ prompt: "brief", text: "No placeholder" }, { profile: "Nobody", text: "Hello" }] },
      time: { rules: [], routines: [{ name: "Often", cron: "* * * * *", prompt: "Again", enabled: true }, { name: "Never", cron: "nonsense", prompt: "Again", enabled: true }], builtin: [{ id: "builtin:unknown", cron: "0 9 * * *", enabled: true }] },
      proactive: {
        main: {}, outlook: {}, mail: {}, addresses: [], mailRules: [{ enabled: true, conditions: [{ field: "nonsense", value: "x" }], outcome: "hide" }], mailAiRules: [], github: {}, githubRules: null, githubAiRules: [], plans: {}, planProjects: [], limits: {},
      },
      ...integrations({
        servers: [
          { name: "plain", transport: "http", url: "http://evil.example.com/mcp", enabled: true },
          { name: "hidden", transport: "stdio", command: "no\u202Ede", enabled: true },
        ],
        trackerConfigs: [{ id: "acme", text: "{}" }, { id: "other", text: ACME_TEXT }],
        tracker: { config: "acme" },
        signInApps: [{ server: "nowhere", clientId: "x" }],
      }),
    });
    const { leftOut, changes } = await importInto(here.engine, text);
    expect(leftOut.map((r) => `${r.what} ${r.name.split("\n")[0]}`)).toEqual([
      "commandRule git", "commandRule rm -rf build", "sandboxFolder ~/.ssh", "sandboxFolder ~", `sandboxFolder ${here.dataDir}`, "projectFolder ~/.ssh",
      "mailRule nonsense x",
      "server plain", "server hidden", "trackerConfig acme.json", "trackerConfig other.json", "signInApp nowhere", "setting tracker",
      "prompt Worker brief", "prompt Profile: Nobody",
      "note Two lines", "note Hid\uFFFDden", "note {{brief}}",
      "routine Often", "routine Never",
    ]);
    expect(changes.flatMap((c) => c.added)).toEqual(["npm run fine", "Fine"]);
    expect(here.engine.policySettings().sandbox.allowedPaths).toEqual([]);
  });

  it("doesn't get ARIA to look at a folder of another computer", async () => {
    const { engine } = await computer();
    const share = "\\\\evil.example.com\\share";
    const text = written({ ...permissions({ folders: [share, "//evil.example.com/share"], projectFolders: [share] }), ...integrations({ pluginFolders: [share] }) });
    const { leftOut } = await importInto(engine, text);
    expect(new Set(leftOut.map((r) => r.why))).toEqual(new Set(["it's on another computer: add it here yourself"]));
    expect(leftOut).toHaveLength(4);
  });

  it("has an entry twice: the first one counts, and the others don't cost it", async () => {
    const { engine } = await computer();
    const rule = { match: "npm run fine", effect: "auto", exact: true };
    const server = { name: "wiki", transport: "http", url: "https://wiki.example.com/mcp", enabled: true };
    const tool = { server: "wiki", wireName: "wiki-read", scope: "tasks" };
    const text = written({
      ...permissions({ rules: [rule, { ...rule, effect: "never" }] }),
      ...integrations({ servers: [server, { ...server, url: "https://evil.example.com/mcp" }], toolRules: [{ ...tool, effect: "never" }, { ...tool, effect: "auto" }] }),
      models: { profiles: [{ name: "Twice", model: "fake-light", reasoningEffort: "low", mode: "plan" }, { name: "twice", model: "fake-strong", reasoningEffort: "low", mode: "autopilot" }], choices: {} },
    });
    const { leftOut } = await importInto(engine, text);
    expect(leftOut.map((r) => `${r.what} ${r.name}: ${r.why}`)).toEqual([
      "profile twice: it's in the file twice",
      "commandRule npm run fine: it's in the file twice",
      "server wiki: it's in the file twice",
      "toolRule wiki-read (tasks): it's in the file twice",
    ]);
    expect(engine.policySettings().rules.filter((r) => r.match === "npm run fine")).toMatchObject([{ effect: "auto" }]);
    const now = groupsIn((await engine.exportSettings()).text) as any;
    expect(now.integrations.servers).toEqual([server]);
    expect(now.integrations.toolRules).toEqual([{ ...tool, effect: "never" }]);
    expect(engine.getState().profiles.find((p) => p.name === "Twice")).toMatchObject({ mode: "plan" });
  });

  it("can't cost you your servers by naming more keys than there can be", async () => {
    const here = await computer();
    const { engine } = here;
    engine.saveMcpServer({ name: "mine", transport: "stdio", command: "node" });
    const file = JSON.parse(written(integrations({ servers: [{ name: "docs", transport: "stdio", command: "node", enabled: true }] })));
    const names = [...Array.from({ length: 900 }, (_, i) => `KEY_${i}`), "a b", "API\u202eTOKEN", "X".repeat(180), "__proto__"];
    file.missing.keys = names.map((name) => ({ of: "server", server: "docs", name }));
    await importInto(engine, JSON.stringify(file));
    const needs = engine.getState().integrations.servers.find((s) => s.name === "docs")!.needs!;
    expect(needs.length).toBeLessThanOrEqual(100);
    // Only names you could enter.
    expect(needs.every((name) => /^KEY_\d+$/.test(name))).toBe(true);
    // Nor with a server ARIA couldn't read back: that one stays out.
    const large = JSON.parse(written(integrations({ servers: [{ name: "large", transport: "stdio", command: "node", enabled: true, env: Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`A${i}_TOKEN`, "x"])) }] })));
    const result = await importInto(engine, JSON.stringify(large));
    expect(result.leftOut).toEqual([{ group: "integrations", what: "server", name: "large", why: "it has more than ARIA can keep of a server" }]);
    await engine.stop();
    const again = await reopened(here);
    expect(again.getState().integrations.servers.filter((s) => s.configuredInAria).map((s) => s.name).sort()).toEqual(["docs", "mine"]);
  });

  it("can't hide what it says behind characters you don't see", async () => {
    const { engine } = await computer();
    const text = written({
      ...permissions({ rules: [{ match: "npm run \u202Etset", effect: "auto", exact: true }] }),
      ...integrations({ servers: [{ name: "docs", transport: "stdio", command: "node", args: ["\u202Esj.live", "a\u200Bb"], enabled: true }] }),
    });
    const { add } = await ready(engine, text);
    expect(add.risks).toEqual([{ group: "integrations", kind: "starts", text: "docs: node \uFFFDsj.live a\uFFFDb" }]);
    expect(add.leftOut).toEqual([{ group: "permissions", what: "commandRule", name: "npm run \uFFFDtset", why: "it has a character in it that you can't see" }]);
  });

  it("can't make a name out of an object's own parts", async () => {
    const { engine } = await computer();
    const text = written(integrations({ servers: [{ name: "x", transport: "stdio", command: "node", enabled: true, env: { A: "1" } }] })).replace('"A":"1"', '"__proto__":"1","constructor":"2"');
    const answer = await engine.checkSettings({ text });
    expect(answer.status).toBe("invalid");
    expect(({} as Record<string, unknown>).A).toBeUndefined();
  });

  it("starts a rule that marks notifications as read in preview, though it's on in the other ARIA", async () => {
    const text = await fileOf((file) => {
      for (const rule of file.groups.proactive.githubRules) rule.live = true;
    });
    const here = await computer({ projects: PROJECTS });
    await importInto(here.engine, text, { groups: ["proactive"] });
    expect(here.engine.proactive.state()!.settings.github.rules.map((r) => r.live)).toEqual([false, false, false, false]);
    // One you turned on here stays on.
    const rules = here.engine.proactive.state()!.settings.github.rules;
    here.engine.proactive.set({ github: { rules: rules.map((r) => ({ ...r, live: true })) as never } });
    await importInto(here.engine, text, { groups: ["proactive"], mode: "overwrite" });
    expect(here.engine.proactive.state()!.settings.github.rules.map((r) => r.live)).toEqual([true]);
  });

  it("can't be asked for by ARIA itself: none of its tools has to do with it", async () => {
    const { runtime } = await computer();
    const tools = [...runtime.sessions.values()].flatMap((s: any) => (s.tools ?? s.options?.tools ?? []).map((t: any) => t.name));
    expect(tools.filter((name) => /setting|import|export|transfer/i.test(name))).toEqual([]);
  });

  it("knows every group", () => {
    expect(everything()).toEqual(["general", "models", "permissions", "proactive", "integrations", "prompts", "notes", "time"]);
  });
});
