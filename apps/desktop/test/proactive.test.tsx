/** Customize › Proactive (docs/proactive-plan.md): its words, its small steps, and what the page shows. */
import { conditionsText, conditionText, FILTER_FIELDS, SetProactiveInput, type AriaApi, type CardItem, type FilterRule, type ProactiveState, type Suggestion } from "@aria/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zustand")>();
  return {
    ...actual,
    create: (createState: any) => {
      const store = actual.createStore(createState);
      const useBoundStore = (selector: (s: any) => any = (s: any) => s) => selector(store.getState());
      Object.assign(useBoundStore, store);
      return useBoundStore;
    },
  };
});

import { CustomizeProactive } from "../src/renderer/src/components/CustomizeProactive";
import { InboxBatchCard } from "../src/renderer/src/components/CardsProactive";
import { SuggestionItem } from "../src/renderer/src/components/Suggestions";
import { RuleOffers } from "../src/renderer/src/components/FilterRules";
import { acceptOffer, aiStatusText, listOf, moved, ruleProblem, suggestionStatus } from "../src/renderer/src/proactive";
import { useAria } from "../src/renderer/src/store";

(globalThis as { window?: unknown }).window = { aria: {} as Partial<AriaApi> };

const rule = (field: string, value: string, outcome: FilterRule["outcome"] = "hide"): FilterRule => ({ id: `${field}-${value}`, enabled: true, conditions: [{ field, value }], outcome });
const state = (over: Partial<ProactiveState["mail"]> = {}, mail: Partial<ProactiveState["settings"]["mail"]> = {}): ProactiveState => ({
  settings: {
    enabled: true,
    plans: { mode: "auto", statuses: [], types: [], dailyLimit: 5, projects: [] },
    limits: { creditsPerDay: 10 },
    mail: { addresses: [], rules: [], aiRules: [], ...mail }, github: { sort: true, rules: [], aiRules: [] },
  },
  suggestions: [],
  today: { credits: 0, plans: 0, markedRead: 0 },
  mail: { detectedAddresses: [], ai: "on", ...over },
  github: { ai: "on" },
});
beforeEach(() => useAria.setState({ proactive: state() }));

describe("a rule in words", () => {
  it("reads as a sentence, for every condition", () => {
    expect(conditionText("mail", { field: "from", value: "alice" })).toBe("From contains “alice”");
    expect(conditionText("mail", { field: "role", value: "cc" })).toBe("I'm in CC");
    expect(conditionText("mail", { field: "recipient_count", value: "8" })).toBe("More recipients than 8");
    expect(conditionText("mail", { field: "flagged", value: "no" })).toBe("Not: flagged by me");
    expect(conditionsText("github", { conditions: [{ field: "reason", value: "subscribed" }, { field: "state", value: "done" }] })).toBe("You got it because you're subscribed and the PR or issue is merged or closed");
    expect(conditionsText("mail", { conditions: [{ field: "from", value: "a" }, { field: "role", value: "cc" }] })).toBe("From contains “a” and I'm in CC");
    expect(conditionText("github", { field: "state", value: "done" })).toBe("The PR or issue is merged or closed");
    for (const source of ["mail", "github"] as const) for (const info of FILTER_FIELDS[source]) expect(conditionText(source, { field: info.field, value: info.choices?.[0]?.value ?? "x" })).not.toContain("undefined");
  });

  it("says what is missing before it can be saved", () => {
    expect(ruleProblem("mail", { conditions: [] })).toMatch(/at least one/);
    expect(ruleProblem("mail", rule("from", " "))).toMatch(/Fill in/);
    expect(ruleProblem("mail", rule("recipient_count", "x"))).toMatch(/whole number/);
    expect(ruleProblem("mail", rule("from", "x"))).toBeUndefined();
  });

  it("moves within the list only", () => {
    expect(moved(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moved(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});

describe("a rule you accept", () => {
  it("goes on top, so it wins; a sentence goes at the end", () => {
    const settings = { rules: [rule("from", "old")], aiRules: [{ id: "x", enabled: true, text: "Old." }] };
    const hard = acceptOffer("mail", { label: "l", rule: { conditions: [{ field: "from", value: "new" }], outcome: "hide" } }, settings);
    expect(hard.mail?.rules?.map((r) => r.conditions[0]?.value)).toEqual(["new", "old"]);
    const ai = acceptOffer("mail", { label: "l", aiText: "Offered." }, settings, " Mine. ");
    expect(ai.mail?.aiRules?.map((r) => r.text)).toEqual(["Old.", "Mine."]);
    expect(SetProactiveInput.safeParse(hard).success && SetProactiveInput.safeParse(ai).success).toBe(true);
  });
});

describe("a suggestion", () => {
  const plan: Suggestion["plan"] = { asked: "Asked.", approach: "Do **it**.", files: [{ path: "a.ts", why: "Here", isNew: true }], testing: "Run it.", risks: [], questions: ["Which one?", "When?"], size: "M" };
  const make = (over: Partial<Suggestion>): Suggestion => ({ id: "s", kind: "task_plan", state: "ready", by: "aria", title: "CSV <b>export</b>", trackerTaskId: "ACME-1", trackerId: "acme", url: "https://acme.example/browse/ACME-1", createdAt: 1, updatedAt: 1, ...over });
  const html = (s: Suggestion) => renderToStaticMarkup(<SuggestionItem suggestion={s} startOpen />);

  it("says where it stands", () => {
    expect(suggestionStatus(make({ plan, repoName: "Ledger" }))).toBe("Plan ready · Ledger · medium · 2 open questions");
    expect(suggestionStatus(make({ plan, stale: true }))).toBe("The task changed since · medium · 2 open questions");
    expect(suggestionStatus(make({ state: "queued", note: "Waits for your working hours." }))).toBe("Waits for your working hours.");
    expect(suggestionStatus(make({ state: "failed", error: "The model is overloaded." }))).toBe("No plan: The model is overloaded.");
    expect(listOf(" To Do, In Progress ,,To Do")).toEqual(["To Do", "In Progress"]);
  });

  it("shows the plan with Start, and other people's words as text", () => {
    const ready = html(make({ plan }));
    expect(ready).toContain("CSV &lt;b&gt;export&lt;/b&gt;");
    for (const id of ["suggestion-start", "suggestion-edit", "suggestion-questions", "suggestion-dismiss"]) expect(ready).toContain(`data-testid="${id}"`);
    expect(ready).not.toContain('data-testid="suggestion-replan"');
    expect(html(make({ plan, stale: true }))).toContain('data-testid="suggestion-replan"');
  });

  it("asks for the project, and offers to try again", () => {
    expect(html(make({ state: "needs_project", trackerProject: "Billing" }))).toContain("Billing");
    const failed = html(make({ state: "failed", error: "No." }));
    expect(failed).toContain('data-testid="suggestion-retry"');
    expect(failed).not.toContain('data-testid="suggestion-start"');
  });
});

describe("the inbox card", () => {
  const card = (payload: Extract<CardItem, { cardType: "inbox_batch" }>["payload"]): Extract<CardItem, { cardType: "inbox_batch" }> => ({ kind: "card", id: "c", cardType: "inbox_batch", createdAt: 1, payload });
  const item = { threadId: "1", title: "Bump <b>left-pad</b>", repo: "me/moonrise", number: 4, url: "https://github.com/me/moonrise/pull/4", reason: "Your rule 1: Opened by a bot.", by: "rule" as const };
  const html = (payload: Parameters<typeof card>[0]) => renderToStaticMarkup(<InboxBatchCard card={card(payload)} />);

  it("says what a click does, with why each one is there", () => {
    const open = html({ items: [item], status: "open" });
    expect(open).toContain("1 GitHub notification looks unimportant");
    expect(open).toContain("Bump &lt;b&gt;left-pad&lt;/b&gt;");
    expect(open).toContain("Your rule 1: Opened by a bot.");
    expect(open).toMatch(/Mark (<!-- -->)?1(<!-- -->)? as read/);
  });

  it("tells afterwards what stayed unread and why, with nothing left to click", () => {
    const done = html({ items: [item], status: "done", result: { marked: 1, changed: 2, failed: 1, error: "GitHub refused it." } });
    expect(done).toContain("1 notification marked as read");
    expect(done).toContain("2 notifications stayed unread");
    expect(done).toContain("GitHub refused it.");
    expect(done).not.toContain('data-testid="inbox-batch-mark"');
  });
});

describe("the page", () => {
  const html = () => renderToStaticMarkup(<CustomizeProactive />);

  it("says when the AI rules aren't used, and offers to turn the model on", () => {
    expect(html()).not.toContain('data-testid="mail-ai-status"');
    useAria.setState({ proactive: state({ ai: "utility_off" }) });
    expect(html()).toContain('data-testid="mail-ai-turn-on"');
    useAria.setState({ proactive: state({ ai: "budget" }) });
    expect(html()).toContain("budget is used up");
    expect(html()).not.toContain('data-testid="mail-ai-turn-on"');
    expect(aiStatusText("on", "mail")).toBeUndefined();
  });

  it("asks whether an address is yours until it knows one", () => {
    useAria.setState({ proactive: state({ suggestedAddress: "sam@example.com" }) });
    expect(html()).toContain("Is it sam@example.com?");
    useAria.setState({ proactive: state({ detectedAddresses: ["sam@example.com"] }) });
    expect(html()).not.toContain('data-testid="mail-no-address"');
    expect(html()).toContain("found");
  });

  it("lists the rules in order", () => {
    useAria.setState({ proactive: state({}, { rules: [rule("from", "cto", "urgent"), rule("subject", "digest")] }) });
    const text = html().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toMatch(/1 From contains “cto” → Urgent 2 Subject contains “digest” → Hide/);
  });

  it("shows which GitHub rules mark by themselves, and which only propose", () => {
    const read = (id: string, live: boolean): FilterRule => ({ id, enabled: true, outcome: "read", live, conditions: [{ field: "bot", value: "yes" }] });
    const now = state();
    now.settings.github.rules = [read("a", true), read("b", false)];
    now.github.problem = "GitHub CLI's token can't mark notifications as read.";
    useAria.setState({ proactive: now });
    const page = html();
    expect([...page.matchAll(/data-live="(true|false)"/g)].map((m) => m[1])).toEqual(["true", "false"]);
    expect(page).toContain("Turn off");
    expect(page).toContain("Turn on");
    expect(page).toContain('data-testid="github-inbox-problem"');
  });

  it("shows other people's words as text", () => {
    const offers = renderToStaticMarkup(<RuleOffers source="mail" picked={{ title: "<img src=x>", forMe: false, offers: [] }} onDone={() => undefined} />);
    expect(offers).toContain("&lt;img src=x&gt;");
  });
});
