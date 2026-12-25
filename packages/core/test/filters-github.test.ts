/** Which GitHub notifications matter (docs/proactive-plan.md, Part 3): the pure parts, and the one write. */
import { FILTER_FIELDS, GitHubRulesSchema, NEEDS_YOU_REASONS, type FilterRule, type InboxItem } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { decideInbox, inboxRuleOffers, needsYou, parseInboxVerdicts, previewNewRules, starterInboxRules, type InboxFacts } from "../src/index.ts";
import { GitHubFailure } from "../src/github/client.ts";
import { allowedPath } from "../src/github/fetch.ts";
import { exactRequest, markThreadRead } from "../src/github/write.ts";
import "./no-network.ts";

const item = (more: Partial<InboxItem> = {}): InboxItem => ({ id: "1", reason: "subscribed", type: "PullRequest", title: "Bump left-pad", repo: "me/moonrise", number: 4, url: "https://github.com/me/moonrise/pull/4", updatedAt: 1, ...more });
const read = (live: boolean, ...conditions: Array<[string, string]>): FilterRule => ({ id: `r${conditions}`, enabled: true, live, outcome: "read", conditions: conditions.map(([field, value]) => ({ field, value })) });
const OPEN: InboxFacts = { state: "open", bot: false };
const MERGED: InboxFacts = { state: "merged", bot: true };
const decide = (i: InboxItem, rules: FilterRule[], more: Partial<Parameters<typeof decideInbox>[2]> = {}) => decideInbox(i, rules, { ai: false, ...more });

describe("what happens to a notification", () => {
  it("marks only by a rule that's on; in preview it's proposed", () => {
    expect(decide(item(), [read(true, ["reason", "subscribed"])])).toMatchObject({ action: "mark", reason: "Your rule 1: You got it because you're subscribed." });
    expect(decide(item(), [read(false, ["reason", "subscribed"])])).toMatchObject({ action: "propose", by: "rule" });
    expect(decide(item(), [])).toMatchObject({ action: "keep" });
    expect(decide(item(), [{ ...read(true, ["repo", "moonrise"]), outcome: "keep" }, read(true, ["reason", "subscribed"])])).toMatchObject({ action: "keep", by: "rule" });
  });

  it.each([...NEEDS_YOU_REASONS])("never marks “%s” by itself, even by a rule that's on", (reason) => {
    expect(decide(item({ reason }), [read(true, ["repo", "me/"])], { facts: OPEN }).action).toBe("propose");
  });

  it("never marks a security alert by itself, whatever its reason", () => {
    for (const type of ["RepositoryVulnerabilityAlert", "RepositoryDependabotAlertsThread", "SecurityAdvisory"]) expect(needsYou(item({ type }), undefined)).toBe(true);
    expect(decide(item({ type: "RepositoryVulnerabilityAlert" }), [read(true, ["repo", "me/"])]).action).toBe("propose");
  });

  it("lets go of a review request once its PR is merged or closed, but only when that's known", () => {
    const review = item({ reason: "review_requested" });
    const rules = [read(true, ["repo", "me/"])];
    expect(decide(review, rules, { facts: MERGED }).action).toBe("mark");
    expect(decide(review, rules).action).toBe("propose");
    // A mention on a merged PR is still yours to read.
    expect(decide(item({ reason: "mention" }), rules, { facts: MERGED }).action).toBe("propose");
  });

  it("waits for the state a rule asks for, so a rule further down doesn't decide on half of it", () => {
    const rules = [{ ...read(false, ["state", "open"]), outcome: "keep" as const }, read(true, ["reason", "subscribed"])];
    expect(decide(item(), rules).action).toBe("wait");
    expect(decide(item(), rules, { facts: OPEN }).action).toBe("keep");
    expect(decide(item(), rules, { facts: MERGED }).action).toBe("mark");
    // A workflow run has no such state: the first rule can't match, and there's nothing to wait for.
    const { number: _none, ...run } = item({ type: "CheckSuite" });
    expect(decide(run, rules).action).toBe("mark");
  });

  it("puts what the AI finds unimportant on the card, never marks it, and keeps what you kept", () => {
    const verdict = { unimportant: true, reason: "A bot's routine work.", rule: 1 };
    expect(decide(item(), [], { ai: true, verdict })).toMatchObject({ action: "propose", by: "ai", reason: "A bot's routine work. (your AI rule 1)" });
    expect(decide(item(), [], { ai: true })).toMatchObject({ action: "keep", askAi: true });
    expect(decide(item(), [read(true, ["repo", "me/"])], { kept: true })).toMatchObject({ action: "keep", by: "you" });
  });

  it.each<[string, string, Partial<InboxItem>, InboxFacts]>([
    ["repo", "ME/moon", {}, OPEN],
    ["title", "left-pad", {}, OPEN],
    ["reason", "ci_activity", { reason: "ci_activity" }, OPEN],
    ["type", "PullRequest", {}, OPEN],
    ["state", "merged", {}, MERGED],
    ["state", "done", {}, MERGED],
    ["state", "done", {}, { state: "closed", bot: false }],
    ["bot", "yes", {}, MERGED],
  ])("matches on %s = %s", (field, value, more, facts) => {
    expect(decide(item(more), [read(true, [field, value])], { facts }).action).toBe("mark");
    expect(decide(item({ repo: "x/y", title: "t", reason: "comment", type: "Issue" }), [read(true, [field, value])], { facts: OPEN }).action).toBe("keep");
  });

  it("reads the AI's answer, and leaves out what isn't one", () => {
    const answers = parseInboxVerdicts('```json\n[{"id":"1","verdict":"unimportant","rule":2,"reason":"<b>Noise</b>"},{"id":"2","verdict":"keep"},{"id":"3","verdict":"read"},null]\n```');
    expect(answers.get("1")).toEqual({ unimportant: true, reason: "Noise", rule: 2 });
    expect(answers.get("2")).toEqual({ unimportant: false });
    expect(answers.size).toBe(2);
  });
});

describe("rules start in preview", () => {
  const rule = read(false, ["repo", "me/moonrise"]);

  it("turns on only a rule as it was saved", () => {
    expect(previewNewRules([{ ...rule, live: true }], [])[0]!.live).toBe(false);
    expect(previewNewRules([{ ...rule, live: true }], [rule])[0]!.live).toBe(true);
    // Changed while on: in preview again.
    expect(previewNewRules([{ ...rule, live: true, conditions: [{ field: "repo", value: "me/" }] }], [{ ...rule, live: true }])[0]!.live).toBe(false);
    expect(previewNewRules([{ ...rule, live: true, outcome: "keep" }], [rule])[0]).not.toHaveProperty("live");
  });

  it("has starter rules that are valid and off", () => {
    expect(GitHubRulesSchema.safeParse(starterInboxRules()).success).toBe(true);
    expect(starterInboxRules().every((r) => r.live === false)).toBe(true);
  });

  it("offers rules the window can save", () => {
    const offers = inboxRuleOffers({ title: "Bump x", repo: "me/moonrise", reason: "subscribed" }, false);
    expect(offers.map((o) => o.label)).toEqual(["Mark as read: me/moonrise, when you're subscribed", "Mark as read: everything in me/moonrise", "Tell the AI"]);
    for (const o of offers) if (o.rule) expect(GitHubRulesSchema.safeParse([{ id: "x", enabled: true, ...o.rule }]).success).toBe(true);
    // A reason the menu doesn't have can't be a rule.
    expect(inboxRuleOffers({ title: "t", repo: "a/b", reason: "invitation" }, true).map((o) => o.label)).toEqual(["Keep everything in a/b", "Tell the AI"]);
    expect(FILTER_FIELDS.github.map((f) => f.field).sort()).toEqual(["bot", "reason", "repo", "state", "title", "type"]);
  });
});

describe("marking one as read: one PATCH, exactly", () => {
  const URL = "http://127.0.0.1:9/notifications/threads/12";
  const answers = (response: Response | (() => never)) => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    return { calls, fetch: async (url: string | URL | Request, init?: RequestInit) => (calls.push({ url: String(url), init: init! }), typeof response === "function" ? response() : response) };
  };
  const mark = (fetch: Parameters<typeof markThreadRead>[0]["fetch"], threadId = "12") => markThreadRead({ baseUrl: "http://127.0.0.1:9", token: "t", fetch, threadId });

  it("sends no body, and takes 205 and 304 as done", async () => {
    for (const status of [205, 304]) {
      const { calls, fetch } = answers(new Response(null, { status }));
      await mark(fetch);
      expect(calls).toEqual([{ url: URL, init: expect.objectContaining({ method: "PATCH", redirect: "manual", credentials: "omit" }) }]);
      expect(calls[0]!.init.body).toBeUndefined();
    }
  });

  it("refuses anything that isn't a thread's number, before anything goes out", async () => {
    const { calls, fetch } = answers(new Response(null, { status: 205 }));
    for (const id of ["", "12/../../user", "12?all=true", "abc"]) await expect(mark(fetch, id)).rejects.toThrow();
    // A body, or another method, isn't the write that was asked for.
    const bound = () => exactRequest(fetch, { method: "PATCH", url: URL, body: undefined });
    await expect(bound()(URL, { method: "PATCH", body: "{}" })).rejects.toThrow(/content/);
    await expect(bound()(URL, { method: "DELETE" })).rejects.toThrow(/write/);
    expect(calls).toHaveLength(0);
  });

  it("says what to do when the token may not", async () => {
    await expect(mark(answers(new Response("{}", { status: 403 })).fetch)).rejects.toMatchObject({ type: "forbidden", message: expect.stringContaining("gh auth refresh -s notifications") });
    await expect(mark(answers(new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0" } })).fetch)).rejects.toMatchObject({ type: "rate_limited" });
    await expect(mark(answers(new Response(null, { status: 302, headers: { location: "http://x/" } })).fetch)).rejects.toMatchObject({ type: "refused" });
    await expect(mark(answers(() => { throw new Error("no network"); }).fetch)).rejects.toBeInstanceOf(GitHubFailure);
  });

  it("reads one thread and one issue, and nothing more of either", () => {
    expect(allowedPath("/notifications/threads/12")).toBe(true);
    expect(allowedPath("/repos/me/moonrise/issues/4")).toBe(true);
    for (const path of ["/notifications/threads", "/notifications/threads/12/subscription", "/repos/me/moonrise/issues", "/repos/me/moonrise/issues/4/comments"]) expect(allowedPath(path)).toBe(false);
  });
});
