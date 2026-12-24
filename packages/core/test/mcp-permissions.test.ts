/**
 * Every MCP call of a task's session, and of ARIA's own, goes to its policy, also a tool its server marks read-only
 * (PLAN.md §4.8, D95). Against a stand-in SDK client that handles an MCP call as the bundled runtime (1.0.98) does: it
 * runs `onPreToolUse`; with no answer from it, a read-only tool gets no permission request and any other one of kind
 * `mcp`; after `ask` there is one of kind `hook` instead; after `allow` there is none. A tool `availableTools` doesn't
 * name doesn't exist. Your rules, the scopes from them and both policies are ARIA's own.
 */
import type { CopilotClient, PermissionRequest, SessionEvent } from "@github/copilot-sdk";
import { describe, expect, it, vi } from "vitest";
import { ConductorPolicy } from "../src/conductor/policy.ts";
import { computeScopes, EMPTY_CATALOG, mergeCatalog, type StoredRule } from "../src/integrations/rules.ts";
import { serverWirePrefix } from "../src/integrations/scope.ts";
import { DEFAULT_RULES } from "../src/policy/defaults.ts";
import { decideWorker, MAX_SHOWN_ARGS, type PolicyDecision, type WorkerPolicyContext } from "../src/policy/worker.ts";
import { CopilotRuntime } from "../src/runtime/copilot.ts";
import { describePermission, TranscriptMapper } from "../src/runtime/sdk-transcript.ts";
import type { PermissionAsk, PolicyDecider, WorkerConfig } from "../src/runtime/types.ts";

interface Tool {
  server: string;
  tool: string;
  /** The server marks it `readOnlyHint: true`. */
  readOnly: boolean;
}

const SERVER = "Acme Tickets";
const wire = (t: Pick<Tool, "server" | "tool">) => `${serverWirePrefix(t.server)}${t.tool}`;
const make = (tool: string, readOnly: boolean): Tool => ({ server: SERVER, tool, readOnly });

const READ_ONLY_ASK = make("get_ticket", true);
const PLAIN_ASK = make("list_tickets", false);
const WRITE_ASK = make("create_ticket", false);
const READ_ONLY_AUTO = make("search_tickets", true);
const PLAIN_AUTO = make("count_tickets", false);
const OFF = make("show_ticket", true);
const TOOLS = [READ_ONLY_ASK, PLAIN_ASK, WRITE_ASK, READ_ONLY_AUTO, PLAIN_AUTO, OFF];

const rule = (t: Tool, scope: StoredRule["scope"], effect: StoredRule["effect"]): StoredRule => ({ server: t.server, wireName: wire(t), scope, effect });
const RULES: StoredRule[] = [
  rule(READ_ONLY_ASK, "tasks", "ask"),
  rule(PLAIN_ASK, "tasks", "ask"),
  rule(WRITE_ASK, "tasks", "ask"),
  rule(READ_ONLY_AUTO, "tasks", "auto"),
  rule(PLAIN_AUTO, "tasks", "auto"),
  rule(OFF, "tasks", "never"),
];

const catalog = mergeCatalog(
  EMPTY_CATALOG,
  { servers: [{ name: SERVER, status: "connected", source: "user" }], tools: TOOLS.map((t) => ({ name: wire(t), server: t.server, tool: t.tool })) },
  1_000,
);
const scopesOf = (rules: StoredRule[]) => computeScopes(catalog, rules);

/** The SDK client and one session, which call tools the way the runtime does. */
function runtimeClient(tools: Tool[], options: { exists?: boolean; listed?: (tool: Tool) => boolean } = {}) {
  let config: Record<string, any> = {};
  let calls = 0;
  const requests: PermissionRequest[] = [];
  const session = {
    sessionId: "aria-task-1",
    rpc: {
      options: { update: vi.fn(async () => ({ success: true })) },
      mode: { set: vi.fn(async () => ({})) },
      agent: { list: vi.fn(async () => ({ agents: [] })) },
      tools: {
        updateSubagentSettings: vi.fn(async () => ({})),
        getCurrentMetadata: vi.fn(async () => ({
          tools: tools.filter((t) => options.listed?.(t) ?? true).map((t) => ({ name: wire(t), description: "", mcpServerName: t.server, mcpToolName: t.tool })),
        })),
      },
      mcp: {
        list: vi.fn(async () => ({ servers: [...new Set(tools.map((t) => t.server))].map((name) => ({ name, status: "connected" })) })),
        listTools: vi.fn(async ({ serverName }: { serverName: string }) => ({ tools: tools.filter((t) => t.server === serverName).map((t) => ({ name: t.tool })) })),
      },
    },
    disconnect: vi.fn(async () => {}),
  };
  const opened = vi.fn(async (c: Record<string, any>) => {
    config = c;
    return session;
  });
  const client = {
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => []),
    forceStop: vi.fn(async () => {}),
    getSessionMetadata: vi.fn(async () => (options.exists ? {} : undefined)),
    createSession: vi.fn(opened),
    resumeSession: vi.fn(async (_id: string, c: Record<string, any>) => opened(c)),
    rpc: {},
  };

  /** One call of an MCP tool: whether it ran. */
  async function call(tool: Tool, args: Record<string, unknown> = {}): Promise<boolean> {
    const name = wire(tool);
    if (!config.availableTools.includes(`mcp:${name}`)) return false;
    const toolCallId = `call-${++calls}`;
    const hook = await config.hooks?.onPreToolUse?.({ toolName: name, toolArgs: args }, { sessionId: session.sessionId });
    if (hook?.permissionDecision === "deny") return false;
    if (hook?.permissionDecision === "allow") return true;
    let request: PermissionRequest | undefined;
    if (hook?.permissionDecision === "ask") request = { kind: "hook", toolName: name, toolArgs: args, toolCallId, hookMessage: hook.permissionDecisionReason } as PermissionRequest;
    else if (!tool.readOnly) request = { kind: "mcp", serverName: tool.server, toolName: name, toolTitle: name, args, readOnly: false, toolCallId } as PermissionRequest;
    if (!request) return true;
    requests.push(request);
    return (await config.onPermissionRequest(request, { sessionId: session.sessionId })).kind === "approve-once";
  }

  return { client, call, requests, config: () => config };
}

/** ARIA's worker policy with your rules, as `TaskManager.policyFor` runs it; `user` answers its cards. */
function workerPolicy(rules: () => StoredRule[], user: () => boolean = () => true) {
  const asks: PermissionAsk[] = [];
  const cards: string[] = [];
  const decisions: PolicyDecision["effect"][] = [];
  const policy: PolicyDecider = {
    decide: (ask) => {
      asks.push(ask);
      const context: WorkerPolicyContext = { worktree: "C:\\wt\\x", sandboxed: true, readTools: new Set(), rules: DEFAULT_RULES, grants: [], mcp: (s, w) => scopesOf(rules()).lookup("tasks", s, w) };
      const decision = decideWorker(ask, context);
      decisions.push(decision.effect);
      if (decision.effect === "auto") return { approve: true };
      if (decision.effect === "never") return { approve: false, reason: decision.reason };
      cards.push(decision.request.what);
      return user() ? { approve: true } : { approve: false, reason: "The user said no." };
    },
  };
  return { policy, asks, cards, decisions };
}

function workerConfig(policy: PolicyDecider, extra: Partial<WorkerConfig> = {}): WorkerConfig {
  return {
    sessionId: "aria-task-1",
    name: "ARIA · Task",
    model: "claude-haiku-5.5",
    mode: "autopilot",
    workingDirectory: "C:\\wt\\x",
    availableTools: ["builtin:view", "builtin:powershell", ...scopesOf(RULES).tasks.availableTools.filter((t) => t.startsWith("mcp:")), "custom:fetch_ref"],
    disabledMcpServers: [],
    policy,
    onQuestion: async () => ({ answer: "", wasFreeform: true }),
    onPlan: async () => ({ approved: true }),
    onEvent: () => {},
    ...extra,
  };
}

async function openWorker(runtime: ReturnType<typeof runtimeClient>, policy: PolicyDecider, extra: Partial<WorkerConfig> = {}) {
  const copilot = new CopilotRuntime(() => runtime.client as unknown as CopilotClient);
  await copilot.start();
  return copilot.openWorker(workerConfig(policy, extra));
}

describe("a task's MCP calls", () => {
  it.each([
    ["a new session", false],
    ["a resumed session", true],
  ])("asks about a read-only tool ruled Ask, with its arguments, in %s", async (_name, exists) => {
    const runtime = runtimeClient(TOOLS, { exists });
    let answer = false;
    const { policy, asks, cards } = workerPolicy(() => RULES, () => answer);
    const handle = await openWorker(runtime, policy);
    expect(handle.resumed).toBe(exists);
    expect(runtime.client.resumeSession).toHaveBeenCalledTimes(exists ? 1 : 0);

    expect(await runtime.call(READ_ONLY_ASK, { id: 7 })).toBe(false);
    answer = true;
    expect(await runtime.call(READ_ONLY_ASK, { id: 8 })).toBe(true);
    expect(runtime.requests).toHaveLength(2);
    expect(asks).toEqual([
      { kind: "mcp", server: SERVER, tool: wire(READ_ONLY_ASK), args: { id: 7 } },
      { kind: "mcp", server: SERVER, tool: wire(READ_ONLY_ASK), args: { id: 8 } },
    ]);
    expect(cards[0]).toBe(`${wire(READ_ONLY_ASK)}\n{\n "id": 7\n}`);
  });

  it.each([
    ["read-only, ruled Ask", READ_ONLY_ASK, "ask"],
    ["not marked, ruled Ask", PLAIN_ASK, "ask"],
    ["a write, ruled Ask", WRITE_ASK, "ask"],
    ["read-only, ruled Auto", READ_ONLY_AUTO, "auto"],
    ["not marked, ruled Auto", PLAIN_AUTO, "auto"],
  ] as const)("asks the policy exactly once about a tool that is %s", async (_name, tool, effect) => {
    const runtime = runtimeClient(TOOLS);
    const { policy, asks, decisions } = workerPolicy(() => RULES);
    await openWorker(runtime, policy);
    expect(await runtime.call(tool, { q: "a" })).toBe(true);
    expect(runtime.requests).toHaveLength(1);
    expect(asks).toEqual([{ kind: "mcp", server: SERVER, tool: wire(tool), args: { q: "a" } }]);
    expect(decisions).toEqual([effect]);
  });

  it("refuses a read-only tool turned off after the session opened, and arguments a card can't show", async () => {
    const runtime = runtimeClient(TOOLS);
    let rules = RULES;
    const { policy, cards, decisions } = workerPolicy(() => rules);
    await openWorker(runtime, policy);

    expect(await runtime.call(READ_ONLY_ASK, { note: "x".repeat(MAX_SHOWN_ARGS) })).toBe(false);
    rules = [...RULES.filter((r) => r.wireName !== wire(READ_ONLY_AUTO)), rule(READ_ONLY_AUTO, "tasks", "never")];
    expect(await runtime.call(READ_ONLY_AUTO)).toBe(false);
    expect(decisions).toEqual(["never", "never"]);
    expect(cards).toEqual([]);
  });

  // The root agent's list lacks a tool only a sub-agent has (a restricted custom agent).
  it("finds the server of a tool the root agent's list lacks by asking the servers", async () => {
    // "Acme-" also starts the wire name, but that server has no such tool.
    const other: Tool = { server: "Acme", tool: "get_project", readOnly: true };
    const runtime = runtimeClient([...TOOLS, other], { listed: () => false });
    const { policy, asks } = workerPolicy(() => RULES);
    await openWorker(runtime, policy);

    expect(await runtime.call(READ_ONLY_ASK)).toBe(true);
    expect(asks).toEqual([{ kind: "mcp", server: SERVER, tool: wire(READ_ONLY_ASK), args: {} }]);
  });

  it.each([
    ["two servers have it under one wire name", [...TOOLS, { server: "Acme", tool: "Tickets-get_ticket", readOnly: true }]],
    ["no server has it", TOOLS.filter((t) => t !== READ_ONLY_ASK)],
  ])("refuses a tool when %s and the root agent's list lacks it", async (_name, tools) => {
    const runtime = runtimeClient(tools, { listed: () => false });
    const { policy, asks, cards } = workerPolicy(() => RULES);
    await openWorker(runtime, policy);

    expect(await runtime.call(READ_ONLY_ASK)).toBe(false);
    expect(asks).toEqual([{ kind: "other", detail: wire(READ_ONLY_ASK) }]);
    expect(cards).toEqual([]);
  });

  it("leaves every other tool to the runtime's own requests, and never answers for the policy", async () => {
    const runtime = runtimeClient(TOOLS);
    const { policy, asks } = workerPolicy(() => RULES);
    await openWorker(runtime, policy);
    const hook = (toolName: string) => runtime.config().hooks.onPreToolUse({ toolName, toolArgs: {} }, { sessionId: "aria-task-1" });

    // An `ask` here would replace the typed request (the shell's command, the file's path) that the policy reads.
    for (const name of ["powershell", "view", "create", "task", "fetch_ref", wire(OFF)]) expect(await hook(name)).toBeUndefined();
    expect(await hook(wire(READ_ONLY_AUTO))).toMatchObject({ permissionDecision: "ask" });
    // A request from some other hook about a tool that isn't MCP stays refused.
    expect(await runtime.config().onPermissionRequest({ kind: "hook", toolName: "powershell", toolArgs: {} })).toMatchObject({ kind: "reject" });
    expect(asks).toEqual([{ kind: "other", detail: "hook" }]);
    expect(describePermission({ kind: "hook", toolName: wire(READ_ONLY_ASK) })).toBe(`Use ${wire(READ_ONLY_ASK)}`);
  });
});

describe("the transcript of a call the hook asked about", () => {
  const requested = (requestId: string, permissionRequest: Record<string, unknown>, resolvedByHook?: true) =>
    ({ type: "permission.requested", id: requestId, timestamp: "2026-12-24T10:00:00.000Z", data: { requestId, permissionRequest, ...(resolvedByHook ? { resolvedByHook } : {}) } }) as unknown as SessionEvent;
  const completed = (requestId: string) =>
    ({ type: "permission.completed", id: `${requestId}-done`, timestamp: "2026-12-24T10:00:01.000Z", data: { requestId, result: { kind: "approved" } } }) as unknown as SessionEvent;
  const byHook = { kind: "hook", toolName: wire(READ_ONLY_ASK), toolCallId: "call-1" };
  // What the runtime sends after it: the call once more, as an `mcp` request the hook resolved.
  const again = { kind: "mcp", toolName: wire(READ_ONLY_ASK), toolCallId: "call-1" };

  it.each([
    ["live", true],
    ["read back", false],
  ])("is one line per call, %s", (_name, live) => {
    const mapper = new TranscriptMapper({ live });
    const entries = [requested("p1", byHook), completed("p1"), requested("p2", again, true), completed("p2")].flatMap((e) => mapper.apply(e));
    expect(entries.map((e) => e.id)).toEqual(["p1", "p1"]);
    expect(entries.at(-1)).toMatchObject({ kind: "permission", detail: `Use ${wire(READ_ONLY_ASK)}`, approved: true, toolCallId: "call-1" });
  });

  it("still shows a request some other hook resolved", () => {
    const mapper = new TranscriptMapper({ live: true });
    expect([requested("p1", again, true), completed("p1")].flatMap((e) => mapper.apply(e))).toHaveLength(2);
  });
});

describe("ARIA's own session", () => {
  it.each([
    ["a new session", false],
    ["a resumed session", true],
  ])("asks its policy about a read-only tool, so a rule changed since it opened counts, in %s", async (_name, exists) => {
    const runtime = runtimeClient(TOOLS, { exists });
    let rules: StoredRule[] = [];
    const conductor = new ConductorPolicy({ mcp: (s, w) => scopesOf(rules).lookup("aria", s, w), readableRoots: () => [] });
    const decide = vi.fn((ask: PermissionAsk) => conductor.decide(ask));
    const copilot = new CopilotRuntime(() => runtime.client as unknown as CopilotClient);
    await copilot.start();
    await copilot.openConductor({
      sessionId: "aria-conductor",
      name: "ARIA",
      model: "claude-haiku-5.5",
      workingDirectory: "C:\\Work",
      systemPrompt: "",
      tools: [],
      availableTools: scopesOf(rules).aria.availableTools,
      disabledMcpServers: [],
      policy: { decide },
      onEvent: () => {},
    });
    expect(runtime.client.resumeSession).toHaveBeenCalledTimes(exists ? 1 : 0);

    expect(await runtime.call(READ_ONLY_AUTO)).toBe(true);
    rules = [rule(READ_ONLY_AUTO, "aria", "never")];
    expect(await runtime.call(READ_ONLY_AUTO)).toBe(false);
    expect(decide).toHaveBeenCalledTimes(2);
    expect(runtime.requests).toHaveLength(2);
  });
});
