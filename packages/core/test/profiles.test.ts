import { mentions } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { Profiles } from "../src/tasks/profiles.ts";
import { Store } from "../src/store/store.ts";

function setup() {
  const db = new Store(":memory:");
  const runtime = new FakeRuntime();
  const profiles = new Profiles({ db: () => db, models: () => runtime.models });
  return { db, runtime, profiles };
}

describe("Profiles", () => {
  it("seeds Default, Quick, Deep and CI fix from the catalog once, with budgets that fit each model", () => {
    const { profiles } = setup();
    expect(profiles.seedIfEmpty()).toBe(true);
    expect(profiles.seedIfEmpty()).toBe(false);
    const list = profiles.list();
    expect(list.map((p) => [p.name, p.model, p.reasoningEffort, p.mode, p.isDefault])).toEqual([
      ["Default", "fake-light", "medium", "autopilot", true],
      ["Quick", "fake-light", "low", "autopilot", false],
      ["Deep", "fake-strong", "high", "autopilot", false],
      ["CI fix", "fake-light", "medium", "autopilot", false],
    ]);
    expect(list.find((p) => p.name === "Quick")!.budgetCredits).toBe(20);
    expect(list.find((p) => p.name === "Deep")!.budgetCredits).toBe(800);
    // D47: a new install's Fix it uses the CI fix profile.
    expect(profiles.ciFix()?.name).toBe("CI fix");
  });

  it("Fix it uses (D47): your pick, or Default when there's none (an existing install) or it was deleted", () => {
    const { profiles, db } = setup();
    profiles.seedIfEmpty();
    // As an install from before item 4: no setting.
    db.setSetting("profiles.ciFixId", null);
    expect(profiles.ciFixId()).toBeUndefined();
    expect(profiles.ciFix()?.name).toBe("Default");
    const deep = profiles.byName("Deep")!;
    profiles.setCiFix(deep.id);
    expect(profiles.ciFix()?.name).toBe("Deep");
    expect(() => profiles.setCiFix("gone")).toThrow(/doesn't exist/);
    profiles.setCiFix(null);
    expect(profiles.ciFix()?.name).toBe("Default");
  });

  it("checks models and efforts against the catalog, and keeps names unique in any letter case", () => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    expect(() => profiles.save({ name: "Off", model: "fake-off", mode: "autopilot" })).toThrow(/isn't an available model/);
    expect(() => profiles.save({ name: "Bad effort", model: "fake-light", reasoningEffort: "xhigh", mode: "autopilot" })).toThrow(/supports these effort levels/);
    expect(() => profiles.save({ name: "quick", model: "fake-light", reasoningEffort: "low", mode: "interactive" })).toThrow(/already a profile called quick/);
    expect(() => profiles.save({ name: "ci FIX", model: "fake-light", reasoningEffort: "low", mode: "interactive" })).toThrow(/already a profile called ci FIX/);
    const ci = profiles.save({ name: "Nightly", model: "fake-strong", reasoningEffort: "medium", mode: "autopilot", instructions: " Run the failing job's command first. ", budgetCredits: 50 });
    expect(ci).toMatchObject({ name: "Nightly", instructions: "Run the failing job's command first.", budgetCredits: 50, isDefault: false });
    const renamed = profiles.save({ id: ci.id, name: "CI", model: "fake-strong", reasoningEffort: "low", mode: "interactive", budgetCredits: null });
    expect(renamed).toMatchObject({ id: ci.id, name: "CI", mode: "interactive" });
    expect(renamed.budgetCredits).toBeUndefined();
  });

  it("moves the default when the default profile is deleted, and keeps at least one", () => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    const [first, second, third, fourth] = profiles.list();
    profiles.setDefault(third!.id);
    expect(profiles.default()!.name).toBe("Deep");
    profiles.delete(third!.id);
    expect(profiles.default()!.id).toBe(first!.id);
    profiles.delete(second!.id);
    // The CI fix profile deleted: Fix it falls back to the default (D47).
    profiles.delete(fourth!.id);
    expect(profiles.ciFix()!.id).toBe(first!.id);
    expect(() => profiles.delete(first!.id)).toThrow(/at least one/);
  });

  it("enforces the profile policy for tasks ARIA starts", () => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    // "me": only what you named in your message
    expect(profiles.forTask({ requested: "Deep", startedBy: "aria", lastUserMessage: "add dark mode to Moonrise" })).toMatchObject({
      profile: { name: "Default" },
      note: expect.stringMatching(/didn't name a profile/),
    });
    expect(profiles.forTask({ requested: "Deep", startedBy: "aria", lastUserMessage: "use deep for this one" })).toMatchObject({ profile: { name: "Deep" }, note: "You asked for Deep." });
    expect(profiles.forTask({ requested: "Deep", startedBy: "aria", lastUserMessage: "go deeper" }).profile.name).toBe("Default");
    expect(profiles.forTask({ startedBy: "aria" }).profile.name).toBe("Default");
    // tasks you start yourself use your pick
    expect(profiles.forTask({ requested: "Quick", startedBy: "you" }).profile.name).toBe("Quick");
    // "aria": any of your profiles, with a reason
    profiles.setPolicy("aria");
    expect(profiles.forTask({ requested: "deep", startedBy: "aria", reason: "A refactor across many files." })).toMatchObject({ profile: { name: "Deep" }, note: "A refactor across many files." });
    expect(() => profiles.forTask({ requested: "Turbo", startedBy: "aria" })).toThrow(/no profile called Turbo.*Default, Quick, Deep/);
  });

  it.each(["me", "aria", "ask"] as const)("holds a !profile in your message against what ARIA passes (D132, policy %s)", (policy) => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    profiles.setPolicy(policy);
    const chose = (requested: string | undefined, message: string) => profiles.forTask({ ...(requested ? { requested } : {}), startedBy: "aria", lastUserMessage: message, reason: "Why." });
    for (const requested of [undefined, "Default", "Quick", "Deep"]) {
      expect(chose(requested, "!deep fix the dates")).toMatchObject({ profile: { name: "Deep" }, note: "You asked for Deep." });
    }
    // Your ! also wins over your own words, and "!default" keeps the default.
    expect(chose("Quick", "!deep fix it, use quick")).toMatchObject({ profile: { name: "Deep" } });
    expect(chose("Deep", "!default use deep")).toMatchObject({ profile: { name: "Default" }, note: "You asked for Default." });
    // Two in one message: one of the two, and ARIA says which.
    expect(chose("Quick", "!quick the docs, !deep the refactor")).toMatchObject({ profile: { name: "Quick" }, note: "You asked for Quick." });
    expect(() => chose("CI fix", "!quick the docs, !deep the refactor")).toThrow("The user chose Quick or Deep for this message: pass one of them as profile.");
    expect(() => chose(undefined, "!quick the docs, !deep the refactor")).toThrow(/pass one of them/);
  });

  it("doesn't switch the profile for a word that only sounds like one (D131)", () => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    const message = "the deep copy in #billing loses the dates, fix it";
    expect(profiles.forTask({ requested: "Deep", startedBy: "aria", lastUserMessage: message })).toEqual({
      profile: expect.objectContaining({ name: "Default" }),
      note: "Default: you didn't name a profile, so ARIA didn't use Deep.",
    });
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: message })).toEqual({ profile: expect.objectContaining({ name: "Default" }) });
    // Said as well: the word that was said counts.
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: `${message}, use Quick` }).profile.name).toBe("Quick");
  });

  it("takes the one ARIA passes when your words ask for both", () => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    const message = "use Deep for the refactor and use Quick for the docs";
    expect(profiles.forTask({ requested: "Quick", startedBy: "aria", lastUserMessage: message }).profile.name).toBe("Quick");
    expect(profiles.forTask({ requested: "Deep", startedBy: "aria", lastUserMessage: message }).profile.name).toBe("Deep");
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: message }).profile.name).toBe("Default");
  });
});

describe("mentions", () => {
  it.each([
    ["Use Deep for this", "Deep", true],
    ["use DEEP.", "Deep", true],
    ["go deeper", "Deep", false],
    ["with the CI fix profile", "CI fix", true],
    ["Quickly add it", "Quick", false],
  ])("%s / %s → %s", (text, name, expected) => {
    expect(mentions(text, name)).toBe(expected);
  });
});

const names = (profiles: Array<{ name: string }>) => profiles.map((p) => p.name);

describe("a profile you say", () => {
  it.each([
    // Typos and normalized names
    ["use deeep for this refactor", "Deep"],
    ["deeep: refactor the auth module", "Deep"],
    ["run with depp profile", "Deep"],
    ["use depe for this", "Deep"],
    ["use quikc profile", "Quick"],
    ["with qiuck", "Quick"],
    ["run with cifix", "CI fix"],
    ["use ci-fix on this branch", "CI fix"],
    ["profile: ci_fix", "CI fix"],
    // Said in other words
    ["use fast profile to rename the variable", "Quick"],
    ["with a lightweight model", "Quick"],
    ["use low effort for this", "Quick"],
    ["with deep reasoning, audit the parser", "Deep"],
    ["use high reasoning on this task", "Deep"],
    ["use the bugfix profile", "CI fix"],
    ["refactor auth in #billing, use the strongest model", "Deep"],
    ["I want the Deep profile for this", "Deep"],
    ["Please use the CI fix profile.", "CI fix"],
    ["Choose Deep for this one", "Deep"],
    ["run it on Quick please", "Quick"],
    ["don't use Deep for this, use Quick", "Quick"],
    // Prefix and suffix syntax
    ["profile: deep — refactor the store", "Deep"],
    ["[Quick] update the changelog", "Quick"],
    ["investigate the race condition (deep)", "Deep"],
    ["rework the date picker, deep", "Deep"],
    ["fix the dates in #billing. Deep.", "Deep"],
    ["deep please", "Deep"],
    // The whole message, as when ARIA asked which profile
    ["Deep", "Deep"],
    ["the deep one", "Deep"],
    ["ok, quick please", "Quick"],
    ["CI fix.", "CI fix"],
    ["rename the helper — use quick", "Quick"],
    ["fix the lint error /quick", "Quick"],
    // Model mentions (catalog & well-known model families)
    ["use fake-strong for this", "Deep"],
    ["run with Fake Strong", "Deep"],
    ["use sonnet for this task", "Deep"],
    ["with claude opus", "Deep"],
    ["use claude for this", "Deep"],
    ["use haiku for this small tweak", "Quick"],
  ])("is applied: %s → %s", (prompt, expectedName) => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    expect(names(profiles.read(prompt).said)).toEqual([expectedName]);
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: prompt })).toMatchObject({
      profile: { name: expectedName },
      note: `You asked for ${expectedName}.`,
    });
    expect(profiles.forTask({ requested: expectedName, startedBy: "aria", lastUserMessage: prompt })).toMatchObject({
      profile: { name: expectedName },
      note: `You asked for ${expectedName}.`,
    });
  });

  it("matches custom profiles by model family in the catalog and by typo", () => {
    const { profiles, runtime } = setup();
    runtime.models.push({
      id: "claude-sonnet-4.6",
      name: "Claude Sonnet 4.6",
      category: "versatile",
      priceCategory: "medium",
      inputPrice: 100,
      outputPrice: 500,
      efforts: ["low", "medium", "high"],
      enabled: true,
    });
    profiles.seedIfEmpty();
    profiles.save({ name: "Nightly", model: "claude-sonnet-4.6", reasoningEffort: "high", mode: "autopilot" });

    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: "run this with sonnet" })).toMatchObject({
      profile: { name: "Nightly" },
      note: "You asked for Nightly.",
    });
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: "use claude-sonnet-4.6" })).toMatchObject({
      profile: { name: "Nightly" },
      note: "You asked for Nightly.",
    });
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: "use nighlty for this" })).toMatchObject({
      profile: { name: "Nightly" },
      note: "You asked for Nightly.",
    });
  });
});

describe("a word that only sounds like a profile", () => {
  it.each([
    ["the deep copy in #billing loses the dates, fix it", "Deep"],
    ["fix the quick start guide of #billing", "Quick"],
    ["make it fast", "Quick"],
    ["add a deep link to the settings page", "Deep"],
    ["the Deep Sea theme looks washed out", "Deep"],
    ["explain the CI fix button", "CI fix"],
    ["do a quik fix on the readme", "Quick"],
    ["do this fast", "Quick"],
    ["do a thorough investigation of the memory leak", "Deep"],
    ["fix the failing ci on main", "CI fix"],
  ])("is offered, never applied: %s → %s", (prompt, expectedName) => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    expect(profiles.read(prompt)).toMatchObject({ said: [], references: [], guess: { name: expectedName } });
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: prompt }).profile.name).toBe("Default");
    expect(profiles.forTask({ requested: expectedName, startedBy: "aria", lastUserMessage: prompt })).toMatchObject({
      profile: { name: "Default" },
      note: `Default: you didn't name a profile, so ARIA didn't use ${expectedName}.`,
    });
  });

  it.each([
    "go deeper",
    "Quickly add it",
    "add dark mode to Moonrise",
    "fix the contrast in light mode",
    "keep the existing layout and don't break it",
    "does this quirk happen on Windows?",
    "use Quick or Deep for this",
    "fast and thorough check",
    "don't use the deep profile",
    "Done! That's !important",
  ])("or nothing at all, for one that doesn't or is two things: %s", (prompt) => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    expect(profiles.read(prompt)).toEqual({ references: [], said: [] });
    expect(profiles.forTask({ startedBy: "aria", lastUserMessage: prompt }).profile.name).toBe("Default");
    expect(profiles.forTask({ requested: "Deep", startedBy: "aria", lastUserMessage: prompt }).profile.name).toBe("Default");
  });

  it.each([
    "add a deep learning example, and use deep links for the share button",
    "make the app use a fast model for summaries",
    "use the cheapest model to tag the photos in the gallery",
    "add a quick profile view for the user",
    "the Deep profile is what the old screen was called",
    "when I switch to dark mode the quick actions vanish",
    "support two search levels: shallow, deep",
    "deep?",
    "not deep",
    "the deep end",
  ])("isn't taken for one you said: %s", (prompt) => {
    const { profiles } = setup();
    profiles.seedIfEmpty();
    expect(profiles.read(prompt).said).toEqual([]);
  });
});
