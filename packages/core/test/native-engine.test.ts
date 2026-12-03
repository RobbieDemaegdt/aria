/**
 * Phases 1 and 2 of the standalone harness plan, end to end in the engine: with the Utility summaries on ARIA's own
 * runtime (`ARIA_NATIVE_RUNTIME=utility`), the morning brief is written by the native loop, what it cost shows in the
 * daily budget, and each model pick offers only its runtime's models; with the tracker drafter there (`drafter`), a
 * config is drafted from a server ARIA starts itself, with the Timekeeper's model on ARIA's runtime. Offline: the native
 * runtime runs a scripted model, and the server is an in-memory one.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem } from "@aria/protocol";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, BUILTIN_MORNING_BRIEF_ID, ManualClock, NativeRuntime, RoutingRuntime, ScriptedProvider } from "../src/index.ts";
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
function acmeServer() {
  const calls: string[] = [];
  const transport = async () => {
    const server = new Server({ name: SERVER, version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ACME_TOOLS.map((name) => ({ name, description: `Acme: ${name}`, inputSchema: { type: "object" as const } })) }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      calls.push(request.params.name);
      return { content: [{ type: "text" as const, text: JSON.stringify(ANSWERS[request.params.name] ?? { ok: true }) }] };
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
async function drafting() {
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
  const acme = acmeServer();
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

  it("says so when ARIA's runtime doesn't have the Timekeeper's model", async () => {
    const { engine, provider } = await drafting();
    engine.setTimekeeperSettings({ model: "fake-light" });
    expect(engine.draftTrackerConfig({ server: SERVER })).toEqual({
      error:
        "The drafter uses the Timekeeper's model, fake-light, and ARIA's own runtime, where the drafter runs, doesn't have it. Pick a model both runtimes have (such as a Claude model) for the Timekeeper in Customize › Models, then draft again.",
    });
    expect(provider.requests).toHaveLength(0);
  });
});
