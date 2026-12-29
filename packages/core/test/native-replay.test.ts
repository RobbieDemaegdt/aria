/**
 * Replaying a conversation on ARIA's own runtime (preserved thinking): Anthropic binds each thinking block to the system
 * prompt, the tools and the messages sent before it, and refuses a conversation where those changed. The stand-in client
 * here keeps what each block was written after and compares it with what's replayed. Offline: no model is asked.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NativeRuntime } from "../src/index.ts";
import { AnthropicProvider, type AnthropicClientLike } from "../src/runtime/native/anthropic.ts";
import { addedLines, nextPrefix } from "../src/runtime/native/prefix.ts";
import { MemorySessionStore } from "../src/runtime/native/sessions.ts";
import type { ConductorConfig, RuntimeEvent } from "../src/runtime/types.ts";

type Body = Parameters<AnthropicClientLike["beta"]["messages"]["stream"]>[0];

/** A client that signs each answer's thinking with what came before it, and checks that on every later request. */
function checkingClient() {
  const bodies: Body[] = [];
  const boundTo = new Map<string, string>();
  /** For each request, how many replayed thinking blocks no longer matched. */
  const mismatches: number[] = [];
  let inputTokens = 100;
  const before = (body: Body, messages: number) => JSON.stringify([body.system, body.tools ?? [], body.messages.slice(0, messages)]);
  const client: AnthropicClientLike = {
    beta: {
      messages: {
        stream(body) {
          const sent = structuredClone(body);
          bodies.push(sent);
          let broken = 0;
          sent.messages.forEach((message, index) => {
            if (message.role !== "assistant" || !Array.isArray(message.content)) return;
            for (const block of message.content) if (block.type === "thinking" && boundTo.get(block.signature) !== before(sent, index)) broken++;
          });
          mismatches.push(broken);
          const signature = `sig-${bodies.length}`;
          boundTo.set(signature, before(sent, sent.messages.length));
          return {
            on: () => undefined,
            finalMessage: async () =>
              ({
                model: sent.model,
                stop_reason: "end_turn",
                content: [
                  { type: "thinking", thinking: "", signature },
                  { type: "text", text: `Answer ${bodies.length}.` },
                ],
                usage: { input_tokens: inputTokens, output_tokens: 10 },
                input_transformations: Array.from({ length: broken }, () => ({ type: "thinking_dropped", reason: "prefix_binding_mismatch", path: "messages.1.content.0" })),
              }) as unknown as Anthropic.Beta.Messages.BetaMessage,
          };
        },
      },
    },
  };
  return { client, bodies, mismatches, fillUp: (tokens: number) => void (inputTokens = tokens) };
}

const PROMPT = ["You are ARIA.", "Notes from the user", "---", "- Prefers short answers.", "---"].join("\n");

function setup() {
  const store = new MemorySessionStore();
  const api = checkingClient();
  const logs: string[] = [];
  const events: RuntimeEvent[] = [];
  let idle = 0;
  const config: ConductorConfig = {
    sessionId: "aria-conductor",
    name: "ARIA",
    model: "anthropic/claude-haiku-5-5",
    workingDirectory: process.cwd(),
    systemPrompt: PROMPT,
    tools: [],
    availableTools: [],
    disabledMcpServers: [],
    policy: { decide: () => ({ approve: true }) },
    onEvent: (event) => {
      events.push(event);
      if (event.type === "idle") idle++;
    },
  };
  /** A runtime on the same store, as after ARIA restarts, with the conversation open. */
  const open = async (over: Partial<ConductorConfig> = {}) => {
    const runtime = new NativeRuntime({ providers: [new AnthropicProvider(() => api.client)], creditsPerUsd: 1, sessions: store, log: (line) => logs.push(line) });
    await runtime.start();
    const handle = await runtime.openConductor({ ...config, ...over });
    return {
      runtime,
      say: async (text: string) => {
        const done = idle + 1;
        await handle.send(text);
        await vi.waitFor(() => expect(idle).toBe(done), { interval: 2 });
        expect(events.filter((e) => e.type === "error")).toEqual([]);
      },
    };
  };
  return { open, api, logs, config };
}

const systemText = (body: Body) => (body.system as Array<{ text: string }>).map((block) => block.text).join("\n");
const systemMessages = (body: Body) => body.messages.filter((m) => m.role === "system").map((m) => m.content as string);

describe("a conversation replayed to Anthropic", () => {
  afterEach(() => void vi.useRealTimers());

  it("keeps the prompt it started with across a new day, a saved memory and a restart, and says what's new after your message", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
    const { open, api, logs } = setup();
    const first = await open();
    await first.say("Hello");

    vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    await first.say("Good morning");
    expect(api.bodies[1]!.system).toEqual(api.bodies[0]!.system);
    expect(api.bodies[1]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "system"]);
    expect(systemMessages(api.bodies[1]!)).toEqual([expect.stringContaining("Today is Tuesday 8 December 2026")]);

    // A memory saved: the engine opens the conversation again with the new prompt.
    const grown = PROMPT.replace("- Prefers short answers.", "- Prefers tabs.\n- Prefers short answers.");
    const reopened = await open({ systemPrompt: grown });
    await reopened.say("And now?");
    const third = api.bodies[2]!;
    expect(third.system).toEqual(api.bodies[0]!.system);
    expect(systemMessages(third)).toHaveLength(2);
    expect(systemMessages(third)[1]).toContain("- Prefers tabs.");
    expect(systemMessages(third)[1]).not.toContain("Today is");

    // Nothing new: nothing more is said.
    await reopened.say("Thanks");
    expect(systemMessages(api.bodies[3]!)).toHaveLength(2);

    expect(api.mismatches).toEqual([0, 0, 0, 0]);
    expect(logs).toEqual([]);
  });

  it("starts from the new prompt when a memory is forgotten, so it's no longer sent, and asks for the old thinking to be dropped", async () => {
    const { open, api, logs } = setup();
    const grown = PROMPT.replace("- Prefers short answers.", "- The door code is 4711.\n- Prefers short answers.");
    await (await open()).say("Hello");
    await (await open({ systemPrompt: grown })).say("Remember the door code");
    const forgotten = await open();
    await forgotten.say("Forget it");
    const third = api.bodies[2]!;
    expect(JSON.stringify([third.system, systemMessages(third)])).not.toContain("4711");
    expect(systemText(third)).toContain("- Prefers short answers.");
    expect(third.thinking).toEqual({ type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
    expect(api.mismatches[2]).toBeGreaterThan(0);
    expect(logs).toEqual([expect.stringContaining("earlier thinking blocks")]);
    // What's written from then on checks out again.
    await forgotten.say("Good");
    expect(systemText(api.bodies[3]!)).not.toContain("4711");
    expect(api.bodies[3]!.system).toEqual(third.system);
  });

  it("starts from the current prompt after the conversation was summarized", async () => {
    const { open, api } = setup();
    const first = await open();
    api.fillUp(200_000);
    await first.say("A long one");
    api.fillUp(100);
    const grown = `${PROMPT}\n- Added later.`;
    const reopened = await open({ systemPrompt: grown });
    await reopened.say("Next");
    const last = api.bodies.at(-1)!;
    expect(systemText(last)).toContain("- Added later.");
    expect(last.messages.map((m) => m.role)).toEqual(["user"]);
    await reopened.say("Again");
    expect(api.mismatches.at(-1)).toBe(0);
  });
});

describe("what a turn says about a changed prompt", () => {
  it("finds the added lines, and none when a line went or changed", () => {
    expect(addedLines("a\nb", "a\nnew\nb\nmore")).toEqual(["new", "more"]);
    expect(addedLines("a\nb", "a\nb")).toEqual([]);
    expect(addedLines("a\nb", "a\nc")).toBeUndefined();
    expect(addedLines("a\nb", "b\na")).toBeUndefined();
  });

  it("starts with what's current when nothing was sent yet", () => {
    const current = { system: "a", environment: "e" };
    expect(nextPrefix(undefined, current)).toEqual({ prefix: { ...current, latest: current }, restarted: false });
  });
});
