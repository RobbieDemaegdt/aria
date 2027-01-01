/**
 * Phase 3 of the standalone harness plan, attachments: what you attach to a message reaches the model on ARIA's own
 * runtime. A picture goes as a picture, a PDF as a document, a text file as its text and a folder as its path. A file the
 * model can't take is named, with the reason, and not sent. Then: the message keeps them across a restart, `view` shows
 * a picture to the model, what Anthropic gets, and what the summarizer reads. Offline: a scripted model, and a stand-in
 * for the SDK client.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BetaMessage, BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { afterEach, describe, expect, it } from "vitest";
import { NativeRuntime, ScriptedProvider, Store } from "../src/index.ts";
import { AnthropicProvider, type AnthropicClientLike } from "../src/runtime/native/anthropic.ts";
import { attachmentParts, MAX_TEXT_BYTES } from "../src/runtime/native/attachments.ts";
import { renderConversation } from "../src/runtime/native/context.ts";
import type { ModelMessage } from "../src/runtime/native/model.ts";
import type { ConductorConfig, RuntimeEvent } from "../src/runtime/types.ts";

/** A 1x1 PNG. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PIXEL64 = PIXEL.toString("base64");

const temps: string[] = [];
const stores: Store[] = [];
afterEach(() => {
  while (stores.length) stores.pop()!.close();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-native-attachments-"));
  temps.push(dir);
  return dir;
}

/** Writes `files` into a new folder, and gives each one's path. */
function folder(files: Record<string, string | Buffer>): { dir: string; at: (name: string) => string } {
  const dir = tempDir();
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return { dir, at: (name) => path.join(dir, name) };
}

describe("what the model gets of an attachment", () => {
  it("gets a picture as a picture, after its name", async () => {
    const { at } = folder({ "pixel.png": PIXEL });
    expect(await attachmentParts([{ type: "file", path: at("pixel.png") }])).toEqual([
      { type: "text", text: `Attached picture: pixel.png (${at("pixel.png")})` },
      { type: "image", mimeType: "image/png", data: PIXEL64, name: "pixel.png" },
    ]);
  });

  it("gets a PDF as a document", async () => {
    const pdf = Buffer.from("%PDF-1.4\n%âã\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1");
    const { at } = folder({ "plan.pdf": pdf });
    expect(await attachmentParts([{ type: "file", path: at("plan.pdf") }])).toEqual([
      { type: "document", mimeType: "application/pdf", data: pdf.toString("base64"), name: "plan.pdf" },
    ]);
  });

  it("gets a text file as its text, with its name and path (an SVG too, and without a byte order mark)", async () => {
    const { at } = folder({ "notes.md": "# Notes\nShip on Friday.", "logo.svg": "<svg/>", "bom.txt": "﻿Hello." });
    expect(await attachmentParts([{ type: "file", path: at("notes.md"), displayName: "Release notes" }])).toEqual([
      { type: "text", text: `<attached_file name="Release notes" path="${at("notes.md")}">\n# Notes\nShip on Friday.\n</attached_file>` },
    ]);
    expect(await attachmentParts([{ type: "file", path: at("logo.svg") }])).toEqual([
      { type: "text", text: `<attached_file name="logo.svg" path="${at("logo.svg")}">\n<svg/>\n</attached_file>` },
    ]);
    const [bom] = await attachmentParts([{ type: "file", path: at("bom.txt") }]);
    expect(bom).toEqual({ type: "text", text: `<attached_file name="bom.txt" path="${at("bom.txt")}">\nHello.\n</attached_file>` });
  });

  it("cuts a long text file, and says where to read the rest", async () => {
    const { at } = folder({ "log.txt": "x".repeat(MAX_TEXT_BYTES + 1_000) });
    const [part] = await attachmentParts([{ type: "file", path: at("log.txt") }]);
    expect(part).toMatchObject({ type: "text" });
    const text = (part as { text: string }).text;
    expect(text).toContain(`${"x".repeat(MAX_TEXT_BYTES)}\n[Cut at 200 KB of 201 KB: view the file for the rest.]\n</attached_file>`);
    expect(text).not.toContain("x".repeat(MAX_TEXT_BYTES + 1));
  });

  it("gets a folder as its path, to read with view, glob and grep", async () => {
    const dir = tempDir();
    mkdirSync(path.join(dir, "src"));
    expect(
      await attachmentParts([
        { type: "directory", path: path.join(dir, "src") },
        { type: "directory", path: dir, displayName: "the project" },
      ]),
    ).toEqual([
      { type: "text", text: `Attached folder src: ${path.join(dir, "src")}. Read it with view, glob and grep.` },
      { type: "text", text: `Attached folder the project: ${dir}. Read it with view, glob and grep.` },
    ]);
  });

  it("names what it can't send, and why, instead of sending it", async () => {
    const { at } = folder({
      "shot.bmp": Buffer.concat([Buffer.from("BM"), Buffer.alloc(64)]),
      "huge.png": Buffer.alloc(4_000_000, 1),
      "huge.pdf": Buffer.alloc(11_000_000, 1),
      "data.bin": Buffer.from([1, 0, 2, 0, 3]),
    });
    const parts = await attachmentParts([
      { type: "file", path: at("shot.bmp") },
      { type: "file", path: at("huge.png") },
      { type: "file", path: at("huge.pdf") },
      { type: "file", path: at("data.bin") },
      { type: "file", path: at("gone.txt") },
    ]);
    expect(parts).toEqual([
      { type: "text", text: `Attached: shot.bmp (${at("shot.bmp")}). The model doesn't get it: it's a BMP picture, and the model sees PNG, JPEG, GIF and WebP only.` },
      { type: "text", text: `Attached: huge.png (${at("huge.png")}). The model doesn't get it: it's 4.0 MB, over the 3.8 MB a picture may be.` },
      { type: "text", text: `Attached: huge.pdf (${at("huge.pdf")}). The model doesn't get it: it's 11.0 MB, over the 10.0 MB a PDF may be.` },
      { type: "text", text: `Attached: data.bin (${at("data.bin")}). The model doesn't get it: it isn't text, a picture or a PDF.` },
      { type: "text", text: `Attached: gone.txt (${at("gone.txt")}). It isn't there anymore, so the model doesn't get it.` },
    ]);
  });

  it("gets what you pasted from its data", async () => {
    expect(
      await attachmentParts([
        { type: "blob", data: PIXEL64, mimeType: "image/png", displayName: "screenshot.png" },
        { type: "blob", data: Buffer.from("Line one.").toString("base64"), mimeType: "text/plain; charset=utf-8" },
      ]),
    ).toEqual([
      { type: "text", text: "Attached picture: screenshot.png" },
      { type: "image", mimeType: "image/png", data: PIXEL64, name: "screenshot.png" },
      { type: "text", text: `<attached_file name="attachment">\nLine one.\n</attached_file>` },
    ]);
  });
});

/** A native runtime on a scripted model, keeping its sessions in `store`. */
async function runtimeOn(store: Store) {
  const provider = new ScriptedProvider();
  const runtime = new NativeRuntime({ providers: [provider], creditsPerUsd: 1 });
  runtime.useSessionStore(store);
  await runtime.start();
  return { runtime, provider };
}

function conductor(over: Partial<ConductorConfig> = {}) {
  const events: RuntimeEvent[] = [];
  const config: ConductorConfig = {
    sessionId: "aria-conductor",
    name: "ARIA",
    model: "anthropic/fake-light",
    workingDirectory: process.cwd(),
    systemPrompt: "You are ARIA.",
    tools: [],
    availableTools: [],
    disabledMcpServers: [],
    policy: { decide: () => ({ approve: true }) },
    onEvent: (event) => void events.push(event),
    ...over,
  };
  const idle = async (count = 1) => {
    for (let i = 0; i < 500; i++) {
      if (events.filter((e) => e.type === "idle").length >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("The turn never ended.");
  };
  return { config, events, idle };
}

function openStore(): Store {
  const store = new Store(":memory:");
  stores.push(store);
  return store;
}

describe("the native Conductor with attachments", () => {
  it("sends them in your message, before its text, keeps them on your message, and still has them after a restart", async () => {
    const { dir, at } = folder({ "pixel.png": PIXEL });
    const store = openStore();
    const first = await runtimeOn(store);
    first.provider.script({ text: "A pixel, in a folder." });
    const one = conductor();
    const handle = await first.runtime.openConductor(one.config);
    await handle.send("What's this?", [
      { type: "file", path: at("pixel.png") },
      { type: "directory", path: dir, displayName: "shots" },
    ]);
    await one.idle();
    const sent: ModelMessage = {
      role: "user",
      parts: [
        { type: "text", text: `Attached picture: pixel.png (${at("pixel.png")})` },
        { type: "image", mimeType: "image/png", data: PIXEL64, name: "pixel.png" },
        { type: "text", text: `Attached folder shots: ${dir}. Read it with view, glob and grep.` },
        { type: "text", text: "What's this?" },
      ],
    };
    expect(first.provider.requests[0]!.messages).toEqual([sent]);
    const user = (await handle.getTranscript()).find((entry) => entry.kind === "user");
    expect(user).toMatchObject({
      text: "What's this?",
      attachments: [
        { kind: "image", name: "pixel.png", path: at("pixel.png"), mimeType: "image/png" },
        { kind: "directory", name: "shots", path: dir },
      ],
    });
    await first.runtime.stop();

    // ARIA starts again: the picture is still in the conversation the model gets, and on your message.
    const second = await runtimeOn(store);
    second.provider.script({ text: "Still a pixel." });
    const two = conductor();
    const resumed = await second.runtime.openConductor(two.config);
    expect((await resumed.getTranscript()).find((entry) => entry.kind === "user")).toEqual(user);
    await resumed.send("And now?");
    await two.idle();
    expect(second.provider.requests[0]!.messages[0]).toEqual(sent);
    expect(second.provider.requests[0]!.messages.at(-1)).toEqual({ role: "user", parts: [{ type: "text", text: "And now?" }] });
  });

  it("sends a message without attachments as its text alone", async () => {
    const { runtime, provider } = await runtimeOn(openStore());
    provider.script({ text: "Hi." });
    const { config, idle } = conductor();
    const handle = await runtime.openConductor(config);
    await handle.send("Hello", []);
    await idle();
    expect(provider.requests[0]!.messages).toEqual([{ role: "user", parts: [{ type: "text", text: "Hello" }] }]);
    expect((await handle.getTranscript()).find((entry) => entry.kind === "user")).not.toHaveProperty("attachments");
  });

  it("shows the model a picture `view` opens, in the tool's result", async () => {
    const { dir, at } = folder({ "pixel.png": PIXEL });
    const { runtime, provider } = await runtimeOn(openStore());
    provider.script({ toolCalls: [{ name: "view", input: { path: "pixel.png" } }] }, { text: "It's a pixel." });
    const { config, idle } = conductor({ workingDirectory: dir, availableTools: ["builtin:view"] });
    const handle = await runtime.openConductor(config);
    await handle.send("Look at pixel.png");
    await idle();
    const result = provider.requests[1]!.messages.at(-1)!.parts[0];
    expect(result).toEqual({
      type: "tool_result",
      callId: expect.any(String),
      content: `${at("pixel.png")}: a picture, 1 KB.`,
      images: [{ mimeType: "image/png", data: PIXEL64, name: "pixel.png" }],
    });
  });
});

/** A stand-in for the SDK client that keeps each request body and answers "Seen." */
function standIn() {
  const bodies: BetaMessageStreamParams[] = [];
  const answer = {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [{ type: "text", text: "Seen." }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1_000, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, iterations: null },
  } as unknown as BetaMessage;
  const client: AnthropicClientLike = {
    beta: {
      messages: {
        stream: (body) => {
          bodies.push(structuredClone(body));
          return { on: () => undefined, finalMessage: async () => answer };
        },
      },
    },
  };
  return { client, bodies };
}

/** A conversation with each kind: a picture and a PDF you attached, and a picture `view` showed. */
const CONVERSATION: ModelMessage[] = [
  {
    role: "user",
    parts: [
      { type: "text", text: "Attached picture: pixel.png" },
      { type: "image", mimeType: "image/png", data: PIXEL64, name: "pixel.png" },
      { type: "document", mimeType: "application/pdf", data: "JVBERi0=", name: "plan.pdf" },
      { type: "text", text: "What are these?" },
    ],
  },
  { role: "assistant", parts: [{ type: "tool_call", call: { id: "toolu_1", name: "view", input: { path: "logo.png" } } }] },
  {
    role: "user",
    parts: [{ type: "tool_result", callId: "toolu_1", content: "logo.png: a picture, 1 KB.", images: [{ mimeType: "image/png", data: PIXEL64, name: "logo.png" }] }],
  },
];

describe("what reaches Anthropic", () => {
  it("sends a picture as an image, a PDF as a document, and the picture a tool showed in its result", async () => {
    const { client, bodies } = standIn();
    await new AnthropicProvider(() => client).answer({ model: "claude-haiku-5-5", system: "", messages: CONVERSATION, tools: [] });
    expect(bodies[0]!.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Attached picture: pixel.png" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: PIXEL64 } },
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" }, title: "plan.pdf" },
          { type: "text", text: "What are these?" },
        ],
      },
      { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "view", input: { path: "logo.png" } }] },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: [
              { type: "text", text: "logo.png: a picture, 1 KB." },
              { type: "image", source: { type: "base64", media_type: "image/png", data: PIXEL64 } },
            ],
          },
        ],
      },
    ]);
  });
});

describe("what the summarizer reads", () => {
  it("names the pictures and PDFs, without their data", () => {
    const text = renderConversation(CONVERSATION);
    expect(text).toContain("[User attached a picture: pixel.png]");
    expect(text).toContain("[User attached a PDF: plan.pdf]");
    expect(text).toContain("[view returned]\nlogo.png: a picture, 1 KB.\n(and a picture)");
    expect(text).not.toContain(PIXEL64);
  });
});
