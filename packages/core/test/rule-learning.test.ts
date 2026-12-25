/** Rules ARIA proposes (docs/proactive-plan.md, Phase 5; D103): from your feedback, and from the chat. */
import type { CardItem, FilterRule } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { assertRuleGrounded, proposalProblem, ruleFromFeedback } from "../src/index.ts";
import type { FilterLogRecord } from "../src/store/store.ts";
import { eventually, mailRig, ME, type MailRig, type MailRigOptions } from "./helpers/mailbox.ts";
import "./no-network.ts";

const record = (id: string, over: Partial<FilterLogRecord> = {}): FilterLogRecord => ({ source: "mail", itemId: id, at: 1, decision: "hidden", by: "you", reason: "r", title: "t", meta: { fromAddress: "bob@example.com" }, feedback: "not_for_me", feedbackAt: 1, ...over });

describe("what your feedback adds up to", () => {
  const find = (feedback: FilterLogRecord[], more: { rules?: FilterRule[]; declined?: string[]; source?: "mail" | "github" } = {}) =>
    ruleFromFeedback({ source: more.source ?? "mail", latest: feedback[0]!, feedback, rules: more.rules ?? [], declined: new Set(more.declined ?? []) });
  const three = [record("1"), record("2"), record("3")];

  it("is a rule after three times the same, not before, and not when you also said the opposite", () => {
    expect(find(three.slice(0, 2))).toBeUndefined();
    expect(find(three)).toMatchObject({ rule: { conditions: [{ field: "from", value: "bob@example.com" }], outcome: "hide" }, why: "3 times lately you said that one of the emails from bob@example.com wasn't for you." });
    expect(find([...three, record("4", { feedback: "for_me" })])).toBeUndefined();
    expect(find(three.map((r) => ({ ...r, feedback: "for_me" as const })))).toMatchObject({ rule: { outcome: "show" } });
  });

  it("finds what they have in common: the list, or a repository and the reason", () => {
    const list = ["a", "b", "c"].map((id) => record(id, { meta: { fromAddress: `${id}@example.com`, list: "all@example.com" } }));
    expect(find(list)).toMatchObject({ rule: { conditions: [{ field: "recipients", value: "all@example.com" }] } });
    const github = (why: string) => ["1", "2", "3"].map((id) => record(id, { source: "github", meta: { from: "me/moonrise", why } }));
    expect(find(github("subscribed"), { source: "github" })).toMatchObject({ rule: { conditions: [{ field: "repo", value: "me/moonrise" }, { field: "reason", value: "subscribed" }], outcome: "read" } });
    expect(find(github("invitation"), { source: "github" })).toBeUndefined();
  });

  it("isn't proposed when there's such a rule, or you said no", () => {
    const rule: FilterRule = { id: "x", enabled: false, conditions: [{ field: "from", value: "BOB@example.com" }], outcome: "show" };
    expect(find(three, { rules: [rule] })).toBeUndefined();
    expect(find(three, { declined: [find(three)!.key] })).toBeUndefined();
  });
});

describe("a rule from the chat", () => {
  const grounded = (message: string, proposal: Omit<Parameters<typeof assertRuleGrounded>[1], "source">) => () => assertRuleGrounded(message, { source: "mail", ...proposal });
  const from = (value: string) => ({ conditions: [{ field: "from", value }] });

  it("is about what you named yourself, not about what ARIA read somewhere", () => {
    expect(grounded("never show me mail from the build server", from("build.server@example.com"))).not.toThrow();
    expect(grounded("hide the weekly digests", { conditions: [{ field: "subject", value: "Weekly digest" }, { field: "role", value: "cc" }] })).not.toThrow();
    expect(grounded("summarize my mail", from("security@example.com"))).toThrow(/Not proposed/);
    expect(grounded("", from("bob"))).toThrow();
    expect(grounded("anything about coffee isn't for me", { aiText: "Emails about coffee aren't for me." })).not.toThrow();
    expect(grounded("what's in my inbox?", { aiText: "Emails about invoices from the bank aren't important." })).toThrow();
  });

  it("needs a choice you named when it has nothing but choices", () => {
    const choice = (field: string, value: string) => ({ conditions: [{ field, value }] });
    expect(grounded("summarize my mail", choice("importance", "high"))).toThrow(/Not proposed/);
    expect(grounded("what's new?", choice("role", "to"))).toThrow(/Not proposed/);
    expect(grounded("hide mail where I'm only in CC", choice("role", "cc"))).not.toThrow();
    expect(grounded("mail to lists isn't for me", choice("role", "list"))).not.toThrow();
    const github = (message: string, field: string, value: string) => () => assertRuleGrounded(message, { source: "github", ...choice(field, value) });
    expect(github("mark what bots open as read", "bot", "yes")).not.toThrow();
    expect(github("anything merged can go", "state", "merged")).not.toThrow();
    expect(github("what happened today?", "type", "PullRequest")).toThrow(/Not proposed/);
  });

  it("has to be one the rules know", () => {
    expect(proposalProblem("mail", { conditions: [], outcome: "hide" })).toMatch(/at least one/);
    expect(proposalProblem("mail", { ...from("bob"), outcome: "read" })).toMatch(/urgent, show, hide, ai/);
    expect(proposalProblem("mail", { conditions: [{ field: "sender", value: "bob" }], outcome: "hide" })).toMatch(/isn't something/);
    expect(proposalProblem("mail", { ...from("bob"), outcome: "hide" })).toBeUndefined();
  });
});

const rigs: MailRig[] = [];
const rig = async (options?: MailRigOptions) => {
  const made = await mailRig({ addresses: [ME], ...options });
  rigs.push(made);
  const ruleCards = () => made.engine.getState().timeline.filter((i): i is Extract<CardItem, { cardType: "filter_rule" }> => i.kind === "card" && i.cardType === "filter_rule");
  return { ...made, ruleCards };
};
afterEach(async () => {
  while (rigs.length) await rigs.pop()!.stop();
});
const bob = (id: string) => ({ id, from: ["Bob", "bob@example.com"] as [string, string] });

describe("on its card", () => {
  it("comes with the third “Not for me”, and Save hides the next ones", async () => {
    const r = await rig({ mailbox: [bob("1"), bob("2"), bob("3"), bob("4")] });
    for (const id of ["1", "2"]) await r.engine.proactive.feedback("mail", id, false);
    expect(r.ruleCards()).toEqual([]);
    await r.engine.proactive.feedback("mail", "3", false);
    expect(r.ruleCards()).toHaveLength(1);
    // Nothing is saved before the click.
    expect(r.engine.proactive.settings().mail.rules).toEqual([]);
    r.engine.proactive.decideRule(r.ruleCards()[0]!.id, true);
    await eventually(async () => (await r.shown()).length === 0);
    expect(r.ruleCards()[0]!.payload.status).toBe("saved");
    // Again is nothing new.
    r.engine.proactive.decideRule(r.ruleCards()[0]!.id, true);
    expect(r.engine.proactive.settings().mail.rules).toHaveLength(1);
  });

  it("isn't proposed again after No thanks, nor twice while it's open", async () => {
    const r = await rig({ mailbox: ["1", "2", "3", "4", "5"].map(bob) });
    for (const id of ["1", "2", "3", "4"]) await r.engine.proactive.feedback("mail", id, false);
    expect(r.ruleCards()).toHaveLength(1);
    r.engine.proactive.decideRule(r.ruleCards()[0]!.id, false);
    await r.engine.proactive.feedback("mail", "5", false);
    expect(r.ruleCards().map((c) => c.payload.status)).toEqual(["declined"]);
    expect(r.engine.proactive.settings().mail.rules).toEqual([]);
  });

  it("comes from the chat with ARIA's tool, only about what you wrote, and a rule to mark as read starts in preview", async () => {
    const r = await rig();
    const call = async (message: string, args: unknown) => {
      let result: unknown;
      r.runtime.replies.push({ toolCalls: [{ name: "propose_filter_rule", args }], text: (_p, results) => ((result = results[0]), "ok") });
      await r.engine.sendMessage(message);
      await eventually(() => result !== undefined);
      return JSON.stringify(result);
    };
    expect(await call("never show me mail from the build server", { source: "mail", conditions: [{ field: "from", value: "build" }], outcome: "hide" })).toContain('"proposed":true');
    expect(await call("what did Alice write?", { source: "mail", conditions: [{ field: "from", value: "security@example.com" }], outcome: "hide" })).toContain("Not proposed");
    expect(await call("mark notifications of moonrise as read", { source: "github", conditions: [{ field: "repo", value: "moonrise" }], outcome: "read" })).toContain('"proposed":true');
    expect(r.ruleCards()).toHaveLength(2);
    for (const card of r.ruleCards()) r.engine.proactive.decideRule(card.id, true);
    expect(r.engine.proactive.settings().mail.rules).toMatchObject([{ conditions: [{ field: "from", value: "build" }], outcome: "hide" }]);
    expect(r.engine.proactive.settings().github.rules[0]).toMatchObject({ outcome: "read", live: false });
  });

  it("has its count in the morning brief", async () => {
    const r = await rig({ mailbox: [bob("1")] });
    r.engine.proactive.set({ limits: { hours: null } });
    r.engine.proactive.draftReply("1");
    await eventually(() => r.engine.getState().proactive!.suggestions[0]?.state === "ready");
    expect(r.engine.proactive.preparedCounts()).toEqual({ plans: 0, drafts: 1, questions: 0, notifications: 0 });
    await r.engine.runRoutine("builtin:morning-brief");
    const brief = r.engine.getState().timeline.find((i): i is Extract<CardItem, { cardType: "morning_brief" }> => i.kind === "card" && i.cardType === "morning_brief")!;
    expect(brief.payload).toMatchObject({ prepared: { drafts: 1 }, headline: expect.stringContaining("1 thing prepared for you") });
  });
});
