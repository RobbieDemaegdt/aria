/**
 * Checks against the real Claude API what ARIA's own runtime counts on when it replays a conversation (preserved
 * thinking; native/prefix.ts). The unit tests can only stand in for Anthropic; this asks it. It needs a key, and costs
 * well under one US cent (Claude Haiku 5.5, a few short requests). The key is read from the environment and not printed.
 *
 *   ANTHROPIC_API_KEY=... npx -y tsx@4.23.15 packages/core/scripts/check-thinking-replay.ts
 */
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicProvider, type AnthropicClientLike } from "../src/runtime/native/anthropic.ts";
import { NativeRuntime } from "../src/runtime/native/runtime.ts";
import { MemorySessionStore } from "../src/runtime/native/sessions.ts";
import type { ConductorConfig, RuntimeEvent } from "../src/runtime/types.ts";

type Messages = Anthropic.Beta.Messages.BetaMessageParam[];

const MODEL = "claude-haiku-5-5";
const PUZZLE = "Three boxes hold 27 marbles. The second holds twice the first, the third three more than the second. How many in each? Work it out carefully.";
const client = new Anthropic();
let failed = false;

function report(ok: boolean, what: string, detail = ""): void {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `\n      ${detail}` : ""}`);
}

function ask(system: string, messages: Messages, onMismatch: "error" | "drop_block") {
  return client.beta.messages.create({
    model: MODEL,
    max_tokens: 8_000,
    system,
    messages,
    output_config: { effort: "high" },
    thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: onMismatch } },
    betas: ["thinking-binding-controls-2026-08-01"],
  });
}

async function theApi(): Promise<void> {
  console.log("The API itself");
  const monday = "Today is Monday.";
  const first: Messages = [{ role: "user", content: PUZZLE }];
  const answer = await ask(monday, first, "error");
  if (!answer.content.some((block) => block.type === "thinking")) {
    report(false, "the answer has a thinking block to replay", "None came back, so the rest would show nothing. Run it again.");
    return;
  }
  const history: Messages = [...first, { role: "assistant", content: answer.content }, { role: "user", content: "And in total?" }];

  try {
    await ask("Today is Tuesday.", history, "error");
    report(false, "a changed system prompt is refused (the bug)", "It was accepted.");
  } catch (error) {
    const refused = error instanceof Anthropic.BadRequestError;
    report(refused, "a changed system prompt is refused (the bug)", (error as Error).message.slice(0, 200));
  }

  const appended = await ask(monday, [...history, { role: "system", content: "Today is Tuesday." }], "error");
  report(appended.stop_reason !== null, "the same prompt with the change appended is accepted (the fix)");

  const dropped = await ask("Today is Tuesday.", history, "drop_block");
  const drops = dropped.input_transformations?.filter((entry) => entry.type === "thinking_dropped") ?? [];
  report(drops.length > 0, "with drop_block a changed prompt is answered without the old thinking (the safety net)", `${drops.length} block(s) dropped`);
}

/** ARIA's own runtime with its real Anthropic provider: a conversation whose prompt grows, then loses a line. */
async function theRuntime(): Promise<void> {
  console.log("\nARIA's own runtime");
  let thought = 0;
  const counting = (): AnthropicClientLike => ({
    beta: {
      messages: {
        stream(body, options) {
          const stream = client.beta.messages.stream(body, options);
          return {
            on: (event, listener) => stream.on(event, listener),
            finalMessage: async () => {
              const message = await stream.finalMessage();
              if (message.content.some((block) => block.type === "thinking")) thought++;
              return message;
            },
          };
        },
      },
    },
  });
  const logs: string[] = [];
  const events: RuntimeEvent[] = [];
  const runtime = new NativeRuntime({ providers: [new AnthropicProvider(counting)], creditsPerUsd: 1, sessions: new MemorySessionStore(), log: (line) => logs.push(line) });
  await runtime.start();
  const config: ConductorConfig = {
    sessionId: "check",
    name: "Check",
    model: `anthropic/${MODEL}`,
    reasoningEffort: "high",
    workingDirectory: process.cwd(),
    systemPrompt: "You are a careful assistant.",
    tools: [],
    availableTools: [],
    disabledMcpServers: [],
    policy: { decide: () => ({ approve: false, reason: "Not in this check." }) },
    onEvent: (event) => void events.push(event),
  };
  let turns = 0;
  const say = async (systemPrompt: string, text: string): Promise<string | undefined> => {
    const handle = await runtime.openConductor({ ...config, systemPrompt });
    const turn = ++turns;
    await handle.send(text);
    while (events.filter((event) => event.type === "idle").length < turn) await new Promise((resolve) => setTimeout(resolve, 100));
    const error = events.find((event) => event.type === "error");
    return error?.type === "error" ? error.message : undefined;
  };

  const grown = "You are a careful assistant.\nAnswer in one short sentence.";
  let error = await say(config.systemPrompt, PUZZLE);
  report(!error, "first turn", error);
  error = await say(grown, "Now with 45 marbles.");
  report(!error && logs.length === 0, "a line added to the prompt keeps the earlier thinking", error ?? logs.join(" "));
  error = await say("You are a careful assistant.", "Now with 63 marbles.");
  report(!error && (thought === 0 || logs.length > 0), "a line removed is answered without the old thinking, not refused", error ?? (thought === 0 ? "No thinking came back to drop." : logs.join(" ")));
  await runtime.stop();
}

try {
  await theApi();
  await theRuntime();
} catch (error) {
  report(false, "the check ran to the end", (error as Error).message);
}
process.exitCode = failed ? 1 : 0;
