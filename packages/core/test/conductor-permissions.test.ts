import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem, EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { makeRepo, waitMs } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

function setup(runtime = new FakeRuntime()) {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-cond-perm-"));
  temps.push(base);
  const projects = path.join(base, "GitHub");
  const repo = makeRepo(projects, "Moonrise", "https://github.com/me/moonrise.git");
  const dataDir = path.join(base, "data");
  const engine = new AriaEngine({ dataDir, runtime, projectRoots: [projects], resumeSettleMs: 10, worktreeRoot: path.join(base, "wt") });
  engines.push(engine);
  return { engine, runtime, projects, repo, dataDir };
}

const cardsOf = <T extends CardItem["cardType"]>(engine: AriaEngine, type: T) =>
  engine
    .getState()
    .timeline.filter((i): i is Extract<CardItem, { cardType: T }> => i.kind === "card" && i.cardType === type);

describe("Conductor shell execution & permissions", () => {
  it("auto-runs safe read-only commands and creates a conductor_command card with captured output", async () => {
    const { engine, runtime, repo } = setup();
    runtime.replies.push({
      toolCalls: [
        {
          name: "powershell",
          args: { command: "git status --short", workingDirectory: repo },
          chunks: ["M README.md\n"],
          result: "M README.md\n",
        },
      ],
      text: (_p, results) => `Status: ${String(results[0]).trim()}`,
    });
    await engine.start();
    await engine.sendMessage("check git status");
    await until(() => engine.getState().timeline.some((i) => i.kind === "chat" && i.role === "assistant"));

    const cmdCards = cardsOf(engine, "conductor_command");
    expect(cmdCards).toHaveLength(1);
    expect(cmdCards[0]!.payload).toMatchObject({
      command: "git status --short",
      cwd: repo,
      status: "done",
      output: "M README.md\n",
    });
    expect(cardsOf(engine, "conductor_permission")).toHaveLength(0);
    await engine.stop();
  });

  it("pauses on a conductor_permission card for mutating commands and supports once/session/reject", async () => {
    const { engine, runtime, repo } = setup();
    runtime.replies.push({
      toolCalls: [
        {
          name: "powershell",
          args: { command: "npm test", workingDirectory: repo, description: "Run test suite" },
          result: "All tests passed.",
        },
      ],
      text: (_p, results) => `Done: ${String(results[0])}`,
    });
    await engine.start();
    await engine.sendMessage("run tests");

    await until(() => cardsOf(engine, "conductor_permission").length === 1);
    const permCard = cardsOf(engine, "conductor_permission")[0]!;
    expect(permCard.payload).toMatchObject({
      shortId: "C-1",
      what: "npm test",
      where: repo,
      why: "Run test suite",
    });
    expect(permCard.payload.decision).toBeUndefined();
    expect(permCard.payload.offer).toBeDefined();

    engine.decideConductorPermission({
      cardId: permCard.id,
      permissionId: permCard.payload.permissionId,
      decision: "session",
    });

    await until(() => engine.getState().timeline.some((i) => i.kind === "chat" && i.role === "assistant"));
    const updated = cardsOf(engine, "conductor_permission")[0]!;
    expect(updated.payload).toMatchObject({
      decision: "session",
      commandStatus: "done",
      output: "All tests passed.",
    });
    expect(engine.getState().conductorGrants).toHaveLength(1);

    // Same command in same cwd now runs automatically via session grant.
    runtime.replies.push({
      toolCalls: [{ name: "powershell", args: { command: "npm test", workingDirectory: repo }, result: "Passed again." }],
      text: "Ran automatically.",
    });
    await engine.sendMessage("run tests again");
    await until(() => cardsOf(engine, "conductor_command").length === 1 && engine.getState().status.state === "ready");
    expect(cardsOf(engine, "conductor_permission")).toHaveLength(1);

    // Revoking the grant causes it to prompt again.
    const grantId = engine.getState().conductorGrants![0]!.id;
    engine.revokeConductorGrant(grantId);
    expect(engine.getState().conductorGrants).toHaveLength(0);

    runtime.replies.push({
      toolCalls: [{ name: "powershell", args: { command: "npm test", workingDirectory: repo }, result: "should not run" }],
      text: (_p, results) => JSON.stringify(results[0]),
    });
    await engine.sendMessage("run tests a third time");
    await until(() => cardsOf(engine, "conductor_permission").length === 2);
    const second = cardsOf(engine, "conductor_permission")[1]!;
    engine.decideConductorPermission({
      cardId: second.id,
      permissionId: second.payload.permissionId,
      decision: "reject",
      note: "Skip tests for now",
    });
    await until(() => engine.getState().timeline.filter((i) => i.kind === "chat" && i.role === "assistant").length === 3);
    expect(cardsOf(engine, "conductor_permission")[1]!.payload).toMatchObject({
      decision: "reject",
      note: "Skip tests for now",
    });
    await engine.stop();
  });

  it("releases pending permission cards cleanly on shutdown without hanging", async () => {
    const { engine, runtime, repo } = setup();
    const events: EngineEvent[] = [];
    engine.onEvent((e) => events.push(e));
    runtime.replies.push({
      toolCalls: [{ name: "powershell", args: { command: "npm run build", workingDirectory: repo } }],
      text: "done",
    });
    await engine.start();
    await engine.sendMessage("build it");
    await until(() => cardsOf(engine, "conductor_permission").length === 1);
    const pendingId = cardsOf(engine, "conductor_permission")[0]!.id;
    await engine.stop();
    const expired = events
      .filter((e): e is Extract<EngineEvent, { type: "timeline" }> => e.type === "timeline")
      .map((e) => e.item)
      .filter((i): i is Extract<CardItem, { cardType: "conductor_permission" }> => i.kind === "card" && i.cardType === "conductor_permission" && i.id === pendingId)
      .at(-1);
    expect(expired?.payload.decision).toBe("expired");
  });
});
