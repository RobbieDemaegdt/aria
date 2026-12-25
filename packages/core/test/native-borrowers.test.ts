/**
 * The sessions that borrow the Conductor's model (docs/standalone-harness-plan.md, Phase 3). An approved call on a server
 * only Copilot's runtime reaches runs in a session of its own there (`runMcpAction`: a card's Send, a timesheet's
 * submit), on the Conductor's model. With the Conductor on ARIA's own runtime, that's the same model on Copilot's, else
 * Copilot's default for the Conductor (`AriaEngine.actionModel`). Offline: Copilot's runtime is the fake one, ARIA's
 * own runs on a scripted model.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine, NativeRuntime, RoutingRuntime, ScriptedProvider } from "../src/index.ts";
import type { ServerEntry, ToolEntry } from "../src/integrations/scope.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import type { ProviderModel } from "../src/runtime/native/model.ts";
import type { SessionKind } from "../src/runtime/routing.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A server only Copilot's runtime reaches (in your Copilot CLI setup, not ARIA's), with a write. */
const SERVERS: ServerEntry[] = [{ name: "Acme", status: "connected", source: "user", url: "https://tracker.example/mcp" }];
const TOOLS: ToolEntry[] = [
  { name: "Acme-list_my_issues", server: "Acme", tool: "list_my_issues", description: "Reads issues." },
  {
    name: "Acme-create_issues",
    server: "Acme",
    tool: "create_issues",
    description: "Creates issues.",
    inputSchema: { type: "object", properties: { issuesJson: { type: "string" } }, required: ["issuesJson"], additionalProperties: false },
  },
];

/**
 * ARIA's own models: `fake-strong` (Copilot's runtime has it too, as `fake-strong`) and `native-only` (only here).
 * Copilot's (the fake runtime's) are `fake-light`, `fake-strong` and a disabled one.
 */
const NATIVE_MODELS: ProviderModel[] = [
  { id: "fake-strong", name: "Fake Strong (native)", category: "powerful", efforts: ["low", "high"], inputUsd: 5, outputUsd: 25 },
  { id: "native-only", name: "Native Only", category: "lightweight", efforts: [], inputUsd: 0.5, outputUsd: 1 },
];

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function start(nativeKinds: SessionKind[]) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "aria-native-borrowers-"));
  temps.push(dataDir);
  const copilot = new FakeRuntime();
  copilot.inventoryResult = { servers: structuredClone(SERVERS), tools: structuredClone(TOOLS) };
  const provider = new ScriptedProvider("anthropic", NATIVE_MODELS);
  const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10 });
  const engine = new AriaEngine({ dataDir, runtime: new RoutingRuntime({ copilot, native, nativeKinds }), projectRoots: [], resumeSettleMs: 10 });
  engines.push(engine);
  await engine.start();
  return { engine, copilot, provider };
}

/** The native Conductor proposes a write on Acme, and you press Send: what Copilot's runtime was asked to run it with. */
async function proposeAndSend(engine: AriaEngine, provider: ScriptedProvider, copilot: FakeRuntime) {
  const issues = JSON.stringify([{ Title: "Fix login" }]);
  provider.script(
    { toolCalls: [{ name: "request_action", input: { server: "Acme", tool: "create_issues", title: "Create issue: Fix login", args: { issuesJson: issues } } }] },
    { text: "Proposed." },
  );
  await engine.sendMessage("Open an issue for the login bug.");
  const card = () => engine.getState().timeline.find((item) => item.kind === "card" && item.cardType === "action_request");
  await until(() => card() !== undefined);
  const proposed = card()!;
  if (proposed.kind !== "card" || proposed.cardType !== "action_request") throw new Error("expected an action card");
  copilot.mcpResults["Acme-create_issues"] = { created: [{ ID: "300111" }] };
  await engine.confirmAction({ cardId: proposed.id, revision: proposed.payload.revision });
  expect(copilot.actionCalls).toHaveLength(1);
  expect(copilot.actionCalls[0]).toMatchObject({ server: "Acme", wireName: "Acme-create_issues", args: { issuesJson: issues } });
  // The Conductor's turns ran on ARIA's own runtime.
  expect(provider.requests.length).toBeGreaterThan(0);
  return copilot.actionCalls[0]!;
}

describe("the sessions that borrow the Conductor's model", () => {
  it("with the Conductor on ARIA's own runtime, an approved call on a server only Copilot's reaches runs on the same model there, at the Conductor's effort", async () => {
    const { engine, copilot, provider } = await start(["conductor"]);
    await engine.setConductorModel({ model: "anthropic/fake-strong", reasoningEffort: "high" });
    expect(engine.actionModel()).toEqual({ model: "fake-strong", reasoningEffort: "high" });
    const call = await proposeAndSend(engine, provider, copilot);
    expect(call).toMatchObject({ model: "fake-strong", reasoningEffort: "high" });
  });

  it("when Copilot's runtime doesn't have the Conductor's model, on Copilot's default for the Conductor", async () => {
    const { engine, copilot, provider } = await start(["conductor"]);
    await engine.setConductorModel({ model: "anthropic/native-only" });
    // The cheapest usable lightweight model, as a Conductor with no model picked gets, at its own default effort.
    const borrowed = engine.actionModel();
    expect(borrowed.model).toBe("fake-light");
    const call = await proposeAndSend(engine, provider, copilot);
    expect(call.model).toBe("fake-light");
    expect(call.reasoningEffort).toBe(borrowed.reasoningEffort);
  });

  it("with the Conductor on Copilot's runtime, it's the Conductor's model, as before", async () => {
    const { engine } = await start([]);
    await engine.setConductorModel({ model: "fake-strong", reasoningEffort: "medium" });
    expect(engine.actionModel()).toEqual(engine.conductorSettings());
    expect(engine.actionModel()).toEqual({ model: "fake-strong", reasoningEffort: "medium" });
  });

  it("writes an email reply where Utility summaries run, on the Conductor's model there, or that runtime's default", async () => {
    const model = (engine: AriaEngine) => (engine.proactive as unknown as { deps: { draftModel(): { model: string; reasoningEffort?: string } | undefined } }).deps.draftModel();
    const { engine } = await start(["conductor"]);
    await engine.setConductorModel({ model: "anthropic/fake-strong", reasoningEffort: "high" });
    expect(model(engine)).toEqual({ model: "fake-strong", reasoningEffort: "high" });
    await engine.setConductorModel({ model: "anthropic/native-only" });
    expect(model(engine)?.model).toBe("fake-light");
    // The other way round: the Conductor on Copilot's, summaries on ARIA's own.
    const other = await start(["utility"]);
    await other.engine.setConductorModel({ model: "fake-strong", reasoningEffort: "high" });
    expect(model(other.engine)).toEqual({ model: "anthropic/fake-strong", reasoningEffort: "high" });
  });
});
