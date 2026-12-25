/**
 * The servers ARIA reaches with a sign-in of its own (D95; docs/standalone-harness-plan.md, Phase 2): a check of your
 * setup lists their tools with that sign-in when Copilot's runtime isn't signed in to them, approved writes and the
 * tracker's reads go to them directly with no model in between, and what ARIA's own client finds there leaves the
 * status, which is Copilot's sign-in, as it is. The remote server is an in-process MCP server behind a scripted `fetch`
 * that accepts only ARIA's own token: nothing leaves this PC.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, FakeRuntime } from "../src/index.ts";
import { AriaSignIns, memoryAriaSignInStore } from "../src/integrations/aria-sign-in.ts";
import type { Integrations } from "../src/integrations/integrations.ts";
import { ACME_LEDGER, acmeCreated, acmeIssue, acmeIssues, acmeTracker, acmeWorklogs } from "./helpers/acme.ts";
import "./no-network.ts";

const SERVER = "Acme";
const URL_ = "https://tracker.example.invalid/mcp";
const TOKEN = "aria-token";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const TOOLS = [
  { name: "get_current_user", description: "Checks the connection." },
  { name: "list_my_issues", description: "Reads issues." },
  { name: "get_issues", description: "Reads issues by key." },
  { name: "list_worklogs", description: "Reads worklogs." },
  {
    name: "create_issues",
    description: "Creates issues.",
    inputSchema: { type: "object", properties: { issuesJson: { type: "string" } }, required: ["issuesJson"], additionalProperties: false },
  },
  {
    name: "add_worklogs",
    description: "Registers worklogs.",
    inputSchema: { type: "object", properties: { worklogs: { type: "array" } }, required: ["worklogs"], additionalProperties: false },
  },
];

/**
 * Acme's tracker as a remote MCP server: a fresh stateless server for each request, behind a `fetch` that turns away
 * anything without ARIA's own token (`accepts`, which a test can change). Every tool call is kept, with the token it came with.
 */
function remoteAcme() {
  const calls: Array<{ name: string; args: Record<string, unknown> | undefined }> = [];
  const refused: string[] = [];
  const state = { accepts: TOKEN };
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (!request.url.startsWith(URL_)) return new Response("not found", { status: 404 });
    if (request.headers.get("authorization") !== `Bearer ${state.accepts}`) {
      refused.push(request.headers.get("authorization") ?? "none");
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
    }
    const server = new Server({ name: SERVER, version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: (t.inputSchema ?? { type: "object", properties: {} }) as { type: "object" } })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const args = req.params.arguments as Record<string, unknown> | undefined;
      calls.push({ name: req.params.name, args });
      const answer =
        req.params.name === "list_worklogs"
          ? acmeWorklogs("2026-10-26", [{ id: "77001", issueKey: "ACME-101", issueSummary: "Morning Standup", start: "09:00", end: "10:00", comment: "Existing worklog" }])
          : req.params.name === "get_issues"
            ? acmeIssues(acmeIssue("ACME-123", "Native MCP Client", ACME_LEDGER))
            : req.params.name === "add_worklogs"
              ? acmeCreated(((args?.worklogs ?? []) as unknown[]).map((_, index) => String(9_500_000 + index)))
              : { ok: true, tool: req.params.name };
      return { content: [{ type: "text" as const, text: JSON.stringify(answer) }] };
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
  return { fetch, calls, refused, state };
}

/**
 * Acme in your Copilot CLI setup at a remote address, and what Copilot's runtime says of it (`copilotSays`): by default
 * that it needs signing in, listing none of its tools. ARIA's own sign-in to it is set up but not signed in yet.
 */
async function signedInElsewhere(copilotSays: "needs-auth" | "connected" = "needs-auth") {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-own-sign-in-"));
  temps.push(base);
  const runtime = new FakeRuntime();
  runtime.inventoryResult = {
    servers: [{ name: SERVER, status: copilotSays, source: "user", url: URL_ }],
    tools: copilotSays === "connected" ? TOOLS.map((t) => ({ name: `Acme-${t.name}`, server: SERVER, tool: t.name })) : [],
  };
  const cliConfig = path.join(base, "mcp-config.json");
  writeFileSync(cliConfig, JSON.stringify({ mcpServers: { [SERVER]: { type: "http", url: URL_ } } }));
  const acme = remoteAcme();
  const store = memoryAriaSignInStore();
  const engine = new AriaEngine({
    dataDir: path.join(base, "data"),
    runtime,
    projectRoots: [],
    watchJitter: 0,
    tracker: acmeTracker,
    cliMcpConfigPath: cliConfig,
    mcpFetch: acme.fetch,
    ariaSignIns: new AriaSignIns({ store }),
  });
  engines.push(engine);
  await engine.start();
  await engine.importCliMcp();
  engine.setAriaSignInApp({ server: SERVER, clientId: "app-1", tenant: "contoso.example" });
  /** ARIA signs in itself: the tokens it would keep. */
  const signIn = () =>
    store.update((all) => ({ ...all, [SERVER]: { ...all[SERVER]!, tokens: { accessToken: TOKEN, refreshToken: "r", tokenEndpoint: "https://login.example.invalid/token", scope: "s" } } }));
  /** A check of your setup, as at start, after a sign-in, or on Refresh (without its 30-second wait). */
  const check = () => (engine as unknown as { integrations: Integrations }).integrations.checkIntegrations();
  return { engine, runtime, acme, signIn, check };
}

const acmeRow = (engine: AriaEngine) => engine.getState().integrations.servers.find((s) => s.name === SERVER)!;
const acmeTools = (engine: AriaEngine) =>
  engine
    .getState()
    .integrations.tools.filter((t) => t.server === SERVER && t.seen)
    .map((t) => t.tool)
    .sort();

describe("the servers only ARIA's own sign-in reaches (D95)", () => {
  it("lists their tools at each check with that sign-in, keeping Copilot's status, and runs approved writes and the tracker's reads on them directly", async () => {
    const { engine, runtime, acme, signIn, check } = await signedInElsewhere();
    // Copilot's runtime isn't signed in, and neither is ARIA: no tools, and ARIA doesn't try.
    await check();
    expect(acmeRow(engine)).toMatchObject({ status: "needs-auth", ariaSignIn: { signedIn: false } });
    expect(acmeTools(engine)).toEqual([]);
    expect(acme.refused).toEqual([]);

    signIn();
    await check();
    // Listed with ARIA's own token; the status is still Copilot's sign-in.
    expect(acmeRow(engine)).toMatchObject({ status: "needs-auth", ariaSignIn: { signedIn: true } });
    expect(acmeTools(engine)).toEqual(TOOLS.map((t) => t.name).sort());
    expect(acme.refused).toEqual([]);

    // An approved write goes to the server directly, with ARIA's token: no session on Copilot's runtime.
    runtime.replies.push({
      toolCalls: [{ name: "request_action", args: { server: SERVER, tool: "create_issues", title: "Create a task", args: { issuesJson: JSON.stringify([{ Title: "Own sign-in" }]) } } }],
      text: "Proposed A-1.",
    });
    await engine.sendMessage("create a task");
    for (let i = 0; i < 100 && !engine.getState().timeline.some((item) => item.kind === "card" && item.cardType === "action_request"); i++) await new Promise((r) => setTimeout(r, 10));
    const card = engine.getState().timeline.find((item) => item.kind === "card" && item.cardType === "action_request");
    if (card?.kind !== "card" || card.cardType !== "action_request") throw new Error("No action card.");
    await engine.confirmAction({ cardId: card.id, revision: card.payload.revision });
    for (let i = 0; i < 100 && !acme.calls.some((c) => c.name === "create_issues"); i++) await new Promise((r) => setTimeout(r, 10));
    expect(acme.calls.find((c) => c.name === "create_issues")?.args).toEqual({ issuesJson: JSON.stringify([{ Title: "Own sign-in" }]) });
    expect(runtime.actionCalls).toHaveLength(0);

    // The Timekeeper's submit: its reads (logged time, the task's project) and the write, all direct.
    engine.updateTimesheetEntry({ date: "2026-10-26", start: "10:00", end: "12:00", trackerTaskId: "ACME-123", comment: "Own sign-in" });
    const submitted = await engine.submitTimesheet("2026-10-26");
    expect(submitted.status).toBe("registered");
    expect(submitted.entries[0]?.trackerEntryId).toBe("9500000");
    expect(acme.calls.map((c) => c.name)).toEqual(expect.arrayContaining(["list_worklogs", "get_issues", "add_worklogs"]));
    expect(runtime.actionCalls).toHaveLength(0);
    expect(acme.refused).toEqual([]);
  });

  it("leaves Copilot's status alone when the server refuses ARIA's own sign-in", async () => {
    const { engine, acme, signIn } = await signedInElsewhere("connected");
    signIn();
    acme.state.accepts = "another-token";

    const result = await engine.testMcpServer({ server: SERVER });

    expect(result.status).toBe("failed");
    expect(acme.refused).toContain(`Bearer ${TOKEN}`);
    // Copilot's runtime is still signed in, and its tools stay.
    expect(acmeRow(engine).status).toBe("connected");
    expect(acmeTools(engine)).toEqual(TOOLS.map((t) => t.name).sort());
  });

  it("tests a server with ARIA's own sign-in without making it look signed in for Copilot's runtime", async () => {
    const { engine, signIn } = await signedInElsewhere();
    signIn();

    const result = await engine.testMcpServer({ server: SERVER });

    expect(result).toMatchObject({ status: "ok", toolCount: TOOLS.length });
    expect(acmeRow(engine).status).toBe("needs-auth");
    expect(acmeTools(engine)).toEqual(TOOLS.map((t) => t.name).sort());
  });
});
