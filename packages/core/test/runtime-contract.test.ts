/**
 * The runtime contract (docs/standalone-harness-plan.md, Phase 0): what every AgentRuntime does the same way, so ARIA's
 * own runtime can take a kind of session over from Copilot's without the rest of ARIA noticing. One suite, run on:
 *
 * - `FakeRuntime`, the scripted runtime the other tests use;
 * - `CopilotRuntime` on a stand-in for the SDK client, which plays a scripted model the way the runtime reports one
 *   (SDK events, its permission request for a custom tool, the tool's handler);
 * - `RoutingRuntime`, sending every session to Copilot's runtime (ARIA today) or every one to a native runtime;
 * - `NativeRuntime`, ARIA's own, on its loop with a scripted model (Phase 1).
 *
 * It covers what Phases 1 to 3 move (the summaries, the Conductor) and what a Timekeeper run cost; workers join the
 * contract with Phase 4.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CopilotClient } from "@github/copilot-sdk";
import type { TranscriptEntry } from "@aria/protocol";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { RuntimeAttachment } from "../src/attachments.ts";
import { CopilotRuntime } from "../src/runtime/copilot.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { NativeRuntime } from "../src/runtime/native/runtime.ts";
import { ScriptedProvider } from "../src/runtime/native/scripted.ts";
import { RoutingRuntime, SESSION_KINDS } from "../src/runtime/routing.ts";
import type { AgentRuntime, AnyAriaTool, ConductorConfig, PermissionAsk, PermissionVerdict, RuntimeEvent } from "../src/runtime/types.ts";

/** What the scripted model does with the next message: calls these tools, then answers. */
interface Reply {
  text: string;
  toolCalls?: Array<{ name: string; args: unknown }>;
  /** What the answer costs, in nano AI credits. */
  nanoAiu?: number;
}

interface Harness {
  name: string;
  /** A model the runtime runs. */
  model: string;
  make(): {
    runtime: AgentRuntime;
    script(reply: Reply): void;
    /** The names of what the model got attached to the last message. */
    attached(): string[];
  };
}

/** The names of these attachments, as the runtime was given them. */
const namesOf = (attachments: readonly RuntimeAttachment[] | undefined): string[] =>
  (attachments ?? []).map((a) => a.displayName || (a.type === "blob" ? "attachment" : path.basename(a.path)));

/** A FakeRuntime whose summaries and Timekeeper runs answer from the same script as its sessions. */
function scriptedFake(models?: FakeRuntime["models"]) {
  const runtime = new FakeRuntime();
  if (models) runtime.models = models;
  runtime.utilityHandler = (request) => {
    const reply = runtime.replies.shift() as Reply | undefined;
    if (reply?.nanoAiu) request.onUsage?.(reply.nanoAiu);
    return { ok: true, text: String(reply?.text ?? "") };
  };
  runtime.timekeeperHandler = (request) => {
    const reply = runtime.replies.shift() as Reply | undefined;
    if (reply?.nanoAiu) request.onUsage?.(reply.nanoAiu);
    return {};
  };
  return {
    runtime,
    script: (reply: Reply) => void runtime.replies.push(reply),
    attached: () => namesOf([...runtime.sessions.values()].at(-1)?.promptAttachments.at(-1)),
  };
}

/**
 * A stand-in for the SDK client: sessions it keeps (so they resume), and a scripted model that answers each message
 * with SDK events. A custom tool asks the session's permission handler unless it skips permission, as the runtime's do.
 */
function copilotStandIn(model: string) {
  const script: Reply[] = [];
  /** What each message came with, as the SDK was given it. */
  const sent: Array<RuntimeAttachment[] | undefined> = [];
  const stored = new Map<string, { id: string; config: Record<string, any>; events: unknown[] }>();
  let n = 0;
  const open = (session: { id: string; config: Record<string, any>; events: unknown[] }) => {
    const emit = (type: string, data: Record<string, unknown>) => {
      const event = { id: `ev-${++n}`, parentId: null, timestamp: new Date().toISOString(), type, data };
      session.events.push(event);
      session.config.onEvent?.(event);
    };
    const play = async (prompt: string, attachments?: RuntimeAttachment[]) => {
      emit("user.message", { content: prompt, ...(attachments ? { attachments } : {}) });
      emit("assistant.turn_start", { turnId: `turn-${n}` });
      const reply = script.shift() ?? { text: `echo: ${prompt}` };
      for (const call of reply.toolCalls ?? []) {
        const toolCallId = `call-${++n}`;
        emit("tool.execution_start", { toolCallId, toolName: call.name, arguments: call.args });
        const tool = (session.config.tools ?? []).find((t: { name: string }) => t.name === call.name);
        let done: Record<string, unknown>;
        if (!tool) {
          done = { success: false, error: { message: "no such tool" } };
        } else {
          const permission = tool.skipPermission ? { kind: "approve-once" } : await session.config.onPermissionRequest({ kind: "custom-tool", toolName: call.name, toolCallId, args: call.args }, { sessionId: session.id });
          if (permission.kind !== "approve-once") {
            done = { success: false, error: { message: permission.feedback ?? permission.kind } };
          } else {
            try {
              done = { success: true, result: { content: JSON.stringify(await tool.handler(call.args, { sessionId: session.id, toolCallId, toolName: call.name, arguments: call.args })) } };
            } catch (error) {
              done = { success: false, error: { message: (error as Error).message } };
            }
          }
        }
        emit("tool.execution_complete", { toolCallId, ...done });
      }
      emit("assistant.message", { messageId: `msg-${++n}`, content: reply.text, model: session.config.model });
      if (reply.nanoAiu) emit("assistant.usage", { model: session.config.model, copilotUsage: { totalNanoAiu: reply.nanoAiu } });
      emit("session.idle", {});
    };
    return {
      sessionId: session.id,
      // A read session (the Timekeeper's) waits for its MCP servers before it sends: here there are none.
      rpc: { mcp: { list: async () => ({ servers: [] }) } },
      send: async ({ prompt, attachments }: { prompt: string; attachments?: RuntimeAttachment[] }) => {
        sent.push(attachments);
        setTimeout(() => void play(prompt, attachments), 0);
        return `msg-${n}`;
      },
      sendAndWait: async ({ prompt }: { prompt: string }) => {
        await play(prompt);
        return undefined;
      },
      getEvents: async () => [...session.events],
      setModel: async (next: string) => {
        session.config.model = next;
      },
      setTools: async (tools: unknown[]) => {
        session.config.tools = tools;
      },
      abort: async () => {},
      disconnect: async () => {},
    };
  };
  const client = {
    start: async () => {},
    stop: async () => [],
    forceStop: async () => {},
    ping: async () => ({ message: "pong" }),
    listModels: async () => [{ id: model, name: "Claude (stand-in)", supportedReasoningEfforts: ["low", "high"], policy: { state: "enabled" } }],
    rpc: { models: { list: async () => ({ models: [] }), getBuiltInCatalog: async () => ({ models: [{ id: model }] }) } },
    getSessionMetadata: async (id: string) => (stored.has(id) ? { sessionId: id } : undefined),
    createSession: async (config: Record<string, any>) => {
      const session = { id: config.sessionId as string, config, events: [] };
      stored.set(session.id, session);
      return open(session);
    },
    resumeSession: async (id: string, config: Record<string, any>) => {
      const session = stored.get(id);
      if (!session) throw new Error(`stand-in: no session ${id}`);
      session.config = config;
      return open(session);
    },
    deleteSession: async (id: string) => {
      stored.delete(id);
    },
  };
  return { client: client as unknown as CopilotClient, script: (reply: Reply) => void script.push(reply), attached: () => namesOf(sent.at(-1)) };
}

/** The names of what ARIA's own runtime attached to the last message it sent the model, from the parts it sent. */
function nativeAttached(provider: ScriptedProvider): string[] {
  const message = provider.requests.at(-1)?.messages.findLast((m) => m.role === "user");
  return (message?.parts ?? []).flatMap((part) => {
    if (part.type === "image" || part.type === "document") return part.name ? [part.name] : [];
    const file = part.type === "text" ? /^<attached_file name="([^"]+)"/.exec(part.text)?.[1] : undefined;
    return file ? [file] : [];
  });
}

const NATIVE_MODEL = "anthropic/fake-light";

const HARNESSES: Harness[] = [
  { name: "FakeRuntime", model: "fake-light", make: () => scriptedFake() },
  {
    name: "CopilotRuntime (stand-in SDK client)",
    model: "claude-haiku-5.5",
    make: () => {
      const { client, script, attached } = copilotStandIn("claude-haiku-5.5");
      return { runtime: new CopilotRuntime(() => client), script, attached };
    },
  },
  {
    name: "RoutingRuntime, every session on Copilot's",
    model: "fake-light",
    make: () => {
      const copilot = scriptedFake();
      return { runtime: new RoutingRuntime({ copilot: copilot.runtime }), script: copilot.script, attached: copilot.attached };
    },
  },
  {
    name: "RoutingRuntime, every session on a native runtime",
    model: NATIVE_MODEL,
    make: () => {
      const native = scriptedFake([{ id: NATIVE_MODEL, name: "Fake Light (native)", efforts: ["low", "high"], enabled: true }]);
      return {
        runtime: new RoutingRuntime({ copilot: new FakeRuntime(), native: native.runtime, nativeKinds: SESSION_KINDS }),
        script: native.script,
        attached: native.attached,
      };
    },
  },
  {
    name: "NativeRuntime (scripted model)",
    model: NATIVE_MODEL,
    make: () => {
      const provider = new ScriptedProvider();
      // One AI credit per dollar: a reply's cost in nano AI credits is its cost in nano dollars.
      const runtime = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
      const script = (reply: Reply) => {
        if (reply.toolCalls?.length) provider.script({ toolCalls: reply.toolCalls.map((call) => ({ name: call.name, input: call.args })) });
        provider.script({ text: reply.text, costUsd: (reply.nanoAiu ?? 0) / 1e9 });
      };
      return { runtime, script, attached: () => nativeAttached(provider) };
    },
  },
];

/** A 1x1 PNG. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** A Conductor's config, and what it saw: its events and the policy's asks. */
function conductor(model: string, sessionId: string, options: { tools?: AnyAriaTool[]; verdict?: PermissionVerdict } = {}) {
  const events: RuntimeEvent[] = [];
  const asks: PermissionAsk[] = [];
  const config: ConductorConfig = {
    sessionId,
    name: "ARIA",
    model,
    workingDirectory: process.cwd(),
    systemPrompt: "You are ARIA.",
    tools: options.tools ?? [],
    availableTools: [],
    disabledMcpServers: [],
    policy: {
      decide: (ask) => {
        asks.push(ask);
        return options.verdict ?? { approve: true };
      },
    },
    onEvent: (event) => void events.push(event),
  };
  const idles = () => events.filter((event) => event.type === "idle").length;
  return { config, events, asks, idles };
}

/** ARIA's own tools: one that only reads, one that changes something (so it asks first). */
function tools() {
  const notes: string[] = [];
  const read: AnyAriaTool = { name: "list_notes", description: "Lists the notes.", parameters: z.object({}), readOnly: true, handler: () => ({ notes }) };
  const write: AnyAriaTool = {
    name: "add_note",
    description: "Adds a note.",
    parameters: z.object({ text: z.string() }),
    readOnly: false,
    handler: (args: { text: string }) => {
      notes.push(args.text);
      return { added: args.text };
    },
  };
  return { notes, all: [read, write] };
}

const kinds = (entries: TranscriptEntry[]) => entries.map((entry) => entry.kind);

describe.each(HARNESSES)("the runtime contract: $name", (harness) => {
  it("is alive once started, and not once stopped", async () => {
    const { runtime } = harness.make();
    await runtime.start();
    expect(await runtime.isAlive()).toBe(true);
    await runtime.stop();
    expect(await runtime.isAlive()).toBe(false);
  });

  it("lists models, each with an id, a name, its efforts and whether it's enabled", async () => {
    const { runtime } = harness.make();
    await runtime.start();
    const models = await runtime.listModels();
    expect(models.find((model) => model.id === harness.model)).toMatchObject({ enabled: true });
    for (const model of models) {
      expect(model).toMatchObject({ id: expect.any(String), name: expect.any(String), efforts: expect.any(Array), enabled: expect.any(Boolean) });
    }
  });

  it("creates a session it doesn't have, resumes one it has, and says which", async () => {
    const { runtime } = harness.make();
    await runtime.start();
    expect(await runtime.sessionExists("aria-conductor")).toBe(false);
    const created = await runtime.openConductor(conductor(harness.model, "aria-conductor").config);
    expect(created).toMatchObject({ sessionId: "aria-conductor", resumed: false });
    expect(await runtime.sessionExists("aria-conductor")).toBe(true);
    await created.disconnect();
    const resumed = await runtime.openConductor(conductor(harness.model, "aria-conductor").config);
    expect(resumed).toMatchObject({ sessionId: "aria-conductor", resumed: true });
  });

  it("answers a message with a message, then idle, and keeps both in its history", async () => {
    const { runtime, script } = harness.make();
    await runtime.start();
    const { config, events, idles } = conductor(harness.model, "aria-conductor");
    const handle = await runtime.openConductor(config);
    script({ text: "Three meetings today." });
    await handle.send("What's on today?");
    await vi.waitFor(() => expect(idles()).toBe(1));
    const answer = events.filter((event) => event.type === "message");
    expect(answer).toEqual([expect.objectContaining({ text: "Three meetings today." })]);
    expect(events.map((event) => event.type).filter((type) => type === "turn_start" || type === "message" || type === "idle")).toEqual(["turn_start", "message", "idle"]);
    const history = await handle.getTranscript();
    expect(history.filter((entry) => entry.kind === "user" || entry.kind === "assistant").map((entry) => [entry.kind, (entry as { text: string }).text])).toEqual([
      ["user", "What's on today?"],
      ["assistant", "Three meetings today."],
    ]);
    // What arrived live is what the history holds.
    const live = new Map(events.flatMap((event) => (event.type === "transcript" ? event.entries : [])).map((entry) => [entry.id, entry]));
    expect(kinds([...live.values()])).toEqual(kinds(history));
  });

  it("gives the model what you attach, and keeps it on your message in its history", async () => {
    const { runtime, script, attached } = harness.make();
    await runtime.start();
    const dir = mkdtempSync(path.join(os.tmpdir(), "aria-contract-"));
    try {
      const picture = path.join(dir, "pixel.png");
      const notes = path.join(dir, "notes.txt");
      writeFileSync(picture, PIXEL);
      writeFileSync(notes, "Ship on Friday.");
      const { config, idles } = conductor(harness.model, "aria-conductor");
      const handle = await runtime.openConductor(config);
      script({ text: "A pixel, and a note to ship on Friday." });
      await handle.send("What are these?", [
        { type: "file", path: picture },
        { type: "file", path: notes },
      ]);
      await vi.waitFor(() => expect(idles()).toBe(1));
      expect(attached()).toEqual(["pixel.png", "notes.txt"]);
      const user = (await handle.getTranscript()).find((entry) => entry.kind === "user");
      expect(user).toMatchObject({
        text: "What are these?",
        attachments: [
          { kind: "image", name: "pixel.png", path: picture, mimeType: "image/png" },
          { kind: "file", name: "notes.txt", path: notes, mimeType: "text/plain" },
        ],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("runs ARIA's own tools: one that changes something only after the policy approves it", async () => {
    const { runtime, script } = harness.make();
    await runtime.start();
    const { notes, all } = tools();
    const { config, events, asks, idles } = conductor(harness.model, "aria-conductor", { tools: all });
    const handle = await runtime.openConductor(config);
    script({ text: "Noted.", toolCalls: [{ name: "list_notes", args: {} }, { name: "add_note", args: { text: "Call Ann" } }] });
    await handle.send("Remember to call Ann.");
    await vi.waitFor(() => expect(idles()).toBe(1));
    expect(notes).toEqual(["Call Ann"]);
    // Only the tool that changes something asked.
    expect(asks).toEqual([{ kind: "custom-tool", tool: "add_note" }]);
    const steps = events.filter((event) => event.type === "tool_start" || event.type === "tool_end").map((event) => (event.type === "tool_start" ? `start ${event.toolName}` : `end ${event.success}`));
    expect(steps).toEqual(["start list_notes", "end true", "start add_note", "end true"]);
    const history = await handle.getTranscript();
    expect(history.filter((entry) => entry.kind === "tool").map((entry) => [(entry as { name: string }).name, (entry as { success?: boolean }).success])).toEqual([
      ["list_notes", true],
      ["add_note", true],
    ]);
  });

  it("doesn't run a tool the policy refuses, and the turn goes on", async () => {
    const { runtime, script } = harness.make();
    await runtime.start();
    const { notes, all } = tools();
    const { config, events, idles } = conductor(harness.model, "aria-conductor", { tools: all, verdict: { approve: false, reason: "Not now." } });
    const handle = await runtime.openConductor(config);
    script({ text: "I couldn't add it.", toolCalls: [{ name: "add_note", args: { text: "Call Ann" } }] });
    await handle.send("Remember to call Ann.");
    await vi.waitFor(() => expect(idles()).toBe(1));
    expect(notes).toEqual([]);
    expect(events.filter((event) => event.type === "tool_end")).toEqual([expect.objectContaining({ success: false })]);
    expect(events.filter((event) => event.type === "message")).toEqual([expect.objectContaining({ text: "I couldn't add it." })]);
  });

  it("deletes a session", async () => {
    const { runtime } = harness.make();
    await runtime.start();
    await (await runtime.openConductor(conductor(harness.model, "aria-conductor").config)).disconnect();
    await runtime.deleteSession("aria-conductor");
    expect(await runtime.sessionExists("aria-conductor")).toBe(false);
  });

  it("writes a summary with the Utility model, and leaves no session behind", async () => {
    const { runtime, script } = harness.make();
    await runtime.start();
    script({ text: "A quiet morning: two reviews wait." });
    const result = await runtime.runUtilitySummary!({
      sessionId: "aria-integrations-summary",
      model: harness.model,
      systemPrompt: "Summarize.",
      prompt: "2 review requests.",
      disabledMcpServers: [],
    });
    expect(result).toEqual({ ok: true, text: "A quiet morning: two reviews wait." });
    expect(await runtime.sessionExists("aria-integrations-summary")).toBe(false);
  });

  it("says what a summary cost, for the daily budget", async () => {
    const { runtime, script } = harness.make();
    await runtime.start();
    script({ text: "Nothing new.", nanoAiu: 2_000 });
    const usage: number[] = [];
    await runtime.runUtilitySummary!({
      sessionId: "aria-integrations-summary",
      model: harness.model,
      systemPrompt: "Summarize.",
      prompt: "Nothing.",
      disabledMcpServers: [],
      onUsage: (nanoAiu) => usage.push(nanoAiu),
    });
    expect(usage.reduce((sum, nano) => sum + nano, 0)).toBe(2_000);
  });

  it("says what a Timekeeper run cost, for the daily budget", async () => {
    const { runtime, script } = harness.make();
    await runtime.start();
    script({ text: "Drafted.", nanoAiu: 3_000 });
    const usage: number[] = [];
    const result = await runtime.runTimekeeper({
      sessionId: "aria-integrations-timekeeper",
      model: harness.model,
      systemPrompt: "Draft the day.",
      prompt: "2026-10-23",
      tools: [],
      availableTools: [],
      disabledMcpServers: [],
      policy: { decide: () => ({ approve: true }) },
      onUsage: (nanoAiu) => usage.push(nanoAiu),
    });
    expect(result).toEqual({ ok: true });
    expect(usage.reduce((sum, nano) => sum + nano, 0)).toBe(3_000);
  });
});
