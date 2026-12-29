import type { BranchList, BranchOption } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { branchAge, branchGroups, isLinkOrPr, type FirstBranch } from "../src/renderer/src/branches";

const now = Date.parse("2026-12-28T12:00:00Z");
const hour = 3_600_000;
const here = (name: string, hours: number, over: Partial<BranchOption> = {}): BranchOption => ({ name, base: name, committedAt: now - hours * hour, ...over });
const on = (remote: string, name: string, hours: number, over: Partial<BranchOption> = {}): BranchOption => ({ name, base: `${remote}/${name}`, remote, committedAt: now - hours * hour, ...over });
const main: FirstBranch = { name: "main", base: "", note: "project default" };
const list: BranchList = {
  branches: [
    here("main", 1, { follows: "origin/main", behind: 2 }),
    here("feature/login", 50, { follows: "origin/feature/login", changed: true }),
    here("aria/add-toggle", 72),
    here("fix/#12", 80, { unusable: true }),
    { name: "fix/toast", base: "origin/fix/toast", remote: "origin" },
    on("upstream", "BDK_Init", 3),
    on("origin", "main", 1),
    on("origin", "spike", 100, { sameHere: true }),
    on("origin", "aria/from-the-cloud", 200),
  ],
};
const shown = (over: Partial<Parameters<typeof branchGroups>[1]> = {}, of: BranchList | null = list) => branchGroups(of, { first: main, where: "local", query: "", now, ...over });
const bases = (groups: ReturnType<typeof branchGroups>) => groups.map((g) => [g.label, g.rows.map((r) => r.base)]);

describe("the list of branches on the New session page", () => {
  it("starts with what you get without picking, then this PC, origin, other remotes and ARIA's sessions", () => {
    expect(bases(shown())).toEqual([
      [undefined, [""]],
      ["On this PC", ["feature/login", "fix/#12"]],
      ["On origin", ["origin/fix/toast", "origin/main"]],
      ["On upstream", ["upstream/BDK_Init"]],
      ["ARIA's sessions", ["aria/add-toggle", "origin/aria/from-the-cloud"]],
    ]);
  });

  it("says what sets a branch apart", () => {
    const rows = shown().flatMap((g) => g.rows);
    const row = (base: string) => rows.find((r) => r.base === base);
    expect(row("")).toEqual({ name: "main", base: "", note: "project default · 2 behind origin" });
    expect(row("feature/login")).toEqual({ name: "feature/login", base: "feature/login", note: "changed on origin", when: "2 d ago" });
    expect(row("fix/#12")).toMatchObject({ disabled: true, note: "ARIA can't start from this name" });
    expect(row("origin/fix/toast")).toEqual({ name: "fix/toast", base: "origin/fix/toast", when: "not fetched yet" });
    expect(row("origin/aria/from-the-cloud")).toMatchObject({ note: "on origin" });
    expect(shown({}, { branches: [here("x", 1, { follows: "upstream/main", behind: 4 })] })[1]!.rows[0]!.note).toBe("4 behind upstream/main");
  });

  it("filters by a part of the name, or of where it is, whatever the case", () => {
    expect(bases(shown({ query: " LOGIN " }))).toEqual([["On this PC", ["feature/login"]]]);
    expect(bases(shown({ query: "origin/f" }))).toEqual([["On origin", ["origin/fix/toast"]]]);
    expect(shown({ query: "nope" })).toEqual([]);
  });

  it("offers a cloud session only what's on origin, by its plain name", () => {
    expect(bases(shown({ where: "cloud" }))).toEqual([
      [undefined, [""]],
      ["On origin", ["fix/toast", "spike"]],
      ["ARIA's sessions", ["aria/from-the-cloud"]],
    ]);
  });

  it("starts a rerun with that session's own branch, and still offers origin's", () => {
    const groups = shown({ first: { name: "main", base: "main", note: "same commit as that session" } });
    expect(groups[0]!.rows).toEqual([{ name: "main", base: "main", note: "same commit as that session · 2 behind origin" }]);
    const rows = groups.flatMap((g) => g.rows.map((r) => r.base));
    expect(rows).toContain("origin/main");
    expect(new Set(rows).size).toBe(rows.length);
  });

  it("shows the newest of a long group and how many more there are", () => {
    const many = { branches: Array.from({ length: 45 }, (_, i) => here(`team/${i}`, i)) };
    expect(shown({}, many)[1]).toMatchObject({ more: 25, rows: { length: 20 } });
    expect(shown({ query: "team/44" }, many)).toMatchObject([{ more: 0, rows: [{ base: "team/44" }] }]);
  });

  it("has the first row before the branches are read, also when the default isn't known", () => {
    expect(shown({}, null)).toEqual([{ rows: [{ name: "main", base: "", note: "project default" }], more: 0 }]);
    expect(shown({ first: { name: "", base: "", note: "project default" } }, null)[0]!.rows[0]!.name).toBe("Default branch");
  });

  it("knows a link and a pull request from a name, and writes an age", () => {
    expect(["https://github.com/a/b/tree/x", "pr:12", " PR:up/3"].map(isLinkOrPr)).toEqual([true, true, true]);
    expect(["main", "pr/12", "https"].map(isLinkOrPr)).toEqual([false, false, false]);
    expect([0, 59_000, 5 * 60_000, 3 * hour, 26 * hour, 9 * 24 * hour, 70 * 24 * hour, 800 * 24 * hour].map((ms) => branchAge(now - ms, now))).toEqual([
      "just now", "just now", "5 min ago", "3 h ago", "1 d ago", "1 wk ago", "2 mo ago", "2 y ago",
    ]);
  });
});
