import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CardItem, EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanUntrustedText,
  evaluateOutlookMessageRules,
  EXTERNAL_EMAIL_BANNER_RULES,
  FakeRuntime,
  formatOutlookDigestLine,
  formatOutlookToastTitle,
  formatSpokenText,
  isWorkIqUnifiedServer,
  AriaEngine,
  ManualClock,
  parseOutlookMessagesPayload,
  parseUtilityTriageResponse,
  stripExternalEmailBanners,
  validateOutlookWebLink,
} from "../src/index.ts";
import { acmeTracker } from "./helpers/acme.ts";
import "./no-network.ts";

const tempDirs: string[] = [];
const engines: AriaEngine[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-outlook-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (engines.length > 0) {
    await engines.pop()!.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe("Outlook email watcher: payload parsing, webLink validation, and Stage 1 plain-code rules", () => {
  it("validates Outlook webLinks and sanitizes HTML/disguise characters in parsed Graph messages", () => {
    expect(validateOutlookWebLink("https://outlook.office365.com/owa/?ItemID=AAMk123")).toBe(
      "https://outlook.office365.com/owa/?ItemID=AAMk123",
    );
    expect(validateOutlookWebLink("https://outlook.office.com/mail/id/123")).toBe(
      "https://outlook.office.com/mail/id/123",
    );
    expect(validateOutlookWebLink("https://evil.example.com/outlook.office.com")).toBeUndefined();
    expect(validateOutlookWebLink("http://outlook.office.com/mail/id/123")).toBeUndefined();

    const parsed = parseOutlookMessagesPayload(
      acmeTracker,
      {
        value: [
          {
            id: "msg-1",
            conversationId: "conv-1",
            subject: "<script>evil()</script>Release sign-off for ACME-789\u202E?",
            from: {
              emailAddress: {
                name: "Alice\u200B Smith",
                address: "Alice.Smith@example.com",
              },
            },
            toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
            receivedDateTime: "2026-11-03T08:30:00Z",
            isRead: false,
            isDraft: false,
            importance: "high",
            flag: { flagStatus: "flagged" },
            bodyPreview: "<p>Hi Sam, can you confirm &amp; sign off on ACME-789 before 14:00?</p>",
            webLink: "https://outlook.office.com/mail/inbox/id/msg-1",
          },
        ],
      },
      1_700_000_000_000,
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      messageId: "msg-1",
      conversationId: "conv-1",
      subject: "evil() Release sign-off for ACME-789?",
      fromName: "Alice Smith",
      fromAddress: "alice.smith@example.com",
      toAddresses: ["sam@example.com"],
      ccAddresses: [],
      isRead: false,
      isDraft: false,
      importance: "high",
      flagged: true,
      preview: "Hi Sam, can you confirm & sign off on ACME-789 before 14:00?",
      trackerTaskId: "ACME-789",
      webLink: "https://outlook.office.com/mail/inbox/id/msg-1",
    });
  });

  it("strips leading external-sender warning banners before truncating previews while preserving normal text", () => {
    expect(
      stripExternalEmailBanners(
        "This message was sent from outside the company. Please do not click links or open attachments unless you recognise the source of this email and know the content is safe. Hi Sam, can we ship today?",
      ),
    ).toBe("Hi Sam, can we ship today?");

    expect(
      stripExternalEmailBanners(
        "CAUTION: This email originated from outside of the organization. Do not click links or open attachments unless you recognize the sender and know the content is safe. Learn why this is important [https://aka.ms/LearnAboutSenderIdentification] Attached is the invoice.",
      ),
    ).toBe("Attached is the invoice.");

    expect(
      stripExternalEmailBanners(
        "You don’t often get email from vendor@external.example. Learn why this is important Please review the contract.",
      ),
    ).toBe("Please review the contract.");

    expect(
      stripExternalEmailBanners(
        "[EXTERNAL] - Some people who received this message don't often get email from partner@external.com. Learn why this is important This message was sent from outside the company. Please do not click links or open attachments unless you recognise the source of this email and know the content is safe. Can you confirm tomorrow's call?",
      ),
    ).toBe("Can you confirm tomorrow's call?");

    expect(
      stripExternalEmailBanners(
        "This message was sent from outside the company. Please do not click links or open attachments unless you recognise the source of this",
      ),
    ).toBe("");

    // Safe guardrails: normal emails and mid-body quoted disclaimers are untouched
    expect(stripExternalEmailBanners("External API docs are ready for review.")).toBe(
      "External API docs are ready for review.",
    );
    expect(stripExternalEmailBanners("Caution: please restart the staging server before deploying.")).toBe(
      "Caution: please restart the staging server before deploying.",
    );
    expect(stripExternalEmailBanners("Why is this important? Because the release ships Friday.")).toBe(
      "Why is this important? Because the release ships Friday.",
    );
    expect(stripExternalEmailBanners("- First bullet item")).toBe("- First bullet item");
    expect(
      stripExternalEmailBanners("Hi Sam, I forwarded this note: This message was sent from outside the company."),
    ).toBe("Hi Sam, I forwarded this note: This message was sent from outside the company.");

    // Extensible custom rule support
    expect(
      stripExternalEmailBanners("GATEWAY NOTICE: Unverified sender. Real message body.", [
        ...EXTERNAL_EMAIL_BANNER_RULES,
        { id: "custom-gateway", pattern: /^gateway\s+notice:\s*unverified\s+sender\.\s*/i },
      ]),
    ).toBe("Real message body.");

    // cleanUntrustedText behavior remains unchanged
    expect(cleanUntrustedText("<b>Hello!</b>", 5)).toBe("Hell…");

    // HTML banners, banner-only previews, and post-strip 600-char truncation in parseOutlookMessagesPayload
    const realBody500 = "A".repeat(490) + " ACME-456?";
    const parsed = parseOutlookMessagesPayload(
      acmeTracker,
      {
        value: [
          {
            id: "msg-html-banner",
            subject: "Deployment check",
            from: { emailAddress: { name: "Vendor", address: "vendor@outside.example" } },
            toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
            receivedDateTime: "2026-11-03T09:00:00Z",
            isRead: false,
            isDraft: false,
            importance: "normal",
            bodyPreview:
              "<table><tr><td><strong>WARNING:</strong>&nbsp;This email originated from outside your organisation. Do not click links or open attachments unless you recognise the sender and know the content is safe.</td></tr></table><p>" +
              realBody500 +
              "</p>",
          },
          {
            id: "msg-banner-only",
            subject: "FYI",
            from: { emailAddress: { name: "Partner", address: "partner@outside.example" } },
            toRecipients: [{ emailAddress: { name: "Team", address: "team@example.com" } }],
            ccRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
            receivedDateTime: "2026-11-03T08:00:00Z",
            isRead: false,
            isDraft: false,
            importance: "normal",
            bodyPreview:
              "This message was sent from outside the company. Please do not click links or open attachments unless you recognise the source of this email and know the content is safe.",
          },
        ],
      },
      1_700_000_000_000,
    );

    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.messageId).toBe("msg-html-banner");
    expect(parsed[0]!.preview).toBe(realBody500);
    expect(parsed[0]!.trackerTaskId).toBe("ACME-456");

    expect(parsed[1]!.messageId).toBe("msg-banner-only");
    expect(parsed[1]!.preview).toBeUndefined();
    // Stripping the "Please do not click..." banner prevents a false-positive action cue on CC-only FYI mail
    expect(evaluateOutlookMessageRules(acmeTracker, parsed[1]!, { addresses: ["sam@example.com"] }).candidate).toBe(false);
  });

  it("filters out automated/GitHub/read/CC-only noise and scores action-needed emails", () => {
    const baseMsg = {
      messageId: "m1",
      subject: "Weekly newsletter",
      fromName: "No Reply",
      fromAddress: "noreply@company.com",
      toAddresses: ["sam@example.com"],
      ccAddresses: [],
      receivedAt: 1_000,
      isRead: false,
      isDraft: false,
      importance: "normal" as const,
      flagged: false,
    };

    // Automated noreply -> rejected
    expect(evaluateOutlookMessageRules(acmeTracker, baseMsg).candidate).toBe(false);

    // GitHub notification -> rejected (already handled by GitHub watchers)
    expect(
      evaluateOutlookMessageRules(acmeTracker, {
        ...baseMsg,
        fromName: "GitHub",
        fromAddress: "notifications@github.com",
        subject: "Re: [RobbieDemaegdt/aria] PR #12",
      }).candidate,
    ).toBe(false);

    // Pure CC without question/VIP/high-importance -> rejected
    expect(
      evaluateOutlookMessageRules(
        acmeTracker,
        {
          ...baseMsg,
          fromName: "Bob",
          fromAddress: "bob@example.com",
          subject: "Status update for Q4",
          toAddresses: ["team@example.com"],
          ccAddresses: ["sam@example.com"],
        },
        { addresses: ["sam@example.com"] },
      ).candidate,
    ).toBe(false);

    // Direct question -> action_needed
    expect(
      evaluateOutlookMessageRules(acmeTracker, {
        ...baseMsg,
        fromName: "Sarah",
        fromAddress: "sarah@example.com",
        subject: "Connector deployment",
        preview: "Could you please review the modem build before Friday?",
      }),
    ).toMatchObject({
      candidate: true,
      urgency: "action_needed",
      recipientRole: "to",
    });
  });

  it("parses Utility model triage JSON responses and formats spoken/digest strings safely", () => {
    const map = parseUtilityTriageResponse(
      '```json\n[{"id":"m-1","verdict":"urgent","reason":"<b>Asks you to approve production hotfix by 15:00</b>"},{"id":"m-2","verdict":"ignore","reason":"FYI newsletter"}]\n```',
    );
    expect(map.get("m-1")).toEqual({
      verdict: "urgent",
      reason: "Asks you to approve production hotfix by 15:00",
    });
    expect(map.get("m-2")).toEqual({
      verdict: "ignore",
      reason: "FYI newsletter",
    });

    const samplePayload = {
      messageId: "m-1",
      subject: "Hotfix approval",
      fromName: "Alice",
      fromAddress: "alice@example.com",
      receivedAt: 1_000,
      urgency: "urgent" as const,
      reason: "Asks you to approve production hotfix by 15:00.",
      trackerTaskId: "ACME-789",
    };
    expect(formatOutlookToastTitle(samplePayload)).toBe("Urgent email · Alice");
    expect(formatOutlookDigestLine(acmeTracker, samplePayload)).toContain("[outlook] Email (urgent) from");
    expect(formatOutlookDigestLine(acmeTracker, samplePayload)).toContain(`[${acmeTracker.label} #ACME-789]`);
    expect(
      formatSpokenText({
        kind: "outlook_urgent",
        title: formatOutlookToastTitle(samplePayload),
        body: samplePayload.subject,
        cardId: "card-1",
      }),
    ).toBe("Urgent email · Alice: Hotfix approval.");
  });
});

describe("OutlookWatcher + AriaEngine end-to-end integration", () => {
  it("baselines on cold start with zero cards, then triages new unread emails with the Utility model and emits cards, toasts, and MyWork state", async () => {
    const dir = makeTempDir();
    const clock = new ManualClock(1_700_000_000_000);

    let currentMessages: Array<Record<string, unknown>> = [
      {
        id: "msg-baseline-1",
        subject: "Existing unread question?",
        from: { emailAddress: { name: "Bob", address: "bob@example.com" } },
        toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
        receivedDateTime: new Date(clock.now() - 60_000).toISOString(),
        isRead: false,
        isDraft: false,
        importance: "normal",
        bodyPreview: "Can you check this when you have time?",
        webLink: "https://outlook.office.com/mail/inbox/id/msg-baseline-1",
      },
    ];
    let pollCalls = 0;

    const mcpServer = new Server(
      { name: "work-iq-mail-test", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "SearchMessagesQueryParameters",
          description: "Searches Outlook messages with OData query parameters.",
          inputSchema: { type: "object", properties: { queryParameters: { type: "string" } } },
        },
      ],
    }));
    mcpServer.setRequestHandler(CallToolRequestSchema, async (req) => {
      if (req.params.name === "SearchMessagesQueryParameters") {
        pollCalls++;
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ value: currentMessages }) }],
        };
      }
      throw new Error(`Unexpected tool: ${req.params.name}`);
    });

    const runtime = new FakeRuntime();
    runtime.inventoryResult = {
      servers: [{ name: "Work IQ Mail", status: "connected", source: "plugin" }],
      tools: [
        {
          name: "Work-IQ-Mail-SearchMessagesQueryParameters",
          server: "Work IQ Mail",
          tool: "SearchMessagesQueryParameters",
          description: "Searches Outlook messages.",
        },
      ],
    };

    const events: EngineEvent[] = [];
    const engine = new AriaEngine({
      dataDir: path.join(dir, "data"),
      runtime,
      projectRoots: [],
      tracker: acmeTracker,
      attentionClock: clock,
      watchClock: clock,
      watchJitter: 0,
      mcpTransportFactory: async () => {
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await mcpServer.connect(serverTransport);
        return clientTransport;
      },
    });
    engines.push(engine);
    engine.onEvent((e) => events.push(e));

    await engine.start();
    for (let i = 0; i < 40 && pollCalls === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 30));

    // 1. Cold start: 1 poll executed, ZERO outlook_mail cards emitted, but MyWork.outlook has the baseline actionable email
    expect(pollCalls).toBe(1);
    const initialCards = engine
      .getState()
      .timeline.filter((i): i is Extract<CardItem, { cardType: "outlook_mail" }> => i.kind === "card" && i.cardType === "outlook_mail");
    expect(initialCards).toHaveLength(0);

    const myWork1 = await engine.myWork(false);
    expect(myWork1.outlook?.status).toBe("ok");
    expect(myWork1.outlook?.messages).toHaveLength(1);
    expect(myWork1.outlook?.messages[0]?.messageId).toBe("msg-baseline-1");

    // 2. Enable Utility model triage and mark user away so blocking/milestone toasts fire
    engine.setUtilitySettings({ enabled: true });
    runtime.utilityHandler = () => ({
      ok: true,
      text: JSON.stringify([
        {
          id: "msg-new-urgent",
          verdict: "urgent",
          reason: "Needs your sign-off on the Q4 connector release before 16:00 today.",
        },
        {
          id: "msg-new-fyi",
          verdict: "ignore",
          reason: "General FYI announcement.",
        },
      ]),
    });

    engine.setPresence(false, clock.now());

    // 3. Add two new unread emails (one urgent, one FYI that Utility model filters out) and advance 5 minutes
    currentMessages = [
      ...currentMessages,
      {
        id: "msg-new-urgent",
        subject: "Q4 Connector Release Sign-off (ACME-789)",
        from: { emailAddress: { name: "Alice Smith", address: "alice@example.com" } },
        toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
        receivedDateTime: new Date(clock.now() + 60_000).toISOString(),
        isRead: false,
        isDraft: false,
        importance: "normal",
        bodyPreview: "Hi Sam, can you approve the Q4 connector release for ACME-789 before 16:00?",
        webLink: "https://outlook.office.com/mail/inbox/id/msg-new-urgent",
      },
      {
        id: "msg-new-fyi",
        subject: "Office coffee machine maintenance",
        from: { emailAddress: { name: "Facilities", address: "facilities@example.com" } },
        toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
        receivedDateTime: new Date(clock.now() + 60_000).toISOString(),
        isRead: false,
        isDraft: false,
        importance: "normal",
        bodyPreview: "The coffee machine on floor 2 is back online.",
      },
    ];

    clock.advance(5 * 60_000);
    for (let i = 0; i < 40 && pollCalls < 2; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 40));

    expect(pollCalls).toBe(2);

    // Only msg-new-urgent produced a card (msg-new-fyi was filtered out by the Utility model!)
    const mailCards = engine
      .getState()
      .timeline.filter((i): i is Extract<CardItem, { cardType: "outlook_mail" }> => i.kind === "card" && i.cardType === "outlook_mail");
    expect(mailCards).toHaveLength(1);
    expect(mailCards[0]!.payload).toMatchObject({
      messageId: "msg-new-urgent",
      subject: "Q4 Connector Release Sign-off (ACME-789)",
      fromName: "Alice Smith",
      fromAddress: "alice@example.com",
      urgency: "urgent",
      reason: "Needs your sign-off on the Q4 connector release before 16:00 today.",
      trackerTaskId: "ACME-789",
      webLink: "https://outlook.office.com/mail/inbox/id/msg-new-urgent",
    });

    // Blocking toast fired while away
    const toasts = events.filter((e): e is Extract<EngineEvent, { type: "toast" }> => e.type === "toast");
    expect(toasts.some((t) => t.priority === "blocking" && t.title === "Urgent email · Alice Smith")).toBe(true);

    // Dismissing the card removes it from timeline and from MyWork.outlook.messages
    engine.dismissCard(mailCards[0]!.id);
    const myWorkAfterDismiss = await engine.myWork(false);
    expect(myWorkAfterDismiss.outlook?.messages.map((m) => m.messageId)).toEqual(["msg-baseline-1"]);
  });

  /** An engine whose Work IQ Mail answers each poll with `reply(queryParameters)`; returns the queries it was sent. */
  async function engineWithMail(reply: (query: string) => { text: string; isError?: boolean }) {
    const dir = makeTempDir();
    const clock = new ManualClock(1_700_000_000_000);
    const queries: string[] = [];
    const mcpServer = new Server({ name: "work-iq-mail-test", version: "1.0.0" }, { capabilities: { tools: {} } });
    mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "SearchMessagesQueryParameters",
          description: "Searches Outlook messages with OData query parameters.",
          inputSchema: { type: "object", properties: { queryParameters: { type: "string" } } },
        },
      ],
    }));
    mcpServer.setRequestHandler(CallToolRequestSchema, async (req) => {
      const query = String((req.params.arguments as { queryParameters?: unknown } | undefined)?.queryParameters ?? "");
      queries.push(query);
      const { text, isError } = reply(query);
      return { content: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}) };
    });
    const runtime = new FakeRuntime();
    runtime.inventoryResult = {
      servers: [{ name: "Work IQ Mail", status: "connected", source: "plugin" }],
      tools: [
        {
          name: "Work-IQ-Mail-SearchMessagesQueryParameters",
          server: "Work IQ Mail",
          tool: "SearchMessagesQueryParameters",
          description: "Searches Outlook messages.",
        },
      ],
    };
    const engine = new AriaEngine({
      dataDir: path.join(dir, "data"),
      runtime,
      projectRoots: [],
      tracker: acmeTracker,
      attentionClock: clock,
      watchClock: clock,
      watchJitter: 0,
      mcpTransportFactory: async () => {
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await mcpServer.connect(serverTransport);
        return clientTransport;
      },
    });
    engines.push(engine);
    await engine.start();
    for (let i = 0; i < 60; i++) {
      const status = (await engine.myWork(false)).outlook?.status;
      if (status === "ok" || status === "error") break;
      await new Promise((r) => setTimeout(r, 15));
    }
    return { engine, queries };
  }

  const TOO_BIG =
    "Error executing tool: Response size (114196 bytes) exceeds the maximum allowed size of 51200 bytes. Reduce $top to return fewer messages per page, or use $select to limit which fields are returned.";
  const oneMail = JSON.stringify({
    value: [
      {
        id: "msg-small-1",
        subject: "Can you review the release notes?",
        from: { emailAddress: { name: "Alice", address: "alice@example.com" } },
        toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
        receivedDateTime: new Date(1_700_000_000_000 - 60_000).toISOString(),
        isRead: false,
        isDraft: false,
        importance: "normal",
        bodyPreview: "Please review before Friday.",
      },
    ],
  });

  it("asks Work IQ Mail only for the fields it reads, and for fewer emails when the reply is too big", async () => {
    const { engine, queries } = await engineWithMail((query) => (query.includes("$top=25") ? { text: TOO_BIG, isError: true } : { text: oneMail }));

    expect(queries).toHaveLength(2);
    const select = /\$select=([^&]+)/.exec(queries[0]!)?.[1]?.split(",") ?? [];
    expect(select).toEqual(expect.arrayContaining(["id", "subject", "from", "toRecipients", "ccRecipients", "receivedDateTime", "bodyPreview", "webLink"]));
    expect(select).not.toContain("body");
    expect(queries[0]).toContain("$top=25");
    expect(queries[1]).toContain("$top=10");
    const outlook = (await engine.myWork(false)).outlook;
    expect(outlook?.status).toBe("ok");
    expect(outlook?.messages.map((m) => m.messageId)).toEqual(["msg-small-1"]);
  });

  it("says so in plain words when even the smallest page is too big", async () => {
    const { engine, queries } = await engineWithMail(() => ({ text: TOO_BIG, isError: true }));

    expect(queries.map((q) => /\$top=(\d+)/.exec(q)?.[1])).toEqual(["25", "10", "5"]);
    const outlook = (await engine.myWork(false)).outlook;
    expect(outlook?.status).toBe("error");
    expect(outlook?.message).toBe("Work IQ Mail's reply was too big, even for 5 emails. ARIA tries again at the next check.");
  });

  it("wakes and polls Work IQ Mail when reconnected via runtime OAuth (without direct bearerToken or transportFactory, even when only write tools were initially in catalog)", async () => {
    const dir = makeTempDir();
    const clock = new ManualClock(1_700_000_000_000);

    let actionCalls = 0;
    const runtime = new FakeRuntime();
    // Simulate real CopilotRuntime where mcpResults is undefined and calls go through runMcpAction (OAuth session)
    (runtime as { mcpResults?: Record<string, unknown> }).mcpResults = undefined;
    (runtime as { callMcpToolDirect?: unknown }).callMcpToolDirect = undefined;
    runtime.runMcpAction = async (req) => {
      actionCalls++;
      expect(req.server).toBe("Work IQ Mail");
      expect(req.tool).toBe("SearchMessagesQueryParameters");
      return {
        ok: true,
        result: JSON.stringify({
          value: [
            {
              id: "msg-oauth-1",
              subject: "Can you review the connector PR?",
              from: { emailAddress: { name: "Alice", address: "alice@example.com" } },
              toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
              receivedDateTime: new Date(clock.now() - 10_000).toISOString(),
              isRead: false,
              isDraft: false,
              importance: "high",
              bodyPreview: "Please review before 17:00.",
            },
          ],
        }),
      };
    };

    // Initially Work IQ Mail is needs-auth and only has a write tool in catalog
    runtime.inventoryResult = {
      servers: [{ name: "Work IQ Mail", status: "needs-auth", source: "plugin" }],
      tools: [
        {
          name: "Work-IQ-Mail-ReplyToMessage",
          server: "Work IQ Mail",
          tool: "ReplyToMessage",
          description: "Reply to a message.",
        },
      ],
    };

    const engine = new AriaEngine({
      dataDir: path.join(dir, "data"),
      runtime,
      projectRoots: [],
      attentionClock: clock,
      watchClock: clock,
      watchJitter: 0,
    });
    engines.push(engine);
    await engine.start();

    const beforeReconnect = await engine.myWork(false);
    expect(beforeReconnect.outlook?.status).toBe("needs_auth");

    // User reconnects Work IQ Mail via Sign in (status becomes "connected", even if getCurrentMetadata only listed write tools)
    await engine.signIn("Work IQ Mail");

    for (let i = 0; i < 40 && actionCalls === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 30));

    expect(actionCalls).toBe(1);
    const afterReconnect = await engine.myWork(false);
    expect(afterReconnect.outlook?.status).toBe("ok");
    expect(afterReconnect.outlook?.messages).toHaveLength(1);
    expect(afterReconnect.outlook?.messages[0]?.messageId).toBe("msg-oauth-1");
  });

  it("unwraps workiq-fetch envelopes, recognizes empty collections, and surfaces inner statusCode errors", () => {
    expect(isWorkIqUnifiedServer("workiq")).toBe(true);
    expect(isWorkIqUnifiedServer("WorkIQ")).toBe(true);
    expect(isWorkIqUnifiedServer("Work IQ Calendar")).toBe(false);
    expect(isWorkIqUnifiedServer("Work IQ Teams")).toBe(false);
    expect(isWorkIqUnifiedServer("Work IQ Mail")).toBe(false);
    expect(isWorkIqUnifiedServer("M365", { sourcePlugin: "workiq", hasFetchTool: true })).toBe(true);
    expect(isWorkIqUnifiedServer("Work IQ Calendar", { sourcePlugin: "workiq", hasFetchTool: true })).toBe(false);

    const parsed = parseOutlookMessagesPayload(
      acmeTracker,
      JSON.stringify({
        results: [
          {
            statusCode: 200,
            data: {
              value: [
                {
                  id: "msg-workiq-1",
                  subject: "Review ACME-42?",
                  from: { emailAddress: { name: "Bob", address: "bob@example.com" } },
                  toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
                  receivedDateTime: "2026-12-06T10:00:00Z",
                  isRead: false,
                  isDraft: false,
                  importance: "normal",
                  bodyPreview: "Can you check ACME-42?",
                  webLink: "https://outlook.office.com/mail/inbox/id/msg-workiq-1",
                },
              ],
            },
          },
        ],
      }),
      1_700_000_000_000,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      messageId: "msg-workiq-1",
      subject: "Review ACME-42?",
      fromName: "Bob",
      trackerTaskId: "ACME-42",
    });

    expect(
      parseOutlookMessagesPayload(acmeTracker, JSON.stringify({ results: [{ statusCode: 200, data: { value: [] } }] })),
    ).toEqual([]);

    expect(() =>
      parseOutlookMessagesPayload(acmeTracker, JSON.stringify({ results: [{ statusCode: 401, error: "Token expired" }] })),
    ).toThrow(/401 Unauthorized/);

    expect(() =>
      parseOutlookMessagesPayload(
        acmeTracker,
        JSON.stringify({ results: [{ statusCode: 400, data: { error: { message: "Invalid filter" } } }] }),
      ),
    ).toThrow(/Invalid filter/);
  });

  it("uses connected workiq (workiq-fetch) when Work IQ Mail needs signing in, and falls back when Work IQ Mail fails auth at runtime", async () => {
    const dir = makeTempDir();
    const clock = new ManualClock(1_700_000_000_000);
    const calls: Array<{ server: string; tool: string; args: Record<string, unknown> }> = [];

    const runtime = new FakeRuntime();
    (runtime as { mcpResults?: Record<string, unknown> }).mcpResults = undefined;
    (runtime as { callMcpToolDirect?: unknown }).callMcpToolDirect = undefined;
    // Who you are (`/me`) is asked of the unified server too: here it doesn't say (outlook-rules.test.ts has the answer).
    const whoAmI = (args: Record<string, unknown>) => String((args.entityUrls as string[] | undefined)?.[0]).startsWith("/me?");
    runtime.runMcpAction = async (req) => {
      if (whoAmI(req.approvedArgs)) return { ok: false, error: "Not now." };
      calls.push({ server: req.server, tool: req.tool, args: req.approvedArgs });
      if (req.server === "Work IQ Mail") {
        return { ok: false, error: "Work IQ Mail needs signing in first (Customize › Integrations)." };
      }
      return {
        ok: true,
        result: JSON.stringify({
          results: [
            {
              statusCode: 200,
              data: {
                value: [
                  {
                    id: "msg-unified-1",
                    subject: "Urgent: approve release",
                    from: { emailAddress: { name: "Alice", address: "alice@example.com" } },
                    toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
                    receivedDateTime: new Date(clock.now() - 30_000).toISOString(),
                    isRead: false,
                    isDraft: false,
                    importance: "high",
                    bodyPreview: "Please approve before 17:00.",
                  },
                ],
              },
            },
          ],
        }),
      };
    };

    // Case 1: Work IQ Mail is needs-auth while unified workiq is connected
    runtime.inventoryResult = {
      servers: [
        { name: "Work IQ Mail", status: "needs-auth" },
        { name: "workiq", status: "connected", source: "plugin", sourcePlugin: "workiq" },
      ],
      tools: [
        { name: "Work-IQ-Mail-SearchMessagesQueryParameters", server: "Work IQ Mail", tool: "SearchMessagesQueryParameters" },
        { name: "workiq-fetch", server: "workiq", tool: "fetch" },
        { name: "workiq-ask", server: "workiq", tool: "ask" },
      ],
    };

    const engine = new AriaEngine({
      dataDir: path.join(dir, "data"),
      runtime,
      projectRoots: [],
      tracker: acmeTracker,
      attentionClock: clock,
      watchClock: clock,
      watchJitter: 0,
    });
    engines.push(engine);
    await engine.start();

    for (let i = 0; i < 40 && calls.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 30));

    expect(calls).toHaveLength(1);
    expect(calls[0]!.server).toBe("workiq");
    expect(calls[0]!.tool).toBe("fetch");
    expect((calls[0]!.args.entityUrls as string[])[0]).toMatch(/^\/me\/messages\?\$filter=/);
    expect((calls[0]!.args.entityUrls as string[])[0]).toContain("$top=25");

    const myWork = await engine.myWork(false);
    expect(myWork.outlook?.status).toBe("ok");
    expect(myWork.outlook?.server).toBe("workiq");
    expect(myWork.outlook?.messages).toHaveLength(1);
    expect(myWork.outlook?.messages[0]?.messageId).toBe("msg-unified-1");

    // Respects user rule disabling workiq-fetch in Customize > Integrations
    engine.setIntegrationRule({ server: "workiq", wireName: "workiq-fetch", scope: "aria", effect: "never" });
    const whenBlocked = await engine.myWork(false);
    expect(whenBlocked.outlook?.status).toBe("needs_auth");
    expect(whenBlocked.outlook?.server).toBe("Work IQ Mail");

    // Case 2: When Work IQ Mail is listed connected (stale) and fails auth at runtime, fall back to workiq immediately
    const dir2 = makeTempDir();
    const calls2: Array<{ server: string; tool: string; args: Record<string, unknown> }> = [];
    const runtime2 = new FakeRuntime();
    (runtime2 as { mcpResults?: Record<string, unknown> }).mcpResults = undefined;
    (runtime2 as { callMcpToolDirect?: unknown }).callMcpToolDirect = undefined;
    runtime2.runMcpAction = async (req) => {
      if (whoAmI(req.approvedArgs)) return { ok: false, error: "Not now." };
      calls2.push({ server: req.server, tool: req.tool, args: req.approvedArgs });
      if (req.server === "Work IQ Mail") {
        return { ok: false, error: "Work IQ Mail needs signing in first (Customize › Integrations)." };
      }
      if (req.tool === "fetch" && String((req.approvedArgs.entityUrls as string[])[0]).includes("$top=25")) {
        return { ok: false, error: TOO_BIG };
      }
      return {
        ok: true,
        result: JSON.stringify({
          results: [
            {
              statusCode: 200,
              data: {
                value: [
                  {
                    id: "msg-unified-2",
                    subject: "Please review PR #9",
                    from: { emailAddress: { name: "Bob", address: "bob@example.com" } },
                    toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
                    receivedDateTime: new Date(clock.now() - 20_000).toISOString(),
                    isRead: false,
                    isDraft: false,
                    importance: "normal",
                    bodyPreview: "Could you take a look?",
                  },
                ],
              },
            },
          ],
        }),
      };
    };
    runtime2.inventoryResult = {
      servers: [
        { name: "Work IQ Mail", status: "connected" },
        { name: "workiq", status: "connected", source: "plugin", sourcePlugin: "workiq" },
      ],
      tools: [
        { name: "Work-IQ-Mail-SearchMessagesQueryParameters", server: "Work IQ Mail", tool: "SearchMessagesQueryParameters" },
        { name: "workiq-fetch", server: "workiq", tool: "fetch" },
      ],
    };

    const engine2 = new AriaEngine({
      dataDir: path.join(dir2, "data"),
      runtime: runtime2,
      projectRoots: [],
      tracker: acmeTracker,
      attentionClock: clock,
      watchClock: clock,
      watchJitter: 0,
    });
    engines.push(engine2);
    await engine2.start();

    for (let i = 0; i < 40 && calls2.length < 3; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 30));

    expect(calls2.map((c) => c.server)).toEqual(["Work IQ Mail", "workiq", "workiq"]);
    expect((calls2[1]!.args.entityUrls as string[])[0]).toContain("$top=25");
    expect((calls2[2]!.args.entityUrls as string[])[0]).toContain("$top=10");
    const afterFallback = await engine2.myWork(false);
    expect(afterFallback.outlook?.status).toBe("ok");
    expect(afterFallback.outlook?.server).toBe("workiq");
    expect(afterFallback.outlook?.messages.map((m) => m.messageId)).toEqual(["msg-unified-2"]);

    // Case 3: Ask-only legacy workiq (without workiq-fetch) does not try to call fetch
    const dir3 = makeTempDir();
    let askCalls = 0;
    const runtime3 = new FakeRuntime();
    (runtime3 as { mcpResults?: Record<string, unknown> }).mcpResults = undefined;
    (runtime3 as { callMcpToolDirect?: unknown }).callMcpToolDirect = undefined;
    runtime3.runMcpAction = async () => {
      askCalls++;
      return { ok: true, result: "[]" };
    };
    runtime3.inventoryResult = {
      servers: [{ name: "workiq", status: "connected", source: "plugin", sourcePlugin: "workiq" }],
      tools: [{ name: "workiq-ask", server: "workiq", tool: "ask" }],
    };
    const engine3 = new AriaEngine({
      dataDir: path.join(dir3, "data"),
      runtime: runtime3,
      projectRoots: [],
      tracker: acmeTracker,
      attentionClock: clock,
      watchClock: clock,
      watchJitter: 0,
    });
    engines.push(engine3);
    await engine3.start();
    expect(askCalls).toBe(0);
    expect((await engine3.myWork(false)).outlook).toBeUndefined();

    // Case 4: Polls OAuth workiq via runMcpAction even before a Conductor model is configured, and falls back on "does not exist"
    const dir4 = makeTempDir();
    const calls4: Array<{ server: string; tool: string; model?: string }> = [];
    const runtime4 = new FakeRuntime();
    runtime4.models = []; // No Conductor model available/configured yet
    (runtime4 as { mcpResults?: Record<string, unknown> }).mcpResults = undefined;
    (runtime4 as { callMcpToolDirect?: unknown }).callMcpToolDirect = undefined;
    runtime4.runMcpAction = async (req) => {
      calls4.push({ server: req.server, tool: req.tool, ...(req.model ? { model: req.model } : {}) });
      if (req.tool === "SearchMessagesQueryParameters") {
        return { ok: false, error: "Tool 'Work-IQ-Mail-SearchMessagesQueryParameters' does not exist." };
      }
      return {
        ok: true,
        result: JSON.stringify({
          value: [
            {
              id: "msg-nomodel-1",
              subject: "Can you check this?",
              from: { emailAddress: { name: "Dana", address: "dana@example.com" } },
              toRecipients: [{ emailAddress: { name: "Sam", address: "sam@example.com" } }],
              receivedDateTime: new Date(clock.now() - 10_000).toISOString(),
              isRead: false,
              isDraft: false,
              importance: "high",
              bodyPreview: "Urgent question.",
            },
          ],
        }),
      };
    };
    runtime4.inventoryResult = {
      servers: [{ name: "Work IQ Mail", status: "connected", source: "plugin", sourcePlugin: "workiq" }],
      tools: [{ name: "Work-IQ-Mail-SearchMessages", server: "Work IQ Mail", tool: "SearchMessages" }],
    };
    const engine4 = new AriaEngine({
      dataDir: path.join(dir4, "data"),
      runtime: runtime4,
      projectRoots: [],
      tracker: acmeTracker,
      attentionClock: clock,
      watchClock: clock,
      watchJitter: 0,
    });
    engines.push(engine4);
    await engine4.start();

    for (let i = 0; i < 40 && calls4.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 30));

    expect(calls4.map((c) => c.tool)).toEqual(["SearchMessagesQueryParameters", "SearchMessages"]);
    expect(calls4[0]!.model).toBeUndefined();
    const myWork4 = await engine4.myWork(false);
    expect(myWork4.outlook?.status).toBe("ok");
    expect(myWork4.outlook?.messages.map((m) => m.messageId)).toEqual(["msg-nomodel-1"]);
  });
});
