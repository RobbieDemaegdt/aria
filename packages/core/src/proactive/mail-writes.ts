/**
 * Which of the mail server's tools answers an email, and with which arguments (docs/proactive-plan.md, Part 3; D102). The server is a
 * preview and publishes its tools' input schemas, so the arguments follow the schema; one that asks for something ARIA
 * doesn't know isn't used, and ARIA says so. Nothing is sent from here.
 */
import type { ToolView } from "../integrations/rules.ts";
import { isWorkIqMailServer } from "../watchers/outlook.ts";

export type MailWriteKind = "reply" | "reply_all" | "draft";

export interface MailWriteInput {
  messageId: string;
  subject: string;
  to: readonly string[];
  cc: readonly string[];
  text: string;
}

export type MailWrite =
  /** `inThread`: false for a new message with the same subject, which Outlook may show apart from the thread. */
  | { ok: true; server: string; tool: string; args: Record<string, unknown>; inThread: boolean }
  | { ok: false; reason: string };

const NAMES: Record<MailWriteKind, ReadonlyArray<{ name: string; inThread: boolean }>> = {
  reply: ["replytomessage", "replymessage", "reply", "replytoemail"].map((name) => ({ name, inThread: true })),
  reply_all: ["replyalltomessage", "replyallmessage", "replyall", "replyalltoemail"].map((name) => ({ name, inThread: true })),
  draft: [...["createreplydraft", "createdraftreply", "draftreply", "createreply"].map((name) => ({ name, inThread: true })), ...["createdraftmessage", "createdraft", "draftmessage"].map((name) => ({ name, inThread: false }))],
};

const bare = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
type Property = { type?: unknown; enum?: unknown; items?: unknown };

/** The value for one of the schema's properties, or undefined when ARIA has none for it. */
function valueFor(property: string, schema: Property, kind: MailWriteKind, inThread: boolean, mail: MailWriteInput): unknown {
  const list = (addresses: readonly string[]) => (schema.type === "string" ? addresses.join(", ") : [...addresses]);
  switch (bare(property)) {
    case "id":
    case "messageid":
    case "emailid":
      return inThread ? mail.messageId : undefined;
    case "comment":
    case "body":
    case "content":
    case "text":
    case "replybody":
    case "bodycontent":
    case "message":
      return schema.type === undefined || schema.type === "string" ? mail.text : undefined;
    case "contenttype":
    case "bodytype":
    case "bodycontenttype":
      return Array.isArray(schema.enum) ? schema.enum.find((v) => typeof v === "string" && /^(?:plain)?text$/i.test(v)) : "Text";
    case "preferhtml":
    case "ishtml":
    case "html":
      return false;
    case "replyall":
      return kind === "reply_all";
    case "subject":
      return inThread ? undefined : /^re:/i.test(mail.subject) ? mail.subject : `Re: ${mail.subject}`;
    // A reply's recipients are the thread's: naming them here could only change them.
    case "to":
    case "torecipients":
      return inThread ? undefined : list(mail.to);
    case "cc":
    case "ccrecipients":
      return inThread || mail.cc.length === 0 ? undefined : list(mail.cc);
    default:
      return undefined;
  }
}

const BODY = new Set(["comment", "body", "content", "text", "replybody", "bodycontent", "message"]);

function argsFor(view: ToolView, kind: MailWriteKind, inThread: boolean, mail: MailWriteInput): { args: Record<string, unknown> } | { missing: string } {
  const schema = view.entry.inputSchema;
  const properties = schema?.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties) ? (schema.properties as Record<string, Property>) : undefined;
  // No schema: Microsoft Graph's own names, which the server's tools follow.
  if (!properties || Object.keys(properties).length === 0) return inThread ? { args: { id: mail.messageId, comment: mail.text } } : { missing: "its input schema" };
  const args: Record<string, unknown> = {};
  let hasBody = false;
  for (const [name, property] of Object.entries(properties)) {
    const isBody = BODY.has(bare(name));
    if (isBody && hasBody) continue;
    const value = valueFor(name, property ?? {}, kind, inThread, mail);
    if (value === undefined) continue;
    args[name] = value;
    if (isBody) hasBody = true;
  }
  const required = Array.isArray(schema!.required) ? schema!.required.filter((r): r is string => typeof r === "string") : [];
  const missing = required.find((r) => !Object.hasOwn(args, r));
  if (missing) return { missing: `“${missing}”` };
  if (!hasBody) return { missing: "a field for the text" };
  if (inThread && !Object.values(args).includes(mail.messageId)) return { missing: "a field for the email" };
  return { args };
}

export function mailWrite(views: readonly ToolView[], kind: MailWriteKind, mail: MailWriteInput): MailWrite {
  const tools = views.filter((v) => v.seen && isWorkIqMailServer(v.entry.server));
  if (tools.length === 0) return { ok: false, reason: "Work IQ Mail isn't connected (Customize › Integrations). Copy the text instead." };
  let reason: string | undefined;
  const wanted = NAMES[kind].flatMap(({ name, inThread }) => tools.filter((v) => bare(v.entry.tool) === name).map((view) => ({ view, inThread })));
  // A plain reply tool with a switch for everyone does for Reply all.
  if (kind === "reply_all") {
    for (const { name } of NAMES.reply) {
      for (const view of tools) {
        const properties = Object.keys((view.entry.inputSchema?.properties as Record<string, unknown> | undefined) ?? {});
        if (bare(view.entry.tool) === name && properties.some((p) => bare(p) === "replyall")) wanted.push({ view, inThread: true });
      }
    }
  }
  for (const { view, inThread } of wanted) {
    if (view.rules.aria.effect === "never") {
      reason ??= `You turned ${view.entry.tool} off for ARIA (Customize › Integrations).`;
      continue;
    }
    const made = argsFor(view, kind, inThread, mail);
    if ("args" in made) return { ok: true, server: view.entry.server, tool: view.entry.tool, args: made.args, inThread };
    reason ??= `${view.entry.server}'s ${view.entry.tool} asks for ${made.missing}, which ARIA doesn't know how to fill.`;
  }
  const what = { reply: "reply to an email", reply_all: "reply to everyone", draft: "save a draft" }[kind];
  return { ok: false, reason: reason ?? `${tools[0]!.entry.server} has no tool ARIA knows to ${what}. Copy the text instead.` };
}
