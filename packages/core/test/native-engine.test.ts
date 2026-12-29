/**
 * Phases 1 and 2 of the standalone harness plan, end to end in the engine: with the Utility summaries on ARIA's own
 * runtime (`ARIA_NATIVE_RUNTIME=utility`), the morning brief is written by the native loop, what it cost shows in the
 * daily budget, and each model pick offers only its runtime's models; with the tracker drafter there (`drafter`), a
 * config is drafted from a server ARIA starts itself, with the Timekeeper's model on ARIA's runtime, and a draft from a
 * remote server stays on Copilot's runtime until ARIA signed in to it itself; and with the Timekeeper there
 * (`timekeeper`), a timesheet draft runs natively only once ARIA reaches Work IQ itself. Offline: the native runtime runs
 * a scripted model, and the servers are in-memory ones.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem } from "@aria/protocol";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, AriaSignIns, BUILTIN_MORNING_BRIEF_ID, ManualClock, memoryAriaSignInStore, NativeRuntime, RoutingRuntime, ScriptedProvider } from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { DRAFT_EXAMPLE } from "../src/trackers/draft/prompt.ts";
import { acmeTracker } from "./helpers/acme.ts";
import { commitFile, makeRepo } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function setup() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-native-engine-"));
  temps.push(base);
  const projects = path.join(base, "GitHub");
  commitFile(makeRepo(projects, "Moonrise"), "README.md", "# Moonrise\n", "Initial commit");
  const copilot = new FakeRuntime();
  const provider = new ScriptedProvider();
  // Copilot's fake-light costs 10/50 AI credits per million tokens, the native one $1/$5: 10 AI credits per dollar.
  const native = new NativeRuntime({ providers: [provider], copilotModels: () => copilot.listModels() });
  const engine = new AriaEngine({
    dataDir: path.join(base, "data"),
    runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["utility"] }),
    projectRoots: [projects],
    worktreeRoot: path.join(base, "wt"),
    resumeSettleMs: 10,
    taskSettleMs: 20,
    autopilotGraceMs: 150,
    // Friday 2026-10-23, 03:00: before the morning brief's first-open run.
    attentionClock: new ManualClock(new Date(2026, 9, 23, 3, 0, 0, 0).getTime()),
    tracker: acmeTracker,
  });
  engines.push(engine);
  return { engine, copilot, provider };
}

const briefs = (engine: AriaEngine) =>
  engine.getState().timeline.filter((i): i is Extract<CardItem, { cardType: "morning_brief" }> => i.kind === "card" && i.cardType === "morning_brief");

describe("the Utility summaries on ARIA's own runtime (Phase 1)", () => {
  it("picks the Utility model from the native runtime's models, and every other slot from Copilot's", async () => {
    const { engine } = setup();
    await engine.start();
    expect(engine.utilitySettings()).toMatchObject({ model: "anthropic/fake-light", reasoningEffort: "low" });
    expect(engine.conductorSettings().model).not.toMatch(/^anthropic\//);
    expect(engine.timekeeperSettings().model).not.toMatch(/^anthropic\//);
    expect(() => engine.setUtilitySettings({ model: "fake-light" })).toThrow("fake-light isn't an available model.");
    await expect(engine.setConductorModel({ model: "anthropic/fake-light" })).rejects.toThrow("isn't an available model");
    // The pickers get the same split.
    const models = engine.listModels();
    expect(models.find((m) => m.id === "anthropic/fake-light")?.kinds).toEqual(["utility"]);
    expect(models.find((m) => m.id === "fake-light")?.kinds).not.toContain("utility");
    expect(models.find((m) => m.id === "fake-light")?.kinds).toContain("conductor");
  });

  it("writes the morning brief on the native loop, and counts what it cost in the daily budget", async () => {
    const { engine, copilot, provider } = setup();
    await engine.start();
    engine.setUtilitySettings({ enabled: true });
    provider.script({ text: "Good morning: a quiet Friday.", costUsd: 0.05 });
    expect(engine.dailyBudgetState().usedCredits).toBe(0);

    expect((await engine.runRoutine(BUILTIN_MORNING_BRIEF_ID)).lastStatus).toBe("ok");
    expect(briefs(engine)[0]!.payload).toMatchObject({ aiSummary: "Good morning: a quiet Friday.", aiModel: "anthropic/fake-light" });
    expect(provider.requests).toHaveLength(1);
    expect(copilot.utilityCalls).toHaveLength(0);
    // $0.05 at 10 AI credits per dollar.
    expect(engine.dailyBudgetState().usedCredits).toBe(0.5);
  });
});

const SERVER = "Acme Cloud";
const ACME_TOOLS = ["list_my_issues", "get_issues", "list_worklogs", "add_worklogs", "update_worklog", "delete_worklogs", "get_current_user"];
const ISSUES = { issues: [{ key: "ACME-1", fields: { summary: "Fix login", status: "In progress", priority: "High", issuetype: "Bug", project: { key: "WEB", name: "Website" }, account: { id: "C1", name: "Globex" }, updated: "2026-11-27T10:00:00+01:00", duedate: "2026-12-01", comments: [] } }] };
const ANSWERS: Record<string, unknown> = { list_my_issues: ISSUES, get_issues: ISSUES, list_worklogs: { worklogs: [] }, get_current_user: { name: "Sam" } };

/** Acme Cloud as an in-memory MCP server, for the native drafter and for the engine's own tries alike. */
function acmeServer(answers = ANSWERS) {
  const calls: string[] = [];
  const transport = async () => {
    const server = new Server({ name: SERVER, version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ACME_TOOLS.map((name) => ({ name, description: `Acme: ${name}`, inputSchema: { type: "object" as const } })) }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      calls.push(request.params.name);
      return { content: [{ type: "text" as const, text: JSON.stringify(answers[request.params.name] ?? { ok: true }) }] };
    });
    const [client, side] = InMemoryTransport.createLinkedPair();
    await server.connect(side);
    return client;
  };
  return { transport, calls };
}

type DraftCard = Extract<CardItem, { cardType: "tracker_draft" }>;

async function settled(engine: AriaEngine, id: string): Promise<DraftCard> {
  for (let i = 0; i < 300; i++) {
    const card = engine.getState().timeline.find((item): item is DraftCard => item.kind === "card" && item.id === id)!;
    if (card.payload.status !== "drafting") return card;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("The draft never settled.");
}

/** An engine with the drafter on ARIA's own runtime, and Acme Cloud in your Copilot CLI setup as a command ARIA starts. */
async function drafting(answers = ANSWERS) {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-native-drafter-"));
  temps.push(base);
  const dataDir = path.join(base, "data");
  mkdirSync(path.join(dataDir, "trackers"), { recursive: true });
  const copilot = new FakeRuntime();
  copilot.inventoryResult = {
    servers: [{ name: SERVER, status: "connected", source: "user" }],
    tools: ACME_TOOLS.map((tool) => ({ name: `Acme-Cloud-${tool}`, server: SERVER, tool, description: `Acme: ${tool}` })),
  };
  const cliConfig = path.join(base, "mcp-config.json");
  writeFileSync(cliConfig, JSON.stringify({ mcpServers: { [SERVER]: { type: "stdio", command: "acme-mcp", tools: ["*"] } } }));
  // ARIA's own runtime has Fake Strong (the Timekeeper's model on Copilot's), at $4/$20: 100 AI credits per dollar.
  const provider = new ScriptedProvider("anthropic", [{ id: "fake-strong", name: "Fake Strong (native)", category: "powerful", efforts: ["low", "high"], inputUsd: 4, outputUsd: 20 }]);
  const acme = acmeServer(answers);
  const native = new NativeRuntime({ providers: [provider], copilotModels: () => copilot.listModels(), mcpTransport: acme.transport });
  const engine = new AriaEngine({
    dataDir,
    runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["drafter"] }),
    projectRoots: [],
    watchJitter: 0,
    cliMcpConfigPath: cliConfig,
    mcpTransportFactory: acme.transport,
  });
  engines.push(engine);
  await engine.start();
  await engine.importCliMcp();
  return { engine, copilot, provider, acme };
}

describe("the tracker drafter on ARIA's own runtime (Phase 2)", () => {
  it("drafts a config from a server ARIA starts itself, with the Timekeeper's model on ARIA's runtime", async () => {
    const { engine, copilot, provider, acme } = await drafting();
    engine.setTimekeeperSettings({ model: "fake-strong", reasoningEffort: "high" });
    provider.script(
      { toolCalls: [{ name: "Acme-Cloud-list_my_issues", input: {} }], costUsd: 0.01 },
      { toolCalls: [{ name: "propose_tracker_config", input: { config: structuredClone(DRAFT_EXAMPLE) } }], costUsd: 0.01 },
      { text: "The draft loads.", costUsd: 0.01 },
    );

    const start = engine.draftTrackerConfig({ server: SERVER });
    if ("error" in start) throw new Error(start.error);
    const card = await settled(engine, start.cardId);

    expect(card.payload).toMatchObject({ status: "ready", attempts: { proposed: 1, loaded: 1, tried: 1 } });
    expect(copilot.drafterCalls).toHaveLength(0);
    expect(provider.requests[0]).toMatchObject({ model: "fake-strong", effort: "high" });
    const reads = ["list_my_issues", "get_issues", "list_worklogs", "get_current_user"].map((t) => `Acme-Cloud-${t}`);
    expect(provider.requests[0]!.tools.map((t) => t.name)).toEqual(["propose_tracker_config", ...reads]);
    // The model's read first, then the engine's own tries of the draft's reads; no write.
    expect(acme.calls[0]).toBe("list_my_issues");
    expect(acme.calls).not.toContain("add_worklogs");
    // $0.03 at 100 AI credits per dollar.
    expect(engine.dailyBudgetState().usedCredits).toBe(3);
  });

  it("gives the model a sample of a large answer, and shows the read and its size on the card (D98)", async () => {
    const many = { issues: Array.from({ length: 200 }, (_, i) => ({ ...ISSUES.issues[0]!, key: `ACME-${i + 1}` })) };
    const { engine, provider } = await drafting({ ...ANSWERS, list_my_issues: many });
    engine.setTimekeeperSettings({ model: "fake-strong", reasoningEffort: "high" });
    provider.script(
      { toolCalls: [{ name: "Acme-Cloud-list_my_issues", input: {} }] },
      { toolCalls: [{ name: "propose_tracker_config", input: { config: structuredClone(DRAFT_EXAMPLE) } }] },
      { text: "The draft loads." },
    );

    const start = engine.draftTrackerConfig({ server: SERVER });
    if ("error" in start) throw new Error(start.error);
    const card = await settled(engine, start.cardId);

    const bytes = Buffer.byteLength(JSON.stringify(many));
    expect(card.payload).toMatchObject({ status: "ready", reads: { count: 1, last: "list_my_issues", bytes } });
    const [read] = provider.requests[1]!.messages.at(-1)!.parts as Array<{ content: string }>;
    expect(read!.content).toContain("more items left out");
    expect(Buffer.byteLength(read!.content)).toBeLessThanOrEqual(16 * 1024);
  });

  it("drafts with ARIA's runtime's own default when it doesn't have the Timekeeper's model, and says so (D96)", async () => {
    const { engine, provider } = await drafting();
    engine.setTimekeeperSettings({ model: "fake-light" });
    expect(engine.nativeRuntimeState().kinds.find((k) => k.kind === "drafter")).toEqual({
      kind: "drafter",
      runtime: "native",
      note: "It uses the Timekeeper's model, Fake Light, which ARIA's own runtime doesn't have: drafts there use Fake Strong (native) until the Timekeeper has a model both runtimes have.",
    });
    provider.script({ text: "Nothing to propose.", costUsd: 0.01 });
    const start = engine.draftTrackerConfig({ server: SERVER });
    if ("error" in start) throw new Error(start.error);
    await settled(engine, start.cardId);
    expect(provider.requests[0]).toMatchObject({ model: "fake-strong" });
  });
});

const WORK = "Work IQ Calendar";
const WORK_URL = "https://agent365.example.invalid/agents/tenants/t1/servers/mcp_CalendarTools";

/**
 * The drafter on ARIA's own runtime, and a remote server in your Copilot CLI setup that only Copilot's runtime is signed
 * in to: no transport of its own for the engine, so ARIA's MCP client reaches it only with a sign-in of ARIA's own.
 */
async function remoteDrafting(fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>) {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-native-remote-"));
  temps.push(base);
  const dataDir = path.join(base, "data");
  mkdirSync(path.join(dataDir, "trackers"), { recursive: true });
  const copilot = new FakeRuntime();
  copilot.inventoryResult = {
    servers: [{ name: WORK, status: "connected", source: "user" }],
    tools: ACME_TOOLS.map((tool) => ({ name: `Work-IQ-Calendar-${tool}`, server: WORK, tool, description: `Work: ${tool}` })),
  };
  const cliConfig = path.join(base, "mcp-config.json");
  writeFileSync(cliConfig, JSON.stringify({ mcpServers: { [WORK]: { type: "http", url: WORK_URL, tools: ["*"] } } }));
  const provider = new ScriptedProvider("anthropic", [{ id: "fake-strong", name: "Fake Strong (native)", category: "powerful", efforts: ["low", "high"], inputUsd: 4, outputUsd: 20 }]);
  const native = new NativeRuntime({ providers: [provider], copilotModels: () => copilot.listModels(), mcpTransport: acmeServer().transport });
  const store = memoryAriaSignInStore();
  const engine = new AriaEngine({
    dataDir,
    runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["drafter"] }),
    projectRoots: [],
    watchJitter: 0,
    cliMcpConfigPath: cliConfig,
    ariaSignIns: new AriaSignIns({ store, ...(fetch ? { fetch } : {}) }),
  });
  engines.push(engine);
  await engine.start();
  await engine.importCliMcp();
  engine.setTimekeeperSettings({ model: "fake-strong", reasoningEffort: "high" });
  return { engine, copilot, provider, store };
}

const workServer = (engine: AriaEngine) => engine.getState().integrations.servers.find((s) => s.name === WORK)!;

describe("ARIA's own sign-in, and what stays on Copilot's runtime (Phase 2)", () => {
  it("keeps a draft from a server only Copilot is signed in to on Copilot's runtime, and drafts natively once ARIA signed in itself", async () => {
    const { engine, copilot, provider, store } = await remoteDrafting();
    // A remote server ARIA could sign in to itself: not set up, so nothing changes.
    expect(workServer(engine).ariaSignIn).toEqual({ signedIn: false });

    const first = engine.draftTrackerConfig({ server: WORK });
    if ("error" in first) throw new Error(first.error);
    await settled(engine, first.cardId);
    expect(copilot.drafterCalls).toHaveLength(1);
    // The Timekeeper's own model, on Copilot's runtime.
    expect(copilot.drafterCalls[0]!.model).toBe("fake-strong");
    expect(provider.requests).toHaveLength(0);

    // Your organization's app, then a sign-in of ARIA's own (the tokens it would keep).
    engine.setAriaSignInApp({ server: WORK, clientId: "app-1", tenant: "contoso.example" });
    expect(workServer(engine).ariaSignIn).toEqual({ clientId: "app-1", tenant: "contoso.example", signedIn: false });
    store.update((all) => ({ ...all, [WORK]: { ...all[WORK]!, tokens: { accessToken: "a", refreshToken: "r", tokenEndpoint: "https://login.example.invalid/token", scope: "s" } } }));
    expect(workServer(engine).ariaSignIn).toEqual({ clientId: "app-1", tenant: "contoso.example", signedIn: true });

    provider.script({ text: "Nothing to propose.", costUsd: 0.01 });
    const second = engine.draftTrackerConfig({ server: WORK });
    if ("error" in second) throw new Error(second.error);
    await settled(engine, second.cardId);
    expect(copilot.drafterCalls).toHaveLength(1);
    expect(provider.requests[0]).toMatchObject({ model: "fake-strong", effort: "high" });
    expect(provider.requests[0]!.tools.map((t) => t.name)).toContain("Work-IQ-Calendar-list_my_issues");

    // Forgetting the app forgets its tokens; Copilot's sign-in is untouched.
    engine.setAriaSignInApp({ server: WORK, clientId: null });
    expect(workServer(engine).ariaSignIn).toEqual({ signedIn: false });
    expect(store.read()).toEqual({});
  });

  it("signs in as ARIA with a code from Customize › Integrations: the page's host and the code, then signed in", async () => {
    // Work IQ asks for a sign-in; Entra offers a code, pending once, then tokens.
    let polls = 0;
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
    const prm = "https://agent365.example.invalid/.well-known/oauth-protected-resource/mcp";
    const fetch = async (input: string | URL): Promise<Response> => {
      const url = String(input);
      if (url === WORK_URL) return json({}, 401, { "www-authenticate": `Bearer resource_metadata="${prm}"` });
      if (url === prm) return json({ resource: WORK_URL, authorization_servers: ["https://login.microsoftonline.com/organizations/v2.0"], scopes_supported: [`${WORK_URL}/.default`] });
      if (url === "https://login.microsoftonline.com/organizations/v2.0/.well-known/openid-configuration") {
        const at = "https://login.microsoftonline.com/organizations/oauth2/v2.0";
        return json({ authorization_endpoint: `${at}/authorize`, token_endpoint: `${at}/token`, device_authorization_endpoint: `${at}/devicecode`, scopes_supported: ["offline_access"] });
      }
      if (url.endsWith("/devicecode")) return json({ device_code: "d", user_code: "WXYZ-1234", verification_uri: "https://microsoft.com/devicelogin", interval: 0 });
      if (url.endsWith("/token")) return ++polls < 2 ? json({ error: "authorization_pending" }, 400) : json({ token_type: "Bearer", access_token: "a", refresh_token: "r", expires_in: 3600 });
      return json({}, 404);
    };
    const { engine } = await remoteDrafting(fetch);

    await expect(engine.signIn(WORK, "aria")).rejects.toThrow("Enter the client ID of the app ARIA signs in as first.");
    engine.setAriaSignInApp({ server: WORK, clientId: "app-1", useCode: true });
    const started = await engine.signIn(WORK, "aria");
    expect(started).toEqual({ url: "https://microsoft.com/devicelogin", host: "microsoft.com", userCode: "WXYZ-1234" });
    for (let i = 0; i < 200 && engine.getState().integrations.signIn?.state !== "connected"; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(engine.getState().integrations.signIn).toMatchObject({ server: WORK, state: "connected", by: "aria", host: "microsoft.com" });
    expect(workServer(engine).ariaSignIn).toEqual({ clientId: "app-1", useCode: true, signedIn: true });
    // Copilot's own sign-in isn't asked.
    expect(polls).toBe(2);
  });

  it("refuses ARIA's own sign-in for a server ARIA starts itself", async () => {
    const { engine } = await drafting();
    expect(engine.getState().integrations.servers.find((s) => s.name === SERVER)!.ariaSignIn).toBeUndefined();
    expect(() => engine.setAriaSignInApp({ server: SERVER, clientId: "app-1" })).toThrow("ARIA signs in itself only to a remote https:// server in your setup.");
    await expect(engine.signIn(SERVER, "aria")).rejects.toThrow("ARIA signs in itself only to a remote https:// server in your setup.");
  });
});

const CALENDAR_TOOLS = ["GetUserDateAndTimeZoneSettings", "ListCalendarView"];
const MEETINGS = {
  value: [
    {
      id: "ev-1",
      subject: "Moonrise planning",
      start: { dateTime: "2026-10-23T09:00:00.0000000", timeZone: "Europe/Brussels" },
      end: { dateTime: "2026-10-23T10:00:00.0000000", timeZone: "Europe/Brussels" },
      showAs: "busy",
      responseStatus: { response: "accepted" },
    },
  ],
};
const PROPOSAL = {
  date: "2026-10-23",
  timeZone: "Europe/Brussels",
  entries: [{ start: "09:00", end: "10:00", comment: "Moonrise planning", sources: [{ source: "calendar", title: "Moonrise planning" }] }],
};

/** Work IQ Calendar as an in-memory MCP server for ARIA's own runtime: the meetings come from its own answer. */
function calendarServer() {
  const calls: string[] = [];
  const transport = async () => {
    const server = new Server({ name: WORK, version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: CALENDAR_TOOLS.map((name) => ({ name, description: `Calendar: ${name}`, inputSchema: { type: "object" as const } })) }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      calls.push(request.params.name);
      const answer = request.params.name === "ListCalendarView" ? MEETINGS : { timeZone: "Europe/Brussels" };
      return { content: [{ type: "text" as const, text: JSON.stringify(answer) }] };
    });
    const [client, side] = InMemoryTransport.createLinkedPair();
    await server.connect(side);
    return client;
  };
  return { transport, calls };
}

/**
 * The Timekeeper on ARIA's own runtime, and Work IQ Calendar in your Copilot CLI setup, a remote server only Copilot's
 * runtime is signed in to (as `remoteDrafting`). No tracker: the Timekeeper drafts from the calendar alone.
 */
async function timekeeping() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-native-timekeeper-"));
  temps.push(base);
  const copilot = new FakeRuntime();
  copilot.inventoryResult = {
    servers: [{ name: WORK, status: "connected", source: "user" }],
    tools: CALENDAR_TOOLS.map((tool) => ({ name: `Work-IQ-Calendar-${tool}`, server: WORK, tool, description: `Calendar: ${tool}` })),
  };
  const cliConfig = path.join(base, "mcp-config.json");
  writeFileSync(cliConfig, JSON.stringify({ mcpServers: { [WORK]: { type: "http", url: WORK_URL, tools: ["*"] } } }));
  // $4/$20 for Fake Strong on ARIA's own runtime: 100 AI credits per dollar.
  const provider = new ScriptedProvider("anthropic", [{ id: "fake-strong", name: "Fake Strong (native)", category: "powerful", efforts: ["low", "high"], inputUsd: 4, outputUsd: 20 }]);
  const calendar = calendarServer();
  const native = new NativeRuntime({ providers: [provider], copilotModels: () => copilot.listModels(), mcpTransport: calendar.transport });
  const store = memoryAriaSignInStore();
  const engine = new AriaEngine({
    dataDir: path.join(base, "data"),
    runtime: new RoutingRuntime({ copilot, native, nativeKinds: ["timekeeper"] }),
    projectRoots: [],
    watchJitter: 0,
    cliMcpConfigPath: cliConfig,
    ariaSignIns: new AriaSignIns({ store }),
  });
  engines.push(engine);
  await engine.start();
  await engine.importCliMcp();
  // The Timekeeper runs on ARIA's own runtime, so its model is one of that runtime's.
  engine.setTimekeeperSettings({ model: "anthropic/fake-strong", reasoningEffort: "high" });
  return { engine, copilot, provider, calendar, store };
}

describe("the Timekeeper on ARIA's own runtime (Phase 2)", () => {
  it("drafts on Copilot's runtime while ARIA can't reach Work IQ itself, with the same model there, and says why", async () => {
    const { engine, copilot, provider } = await timekeeping();
    const state = engine.nativeRuntimeState().kinds.find((k) => k.kind === "timekeeper");
    expect(state).toMatchObject({ runtime: "native" });
    expect(state?.note).toBe("ARIA can't reach Work IQ Calendar itself, so drafts still run on Copilot's runtime. ARIA's own sign-in, in Customize › Integrations, can change that.");
    copilot.timekeeperHandler = () => ({ mcpCalls: [{ server: WORK, wireName: "Work-IQ-Calendar-ListCalendarView", result: MEETINGS }], proposal: PROPOSAL });

    const draft = await engine.prepareTimesheet("2026-10-23");

    expect(provider.requests).toHaveLength(0);
    expect(copilot.timekeeperCalls).toHaveLength(1);
    // Copilot's Fake Strong, the same model as ARIA's own, with its effort.
    expect(copilot.timekeeperCalls[0]).toMatchObject({ model: "fake-strong", reasoningEffort: "high" });
    expect(draft.entries.map((e) => [e.start, e.end, e.comment])).toEqual([["09:00", "10:00", "Moonrise planning"]]);
  });

  it("drafts on ARIA's own runtime once ARIA signed in to Work IQ itself: the meetings come from the server's answer, and the cost counts", async () => {
    const { engine, copilot, provider, calendar, store } = await timekeeping();
    engine.setAriaSignInApp({ server: WORK, clientId: "app-1", tenant: "contoso.example" });
    store.update((all) => ({ ...all, [WORK]: { ...all[WORK]!, tokens: { accessToken: "a", refreshToken: "r", tokenEndpoint: "https://login.example.invalid/token", scope: "s" } } }));
    expect(engine.nativeRuntimeState().kinds.find((k) => k.kind === "timekeeper")).toEqual({ kind: "timekeeper", runtime: "native" });
    provider.script(
      { toolCalls: [{ name: "Work-IQ-Calendar-ListCalendarView", input: { startDateTime: "2026-10-23T00:00:00", endDateTime: "2026-10-24T00:00:00" } }], costUsd: 0.01 },
      { toolCalls: [{ name: "propose_timesheet", input: PROPOSAL }], costUsd: 0.01 },
      { text: "Drafted.", costUsd: 0.01 },
    );

    const draft = await engine.prepareTimesheet("2026-10-23");

    expect(copilot.timekeeperCalls).toHaveLength(0);
    expect(provider.requests[0]).toMatchObject({ model: "fake-strong", effort: "high" });
    expect(provider.requests[0]!.tools.map((t) => t.name)).toEqual(["propose_timesheet", ...CALENDAR_TOOLS.map((t) => `Work-IQ-Calendar-${t}`)]);
    expect(calendar.calls).toEqual(["ListCalendarView"]);
    // The model's draft was taken (propose_timesheet's answer), and the meeting came from the server's own answer.
    const answer = provider.requests[2]!.messages.at(-1)!.parts;
    expect(answer).toEqual([expect.objectContaining({ type: "tool_result", content: expect.stringContaining("\"accepted\":true") })]);
    expect(answer[0]).not.toHaveProperty("isError");
    const meetings = (engine as unknown as { db: { listActivities(filter: { source: "calendar" }): Array<{ title: string }> } }).db.listActivities({ source: "calendar" });
    expect(meetings.map((m) => m.title)).toEqual(["Moonrise planning"]);
    expect(draft.entries.map((e) => [e.start, e.end, e.comment])).toEqual([["09:00", "10:00", "Moonrise planning"]]);
    // $0.03 at 100 AI credits per dollar.
    expect(engine.dailyBudgetState().usedCredits).toBe(3);
  });

  it("moves with ARIA Preview's switch, its model following it to the same model on the other runtime", async () => {
    const { engine } = await timekeeping();
    expect(engine.timekeeperSettings().model).toBe("anthropic/fake-strong");
    (engine as unknown as { options: { runtime: RoutingRuntime } }).options.runtime.setNativeKinds([]);
    expect(engine.timekeeperSettings()).toMatchObject({ model: "fake-strong", reasoningEffort: "high" });
  });
});
