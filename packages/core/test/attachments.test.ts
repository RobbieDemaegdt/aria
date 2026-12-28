import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatItem, TranscriptEntry } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  resolveAttachmentPaths,
  sanitizeAttachmentFileName,
  savePastedAttachmentFile,
  toRuntimeAttachments,
} from "../src/attachments.ts";
import { AriaEngine, type EngineOptions } from "../src/engine.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { commitFile, makeRepo, waitMs } from "./helpers.ts";

// Minimal 1x1 transparent PNG
const ONE_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const temps: string[] = [];
const engines: AriaEngine[] = [];

afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function makeTempDir(prefix = "aria-att-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > waitMs(ms)) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

function setupEngine(options: Partial<EngineOptions> = {}) {
  const base = makeTempDir("aria-att-engine-");
  const projects = path.join(base, "GitHub");
  const repo = makeRepo(projects, "Nebula");
  commitFile(repo, "README.md", "# Nebula\n", "Initial commit");
  const runtime = new FakeRuntime();
  const dataDir = path.join(base, "data");
  const engine = new AriaEngine({
    dataDir,
    runtime,
    projectRoots: [projects],
    resumeSettleMs: 10,
    worktreeRoot: path.join(base, "wt"),
    taskSettleMs: 20,
    autopilotGraceMs: 150,
    ...options,
  });
  engines.push(engine);
  return { base, dataDir, repo, runtime, engine };
}

describe("core attachment utilities", () => {
  it("persists pasted images to YYYY-MM subfolder with safe names and inline previewDataUrl", () => {
    const root = makeTempDir();
    const fixedDate = new Date("2026-04-12T10:15:30Z");
    const saved = savePastedAttachmentFile(
      root,
      { dataBase64: ONE_PIXEL_PNG_BASE64, mimeType: "image/png", fileName: "image.png" },
      fixedDate,
    );

    expect(saved.kind).toBe("image");
    expect(saved.mimeType).toBe("image/png");
    expect(saved.name).toMatch(/^screenshot-.*\.png$/);
    expect(existsSync(saved.path)).toBe(true);
    expect(saved.path).toContain("2026-04");
    expect(saved.previewDataUrl).toBe(`data:image/png;base64,${ONE_PIXEL_PNG_BASE64}`);
  });

  it("sanitizes Windows-reserved and traversal filenames safely", () => {
    const now = new Date("2026-04-12T10:15:30Z");
    expect(sanitizeAttachmentFileName("..\\..\\CON.png", "image/png", now)).toMatch(/^file-.*\.png$/);
    expect(sanitizeAttachmentFileName("design:review*v2?.pdf", "application/pdf", now)).toBe("design-review-v2-.pdf");
  });

  it("resolves files, images, and directories while rejecting credential or protected paths", () => {
    const root = makeTempDir();
    const protectedData = path.join(root, "aria-private-data");
    mkdirSync(protectedData, { recursive: true });
    const secretInData = path.join(protectedData, "tokens.json");
    writeFileSync(secretInData, "{}");

    const docsDir = path.join(root, "docs");
    mkdirSync(docsDir, { recursive: true });
    const imgFile = path.join(docsDir, "diagram.png");
    writeFileSync(imgFile, Buffer.from(ONE_PIXEL_PNG_BASE64, "base64"));
    const specFile = path.join(docsDir, "spec.md");
    writeFileSync(specFile, "# Spec\n");

    const resolved = resolveAttachmentPaths([imgFile, specFile, docsDir, imgFile], [protectedData]);
    expect(resolved).toHaveLength(3);
    expect(resolved.map((r) => r.kind)).toEqual(["image", "file", "directory"]);
    expect(resolved[0]?.previewDataUrl).toContain("data:image/png;base64,");
    expect(resolved[1]?.previewDataUrl).toBeUndefined();

    expect(() => resolveAttachmentPaths([secretInData], [protectedData])).toThrow(/credential|private/i);
    expect(() => resolveAttachmentPaths(["relative/file.txt"], [protectedData])).toThrow(/absolute/i);
  });

  it("converts attachments to local file/directory handles or cloud base64 blobs", () => {
    const root = makeTempDir();
    const imgPath = path.join(root, "mock.png");
    writeFileSync(imgPath, Buffer.from(ONE_PIXEL_PNG_BASE64, "base64"));
    const subDir = path.join(root, "subfolder");
    mkdirSync(subDir);

    const local = toRuntimeAttachments([
      { id: "a1", kind: "image", name: "mock.png", path: imgPath, mimeType: "image/png" },
      { id: "a2", kind: "directory", name: "subfolder", path: subDir },
    ]);
    expect(local).toEqual([
      { type: "file", path: imgPath, displayName: "mock.png" },
      { type: "directory", path: subDir, displayName: "subfolder" },
    ]);

    const cloud = toRuntimeAttachments(
      [{ id: "a1", kind: "image", name: "mock.png", path: imgPath, mimeType: "image/png" }],
      { cloud: true },
    );
    expect(cloud).toEqual([
      { type: "blob", data: ONE_PIXEL_PNG_BASE64, mimeType: "image/png", displayName: "mock.png" },
    ]);

    expect(() =>
      toRuntimeAttachments([{ id: "a2", kind: "directory", name: "subfolder", path: subDir }], { cloud: true }),
    ).toThrow(/cannot be uploaded directly to a cloud session/i);
  });
});

describe("AriaEngine end-to-end attachment support", () => {
  it("starts no task that would get to read ARIA's own data or your credentials, however it's asked", async () => {
    const { base, engine } = setupEngine();
    await engine.start();
    const repoId = engine.getState().projects[0]!.id;
    const own = engine.logDir();
    const near = path.join(base, "notes.txt");
    writeFileSync(near, "notes");
    for (const secret of [own, path.dirname(own)]) {
      await expect(engine.startTask({ repoId, brief: "Read it", allowedPaths: [near, secret] }), secret).rejects.toThrow("ARIA's own data");
      await expect(engine.startTask({ repoId, brief: "Read it", files: ["README.md", secret] }), secret).rejects.toThrow("ARIA's own data");
      await expect((async () => engine.addPcRoot(secret))(), secret).rejects.toThrow("holds passwords or keys");
    }
    expect(engine.getState().tasks).toEqual([]);
    const task = await engine.startTask({ repoId, brief: "Read it", allowedPaths: [near] });
    expect(task.allowedPaths).toEqual([near]);
  });

  it("supports attachment-only ARIA chat messages, preview security gating, and clean Inspector digest splitting", async () => {
    const { base, runtime, engine } = setupEngine();
    await engine.start();

    // Unattached arbitrary disk image cannot be read through getAttachmentPreview
    const strayImg = path.join(base, "stray.png");
    writeFileSync(strayImg, Buffer.from(ONE_PIXEL_PNG_BASE64, "base64"));
    expect(engine.getAttachmentPreview(strayImg)).toBeNull();

    // Pasted attachment is saved under .aria/attachments and immediately allowed for preview
    const pasted = engine.savePastedAttachment({
      dataBase64: ONE_PIXEL_PNG_BASE64,
      mimeType: "image/png",
      fileName: "ui-bug.png",
    });
    expect(engine.getAttachmentPreview(pasted.path)).toBe(`data:image/png;base64,${ONE_PIXEL_PNG_BASE64}`);

    // Create a pending task update so the next chat message includes a <updates> digest block
    runtime.workerScripts.push({ steps: [{ question: "Which theme?" }, { complete: "Done." }] });
    const repoId = engine.getState().projects[0]!.id;
    const task = await engine.startTask({ repoId, brief: "Theme check" });
    await until(() => engine.getState().tasks.find((t) => t.id === task.id)?.state === "waiting_input");

    const assistantBefore = engine
      .getState()
      .timeline.filter((i): i is ChatItem => i.kind === "chat" && i.role === "assistant").length;

    const { previewDataUrl: _p, ...wireItem } = pasted;
    await engine.sendMessage("", { attachments: [wireItem] });

    await until(() => {
      const count = engine
        .getState()
        .timeline.filter((i): i is ChatItem => i.kind === "chat" && i.role === "assistant").length;
      return count > assistantBefore && engine.getState().status.state === "ready";
    });

    const userChats = engine
      .getState()
      .timeline.filter((i): i is ChatItem => i.kind === "chat" && i.role === "user");
    const lastUserChat = userChats.at(-1)!;
    expect(lastUserChat.content).toBe("");
    expect(lastUserChat.attachments).toHaveLength(1);
    expect(lastUserChat.attachments?.[0]?.name).toBe("ui-bug.png");

    // Conductor handle received native SDK file attachment
    const conductor = [...runtime.sessions.values()].at(-1)!;
    expect(conductor.promptAttachments.at(-1)).toEqual([
      { type: "file", path: pasted.path, displayName: "ui-bug.png" },
    ]);

    // Inspector splits <updates> and <attached_files> cleanly without leaking internal tags into entry.text
    const inspector = await engine.conductorTranscript({});
    const userEntries = inspector.entries.filter(
      (e): e is Extract<TranscriptEntry, { kind: "user" }> => e.kind === "user" && !e.source,
    );
    const lastEntry = userEntries.at(-1)!;
    expect(lastEntry.text).toBe("");
    expect(lastEntry.digest).toContain("<pending>");
    expect(lastEntry.attachments?.[0]?.name).toBe("ui-bug.png");
  });

  it("forwards attachments across startTask, messageTask, @mention, answerQuestion, reviewPlan, and decidePermission", async () => {
    const { base, runtime, engine } = setupEngine();
    await engine.start();

    const externalDir = path.join(base, "external-refs");
    mkdirSync(externalDir, { recursive: true });
    const shot1 = path.join(externalDir, "mockup-1.png");
    const shot2 = path.join(externalDir, "mockup-2.png");
    const shot3 = path.join(externalDir, "plan-notes.png");
    writeFileSync(shot1, Buffer.from(ONE_PIXEL_PNG_BASE64, "base64"));
    writeFileSync(shot2, Buffer.from(ONE_PIXEL_PNG_BASE64, "base64"));
    writeFileSync(shot3, Buffer.from(ONE_PIXEL_PNG_BASE64, "base64"));

    const [att1, att2, att3] = engine.resolveFilePaths([shot1, shot2, shot3]).map(({ previewDataUrl: _p, ...w }) => w);

    runtime.workerScripts.push({
      steps: [
        { question: "What layout?" },
        { plan: "# Plan\n1. Grid", summary: "Build grid layout" },
        { complete: "Implemented layout." },
      ],
    });

    const repoId = engine.getState().projects[0]!.id;
    // Attachment-only task brief!
    const started = await engine.startTask({
      repoId,
      brief: "",
      mode: "plan",
      attachments: [att1!],
    });

    await until(() => engine.getState().tasks.find((t) => t.id === started.id)?.state === "waiting_input");
    const waitingQ = engine.getState().tasks.find((t) => t.id === started.id)!;
    expect(waitingQ.allowedPaths).toContain(att1!.path);

    // Synchronous throw contract preserved when task/question is invalid
    expect(() => engine.answerQuestion("nonexistent-task", "q-1", "hi", true)).toThrow();
    expect(() => engine.decidePermission("nonexistent-task", "perm-1", "reject", "no")).toThrow();

    // Answer question with attachment-only freeform reply and verify sandbox path grant
    await engine.answerQuestion(started.id, waitingQ.question!.id, "", true, [att2!]);

    await until(() => engine.getState().tasks.find((t) => t.id === started.id)?.state === "waiting_plan");
    const waitingPlan = engine.getState().tasks.find((t) => t.id === started.id)!;
    expect(waitingPlan.allowedPaths).toContain(att2!.path);

    // Revise plan with attachment and verify path grant + completion
    await engine.reviewPlan(started.id, waitingPlan.plan!.id, "revise", "Match this reference", [att3!]);
    await until(() => {
      const s = engine.getState().tasks.find((t) => t.id === started.id)?.state;
      return s === "waiting_plan" || s === "done";
    });
    const afterRevise = engine.getState().tasks.find((t) => t.id === started.id)!;
    expect(afterRevise.allowedPaths).toContain(att3!.path);

    if (afterRevise.state === "waiting_plan" && afterRevise.plan) {
      await engine.reviewPlan(started.id, afterRevise.plan.id, "autopilot");
    }
    await until(() => engine.getState().tasks.find((t) => t.id === started.id)?.state === "done");

    // Follow-up message via @slug with attachment-only continues the finished task
    runtime.workerScripts.push({ steps: [{ complete: "Follow-up applied." }] });
    await engine.sendMessage(`@${started.slug}`, { attachments: [att1!] });
    await until(() => engine.getState().tasks.find((t) => t.id === started.id)?.state === "done");

    const transcript = await engine.getTranscriptPage({ taskId: started.id });
    const withAttachments = transcript.entries.filter(
      (e): e is Extract<TranscriptEntry, { kind: "user" }> => e.kind === "user" && Boolean(e.attachments?.length),
    );
    expect(withAttachments.length).toBeGreaterThanOrEqual(2);
    expect(withAttachments[0]?.attachments?.[0]?.name).toBe("mockup-1.png");
  });
});
