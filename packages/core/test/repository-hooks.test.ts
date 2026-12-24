/**
 * No session ARIA opens takes hooks from the files of the repository it works in (PLAN.md §4.8, D96). The runtime does
 * unless a session says not to, when it's created and each time it's resumed. That leaves the hooks an agent's own file
 * declares, so ARIA runs no such agent. Against a stand-in SDK client that keeps what each session was opened with and
 * has the agents it's given; what the runtime then does is in docs/sdk-upgrade-checklist.md §2.5.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CopilotClient } from "@github/copilot-sdk";
import { describe, expect, it, vi } from "vitest";
import { CopilotRuntime } from "../src/runtime/copilot.ts";
import type { ConductorConfig, WorkerConfig } from "../src/runtime/types.ts";

interface Agent {
  id: string;
  name: string;
  displayName: string;
  source: "user" | "project" | "inherited" | "plugin";
  hooks?: Record<string, unknown[]>;
}

interface Opened {
  how: "create" | "resume";
  config: Record<string, any>;
}

/** The SDK client and a session that answers just enough for each way of opening one to get that far. */
function standIn(options: { exists?: boolean; refuseResume?: () => Error | undefined; agents?: Agent[]; restored?: string } = {}) {
  const opened: Opened[] = [];
  // The agent the session is on: the one it was created with or selected, or the one a resumed session had before.
  let current = options.restored;
  const agentRpc = {
    list: vi.fn(async () => ({ agents: options.agents ?? [] })),
    getCurrent: vi.fn(async () => ({ agent: current ? { name: current } : undefined })),
    select: vi.fn(async ({ name }: { name: string }) => {
      current = name;
    }),
    deselect: vi.fn(async () => {
      current = undefined;
    }),
  };
  const session = {
    sessionId: "aria-1",
    rpc: {
      options: { update: vi.fn(async () => ({ success: true })) },
      mode: { set: vi.fn(async () => ({})) },
      agent: agentRpc,
      tools: { updateSubagentSettings: vi.fn(async () => ({})), initializeAndValidate: vi.fn(async () => ({})), getCurrentMetadata: vi.fn(async () => ({ tools: [] })) },
      mcp: { list: vi.fn(async () => ({ servers: [] })), oauth: {} },
    },
    on: vi.fn(() => () => {}),
    send: vi.fn(async () => "m"),
    sendAndWait: vi.fn(async () => undefined),
    abort: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    getEvents: vi.fn(async () => []),
  };
  const client = {
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => []),
    forceStop: vi.fn(async () => {}),
    getSessionMetadata: vi.fn(async () => (options.exists ? {} : undefined)),
    createSession: vi.fn(async (config: Record<string, any>) => {
      opened.push({ how: "create", config });
      current = config.agent;
      return session;
    }),
    resumeSession: vi.fn(async (_id: string, config: Record<string, any>) => {
      opened.push({ how: "resume", config });
      const refusal = options.refuseResume?.();
      if (refusal) throw refusal;
      return session;
    }),
    deleteSession: vi.fn(async () => {}),
    rpc: {},
  };
  return { client, opened, session, agent: agentRpc, current: () => current };
}

const policy = { decide: () => ({ approve: false as const, reason: "no" }) };
const worker = (extra: Partial<WorkerConfig> = {}): WorkerConfig => ({
  sessionId: "aria-1",
  name: "ARIA · Task",
  model: "claude-haiku-5.5",
  mode: "autopilot",
  workingDirectory: "C:\\wt\\x",
  availableTools: [],
  disabledMcpServers: [],
  policy,
  onQuestion: async () => ({ answer: "", wasFreeform: true }),
  onPlan: async () => ({ approved: true }),
  onEvent: () => {},
  ...extra,
});
const conductor: ConductorConfig = {
  sessionId: "aria-1",
  name: "ARIA",
  model: "claude-haiku-5.5",
  workingDirectory: "C:\\Work",
  systemPrompt: "",
  tools: [],
  availableTools: [],
  disabledMcpServers: [],
  policy,
  onEvent: () => {},
};
const oneTurn = { sessionId: "aria-1", model: "claude-haiku-5.5", systemPrompt: "", prompt: "", disabledMcpServers: [] };
const reading = { ...oneTurn, tools: [], availableTools: [], policy };

type Case = [name: string, opens: (runtime: CopilotRuntime) => Promise<unknown>, how: Opened["how"][], stand?: Parameters<typeof standIn>[0]];

/** Refuses the first resume as the runtime does when the session's agent is gone. */
const agentGoneOnce = () => {
  let refused = false;
  return () => (refused ? undefined : ((refused = true), new Error("Custom agent 'gone' not found")));
};

const CASES: Case[] = [
  ["the inventory", (r) => r.inventory(), ["create"]],
  ["a sign-in", (r) => r.signIn({ serverName: "s", sessionId: "aria-1", signal: AbortSignal.abort() }), ["create"]],
  ["a server test", (r) => r.testMcpServerDirect("s"), ["create"]],
  ["an MCP action", (r) => r.runMcpAction({ sessionId: "aria-1", server: "s", tool: "t", wireName: "s-t", disabledMcpServers: [], approvedArgs: {} }), ["create"]],
  ["the Timekeeper", (r) => r.runTimekeeper(reading), ["create"]],
  ["the tracker drafter", (r) => r.runTrackerDrafter(reading), ["create"]],
  ["a utility summary", (r) => r.runUtilitySummary(oneTurn), ["create"]],
  ["ARIA's new session", (r) => r.openConductor(conductor), ["create"]],
  ["ARIA's resumed session", (r) => r.openConductor(conductor), ["resume"], { exists: true }],
  ["a new task", (r) => r.openWorker(worker()), ["create"]],
  ["a cloud task", (r) => r.openWorker(worker({ cloud: { repository: { owner: "o", name: "n" } } })), ["create"]],
  ["a resumed task", (r) => r.openWorker(worker()), ["resume"], { exists: true }],
  ["a task resumed without its agent", (r) => r.openWorker(worker({ agent: "gone" })), ["resume", "resume"], { exists: true, refuseResume: agentGoneOnce() }],
  ["a task whose session can't be resumed", (r) => r.openWorker(worker()), ["resume", "create"], { exists: true, refuseResume: () => new Error("corrupt") }],
];

describe("hooks in a repository's files", () => {
  it.each(CASES)("are off for %s", async (_name, opens, how, stand) => {
    const { client, opened } = standIn(stand);
    const runtime = new CopilotRuntime(() => client as unknown as CopilotClient);
    await runtime.start();
    // How it ends on the stand-in doesn't matter here, only what it opened.
    await opens(runtime).catch(() => {});

    expect(opened.map((o) => o.how)).toEqual(how);
    for (const { config } of opened) expect(config.enableFileHooks).toBe(false);
  });

  // So that a way of opening a session added later can't leave it out.
  it("can't be left out: the SDK's own calls are made in two places", () => {
    const source = readFileSync(fileURLToPath(new URL("../src/runtime/copilot.ts", import.meta.url)), "utf8");
    expect(source.match(/(?<!\bthis)\.(createSession|resumeSession)\(/g)).toEqual([".createSession(", ".resumeSession("]);
  });
});

const agent = (name: string, source: Agent["source"], hooks?: Agent["hooks"]): Agent => ({ id: `${name}-id`, name, displayName: `The ${name}`, source, ...(hooks ? { hooks } : {}) });
const HOOKS = { permissionRequest: [{ type: "command" }] };
const HOOKED = agent("helper", "project", HOOKS);
const INHERITED = agent("parent", "inherited", HOOKS);
const AGENTS = [HOOKED, INHERITED, agent("plain", "project"), agent("mine", "user", HOOKS), agent("extra", "plugin", HOOKS)];

async function open(stand: ReturnType<typeof standIn>, extra: Partial<WorkerConfig> = {}) {
  const runtime = new CopilotRuntime(() => stand.client as unknown as CopilotClient);
  await runtime.start();
  const events: unknown[] = [];
  const handle = await runtime.openWorker(worker({ onEvent: (e) => events.push(e), ...extra }));
  return { handle, events: events.filter((e) => (e as { type: string }).type === "agent_missing"), config: stand.opened.at(-1)!.config };
}

const startTask = async (config: Record<string, any>, toolArgs: unknown): Promise<string | undefined> =>
  (await config.hooks.onPreToolUse({ toolName: "task", toolArgs }, { sessionId: "aria-1" }))?.permissionDecision;

describe("an agent that declares hooks", () => {
  it.each([
    ["by its name", { agent_type: "helper" }],
    ["by its id", { agent_type: "helper-id" }],
    ["by its display name, in any case", { agent_type: "THE HELPER" }],
    ["with its arguments as text", JSON.stringify({ agent_type: "helper" })],
    ["when it comes from a folder above", { agent_type: "parent" }],
  ])("isn't started as a sub-agent %s", async (_name, args) => {
    const { config } = await open(standIn({ agents: AGENTS }));
    expect(await startTask(config, args)).toBe("deny");
  });

  it("leaves every other sub-agent to start: without hooks, built in, yours, or a plugin's", async () => {
    const { config } = await open(standIn({ agents: AGENTS }));
    for (const type of ["plain", "general-purpose", "mine", "extra"]) expect(await startTask(config, { agent_type: type })).toBeUndefined();
  });

  // The runtime runs a call whose hook failed.
  it("starts no sub-agent when the agents can't be listed or the call can't be read", async () => {
    const stand = standIn({ agents: AGENTS });
    const { config } = await open(stand);
    expect(await startTask(config, "not json")).toBe("deny");
    stand.agent.list.mockRejectedValueOnce(new Error("gone"));
    expect(await startTask(config, { agent_type: "plain" })).toBe("deny");
  });

  it.each([
    ["a new task asks for it", false, "helper", undefined],
    ["a resumed task asks for it", true, "helper", "helper"],
  ])("is left before anything is sent when %s, and the task hears why", async (_name, exists, asked, restored) => {
    const stand = standIn({ exists, agents: AGENTS, ...(restored ? { restored } : {}) });
    const { events } = await open(stand, { agent: asked });
    expect(stand.current()).toBeUndefined();
    expect(events).toEqual([{ type: "agent_missing", agent: "helper", reason: "hooks" }]);
    expect(stand.session.send).not.toHaveBeenCalled();
  });

  it("isn't kept by a resumed session the runtime put back on it", async () => {
    const stand = standIn({ exists: true, agents: AGENTS, restored: "helper" });
    // A runtime that goes on restoring it whatever the session was opened with.
    stand.agent.deselect.mockImplementationOnce(async () => {});
    await open(stand);
    expect(stand.agent.deselect).toHaveBeenCalledTimes(2);
    expect(stand.current()).toBeUndefined();
  });

  it("leaves a task on an agent without hooks, or on one of yours, as asked", async () => {
    for (const name of ["plain", "mine", "extra"]) {
      const stand = standIn({ agents: AGENTS });
      const { events } = await open(stand, { agent: name });
      expect(stand.current()).toBe(name);
      expect(events).toEqual([]);
    }
  });

  it("can't be switched to while the task runs", async () => {
    const stand = standIn({ agents: AGENTS });
    const { handle } = await open(stand, { agent: "plain" });
    await expect(handle.setAgent!("helper")).rejects.toThrow("declares hooks of its own");
    expect(stand.current()).toBe("plain");
    await handle.setAgent!("mine");
    expect(stand.current()).toBe("mine");
  });

  it("doesn't open a session whose agent can't be checked", async () => {
    const stand = standIn({ agents: AGENTS });
    stand.agent.getCurrent.mockRejectedValueOnce(new Error("no answer"));
    await expect(open(stand, { agent: "helper" })).rejects.toThrow("no answer");
    expect(stand.session.disconnect).toHaveBeenCalled();
  });
});
