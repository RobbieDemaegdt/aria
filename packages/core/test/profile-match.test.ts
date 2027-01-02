import { profileCandidates, profileReference, profileReferenceAt, profileReferences, readProfiles, withoutProfileReferences, type Profile } from "@aria/protocol";
import { describe, expect, it } from "vitest";

const profile = (name: string, more: Partial<Profile> = {}): Profile => ({ id: name, name, model: "fake-light", mode: "autopilot", isDefault: false, ...more });
const all = [profile("Default", { isDefault: true }), profile("Quick"), profile("Deep", { model: "fake-strong" }), profile("CI fix")];

/** What's found, as text: `!ci-fix=CI fix`. */
const found = (text: string, profiles: Profile[] = all) => profileReferences(text, profiles).map((r) => `${text.slice(r.start, r.end)}=${r.profile.name}`);

describe("a !profile reference", () => {
  it("is found anywhere in the message, in any letter case, with - for a space", () => {
    expect(found("!deep fix the dates in #billing")).toEqual(["!deep=Deep"]);
    expect(found("fix the dates, !DEEP.")).toEqual(["!DEEP=Deep"]);
    expect(found("!ci-fix the red run")).toEqual(["!ci-fix=CI fix"]);
    expect(found("!quick the docs, !deep: the refactor")).toEqual(["!quick=Quick", "!deep=Deep"]);
    expect(found("fix it\n!deep")).toEqual(["!deep=Deep"]);
    expect(found("!deep? Or not")).toEqual(["!deep=Deep"]);
  });

  it.each([
    "Done!",
    "that's !important",
    "wow !quickly",
    "!deeper",
    "!deep-link the share button",
    "!deep.md is missing",
    "the check `!deep` is wrong",
    "```\nif (!deep) return;\n```",
    "if !deep fails, say so",
    "return !quick",
    "const slow = !quick && retries",
    "it reads !deep || shallow",
    "!ci fix",
    "!turbo please",
    "(!deep)",
  ])("is not: %s", (text) => {
    expect(found(text)).toEqual([]);
  });

  it("prefers the longest name, and has none for two names that come out the same", () => {
    const profiles = [profile("Deep"), profile("Deep dive")];
    expect(found("!deep-dive now", profiles)).toEqual(["!deep-dive=Deep dive"]);
    expect(found("!deep now", profiles)).toEqual(["!deep=Deep"]);
    const clash = [profile("Bug fix"), profile("bug-fix")];
    expect(found("!bug-fix", clash)).toEqual([]);
    expect(profileReference(clash[0]!, clash)).toBeUndefined();
    expect(profileReference(all[3]!, all)).toBe("!ci-fix");
  });

  it("is what's being typed at the cursor, for the list", () => {
    const text = "fix it !de";
    expect(profileReferenceAt(text, text.length)).toEqual({ start: 7, end: 10, query: "de" });
    expect(profileReferenceAt("!", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(profileReferenceAt("!deep now", 3)).toEqual({ start: 0, end: 5, query: "de" });
    expect(profileReferenceAt("Done!", 5)).toBeUndefined();
    expect(profileReferenceAt("!deep ", 6)).toBeUndefined();
    expect(profileReferenceAt("if !de", 6)).toBeUndefined();
  });

  it("offers the one typed whole first, then those that start with it, the default after the others", () => {
    expect(profileCandidates(all, "").map((p) => p.name)).toEqual(["Default", "Quick", "Deep", "CI fix"]);
    expect(profileCandidates(all, "de").map((p) => p.name)).toEqual(["Deep", "Default"]);
    expect(profileCandidates(all, "ee").map((p) => p.name)).toEqual(["Deep"]);
    expect(profileCandidates([profile("Code deep"), profile("Deep dive"), ...all], "deep").map((p) => p.name)).toEqual(["Deep", "Deep dive", "Code deep"]);
    expect(profileCandidates(all, "fix").map((p) => p.name)).toEqual(["CI fix"]);
    expect(profileCandidates(all, "turbo")).toEqual([]);
  });
});

describe("a message's reading", () => {
  it("can blank the references for what else reads the text, in place", () => {
    expect(withoutProfileReferences("!quick fix quick and !deep", all)).toBe("       fix quick and      ");
  });

  it("doesn't read a reference as a word as well", () => {
    expect(readProfiles("!deep use quick", all)).toMatchObject({ references: [{ profile: { name: "Deep" } }], said: [{ name: "Quick" }] });
    expect(readProfiles("!deep", all)).toMatchObject({ references: [{ profile: { name: "Deep" } }], said: [] });
  });

  it("guesses only when nothing was said", () => {
    expect(readProfiles("make it fast", all).guess?.name).toBe("Quick");
    expect(readProfiles("make it fast, use deep", all).guess).toBeUndefined();
    expect(readProfiles("!deep make it fast", all).guess).toBeUndefined();
  });

  // The composer reads the message on every keystroke, and a pattern that backtracks would hang it on pasted text.
  it("reads long runs of spaces quickly", () => {
    const from = performance.now();
    for (const head of ["use", "fast", "profile", "deep,", "pick", "(", "[profile", "Quick"]) readProfiles(`${head}${" ".repeat(20_000)}x`, all);
    expect(performance.now() - from).toBeLessThan(2_000);
  });

  it("is empty with no profiles or no text", () => {
    expect(readProfiles("use deep", [])).toEqual({ references: [], said: [] });
    expect(readProfiles("  ", all)).toEqual({ references: [], said: [] });
  });
});
