/**
 * Undo the last import of settings (docs/settings-transfer-plan.md, "The copy, and Undo"): what's stored afterwards is what was stored
 * before, row by row, and ARIA lives by it at once. The keys, which the desktop app and the service seal, are in packages/host's test.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SETTINGS_GROUPS } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, AriaSignIns } from "../src/index.ts";
import { ACME_TEXT, cleanUp, computer, importInto, settle, setUp, stored, type Computer } from "./helpers/transfer.ts";

afterEach(cleanUp);

const PROJECTS = { shop: "https://github.com/acme/shop.git", scratch: undefined };

async function fileOfAnother(): Promise<string> {
  const there = await computer({ projects: PROJECTS });
  await setUp(there);
  return (await there.engine.exportSettings()).text;
}
async function used(options: Parameters<typeof computer>[0] = {}): Promise<Computer> {
  const here = await computer({ projects: { mine: "https://github.com/sam/mine.git", ...PROJECTS }, ...options });
  await settle(here);
  return here;
}
async function undo(engine: AriaEngine) {
  const result = await engine.undoSettingsImport();
  if (result.status !== "done") throw new Error(JSON.stringify(result));
  return result;
}
/**
 * After undoing an import that brought the tracker acme: its config stays in the folder, since ARIA never deletes one. So that ARIA doesn't
 * take it up again at the next start, "no tracker" is written down where nothing was.
 */
function withoutAcme(all: Record<string, any>) {
  const { "acme.json": _acme, ...trackers } = all.trackers;
  const choice = all.settings["integrations.tracker"];
  return { ...all, trackers, settings: { ...all.settings, "integrations.tracker": choice?.config === null ? undefined : choice } };
}

describe("undoing an import", () => {
  for (const mode of ["add", "overwrite"] as const) {
    it(`gives back exactly what was stored (${mode})`, async () => {
      const text = await fileOfAnother();
      const { engine, dataDir } = await used();
      expect(engine.dataState().undoImport).toBeUndefined();
      const before = stored(dataDir);
      const { changes } = await importInto(engine, text, { mode });
      expect(changes.length).toBeGreaterThan(10);
      expect(withoutAcme(stored(dataDir))).not.toEqual(before);
      expect(engine.dataState().undoImport).toMatchObject({ mode, groups: [...SETTINGS_GROUPS], origin: { appVersion: "0.7.0" } });

      expect(await undo(engine)).toEqual({ status: "done", groups: [...SETTINGS_GROUPS], leftOut: [] });
      expect(withoutAcme(stored(dataDir))).toEqual(before);
      expect(engine.dataState().undoImport).toBeUndefined();
      expect(await engine.undoSettingsImport()).toEqual({ status: "failed", error: "There's no import to undo." });
    });
  }

  it("gives an ARIA nobody changed yet its own defaults back, which it goes on following", async () => {
    const text = await fileOfAnother();
    const { engine, dataDir } = await computer({ projects: PROJECTS });
    const before = stored(dataDir);
    await importInto(engine, text, { mode: "overwrite" });
    expect((await undo(engine)).leftOut).toEqual([]);
    expect(withoutAcme(stored(dataDir))).toEqual(before);
    expect((before.settings as Record<string, unknown>)["attention.settings"]).toBeUndefined();
    expect(engine.policySettings().usesDefaults).toBe(true);
  });

  it("is live at once: the window hears of it, and the chat, the tracker, the scheduler and the tools follow", async () => {
    const text = await fileOfAnother();
    const { engine } = await used();
    const next = () => engine.listRoutines().find((r) => r.name === "Mine")?.nextRunAt;
    const [ran, model] = [next(), engine.getState().status.model];
    await importInto(engine, text, { mode: "overwrite" });
    expect(engine.getState()).toMatchObject({ status: { model: "fake-strong" }, tracker: { id: "acme" } });
    const events: string[] = [];
    engine.onEvent((event) => events.push(event.type));
    await undo(engine);
    const state = engine.getState();
    expect(state.status.model).toBe(model);
    expect(state.tracker).toBeUndefined();
    expect(next()).toBe(ran);
    expect(state.integrations.servers.map((s) => s.name)).toContain("old-wiki");
    expect(state.integrations.servers.map((s) => s.name)).not.toContain("docs");
    expect(engine.proactive.state()!.settings.mail.addresses).toEqual(["me@example.com"]);
    for (const type of ["attention", "budget", "integrations", "memories", "policy", "proactive", "profiles", "routines", "settings", "time_rules", "timekeeper", "utility"]) expect(events).toContain(type);
  });

  it("only touches the groups that were imported", async () => {
    const text = await fileOfAnother();
    const { engine } = await used();
    await importInto(engine, text, { groups: ["notes", "general"], mode: "overwrite" });
    // Since then: one more in a group that was imported, and changes in others.
    engine.saveMemory({ text: "Since then.", scope: "global" });
    engine.setBudgetSettings({ dailyBudgetCredits: 3 });
    engine.setAttention({ outlookPollMinutes: 33, awayMinutes: 9 });
    expect((await undo(engine)).groups).toEqual(["general", "notes"]);
    expect(engine.getState().memory.memories.map((m) => m.text)).toEqual(["Only here."]);
    expect(engine.budgetSettings().dailyBudgetCredits).toBe(3);
    expect(engine.attentionSettings()).toMatchObject({ outlookPollMinutes: 33, awayMinutes: 15 });
  });

  it("puts back what a file can't say: a live rule, one that today's checks refuse, and no summary of what you missed", async () => {
    const text = await fileOfAnother();
    const { engine, dataDir } = await used();
    const rule = { id: "live", enabled: true, live: false, conditions: [{ field: "reason", value: "ci_activity" }], outcome: "read" as const };
    engine.proactive.set({ github: { rules: [rule] } });
    engine.proactive.set({ github: { rules: [{ ...rule, live: true }] } });
    engine.setAttention({ awayMinutes: null });
    // From before the save checks (D26): kept as it is, though it couldn't be saved today.
    const db = new DatabaseSync(path.join(dataDir, "aria.db"));
    const old = [{ id: "old", match: "git", effect: "auto" }];
    db.prepare("UPDATE settings SET value_json = ? WHERE key = 'policy.rules'").run(JSON.stringify(old));
    db.close();
    await importInto(engine, text, { mode: "overwrite" });
    expect(engine.policySettings().rules.map((r) => r.match)).not.toContain("git");
    await undo(engine);
    expect(engine.proactive.state()!.settings.github.rules).toEqual([{ ...rule, live: true }]);
    expect(engine.policySettings().rules).toEqual(old);
    expect(engine.attentionSettings().awayMinutes).toBeNull();
  });

  it("puts back a tracker config the import replaced, and leaves the one it added", async () => {
    const text = await fileOfAnother();
    const { engine, dataDir } = await used();
    const mine = ACME_TEXT.replace(/"label": "[^"]*"/, '"label": "My tracker"');
    expect(mine).not.toBe(ACME_TEXT);
    engine.importTrackerConfig(mine);
    engine.setActiveTracker({ config: "acme" });
    await importInto(engine, text, { mode: "overwrite" });
    const file = path.join(dataDir, "trackers", "acme.json");
    expect(readFileSync(file, "utf8")).toBe(ACME_TEXT);
    await undo(engine);
    expect(readFileSync(file, "utf8")).toBe(mine);
    expect(engine.getState().tracker?.label).toBe("My tracker");
  });

  it("doesn't start the import's tracker again at the next start", async () => {
    const text = await fileOfAnother();
    const here = await used();
    await importInto(here.engine, text, { mode: "overwrite" });
    await undo(here.engine);
    await here.engine.stop();
    const again = await reopened(here);
    expect(again.getState().tracker).toBeUndefined();
  });

  it("keeps when a routine last ran, so that none runs twice, and waits for one that's running", async () => {
    const text = await fileOfAnother();
    const { engine, dataDir } = await used();
    await importInto(engine, text, { groups: ["time"], mode: "add" });
    const db = new DatabaseSync(path.join(dataDir, "aria.db"));
    db.prepare("UPDATE routines SET last_run_at = 5, last_run_date = '2026-12-31', last_status = ? WHERE name = 'Mine'").run("running");
    const before = stored(dataDir);
    expect(await engine.undoSettingsImport()).toEqual({ status: "failed", error: "Wait until the routine “Mine” is done." });
    expect(stored(dataDir)).toEqual(before);
    db.prepare("UPDATE routines SET last_status = 'ok' WHERE name = 'Mine'").run();
    db.close();
    await undo(engine);
    expect(engine.listRoutines().find((r) => r.name === "Mine")).toMatchObject({ lastRunAt: 5, lastRunDate: "2026-12-31", lastStatus: "ok" });
    expect(engine.listRoutines().map((r) => r.name)).not.toContain("Open pull requests");
  });

  it("keeps the tokens a sign-in has now: an old one used again can end the whole sign-in", () => {
    const tokens = (accessToken: string) => ({ accessToken, refreshToken: `${accessToken}-again`, tokenEndpoint: "https://login.example.com/token", scope: "x" });
    const entry = (clientId: string, urlKey: string, accessToken?: string) => ({ app: { clientId }, urlKey, ...(accessToken ? { tokens: tokens(accessToken) } : {}) });
    const store = memory();
    const signIns = new AriaSignIns({ store });
    const before = { stays: entry("app", "a", "first"), gone: entry("app", "b", "gone"), moved: entry("app", "c", "there"), other: entry("app", "d", "mine") };
    // Since then: refreshed, removed by the import, at another address, and another app. And one the import brought.
    store.update(() => ({ stays: entry("app", "a", "second"), moved: entry("app", "z"), other: entry("theirs", "d", "theirs"), new: entry("app", "e") }));
    signIns.putBack(() => store.update(() => before));
    expect(store.read()).toEqual({ ...before, stays: entry("app", "a", "second") });
  });
});

describe("the copy", () => {
  it("is of the last import, and an import that changes nothing leaves it", async () => {
    const text = await fileOfAnother();
    const { engine } = await used();
    await importInto(engine, text, { groups: ["notes"] });
    const first = engine.dataState().undoImport;
    await importInto(engine, text, { groups: ["notes"] });
    expect(engine.dataState().undoImport).toEqual(first);
    await importInto(engine, text, { groups: ["time"] });
    expect(engine.dataState().undoImport?.groups).toEqual(["time"]);
    // Nor does one of its own export, with every group.
    const own = (await engine.exportSettings()).text;
    for (const mode of ["add", "overwrite"] as const) await importInto(engine, own, { mode });
    expect(engine.dataState().undoImport?.groups).toEqual(["time"]);
    await undo(engine);
    // The one before can't be undone any more: its notes stay.
    expect(engine.getState().memory.memories.map((m) => m.text)).toContain("Always open draft pull requests.");
    expect(engine.listRoutines().map((r) => r.name)).not.toContain("Open pull requests");
  });

  it("is there before the first change: ARIA stopping halfway can still be undone", async () => {
    const text = await fileOfAnother();
    const here = await used();
    const before = stored(here.dataDir);
    const check = await here.engine.checkSettings({ text });
    if (check.status !== "ready") throw new Error(check.status);
    // It never gets past the models.
    here.engine.setConductorModel = () => new Promise(() => undefined);
    void here.engine.importSettings({ token: check.token, mode: "overwrite", groups: [...SETTINGS_GROUPS], keepOther: false });
    await expect.poll(() => here.engine.getState().profiles.map((p) => p.name), { timeout: 10_000 }).toContain("Night");
    await here.engine.stop();
    expect(withoutAcme(stored(here.dataDir))).not.toEqual(before);

    const again = await reopened(here);
    expect(again.dataState().undoImport).toMatchObject({ mode: "overwrite" });
    await undo(again);
    expect(withoutAcme(stored(here.dataDir))).toEqual(before);
  });

  it("goes after 30 days, with the keys in it", async () => {
    const text = await fileOfAnother();
    const here = await used();
    await importInto(here.engine, text, { groups: ["notes"] });
    const db = new DatabaseSync(path.join(here.dataDir, "aria.db"));
    const read = () => JSON.parse((db.prepare("SELECT value_json FROM settings WHERE key = 'settings.lastImport'").get() as { value_json: string }).value_json);
    const days = (n: number) => db.prepare("UPDATE settings SET value_json = ? WHERE key = 'settings.lastImport'").run(JSON.stringify({ ...read(), at: Date.now() - n * 86_400_000 }));
    days(29);
    expect(here.engine.dataState().undoImport).toBeDefined();
    days(31);
    expect(here.engine.dataState().undoImport).toBeUndefined();
    expect(await here.engine.undoSettingsImport()).toMatchObject({ status: "failed" });
    await here.engine.stop();
    await reopened(here);
    expect(read()).toBeNull();
    db.close();
  });

  it("of before an update that changed the database isn't put back", async () => {
    const text = await fileOfAnother();
    const { engine, dataDir } = await used();
    await importInto(engine, text, { groups: ["notes"] });
    const db = new DatabaseSync(path.join(dataDir, "aria.db"));
    const { value_json: copy } = db.prepare("SELECT value_json FROM settings WHERE key = 'settings.lastImport'").get() as { value_json: string };
    db.prepare("UPDATE settings SET value_json = ? WHERE key = 'settings.lastImport'").run(JSON.stringify({ ...JSON.parse(copy), schema: 1 }));
    db.close();
    expect(engine.dataState().undoImport).toBeUndefined();
    expect(await engine.undoSettingsImport()).toMatchObject({ status: "failed" });
  });

  it("that can't be made stops the import before it changes anything", async () => {
    const text = await fileOfAnother();
    const { engine, dataDir } = await used();
    const before = stored(dataDir);
    const db = new DatabaseSync(path.join(dataDir, "aria.db"));
    db.exec("CREATE TRIGGER full BEFORE INSERT ON settings WHEN NEW.key = 'settings.lastImport' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    db.close();
    const check = await engine.checkSettings({ text });
    if (check.status !== "ready") throw new Error(check.status);
    expect(await engine.importSettings({ token: check.token, mode: "overwrite", groups: [...SETTINGS_GROUPS], keepOther: false })).toEqual({
      status: "failed",
      error: "ARIA couldn't keep a copy of your settings first, so it changed nothing: the disk is full",
    });
    expect(stored(dataDir)).toEqual(before);
  });
});

function memory() {
  let all: Record<string, any> = {};
  return { read: () => structuredClone(all), update: (change: (current: any) => any) => void (all = structuredClone(change(structuredClone(all)))) };
}

/** The same computer's ARIA, started again. */
async function reopened({ home, dataDir, runtime, secrets }: Computer): Promise<AriaEngine> {
  const { engine } = await computer({ dataDir, homeDir: home, runtime, mcpSecretStore: secrets, worktreeRoot: path.join(home, "wt"), cliMcpConfigPath: path.join(home, "no-mcp.json") });
  return engine;
}
