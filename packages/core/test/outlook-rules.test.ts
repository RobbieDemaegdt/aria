/** Your email rules in the watcher (docs/proactive-plan.md, Part 1), through the engine against a scripted mailbox. */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FilterRule } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { SETTING_OUTLOOK_WATCHER, Store } from "../src/index.ts";
import { eventually, MAIL_NOW, mailRig, ME, type MailRig, type MailRigOptions } from "./helpers/mailbox.ts";
import "./no-network.ts";

const rigs: MailRig[] = [];
const dirs: string[] = [];
const rig = async (options?: MailRigOptions) => {
  const made = await mailRig(options);
  rigs.push(made);
  return made;
};
afterEach(async () => {
  while (rigs.length) await rigs.pop()!.stop();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const hide = (field: string, value: string): FilterRule => ({ id: `${field}-${value}`, enabled: true, conditions: [{ field, value }], outcome: "hide" });

describe("hard rules on the emails that are here", () => {
  it("applies a new rule at once, without a card, and lists what it hid with the reason", async () => {
    const r = await rig({ addresses: [ME], mailbox: [{ id: "a" }, { id: "b", from: ["Bot", "build@ci.example.com"] }, { id: "list", to: ["all@example.com"] }] });
    expect((await r.shown()).sort()).toEqual(["a", "b"]);
    r.engine.proactive.set({ mail: { rules: [hide("from", "@ci.example.com")] } });
    await eventually(async () => (await r.shown()).length === 1);
    expect(r.engine.proactive.log("mail", "hidden")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ itemId: "b", by: "rule", reason: "Your rule 1.", from: "Bot" }),
        expect.objectContaining({ itemId: "list", by: "builtin", reason: "Sent to a list, not to you by name." }),
      ]),
    );
    expect(r.cards()).toHaveLength(0);
    // Taken away again, it comes back.
    r.engine.proactive.set({ mail: { rules: [] } });
    await eventually(async () => (await r.shown()).length === 2);
    expect(r.engine.proactive.log("mail", "hidden").map((e) => e.itemId)).toEqual(["list"]);
  });

  it("makes a card only for a new email that is for you", async () => {
    const r = await rig({ addresses: [ME] });
    r.mailbox.push({ id: "new" }, { id: "to-list", to: ["all@example.com"] });
    await r.poll();
    expect(r.cards().map((c) => c.payload.messageId)).toEqual(["new"]);
    expect(r.cards()[0]!.payload).toMatchObject({ recipientRole: "to", reason: "Sent directly to you by Alice." });
    await r.poll();
    expect(r.cards()).toHaveLength(1);
  });

  it("keeps a dismissed email away when the rules change, and forgets one you read", async () => {
    const r = await rig({ addresses: [ME] });
    r.mailbox.push({ id: "one" }, { id: "two" });
    await r.poll();
    r.engine.dismissCard(r.cards().find((c) => c.payload.messageId === "one")!.id);
    expect(await r.shown()).toEqual(["two"]);
    r.engine.proactive.set({ mail: { rules: [hide("subject", "nothing like it")] } });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await r.shown()).toEqual(["two"]);
    r.mailbox.splice(0);
    await r.poll();
    expect(await r.shown()).toEqual([]);
  });

  it("takes over the old VIP and ignore lists once, and what My work showed", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "aria-mail-old-"));
    dirs.push(dir);
    const store = new Store(path.join(dir, "aria.db"));
    store.setSetting("attention.settings", { focusMode: false, awayMinutes: 15, outlookVipSenders: ["cto@example.com"], outlookIgnoreSenders: ["Digest"] });
    store.setSetting(SETTING_OUTLOOK_WATCHER, { baselined: true, seenMessageIds: ["shown", "gone"], actionableMessages: [{ messageId: "shown", subject: "s", fromName: "Alice", receivedAt: MAIL_NOW, urgency: "urgent", reason: "r" }] });
    store.close();
    const r = await rig({ dataDir: dir, mailbox: [{ id: "shown" }, { id: "gone" }, { id: "vip", from: ["Chief", "cto@example.com"] }] });
    expect(r.engine.getState().proactive?.settings.mail.rules.map((x) => x.outcome)).toEqual(["hide", "urgent"]);
    // "gone" was dismissed or hidden before: it stays away. "vip" is new, so it has a card.
    expect((await r.shown()).sort()).toEqual(["shown", "vip"]);
    expect(r.cards().map((c) => c.payload.messageId)).toEqual(["vip"]);
    r.engine.proactive.set({ mail: { rules: [] } });
    expect(r.engine.proactive.settings().mail.rules).toEqual([]);
  });
});

describe("your address", () => {
  it("is read from the unified server, and is then used", async () => {
    const r = await rig({ unified: { me: { mail: ME, proxyAddresses: ["smtp:sam.r@example.com"] } }, mailbox: [{ id: "alias", to: ["sam.r@example.com"] }, { id: "list", to: ["all@example.com"] }] });
    expect(r.engine.getState().proactive?.mail.detectedAddresses).toEqual([ME, "sam.r@example.com"]);
    expect(await r.shown()).toEqual(["alias"]);
    // Asked once.
    await r.poll();
    expect(r.runtime.actionCalls.filter((c) => JSON.stringify(c.args).includes("/me?")).length).toBe(1);
  });

  it("is asked again after a sign-in, which may be another account's, and at the next start", async () => {
    const me = { mail: ME };
    const r = await rig({ unified: { me }, mailbox: [{ id: "new", to: ["sam@new.example"] }] });
    expect(await r.shown()).toEqual([]);
    const answer = r.runtime.actionHandler!;
    r.runtime.actionHandler = () => ({ serverError: "401 Unauthorized" });
    r.clock.advance(5 * 60_000);
    await eventually(async () => (await r.engine.myWork(false)).outlook?.status === "needs_auth");
    me.mail = "sam@new.example";
    r.runtime.actionHandler = answer;
    await r.engine.myWork(true);
    await eventually(async () => (await r.shown()).join() === "new");
    expect(r.engine.getState().proactive?.mail.detectedAddresses).toEqual(["sam@new.example"]);
  });

  it("is suggested from the emails when ARIA can't read it", async () => {
    const r = await rig({ mailbox: [{ id: "1", to: [ME, "x@example.com"] }, { id: "2" }, { id: "3" }, { id: "4", to: ["all@example.com"] }] });
    expect(r.engine.getState().proactive?.mail).toMatchObject({ detectedAddresses: [], suggestedAddress: ME });
    r.engine.proactive.set({ mail: { addresses: [ME] } });
    expect(r.engine.getState().proactive?.mail.suggestedAddress).toBeUndefined();
    await eventually(async () => !(await r.shown()).includes("4"));
  });
});

describe("the AI", () => {
  it("judges the first emails too, more than one batch of them, and only once", async () => {
    const ids = Array.from({ length: 13 }, (_, i) => `m${i}`);
    const r = await rig({ addresses: [ME], ai: Object.fromEntries(ids.map((id) => [id, { verdict: id === "m0" ? "action_needed" : "ignore", reason: "r" }])), mailbox: ids.map((id) => ({ id })) });
    await eventually(async () => (await r.shown()).length === 1);
    expect(await r.shown()).toEqual(["m0"]);
    expect(new Set(r.asked.flat()).size).toBe(13);
    expect(Math.max(...r.asked.map((a) => a.length))).toBeLessThanOrEqual(10);
    const before = r.asked.length;
    await r.poll();
    expect(r.asked.length).toBe(before);
  });

  it("shows an email it gives no answer for, and stops asking after three times", async () => {
    const r = await rig({ addresses: [ME], ai: {}, mailbox: [{ id: "silent", to: ["all@example.com"] }] });
    expect(await r.shown()).toEqual(["silent"]);
    for (let i = 0; i < 5; i++) await r.poll();
    expect(r.asked.flat().filter((id) => id === "silent").length).toBe(3);
    expect(await r.shown()).toEqual(["silent"]);
  });

  it("is told your sentences and address, and asked again when they change", async () => {
    const r = await rig({ addresses: [ME], ai: { a: { verdict: "action_needed" } }, mailbox: [{ id: "a" }] });
    const prompts: string[] = [];
    r.runtime.utilityHandler = (req) => {
      prompts.push(req.systemPrompt);
      return { ok: true, text: '[{"id":"a","verdict":"ignore","rule":1,"reason":"Not yours"}]' };
    };
    r.engine.proactive.set({ mail: { aiRules: [{ id: "x", enabled: true, text: "Nothing from Alice is for me." }] } });
    await eventually(async () => (await r.shown()).length === 0);
    expect(prompts.at(-1)).toContain("1. Nothing from Alice is for me.");
    expect(prompts.at(-1)).toContain(ME);
    expect(r.engine.proactive.log("mail", "hidden")[0]).toMatchObject({ by: "ai", reason: "Not yours (your AI rule 1)" });
  });

  it("isn't asked with the Utility model off or hard rules only, and the page can say why", async () => {
    const r = await rig({ addresses: [ME], mailbox: [{ id: "a" }] });
    expect(r.engine.getState().proactive?.mail.ai).toBe("utility_off");
    r.engine.setUtilitySettings({ enabled: true });
    expect(r.engine.getState().proactive?.mail.ai).toBe("on");
    await eventually(() => r.asked.length === 1);
    r.engine.setAttention({ outlookTriageMode: "rules_only" });
    expect(r.engine.getState().proactive?.mail.ai).toBe("rules_only");
    r.mailbox.push({ id: "b" });
    await r.poll();
    expect(r.asked.length).toBe(1);
    expect((await r.shown()).sort()).toEqual(["a", "b"]);
  });

  it("counts toward the daily budget, and rests when it's used up", async () => {
    const r = await rig({ addresses: [ME], ai: {}, mailbox: [] });
    r.engine.setBudgetSettings({ dailyBudgetCredits: 1 });
    r.runtime.utilityHandler = (req) => {
      req.onUsage?.(2e9);
      return { ok: true, text: "[]" };
    };
    r.mailbox.push({ id: "a" });
    await r.poll();
    expect(r.engine.getState().budget?.usedCredits).toBe(2);
    expect(r.engine.getState().proactive?.mail.ai).toBe("budget");
  });

  it("doesn't lose an email that came in while it was thinking about new rules", async () => {
    const r = await rig({ addresses: [ME], ai: { late: { verdict: "urgent" } }, mailbox: [{ id: "slow" }] });
    const usual = r.runtime.utilityHandler!;
    let answer: (() => void) | undefined;
    r.runtime.utilityHandler = (req) => (req.prompt.includes('"slow"') ? new Promise((resolve) => (answer = () => resolve({ ok: true, text: '[{"id":"slow","verdict":"urgent"}]' }))) : usual(req));
    r.engine.proactive.set({ mail: { aiRules: [{ id: "x", enabled: true, text: "Everything is urgent." }] } });
    await eventually(() => answer !== undefined);
    // Read meanwhile, and another one came.
    r.mailbox.splice(0, 1, { id: "late" });
    await r.poll();
    expect(await r.shown()).toEqual(["late"]);
    answer!();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await r.shown()).toEqual(["late"]);
  });

  it("doesn't lose a Dismiss made while it was thinking", async () => {
    const r = await rig({ addresses: [ME], ai: {}, mailbox: [] });
    r.mailbox.push({ id: "slow" });
    await r.poll();
    let answer: (() => void) | undefined;
    r.runtime.utilityHandler = () => new Promise((resolve) => (answer = () => resolve({ ok: true, text: '[{"id":"slow","verdict":"urgent"}]' })));
    r.engine.proactive.set({ mail: { aiRules: [{ id: "x", enabled: true, text: "Everything is urgent." }] } });
    await eventually(() => answer !== undefined);
    r.engine.dismissCard(r.cards()[0]!.id);
    answer!();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await r.shown()).toEqual([]);
  });
});

describe("Not for me, and Try rules", () => {
  it("hides this email whatever the rules say, and brings a hidden one back", async () => {
    const r = await rig({ addresses: [ME], mailbox: [{ id: "a" }, { id: "list", to: ["all@example.com"] }] });
    const offers = await r.engine.proactive.feedback("mail", "a", false);
    expect(offers.map((o) => o.label)).toContain("Always hide email from alice@example.com");
    expect(await r.shown()).toEqual([]);
    expect((await r.engine.proactive.feedback("mail", "list", true)).map((o) => o.label)).toContain("Always show email to all@example.com");
    expect(await r.shown()).toEqual(["list"]);
    await r.poll();
    expect(await r.shown()).toEqual(["list"]);
    await expect(r.engine.proactive.feedback("mail", "never seen", false)).rejects.toThrow(/doesn't have that email/);
  });

  it("tries unsaved rules without saving anything or asking the model", async () => {
    const r = await rig({ addresses: [ME], ai: { a: { verdict: "action_needed" }, b: { verdict: "action_needed" } }, mailbox: [{ id: "a" }, { id: "b", from: ["Bob", "bob@example.com"] }] });
    const asked = r.asked.length;
    const input = { source: "mail" as const, rules: [hide("from", "bob")], aiRules: [], withAi: false };
    const result = await r.engine.proactive.tryRules(input);
    expect(result.rows.filter((x) => x.changed)).toEqual([expect.objectContaining({ itemId: "b", before: "Shown", after: "Hidden", reason: "Your rule 1." })]);
    expect(result.undecided).toBe(0);
    expect((await r.shown()).sort()).toEqual(["a", "b"]);
    // A new sentence can only be tried by the model, on a click.
    const aiRules = [{ id: "x", enabled: true, text: "Nothing is for me." }];
    expect((await r.engine.proactive.tryRules({ ...input, rules: [], aiRules })).undecided).toBe(2);
    expect(r.asked.length).toBe(asked);
    await r.engine.proactive.tryRules({ ...input, rules: [], aiRules, withAi: true });
    expect(r.asked.length).toBe(asked + 1);
    await expect(r.engine.proactive.tryRules({ ...input, rules: [{ id: "bad" }] })).rejects.toThrow();
  });
});
