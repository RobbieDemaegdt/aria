/** An engine on a scripted runtime whose Work IQ servers answer from a mailbox the test changes. No network, no model. */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CardItem, EngineEvent } from "@aria/protocol";
import { AriaEngine, FakeRuntime, ManualClock, type EngineOptions } from "../../src/index.ts";
import { acmeTracker } from "./acme.ts";

export const MAIL_NOW = 1_700_000_000_000;
export const ME = "sam@example.com";

export interface TestMail {
  id: string;
  subject?: string;
  from?: [name: string, address: string];
  to?: string[];
  cc?: string[];
  preview?: string;
  importance?: string;
  flagged?: boolean;
  conversationId?: string;
  isRead?: boolean;
  at?: number;
}

const person = (address: string) => ({ emailAddress: { name: address.split("@")[0], address } });

export const graphMail = (m: TestMail): Record<string, unknown> => ({
  id: m.id,
  ...(m.conversationId ? { conversationId: m.conversationId } : {}),
  subject: m.subject ?? `Subject of ${m.id}`,
  from: { emailAddress: { name: m.from?.[0] ?? "Alice", address: m.from?.[1] ?? "alice@example.com" } },
  toRecipients: (m.to ?? [ME]).map(person),
  ccRecipients: (m.cc ?? []).map(person),
  receivedDateTime: new Date(m.at ?? MAIL_NOW - 60_000).toISOString(),
  isRead: m.isRead ?? false,
  isDraft: false,
  importance: m.importance ?? "normal",
  ...(m.flagged ? { flag: { flagStatus: "flagged" } } : {}),
  bodyPreview: m.preview ?? "An update.",
  webLink: `https://outlook.office.com/mail/inbox/id/${m.id}`,
});

export type MailCard = Extract<CardItem, { cardType: "outlook_mail" }>;

export interface MailRig {
  engine: AriaEngine;
  runtime: FakeRuntime;
  clock: ManualClock;
  events: EngineEvent[];
  mailbox: TestMail[];
  dataDir: string;
  /** The next check, now. */
  poll(): Promise<void>;
  shown(): Promise<string[]>;
  cards(): MailCard[];
  /** The emails the AI was asked about, one list per question. */
  asked: string[][];
  stop(): Promise<void>;
}

/** An email of a thread: `body` is its whole text. */
export type TestThreadMail = TestMail & { body?: string; replyTo?: string[]; isDraft?: boolean };

/** The mail server's write tools, with input schemas like a server publishes. */
export const REPLY_SCHEMA = { type: "object", properties: { id: { type: "string" }, comment: { type: "string" }, preferHtml: { type: "boolean" } }, required: ["id", "comment"] };
export const MAIL_WRITES: Record<string, Record<string, unknown>> = {
  ReplyToMessage: REPLY_SCHEMA,
  ReplyAllToMessage: REPLY_SCHEMA,
  CreateDraftMessage: { type: "object", properties: { subject: { type: "string" }, toRecipients: { type: "array", items: { type: "string" } }, body: { type: "string" }, contentType: { type: "string", enum: ["HTML", "Text"] } }, required: ["subject", "toRecipients", "body"] },
};

export interface MailRigOptions {
  /** Threads by conversation id: the answer to a question about one. */
  threads?: Record<string, TestThreadMail[]>;
  /** The server can also write (MAIL_WRITES, or your own). */
  writes?: Record<string, Record<string, unknown>>;
  /** The model that writes replies: its answer to each request. */
  draft?: (request: { systemPrompt: string; prompt: string; model: string }) => string | { error: string };
  mailbox?: TestMail[];
  addresses?: string[];
  /** Answers per email id; an id that isn't here gets no answer. Turns the Utility model on. */
  ai?: Record<string, { verdict: string; reason?: string; needsReply?: boolean; rule?: number }>;
  /** Only the unified workiq server, which can also say who you are. */
  unified?: { me: unknown };
  dataDir?: string;
  engine?: Partial<EngineOptions>;
  before?: (runtime: FakeRuntime) => void;
}

const settle = () => new Promise((r) => setTimeout(r, 5));

export async function mailRig(options: MailRigOptions = {}): Promise<MailRig> {
  const made = options.dataDir === undefined;
  const dataDir = options.dataDir ?? mkdtempSync(path.join(os.tmpdir(), "aria-mail-"));
  const clock = new ManualClock(MAIL_NOW);
  const runtime = new FakeRuntime();
  const mailbox = options.mailbox ?? [];
  const asked: string[][] = [];
  const server = options.unified ? "workiq" : "Work IQ Mail";
  const wire = options.unified ? "workiq-fetch" : "Work-IQ-Mail-SearchMessagesQueryParameters";
  runtime.inventoryResult = {
    servers: [{ name: server, status: "connected", source: "plugin" }],
    tools: [
      { name: wire, server, tool: options.unified ? "fetch" : "SearchMessagesQueryParameters", description: "Reads mail." },
      ...Object.entries(options.writes ?? {}).map(([tool, inputSchema]) => ({ name: `Work-IQ-Mail-${tool}`, server, tool, description: tool, inputSchema })),
    ],
  };
  const threads = options.threads ?? {};
  runtime.mcpResults[wire] = {};
  runtime.actionHandler = (req) => {
    const urls = (req.approvedArgs as { entityUrls?: string[] }).entityUrls;
    if (urls?.[0]?.startsWith("/me?")) return { result: JSON.stringify(options.unified?.me ?? {}) };
    const query = decodeURIComponent(urls?.[0] ?? String((req.approvedArgs as { queryParameters?: string }).queryParameters ?? ""));
    const conversation = /conversationId eq '((?:[^']|'')*)'/.exec(query)?.[1];
    if (req.wireName === wire && conversation !== undefined) {
      return { result: JSON.stringify({ value: (threads[conversation.replace(/''/g, "'")] ?? []).map((m) => ({ ...graphMail(m), isDraft: m.isDraft ?? false, body: { contentType: "text", content: m.body ?? m.preview ?? "" }, ...(m.replyTo ? { replyTo: m.replyTo.map(person) } : {}) })) }) };
    }
    if (req.wireName === wire) return { result: JSON.stringify({ value: mailbox.map(graphMail) }) };
    return {};
  };
  const ai = options.ai;
  runtime.utilityHandler = (req) => {
    if (req.systemPrompt.startsWith("You write email replies")) {
      req.onUsage?.(2e8);
      const text = options.draft?.({ systemPrompt: req.systemPrompt, prompt: req.prompt, model: req.model }) ?? "Hi Alice, that works for me.";
      return typeof text === "string" ? { ok: true, text } : { ok: false, error: text.error };
    }
    const ids = [...req.prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]!);
    asked.push(ids);
    return { ok: true, text: JSON.stringify(ids.filter((id) => ai?.[id]).map((id) => ({ id, ...ai![id] }))) };
  };
  options.before?.(runtime);
  const engine = new AriaEngine({ dataDir, runtime, projectRoots: [], tracker: acmeTracker, attentionClock: clock, watchClock: clock, watchJitter: 0, ...options.engine });
  const events: EngineEvent[] = [];
  engine.onEvent((e) => events.push(e));
  const idle = async () => {
    for (let i = 0; i < 200; i++) {
      await settle();
      const status = (await engine.myWork(false)).outlook?.status;
      if (status === "ok" || status === "error") return;
    }
    throw new Error("The mail check didn't finish.");
  };
  const rig: MailRig = {
    engine,
    runtime,
    clock,
    events,
    mailbox,
    dataDir,
    asked,
    async poll() {
      clock.advance(5 * 60_000);
      await settle();
      await idle();
    },
    async shown() {
      return ((await engine.myWork(false)).outlook?.messages ?? []).map((m) => m.messageId);
    },
    cards: () => engine.getState().timeline.filter((i): i is MailCard => i.kind === "card" && i.cardType === "outlook_mail"),
    async stop() {
      await engine.stop();
      if (made) rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
  // The settings are there before the first check: the database opens in start().
  const unsubscribe = engine.onEvent((e) => {
    if (e.type !== "status" || !engine.isOpen()) return;
    unsubscribe();
    if (ai) engine.setUtilitySettings({ enabled: true });
    if (options.addresses) engine.proactive.set({ mail: { addresses: options.addresses } });
  });
  await engine.start();
  if (ai && !engine.getState().utility?.enabled) engine.setUtilitySettings({ enabled: true });
  await idle();
  return rig;
}

/** Until `check` is true: rules are applied in the background after they're saved. */
export async function eventually(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await settle();
  }
  throw new Error("It never happened.");
}
