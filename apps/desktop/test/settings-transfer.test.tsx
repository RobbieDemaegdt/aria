/** Customize › Data › Move your settings: its words, and the dialogs from what a check and an import answer (docs/settings-transfer-plan.md). */
import type { IntegrationServer, SettingsCheck, SettingsGroup, SettingsImportResult, SettingsKeyRef, SettingsPreview } from "@aria/protocol";
import { SETTINGS_GROUPS } from "@aria/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { GroupSchemas } from "../../../packages/core/src/transfer/format.ts";
import { serverValues, valueChanges } from "../src/renderer/src/components/ServerValues";
import { ExportChoices, ImportDone, ImportKeys, ImportPreview, mayImport, MoveSettings, risksIn, type ImportChoice } from "../src/renderer/src/components/SettingsTransfer";
import { byKind, changeLine, keptOffText, keyName, keyPlace, listed, originText, remarkText, RISKS, SETTING_NAMES, settingName, summaryText } from "../src/renderer/src/settings-transfer";
import { CUSTOMIZE_PAGES, searchSettings } from "../src/renderer/src/settingsIndex";

type Ready = Extract<SettingsCheck, { status: "ready" }>;
const origin = { appVersion: "0.7.0", edition: "stable", platform: "win32", host: "desktop", exportedAt: "2026-12-31T10:00:00.000Z" } as const;
const empty: SettingsPreview = { changes: [], risks: [], leftOut: [], keys: { added: [], replaced: [], dropped: [] } };
const ready = (more: Partial<Ready>): Ready => ({ status: "ready", token: "t", origin, groups: [...SETTINGS_GROUPS], add: empty, overwrite: empty, todo: [], keys: { state: "none" }, missing: { keys: [], copilotServers: [], plugins: [], marketplaces: [] }, ...more });
const choice = (more: Partial<ImportChoice> = {}): ImportChoice => ({ mode: "add", groups: new Set(SETTINGS_GROUPS), keepOther: true, ticked: null, ...more });
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const preview = (check: Ready, mine = choice()) => text(renderToStaticMarkup(<ImportPreview check={check} choice={mine} onChoice={() => undefined} keys={null} />));
const keys = (check: Ready, mine = choice()) => text(renderToStaticMarkup(<ImportKeys check={check} choice={mine} busy={false} onOpen={() => undefined} />));

afterEach(() => vi.unstubAllGlobals());

describe("the words", () => {
  it("name every single setting that can move", () => {
    const fields = (prefix: string, schema: z.ZodType): string[] => {
      const shape = (schema as unknown as { unwrap?: () => z.ZodObject; shape?: object }).shape ?? (schema as unknown as { unwrap: () => z.ZodObject }).unwrap().shape;
      return Object.keys(shape).map((field) => `${prefix}.${field}`);
    };
    const { general, models, permissions, proactive, integrations } = GroupSchemas;
    // As merge.ts puts them in the preview.
    const ids = [
      ...fields("attention", general.shape.attention),
      ...fields("transcripts", general.shape.transcripts),
      "chat.model",
      ...fields("timekeeper", models.shape.timekeeper),
      ...fields("utility", models.shape.utility),
      ...fields("budget", models.shape.budget),
      ...fields("profiles", models.shape.choices),
      ...fields("own", models.shape.own),
      ...fields("sandbox", permissions.shape.sandbox),
      ...fields("rollout", permissions.shape.rollout),
      ...fields("main", proactive.shape.main),
      ...fields("outlook", proactive.shape.outlook),
      ...fields("mail", proactive.shape.mail),
      ...fields("github", proactive.shape.github),
      ...fields("plans", proactive.shape.plans),
      ...fields("limits", proactive.shape.limits),
      ...fields("main", integrations.shape.main),
      "tracker",
    ];
    expect(ids.length).toBeGreaterThan(50);
    expect(ids.filter((id) => !Object.values(SETTING_NAMES).includes(settingName(id)))).toEqual([]);
    expect(new Set(ids.map(settingName)).size).toBe(ids.length);
  });

  it("say what each line of a preview does", () => {
    const change = { group: "models", what: "profile", added: ["Night"], replaced: ["Default", "Fast"], removed: [], same: 2 } as const;
    expect(changeLine({ ...change, added: ["Night"], replaced: ["Default", "Fast"], removed: [] })).toEqual({ text: "5 worker profiles: 1 new, 2 replace yours, 2 the same", names: ["Night", "Default", "Fast"], removes: [] });
    expect(changeLine({ ...change, added: [], replaced: ["Default"], removed: ["Old"], same: 0 })).toEqual({ text: "1 worker profile: 1 replaces yours", names: ["Default"], removes: ["“Old”"] });
    expect(changeLine({ ...change, added: [], replaced: [], removed: ["Old"] })).toEqual({ text: "", names: [], removes: ["“Old”"] });
    expect(changeLine({ ...change, added: [], replaced: [], removed: [] })).toBeUndefined();
    expect(changeLine({ group: "general", what: "setting", added: [], replaced: ["attention.focusMode"], removed: [], same: 0 })).toEqual({ text: "1 setting changes", names: ["Focus mode"], removes: [] });
  });

  it("say where a file is from, what's left for you and what stays off", () => {
    expect(originText(origin)).toBe("ARIA 0.7.0 on Windows, exported 31 Dec 2026");
    expect(originText({ ...origin, edition: "preview", platform: "linux", host: "service" })).toBe("ARIA Preview 0.7.0 on a Linux server, exported 31 Dec 2026");
    expect(remarkText({ group: "integrations", what: "server", name: "docs", why: "it starts node" })).toBe("MCP server “docs”: it starts node");
    expect(remarkText({ group: "integrations", what: "key", name: "docs", why: "no" })).toBe("The keys of “docs”: no");
    expect(remarkText({ group: "permissions", what: "projectFolder", name: "", why: "no" })).toBe("Project folders: no");
    expect(remarkText({ group: "integrations", what: "setting", name: "tracker", why: "busy" })).toBe("The task tracker in use: busy");
    expect(keptOffText(["phonePush", "routines"])).toBe("Off here, so that nothing happens twice: phone push and your own routines.");
    expect([listed([]), listed(["a"]), listed(["a", "b"]), listed(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
    const counts = [{ group: "proactive", what: "mailRule", count: 2 }, { group: "proactive", what: "githubAiRule", count: 1 }, { group: "integrations", what: "server", count: 3 }, { group: "integrations", what: "trackerConfig", count: 1 }] as const;
    expect([summaryText("proactive", [...counts]), summaryText("integrations", [...counts]), summaryText("notes", [...counts])]).toEqual(["3 rules", "3 MCP servers and 1 tracker config", ""]);
  });

  it("send you to a section that's there, for every key", () => {
    const refs: SettingsKeyRef[] = [...(["voice", "ntfyToken", "ntfyTopic", "pushover", "telegram", "anthropic", "openai"] as const).map((of) => ({ of })), { of: "server", server: "docs", name: "API_TOKEN" }];
    for (const ref of refs) {
      const place = keyPlace(ref);
      if (place.view !== "customize") throw new Error("not in Customize");
      expect(CUSTOMIZE_PAGES.find((p) => p.page === place.page)?.sections.map((s) => s.id), keyName(ref)).toContain(place.section);
    }
  });

  it("are found by what you'd call it", () => {
    for (const words of ["backup", "export settings", "import settings", "new computer", "move", "passphrase"]) expect(searchSettings(words)[0]?.where, words).toBe("Data › Move your settings");
  });
});

describe("Export", () => {
  const show = (more: Partial<Parameters<typeof ExportChoices>[0]> = {}) =>
    renderToStaticMarkup(
      <ExportChoices summary={{ counts: [], keys: [{ of: "telegram" }, { of: "server", server: "docs", name: "API_TOKEN" }] }} groups={new Set(SETTINGS_GROUPS)} withKeys={false} passphrase="" onGroup={() => undefined} onWithKeys={() => undefined} onPassphrase={() => undefined} {...more} />,
    );
  it("leaves the keys out until you say so, and counts the ones of what you ticked", () => {
    expect(show()).toMatch(/data-testid="export-keys-out"[^>]* checked=""/);
    expect(show()).not.toContain("export-passphrase");
    expect(show({ withKeys: true })).toContain("export-passphrase");
    expect(text(show())).toContain("tokens (2)");
    expect(text(show({ groups: new Set<SettingsGroup>(["general"]) }))).toContain("tokens (1)");
    expect(text(show({ groups: new Set<SettingsGroup>(["notes"]) }))).toContain("There are none for what you ticked");
  });
  it("can't include them while ARIA can't read them, and says why", () => {
    const html = show({ summary: { counts: [], keys: [{ of: "telegram" }], keyTrouble: "Your keyring is locked." } });
    expect(html).toMatch(/data-testid="export-keys-in"[^>]* disabled=""/);
    expect(text(html)).toContain("ARIA can't read them now. Your keyring is locked.");
  });
});

describe("Import", () => {
  const rule = "npm run deploy:staging && echo " + "x".repeat(3_000);
  const check = ready({
    add: { ...empty, changes: [{ group: "notes", what: "note", added: ["a"], replaced: [], removed: [], same: 0 }], risks: [{ group: "permissions", kind: "runs", text: rule }, { group: "prompts", kind: "words", text: "Worker brief:\nline 1\nline 2" }] },
    overwrite: { ...empty, changes: [{ group: "notes", what: "note", added: [], replaced: [], removed: Array.from({ length: 30 }, (_, i) => `note ${i}`), same: 0 }], leftOut: [{ group: "time", what: "routine", name: "Tidy", why: "it's running" }] },
    todo: [{ group: "integrations", what: "server", name: "docs", why: "it starts node, which isn't on this computer" }],
  });

  it("shows each thing to check whole, what can do most first", () => {
    const html = preview(check);
    expect(html).toContain(rule);
    expect(html).toContain("Worker brief: line 1 line 2");
    expect(html.indexOf(RISKS.runs)).toBeLessThan(html.indexOf(RISKS.words));
    expect(byKind(check.add.risks).map((r) => r.kind)).toEqual(["runs", "words"]);
  });

  it("waits for the tick, and a tick is only for what was shown", () => {
    const mine = choice();
    expect(mayImport(check, mine)).toBe(false);
    const ticked = choice({ ticked: JSON.stringify(risksIn(check, mine)) });
    expect(mayImport(check, ticked)).toBe(true);
    // Fewer groups, or another check: something else is shown.
    expect(mayImport(check, { ...ticked, groups: new Set<SettingsGroup>(["permissions"]) })).toBe(false);
    expect(mayImport({ ...check, add: { ...check.add, risks: [...check.add.risks, { group: "integrations", kind: "starts", text: "x" }] } }, ticked)).toBe(false);
    // Nothing to check needs no tick; nothing ticked imports nothing.
    expect(mayImport(check, choice({ mode: "overwrite" }))).toBe(true);
    expect(mayImport(check, choice({ mode: "overwrite", groups: new Set() }))).toBe(false);
  });

  it("names all that Overwrite removes, and nothing of the kind with Add", () => {
    expect(preview(check)).not.toContain("Removes");
    const html = preview(check, choice({ mode: "overwrite" }));
    for (let i = 0; i < 30; i++) expect(html).toContain(`“note ${i}”`);
    expect(html).toContain("Left out: Routine “Tidy”: it's running");
    expect(html).toContain("MCP server “docs”: it starts node");
    // What you don't tick says nothing.
    expect(preview(check, choice({ mode: "overwrite", groups: new Set<SettingsGroup>(["models"]) }))).not.toContain("Removes");
  });

  it("says how it is with the keys", () => {
    const token = { of: "server", server: "docs", name: "API_TOKEN" } as const;
    expect(keys(ready({}))).toBe("");
    expect(keys(ready({ missing: { ...ready({}).missing, keys: [token] } }))).toContain("They aren't in the file. You enter these again afterwards: docs: API_TOKEN");
    expect(keys(ready({ keys: { state: "locked" } }))).toContain("Without the passphrase the rest still comes along");
    expect(keys(ready({ keys: { state: "locked", wrong: true } }))).toContain("That isn't the passphrase of this file");
    expect(keys(ready({ keys: { state: "changed" } }))).toContain("Somebody changed this file after it was exported");
    expect(keys(ready({ keys: { state: "open", trouble: "Your keyring is locked." } }))).toContain("ARIA has no place to keep them now. Your keyring is locked.");
    const open = ready({ keys: { state: "open" }, add: { ...empty, keys: { added: [token], replaced: [{ of: "telegram" }], dropped: [{ of: "ntfyToken" }] } } });
    expect(keys(open)).toContain("1 new, 1 replaces yours: docs: API_TOKEN the Telegram bot's token");
    expect(keys(open)).toContain("These go from here");
    // Only of the groups you ticked.
    expect(keys(open, choice({ groups: new Set<SettingsGroup>(["integrations"]) }))).not.toContain("Telegram");
  });

  it("says afterwards what's left for you", () => {
    const done: Extract<SettingsImportResult, { status: "done" }> = { status: "done", changes: [], keys: empty.keys, leftOut: [], todo: [], keptOff: [], missing: { keys: [], copilotServers: [], plugins: [], marketplaces: [] } };
    const show = (more: Partial<typeof done>) => text(renderToStaticMarkup(<ImportDone result={{ ...done, ...more }} onOpen={() => undefined} />));
    expect(show({})).toContain("Nothing changed: it was all here already.");
    expect(show({})).not.toContain("Left for you");
    const html = show({ keptOff: ["telegram"], leftOut: check.overwrite.leftOut, missing: { keys: [{ of: "telegram" }], copilotServers: ["mail"], plugins: ["a@b"], marketplaces: ["b"] } });
    expect(html).toContain("Enter the Telegram bot's token");
    expect(html).toContain("The MCP server “mail”, in Copilot CLI");
    expect(html).toContain("The plugin a@b");
    expect(html).toContain("Left out (1)");
    expect(html).toContain("Off here, so that nothing happens twice: the Telegram relay.");
  });
});

describe("the section", () => {
  it("offers Undo only while there's an import to undo", () => {
    const none = renderToStaticMarkup(<MoveSettings undoImport={undefined} onChanged={() => undefined} />);
    expect(none).toContain("export-settings");
    expect(none).not.toContain("undo-import");
    const html = text(renderToStaticMarkup(<MoveSettings undoImport={{ at: Date.UTC(2026, 11, 31, 12), origin, mode: "overwrite", groups: ["models", "notes"] }} onChanged={() => undefined} />));
    expect(html).toContain("(overwritten): Models & budget and Notes. The file came from ARIA 0.7.0 on Windows");
    expect(html).toContain("Undo the last import");
  });

  it("can't export in ARIA's app from an ARIA on another computer, and says what to do", () => {
    vi.stubGlobal("window", { ariaInApp: { v: 1 }, ariaRemote: true });
    const html = renderToStaticMarkup(<MoveSettings undoImport={undefined} onChanged={() => undefined} />);
    expect(html).toMatch(/data-testid="export-settings" disabled=""/);
    expect(text(html)).toContain("open it in a browser");
    expect(html).not.toMatch(/data-testid="import-settings" disabled=""/);
  });
});

describe("a server's variables and headers", () => {
  const server = (more: Partial<IntegrationServer>) => more as IntegrationServer;
  it("start with the ones it has and the ones it needs", () => {
    expect(serverValues(server({ transport: "stdio", envKeys: ["LOG"], headerKeys: ["X"], needs: ["API_TOKEN", "arguments"] }))).toEqual([
      { name: "API_TOKEN", value: "", known: "needed" },
      { name: "LOG", value: "", known: "saved" },
    ]);
    // Its token has a field of its own.
    expect(serverValues(server({ transport: "http", headerKeys: ["X-Team"], needs: ["token", "X-Api-Key"] })).map((v) => v.name)).toEqual(["X-Api-Key", "X-Team"]);
    expect(serverValues(server({ transport: "http" }))).toEqual([]);
  });
  it("save only what you changed", () => {
    expect(valueChanges([{ name: "KEPT", value: "", known: "saved" }, { name: "NEW", value: " v " }, { name: " SPACED ", value: "1" }, { name: "GONE", value: "", known: "saved", gone: true }, { name: "", value: "nameless" }])).toEqual({ NEW: " v ", SPACED: "1", GONE: null });
  });
});
