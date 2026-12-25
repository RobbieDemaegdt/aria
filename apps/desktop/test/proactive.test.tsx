/** Customize › Proactive (docs/proactive-plan.md): its words, its small steps, and what the page shows. */
import { FILTER_FIELDS, SetProactiveInput, type AriaApi, type FilterRule, type ProactiveState } from "@aria/protocol";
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
import { RuleOffers } from "../src/renderer/src/components/FilterRules";
import { acceptOffer, aiStatusText, conditionText, moved, ruleProblem } from "../src/renderer/src/proactive";
import { useAria } from "../src/renderer/src/store";

(globalThis as { window?: unknown }).window = { aria: {} as Partial<AriaApi> };

const rule = (field: string, value: string, outcome: FilterRule["outcome"] = "hide"): FilterRule => ({ id: `${field}-${value}`, enabled: true, conditions: [{ field, value }], outcome });
const state = (over: Partial<ProactiveState["mail"]> = {}, mail: Partial<ProactiveState["settings"]["mail"]> = {}): ProactiveState => ({
  settings: { mail: { addresses: [], rules: [], aiRules: [], ...mail } },
  mail: { detectedAddresses: [], ai: "on", ...over },
});
beforeEach(() => useAria.setState({ proactive: state() }));

describe("a rule in words", () => {
  it("reads as a sentence, for every condition", () => {
    expect(conditionText("mail", { field: "from", value: "alice" })).toBe("From contains “alice”");
    expect(conditionText("mail", { field: "role", value: "cc" })).toBe("I'm in CC");
    expect(conditionText("mail", { field: "recipient_count", value: "8" })).toBe("More recipients than 8");
    expect(conditionText("mail", { field: "flagged", value: "no" })).toBe("Not: flagged by me");
    for (const info of FILTER_FIELDS.mail) expect(conditionText("mail", { field: info.field, value: info.choices?.[0]?.value ?? "x" })).not.toContain("undefined");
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

describe("the page", () => {
  const html = () => renderToStaticMarkup(<CustomizeProactive />);

  it("says when the AI rules aren't used, and offers to turn the model on", () => {
    expect(html()).not.toContain('data-testid="mail-ai-status"');
    useAria.setState({ proactive: state({ ai: "utility_off" }) });
    expect(html()).toContain('data-testid="mail-ai-turn-on"');
    useAria.setState({ proactive: state({ ai: "budget" }) });
    expect(html()).toContain("budget is used up");
    expect(html()).not.toContain('data-testid="mail-ai-turn-on"');
    expect(aiStatusText("on")).toBeUndefined();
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

  it("shows other people's words as text", () => {
    const offers = renderToStaticMarkup(<RuleOffers source="mail" picked={{ title: "<img src=x>", forMe: false, offers: [] }} onDone={() => undefined} />);
    expect(offers).toContain("&lt;img src=x&gt;");
  });
});
