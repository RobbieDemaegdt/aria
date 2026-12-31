/** Customize › Proactive (docs/proactive-plan.md): its words, its small steps, and what the page shows. */
import { conditionsText, conditionText, FILTER_FIELDS, SetProactiveInput, type AriaApi, type CardItem, type FilterRule, type DraftSuggestion, type PlanSuggestion, type ProactiveState, type Suggestion } from "@aria/protocol";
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
import { FilterRuleCard, InboxBatchCard } from "../src/renderer/src/components/CardsProactive";
import { OutlookMailCard } from "../src/renderer/src/components/CardsWatch";
import { DraftReplyView } from "../src/renderer/src/components/DraftReply";
import { SuggestionItem } from "../src/renderer/src/components/Suggestions";
import { RuleOffers } from "../src/renderer/src/components/FilterRules";
import { acceptOffer, addressLine, aiStatusText, firstGap, listOf, moved, preparedText, ruleProblem, withSavedElsewhere, suggestionStatus } from "../src/renderer/src/proactive";
import { useAria } from "../src/renderer/src/store";

(globalThis as { window?: unknown }).window = { aria: {} as Partial<AriaApi> };

const rule = (field: string, value: string, outcome: FilterRule["outcome"] = "hide"): FilterRule => ({ id: `${field}-${value}`, enabled: true, conditions: [{ field, value }], outcome });
const state = (over: Partial<ProactiveState["mail"]> = {}, mail: Partial<ProactiveState["settings"]["mail"]> = {}): ProactiveState => ({
  settings: {
    enabled: true,
    plans: { mode: "auto", statuses: [], types: [], dailyLimit: 5, projects: [] },
    limits: { creditsPerDay: 10 },
    mail: { addresses: [], rules: [], aiRules: [], autoDraft: false, writingNotes: "", ...mail }, github: { sort: true, rules: [], aiRules: [] },
  },
  suggestions: [],
  today: { credits: 0, plans: 0, drafts: 0, markedRead: 0 },
  mail: { detectedAddresses: [], ai: "on", cannot: {}, ...over },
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
  const plan: PlanSuggestion["plan"] = { asked: "Asked.", approach: "Do **it**.", files: [{ path: "a.ts", why: "Here", isNew: true }], testing: "Run it.", risks: [], questions: ["Which one?", "When?"], size: "M" };
  const make = (over: Partial<PlanSuggestion>): PlanSuggestion => ({ id: "s", kind: "task_plan", state: "ready", by: "aria", title: "CSV <b>export</b>", trackerTaskId: "ACME-1", trackerId: "acme", url: "https://acme.example/browse/ACME-1", createdAt: 1, updatedAt: 1, ...over });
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

describe("a drafted reply", () => {
  const draft = (over: Partial<DraftSuggestion> = {}, text = "Hi Alice, fine by me."): DraftSuggestion => ({ id: "d", kind: "mail_draft", state: "ready", by: "aria", title: "Notes", messageId: "m", from: "Alice", createdAt: 1, updatedAt: 1, draft: { text, to: ["alice@example.com"], all: ["alice@example.com", "bob@example.com"] }, ...over });
  const html = (s: DraftSuggestion) => renderToStaticMarkup(<DraftReplyView suggestion={s} />);
  const button = (page: string, id: string) => new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`).exec(page)?.[0] ?? "";

  it("says who gets it, and offers everyone only when there are more", () => {
    const page = html(draft());
    expect(page).toContain("alice@example.com");
    expect(button(page, "draft-send")).not.toContain('disabled=""');
    expect(button(page, "draft-send-all")).not.toBe("");
    expect(button(html(draft({ draft: { text: "x", to: ["a@x.com"], all: ["a@x.com"] } })), "draft-send-all")).toBe("");
    expect(html(draft({ draft: { text: "x", to: ["a@evil.example"], all: ["a@evil.example"], elsewhere: true } }))).toContain("isn&#x27;t the address they wrote from");
  });

  it("can't be sent with a gap, but can be kept as a draft", () => {
    const page = html(draft({}, "See you on [fill in: which day]."));
    expect(page).toContain("Fill in [fill in: which day] before you send it.");
    expect(button(page, "draft-send")).toContain('disabled=""');
    expect(button(page, "draft-save")).not.toContain('disabled=""');
    expect(firstGap("All set [see attachment].")).toBeUndefined();
  });

  it("says why it can't send, and keeps Copy", () => {
    const now = state({ cannot: { reply: "Work IQ Mail isn't connected.", reply_all: "x", draft: "y" } });
    useAria.setState({ proactive: now });
    const page = html(draft());
    for (const id of ["draft-send", "draft-send-all", "draft-save"]) expect(button(page, id)).toContain('disabled=""');
    expect(button(page, "draft-copy")).not.toContain('disabled=""');
    expect(page).toContain("Work IQ Mail isn&#x27;t connected.");
  });

  it("is on the email's card, with what became of it", () => {
    const card = (reply?: { how: "reply" | "draft"; at: number }): Extract<CardItem, { cardType: "outlook_mail" }> => ({ kind: "card", id: "c", cardType: "outlook_mail", createdAt: 1, payload: { messageId: "m", subject: "Notes", fromName: "Alice", receivedAt: 1, urgency: "action_needed", reason: "r", ...(reply ? { reply } : {}) } });
    const render = (c: ReturnType<typeof card>) => renderToStaticMarkup(<OutlookMailCard card={c} />);
    expect(render(card())).toContain('data-testid="outlook-mail-draft"');
    useAria.setState({ proactive: { ...state(), suggestions: [draft()] } });
    expect(render(card())).toContain('data-testid="draft-text"');
    expect(render(card())).not.toContain('data-testid="outlook-mail-draft"');
    expect(render(card({ how: "reply", at: 1 }))).toContain("Reply sent.");
    expect(render(card({ how: "reply", at: 1 }))).not.toContain('data-testid="draft-text"');
  });

  it("says where it stands", () => {
    expect(suggestionStatus(draft())).toBe("Draft ready · to Alice");
    expect(suggestionStatus(draft({ state: "working" }))).toBe("Writing it again…");
    const { draft: _none, ...fresh } = draft({ state: "working" });
    expect(suggestionStatus(fresh)).toBe("Reading the thread and writing a reply…");
    expect(addressLine(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
  });
});

describe("saving rules", () => {
  it("keeps what was saved elsewhere meanwhile, and what you deleted stays deleted", () => {
    const ids = (list: Array<{ id: string }>) => list.map((r) => r.id).join("");
    const r = (text: string) => [...text].map((id) => ({ id }));
    // Began with abc; moved b up and deleted c; meanwhile n came on top.
    expect(ids(withSavedElsewhere(r("ba"), r("abc"), r("nabc"), true))).toBe("nba");
    expect(ids(withSavedElsewhere(r("ab"), r("a"), r("an"), false))).toBe("abn");
    expect(ids(withSavedElsewhere(r("ba"), r("ab"), r("ab"), true))).toBe("ba");
  });
});

describe("a rule ARIA proposes", () => {
  type Payload = Extract<CardItem, { cardType: "filter_rule" }>["payload"];
  const html = (over: Partial<Payload>) =>
    renderToStaticMarkup(<FilterRuleCard card={{ kind: "card", id: "c", cardType: "filter_rule", createdAt: 1, payload: { source: "mail", why: "You asked for it in the chat.", rule: { conditions: [{ field: "from", value: "build" }], outcome: "hide" }, status: "open", ...over } }} />);
  const text = (page: string) => page.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

  it("says what it does and why, and leaves the click to you", () => {
    const open = html({});
    expect(text(open)).toContain("You asked for it in the chat.");
    expect(text(open)).toContain("From contains “build” → Hide");
    expect(open).toContain('data-testid="filter-rule-save"');
    expect(html({ status: "saved" })).not.toContain('data-testid="filter-rule-save"');
    expect(text(html({ source: "github", rule: { conditions: [{ field: "bot", value: "yes" }], outcome: "read" } }))).toContain("starts in preview");
  });

  it("shows a sentence of yours as it is", () => {
    const { rule: _rule, ...payload } = { source: "mail" as const, why: "w", rule: undefined, aiText: "Nothing about <coffee>.", status: "open" as const };
    expect(text(renderToStaticMarkup(<FilterRuleCard card={{ kind: "card", id: "c", cardType: "filter_rule", createdAt: 1, payload }} />))).toContain("“Nothing about &lt;coffee&gt;.”");
  });

  it("counts what waits in the morning brief", () => {
    expect(preparedText({ plans: 2, drafts: 1, questions: 0, notifications: 4 })).toBe("2 plans · 1 draft reply · 4 notifications to clear");
    expect(preparedText({ plans: 1, drafts: 2, questions: 1, notifications: 1 })).toBe("1 plan · 2 draft replies · 1 question · 1 notification to clear");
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

  it("offers a window of its own for emails on Windows only, and not on another device", () => {
    const { pc, attention } = useAria.getState();
    const here = window as { ariaRemote?: boolean };
    try {
      useAria.setState({ pc: { platform: "win32" } });
      expect(html()).toContain('data-testid="outlook-open-in"');
      expect(html()).not.toContain("Edge has to be signed in");
      useAria.setState({ attention: { ...attention, outlookOpenIn: "window" } });
      expect(html()).toContain("Edge has to be signed in");
      here.ariaRemote = true;
      expect(html()).not.toContain('data-testid="outlook-open-in"');
      here.ariaRemote = false;
      useAria.setState({ pc: { platform: "linux" } });
      expect(html()).not.toContain('data-testid="outlook-open-in"');
    } finally {
      delete here.ariaRemote;
      useAria.setState({ pc, attention });
    }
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
