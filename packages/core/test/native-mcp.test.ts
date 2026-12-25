/**
 * MCP in ARIA's own runtime (docs/standalone-harness-plan.md, Phase 2): a session's servers and the tools its scope
 * names, the policy asked before each call as Copilot's runtime asks it, what the model gets back, and the tracker
 * drafter's and the Timekeeper's sessions. Offline: the servers are in-memory MCP servers, the model a scripted one.
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { TranscriptEntry } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { RuntimeMcpServerConfig } from "../src/integrations/config.ts";
import { runTurn, type TurnOptions } from "../src/runtime/native/loop.ts";
import { openMcpTools, type McpTransportFactory } from "../src/runtime/native/mcp.ts";
import { NativeRuntime } from "../src/runtime/native/runtime.ts";
import { ScriptedProvider } from "../src/runtime/native/scripted.ts";
import type { AnyAriaTool, PermissionAsk, RuntimeEvent } from "../src/runtime/types.ts";
import { DrafterPolicy } from "../src/trackers/draft/scope.ts";
import "./no-network.ts";

interface FakeTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

/** In-memory MCP servers by name, what they were asked, and how many are connected. */
function servers(defs: Record<string, { tools: FakeTool[]; answer?: (tool: string, args: unknown) => unknown }>) {
  const calls: Array<{ server: string; tool: string; args: unknown }> = [];
  const started: string[] = [];
  let open = 0;
  const transport: McpTransportFactory = async (name) => {
    const def = defs[name];
    if (!def) throw new Error(`spawn ${name} ENOENT`);
    started.push(name);
    const server = new Server({ name, version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: def.tools.map((t) => ({ inputSchema: { type: "object" }, ...t })) }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      calls.push({ server: name, tool: request.params.name, args: request.params.arguments });
      const out = def.answer ? def.answer(request.params.name, request.params.arguments) : { ok: true };
      return { content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out) }] };
    });
    server.onclose = () => void open--;
    const [client, side] = InMemoryTransport.createLinkedPair();
    await server.connect(side);
    open++;
    return client;
  };
  return { transport, calls, started, open: () => open };
}

const command = (name: string, tools: string[] = ["*"]): RuntimeMcpServerConfig => ({ type: "stdio", command: name, tools });

const ACME = {
  tools: [
    { name: "list_issues", description: "Lists your issues.", inputSchema: { type: "object", properties: { project: { type: "string" } } } },
    { name: "get_issue", description: "Gets one issue.", inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] } },
    { name: "add_worklog", description: "Logs time." },
  ],
  answer: (tool: string) => (tool === "list_issues" ? { issues: ["ACME-1", "ACME-2"] } : { ok: true }),
};

/** A turn's options on a scripted model, and what it reported. */
function turn(provider: ScriptedProvider, over: Partial<TurnOptions> = {}) {
  const events: RuntimeEvent[] = [];
  const entries: TranscriptEntry[] = [];
  const asks: PermissionAsk[] = [];
  let n = 0;
  const options: TurnOptions = {
    provider,
    model: "fake-light",
    system: "You are ARIA.",
    history: [],
    tools: [],
    policy: {
      decide: (ask) => {
        asks.push(ask);
        return { approve: true };
      },
    },
    newId: (prefix) => `${prefix}-${++n}`,
    emit: (event) => void events.push(event),
    record: (entry) => void entries.push(entry),
    onCost: () => undefined,
    ...over,
  };
  return { options, events, entries, asks };
}

describe("a session's MCP servers", () => {
  it("offers the tools its scope names, by their wire names, and starts only the servers it can use", async () => {
    const fake = servers({ "Acme Cloud": ACME, Other: { tools: [{ name: "list_things" }] }, Off: { tools: [{ name: "list_off" }] } });
    const set = await openMcpTools({
      servers: { "Acme Cloud": command("acme"), Other: command("other"), Off: command("off") },
      availableTools: ["custom:*", "builtin:view", "mcp:Acme-Cloud-list_issues", "mcp:Acme-Cloud-get_issue", "mcp:Off-list_off"],
      disabledMcpServers: ["Off"],
      transport: fake.transport,
    });
    expect(set.problems).toEqual([]);
    expect(fake.started).toEqual(["Acme Cloud"]);
    expect(set.tools.map((t) => ({ name: t.name, wireName: t.wireName, server: t.server, tool: t.tool, description: t.description }))).toEqual([
      { name: "Acme-Cloud-list_issues", wireName: "Acme-Cloud-list_issues", server: "Acme Cloud", tool: "list_issues", description: "Lists your issues." },
      { name: "Acme-Cloud-get_issue", wireName: "Acme-Cloud-get_issue", server: "Acme Cloud", tool: "get_issue", description: "Gets one issue." },
    ]);
    expect(set.tools[1]!.inputSchema).toEqual({ type: "object", properties: { key: { type: "string" } }, required: ["key"] });
    expect(fake.open()).toBe(1);
    await set.close();
    expect(fake.open()).toBe(0);
  });

  it("keeps to a server's own tools filter, and a pattern in the scope", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const filtered = await openMcpTools({ servers: { "Acme Cloud": command("acme", ["list_issues"]) }, availableTools: ["mcp:Acme-Cloud-list_issues", "mcp:Acme-Cloud-get_issue"], disabledMcpServers: [], transport: fake.transport });
    expect(filtered.tools.map((t) => t.tool)).toEqual(["list_issues"]);
    await filtered.close();
    const all = await openMcpTools({ servers: { "Acme Cloud": command("acme") }, availableTools: ["mcp:Acme-Cloud-*"], disabledMcpServers: [], transport: fake.transport });
    expect(all.tools.map((t) => t.tool)).toEqual(["list_issues", "get_issue", "add_worklog"]);
    await all.close();
  });

  it("leaves out a server it can't reach, says why, and goes on with the others", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const set = await openMcpTools({
      servers: { "Acme Cloud": command("acme"), Gone: command("gone") },
      availableTools: ["mcp:Acme-Cloud-list_issues", "mcp:Gone-list"],
      disabledMcpServers: [],
      transport: fake.transport,
    });
    expect(set.tools.map((t) => t.name)).toEqual(["Acme-Cloud-list_issues"]);
    expect(set.problems).toEqual(["ARIA couldn't reach Gone, so its tools are left out: spawn Gone ENOENT"]);
    await set.close();
  });

  it("refuses an address it may not open, before it opens anything", async () => {
    const set = await openMcpTools({ servers: { Plain: { type: "http", url: "http://acme.example/mcp" } }, availableTools: ["mcp:Plain-list"], disabledMcpServers: [] });
    expect(set.tools).toEqual([]);
    expect(set.problems[0]).toContain("Remote MCP servers must use https://");
  });
});

describe("an MCP call in the native loop", () => {
  it("asks the policy as Copilot's runtime asks, calls the server, and gives the model what it answered", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const set = await openMcpTools({ servers: { "Acme Cloud": command("acme") }, availableTools: ["mcp:Acme-Cloud-list_issues"], disabledMcpServers: [], transport: fake.transport });
    const provider = new ScriptedProvider();
    provider.script({ toolCalls: [{ name: "Acme-Cloud-list_issues", input: { project: "WEB" } }] }, { text: "You have two issues." });
    const { options, events, entries, asks } = turn(provider, { mcpTools: set.tools });

    expect(await runTurn("What's open?", options)).toMatchObject({ ok: true, text: "You have two issues." });
    expect(provider.requests[0]!.tools.map((t) => t.name)).toEqual(["Acme-Cloud-list_issues"]);
    expect(asks).toEqual([{ kind: "mcp", server: "Acme Cloud", tool: "Acme-Cloud-list_issues", args: { project: "WEB" } }]);
    expect(fake.calls).toEqual([{ server: "Acme Cloud", tool: "list_issues", args: { project: "WEB" } }]);
    expect(provider.requests[1]!.messages.at(-1)!.parts).toEqual([{ type: "tool_result", callId: "call-1", content: '{"issues":["ACME-1","ACME-2"]}' }]);
    // The transcript and the events show it as Copilot's runtime does.
    expect(entries.findLast((e) => e.kind === "tool")).toMatchObject({ name: "Acme Cloud/list_issues", success: true, result: '{"issues":["ACME-1","ACME-2"]}' });
    expect(entries.find((e) => e.kind === "permission")).toMatchObject({ detail: "Use Acme-Cloud-list_issues", approved: true });
    expect(events).toContainEqual({ type: "tool_start", toolCallId: "call-1", toolName: "Acme-Cloud-list_issues" });
    await set.close();
  });

  it("doesn't call the server when the input doesn't fit the tool's schema or the policy refuses", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const set = await openMcpTools({ servers: { "Acme Cloud": command("acme") }, availableTools: ["mcp:Acme-Cloud-*"], disabledMcpServers: [], transport: fake.transport });
    const provider = new ScriptedProvider();
    provider.script(
      {
        toolCalls: [
          { name: "Acme-Cloud-get_issue", input: {} },
          { name: "Acme-Cloud-add_worklog", input: { hours: 8 } },
        ],
      },
      { text: "I couldn't." },
    );
    const { options, asks } = turn(provider, {
      mcpTools: set.tools,
      policy: {
        decide: (ask) => {
          asks.push(ask);
          return { approve: false, reason: "ARIA doesn't log time on its own." };
        },
      },
    });

    expect(await runTurn("Log my day.", options)).toMatchObject({ ok: true });
    expect(fake.calls).toEqual([]);
    expect(asks).toEqual([{ kind: "mcp", server: "Acme Cloud", tool: "Acme-Cloud-add_worklog", args: { hours: 8 } }]);
    const [schema, refused] = provider.requests[1]!.messages.at(-1)!.parts as Array<{ content: string; isError?: boolean }>;
    expect(schema).toMatchObject({ isError: true, content: expect.stringContaining("INVALID_JSON") });
    expect(schema!.content).toContain("key");
    expect(refused).toMatchObject({ isError: true, content: "Not allowed: ARIA doesn't log time on its own." });
    await set.close();
  });

  it("lets an ARIA tool keep its name when a server has one like it", async () => {
    const fake = servers({ notes: { tools: [{ name: "list" }] } });
    const set = await openMcpTools({ servers: { notes: command("notes") }, availableTools: ["mcp:notes-list"], disabledMcpServers: [], transport: fake.transport });
    const own: AnyAriaTool = { name: "notes-list", description: "ARIA's notes.", parameters: z.object({}), readOnly: true, handler: () => "ARIA's own" };
    const provider = new ScriptedProvider();
    provider.script({ toolCalls: [{ name: "notes-list", input: {} }] }, { text: "Done." });
    const { options } = turn(provider, { tools: [own], mcpTools: set.tools });
    await runTurn("Notes?", options);
    expect(provider.requests[0]!.tools.map((t) => t.name)).toEqual(["notes-list"]);
    expect(fake.calls).toEqual([]);
    expect(provider.requests[1]!.messages.at(-1)!.parts).toEqual([{ type: "tool_result", callId: "call-1", content: "ARIA's own" }]);
    await set.close();
  });
});

describe("the tracker drafter on ARIA's own runtime", () => {
  it("reads with the server's read tools, proposes with its own tool, counts what it cost, and lets go of the server", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10, mcpTransport: fake.transport });
    const proposals: unknown[] = [];
    const propose: AnyAriaTool = {
      name: "propose_tracker_config",
      description: "Propose the config.",
      parameters: z.object({ config: z.record(z.string(), z.unknown()) }),
      readOnly: true,
      handler: ({ config }: { config: Record<string, unknown> }) => {
        proposals.push(config);
        return { loaded: true, done: true };
      },
    };
    provider.script(
      { toolCalls: [{ name: "Acme-Cloud-list_issues", input: {} }, { name: "Acme-Cloud-add_worklog", input: {} }], costUsd: 0.01 },
      { toolCalls: [{ name: "propose_tracker_config", input: { config: { tasks: {} } } }], costUsd: 0.01 },
      { text: "Proposed.", costUsd: 0.01 },
    );
    const used: number[] = [];

    const result = await native.runTrackerDrafter({
      sessionId: "helper-1",
      model: "anthropic/fake-light",
      systemPrompt: "Draft a tracker config.",
      prompt: "Draft from Acme Cloud.",
      tools: [propose],
      availableTools: ["custom:*", "mcp:Acme-Cloud-list_issues"],
      disabledMcpServers: ["Other"],
      mcpServers: { "Acme Cloud": command("acme") },
      policy: new DrafterPolicy(new Set(["Acme-Cloud-list_issues"]), () => proposals.length > 0),
      onUsage: (nano) => void used.push(nano),
    });

    expect(result).toEqual({ ok: true });
    expect(provider.requests[0]!.tools.map((t) => t.name)).toEqual(["propose_tracker_config", "Acme-Cloud-list_issues"]);
    // The write isn't in its scope: the model can't call it, and the server never hears of it.
    expect(fake.calls).toEqual([{ server: "Acme Cloud", tool: "list_issues", args: {} }]);
    expect(provider.requests[1]!.messages.at(-1)!.parts[1]).toMatchObject({ isError: true, content: "There's no tool named Acme-Cloud-add_worklog." });
    expect(proposals).toEqual([{ tasks: {} }]);
    // $0.03 at 10 AI credits per dollar.
    expect(used.reduce((a, b) => a + b, 0)).toBe(300_000_000);
    expect(fake.open()).toBe(0);
  });

  it("gives the model the shorter copy the drafter makes of an answer, and tells it of each call's end (D98)", async () => {
    // Longer than the 100,000 characters a model gets from a result: the drafter still reads all of it.
    const long = "x".repeat(120_000);
    const answer = (tool: string) => {
      if (tool === "get_issue") throw new Error("No such issue");
      return long;
    };
    const fake = servers({ "Acme Cloud": { tools: ACME.tools, answer } });
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10, mcpTransport: fake.transport });
    provider.script({ toolCalls: [{ name: "Acme-Cloud-list_issues", input: {} }, { name: "Acme-Cloud-get_issue", input: { key: "ACME-9" } }] }, { text: "Read." });
    const told: Array<{ tool: string; texts: readonly string[]; failed?: boolean }> = [];

    const result = await native.runTrackerDrafter({
      sessionId: "helper-3",
      model: "anthropic/fake-light",
      systemPrompt: "",
      prompt: "",
      tools: [],
      availableTools: ["mcp:Acme-Cloud-list_issues", "mcp:Acme-Cloud-get_issue"],
      disabledMcpServers: [],
      mcpServers: { "Acme Cloud": command("acme") },
      policy: { decide: () => ({ approve: true }) },
      shapeResult: (call) => {
        told.push(call);
        return "A sample.";
      },
    });

    expect(result).toEqual({ ok: true });
    expect(told).toEqual([
      { tool: "Acme-Cloud-list_issues", texts: [long] },
      { tool: "Acme-Cloud-get_issue", texts: [], failed: true },
    ]);
    const [read, missed] = provider.requests[1]!.messages.at(-1)!.parts;
    expect(read).toEqual({ type: "tool_result", callId: "call-1", content: "A sample." });
    // A failure reaches the model as it is.
    expect(missed).toMatchObject({ isError: true, content: expect.stringContaining("No such issue") });
  });

  it("says when its time ran out (D98)", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10, mcpTransport: fake.transport });
    provider.script({ toolCalls: [{ name: "Acme-Cloud-list_issues", input: {} }] });

    const result = await native.runTrackerDrafter({
      sessionId: "helper-4",
      model: "anthropic/fake-light",
      systemPrompt: "",
      prompt: "",
      tools: [],
      availableTools: ["mcp:Acme-Cloud-list_issues"],
      disabledMcpServers: [],
      mcpServers: { "Acme Cloud": command("acme") },
      // The read is still waiting for its approval when the time runs out.
      policy: { decide: () => new Promise((resolve) => setTimeout(() => resolve({ approve: true }), 200)) },
      timeoutMs: 50,
    });

    expect(result).toEqual({ ok: false, error: "The model didn't finish in time.", timedOut: true });
  });

  it("says when its model isn't one of the runtime's, and starts no server", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const native = new NativeRuntime({ providers: [new ScriptedProvider()], creditsPerUsd: 10, mcpTransport: fake.transport });
    const result = await native.runTrackerDrafter({
      sessionId: "helper-2",
      model: "fake-strong",
      systemPrompt: "",
      prompt: "",
      tools: [],
      availableTools: ["mcp:Acme-Cloud-list_issues"],
      disabledMcpServers: [],
      mcpServers: { "Acme Cloud": command("acme") },
      policy: { decide: () => ({ approve: true }) },
    });
    expect(result).toEqual({ ok: false, error: "fake-strong isn't one of the models ARIA's own runtime runs." });
    expect(fake.started).toEqual([]);
  });
});

describe("the Timekeeper on ARIA's own runtime", () => {
  it("gives the Timekeeper each MCP result whole, by its wire name, though the model's copy is cut; a refused call gives nothing", async () => {
    // A long day: more than the model gets of one result.
    const meetings = { value: Array.from({ length: 1_500 }, (_, i) => ({ id: `ev-${i}`, subject: `Meeting ${i} ${"x".repeat(60)}` })) };
    const fake = servers({ "Work IQ Calendar": { tools: [{ name: "ListCalendarView" }, { name: "CreateEvent" }], answer: () => meetings } });
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10, mcpTransport: fake.transport });
    const proposals: unknown[] = [];
    const propose: AnyAriaTool = {
      name: "propose_timesheet",
      description: "Propose the day.",
      parameters: z.object({ entries: z.array(z.unknown()) }),
      readOnly: true,
      handler: ({ entries }: { entries: unknown[] }) => {
        proposals.push(entries);
        return { accepted: true };
      },
    };
    provider.script(
      { toolCalls: [{ name: "Work-IQ-Calendar-ListCalendarView", input: {} }, { name: "Work-IQ-Calendar-CreateEvent", input: {} }], costUsd: 0.01 },
      { toolCalls: [{ name: "propose_timesheet", input: { entries: [] } }], costUsd: 0.01 },
      { text: "Drafted.", costUsd: 0.01 },
    );
    const results: Array<[string, unknown]> = [];
    const used: number[] = [];

    const result = await native.runTimekeeper({
      sessionId: "helper-tk",
      model: "anthropic/fake-light",
      systemPrompt: "Prepare the timesheet.",
      prompt: "Prepare 2026-10-23.",
      tools: [propose],
      availableTools: ["custom:*", "mcp:Work-IQ-Calendar-ListCalendarView", "mcp:Work-IQ-Calendar-CreateEvent"],
      disabledMcpServers: [],
      mcpServers: { "Work IQ Calendar": command("calendar") },
      // The Timekeeper's policy reads only: the write is refused, and never reaches the server.
      policy: { decide: (ask: PermissionAsk) => (ask.kind === "mcp" && ask.tool === "Work-IQ-Calendar-ListCalendarView" ? { approve: true } : { approve: false, reason: "read only" }) },
      onMcpToolResult: (name, raw) => void results.push([name, raw]),
      onUsage: (nano) => void used.push(nano),
    });

    expect(result).toEqual({ ok: true });
    expect(fake.calls.map((c) => c.tool)).toEqual(["ListCalendarView"]);
    expect(results.map(([name]) => name)).toEqual(["Work-IQ-Calendar-ListCalendarView"]);
    const whole = (results[0]![1] as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(whole)).toEqual(meetings);
    const copy = provider.requests[1]!.messages.at(-1)!.parts[0] as { content: string };
    expect(copy.content).toContain("[ARIA cut the rest of this result:");
    expect(copy.content.length).toBeLessThan(whole.length);
    expect(proposals).toEqual([[]]);
    // $0.03 at 10 AI credits per dollar.
    expect(used.reduce((a, b) => a + b, 0)).toBe(300_000_000);
    expect(fake.open()).toBe(0);
  });
});

describe("a conversation on ARIA's own runtime with MCP servers", () => {
  it("opens its servers at its first turn, says which it couldn't reach, and lets go of them when it disconnects", async () => {
    const fake = servers({ "Acme Cloud": ACME });
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10, mcpTransport: fake.transport });
    const events: RuntimeEvent[] = [];
    let idle!: () => void;
    let turnEnded = new Promise<void>((resolve) => (idle = resolve));
    const handle = await native.openConductor({
      sessionId: "conductor-1",
      name: "ARIA",
      workingDirectory: ".",
      model: "anthropic/fake-light",
      systemPrompt: "You are ARIA.",
      tools: [],
      availableTools: ["custom:*", "mcp:Acme-Cloud-list_issues", "mcp:Gone-list"],
      disabledMcpServers: [],
      mcpServers: { "Acme Cloud": command("acme"), Gone: command("gone") },
      policy: { decide: () => ({ approve: true }) },
      onEvent: (event) => {
        events.push(event);
        if (event.type === "idle") idle();
      },
    });
    expect(fake.started).toEqual([]);

    provider.script({ toolCalls: [{ name: "Acme-Cloud-list_issues", input: {} }] }, { text: "Two issues." });
    await handle.send("What's open?");
    await turnEnded;
    expect(events).toContainEqual({ type: "warning", warningType: "mcp", message: "ARIA couldn't reach Gone, so its tools are left out: spawn Gone ENOENT" });
    expect(fake.calls).toHaveLength(1);
    expect(fake.open()).toBe(1);

    // The next turn uses the same connection.
    turnEnded = new Promise<void>((resolve) => (idle = resolve));
    provider.script({ text: "Still two." });
    await handle.send("And now?");
    await turnEnded;
    expect(fake.started).toEqual(["Acme Cloud"]);

    await handle.disconnect();
    expect(fake.open()).toBe(0);
  });
});
