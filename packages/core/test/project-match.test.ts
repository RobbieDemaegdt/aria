import { matchedProjects, matchProjects, projectCandidates, projectReference, referenceAt, type Project } from "@aria/protocol";
import { describe, expect, it } from "vitest";

let id = 0;
const project = (name: string, more: Partial<Project> = {}): Project => ({ id: ++id, name, path: `/home/you/src/${name}`, addedVia: "scan", pinned: false, hidden: false, ...more });
const github = (owner: string, repo: string, more: Partial<Project> = {}) => project(repo, { host: "github.com", owner, repo, ...more });

/** What's found, as text: `ref:#billing=billing`, `words:castle defense=garden-castle-defense`. */
const found = (text: string, projects: Project[]) =>
  matchProjects(text, projects).map((m) => `${m.kind === "reference" ? "ref" : "words"}:${text.slice(m.start, m.end)}=${m.projects.map((p) => p.name).join("|")}`);

const billing = github("acme", "billing");
const web = github("acme", "billing-web");
const castle = project("Garden Castle Defense");
const aria = github("robbie", "aria");
const docs = project("docs");
const all = [billing, web, castle, aria, docs];

describe("a project in plain words", () => {
  it("finds the whole name, whatever its letter case and separators", () => {
    expect(found("fix the test in Billing, please", all)).toEqual(["words:Billing=billing"]);
    expect(found("make garden-castle_defense faster", all)).toEqual(["words:garden-castle_defense=Garden Castle Defense"]);
    expect(found("make GardenCastleDefense faster", all)).toEqual(["words:GardenCastleDefense=Garden Castle Defense"]);
    expect(found("billing web is slow", all)).toEqual(["words:billing web=billing-web"]);
    expect(found("billing's README.", all)).toEqual(["words:billing=billing"]);
  });

  it("finds two or more words of a longer name, not one", () => {
    expect(found("notes for the castle defense game", all)).toEqual(["words:castle defense=Garden Castle Defense"]);
    expect(found("notes for the castle game", all)).toEqual([]);
    const art = project("state-of-the-art");
    expect(found("what's the state of the build?", [art])).toEqual([]);
    expect(found("a new web app", [project("acme-web-app")])).toEqual([]);
  });

  it("names every project the words fit", () => {
    const one = project("castle-defense-api");
    const two = project("castle-defense-web");
    expect(found("fix castle defense", [one, two])).toEqual(["words:castle defense=castle-defense-api|castle-defense-web"]);
    expect(found("the same in billing and garden castle defense", all)).toEqual(["words:billing=billing", "words:garden castle defense=Garden Castle Defense"]);
  });

  it("doesn't find part of a word, a path or an address", () => {
    for (const text of ["rebilling", "my-billing", "billing-old", "src/billing", "billing/src", "billing.ts", "x@billing.com", "https://billing.example.com", "/billing", "C:\\billing\\x"]) expect(found(text, [billing]), text).toEqual([]);
  });

  it("finds owner/repo and links to it, and a fork by its upstream", () => {
    expect(found("look at acme/billing.", all)).toEqual(["words:acme/billing=billing"]);
    expect(found("see https://github.com/Acme/Billing-web/pull/12", all)).toEqual(["words:Acme/Billing-web=billing-web"]);
    expect(found("clone git@github.com:acme/billing.git", all)).toEqual(["words:acme/billing=billing"]);
    expect(found("acme/billing/src/a.ts", all)).toEqual([]);
    const fork = github("robbie", "tower", { upstream: "castle/tower" });
    expect(found("https://github.com/castle/tower/issues/3", [fork])).toEqual(["words:castle/tower=tower"]);
    // Another host's project isn't the one on github.com.
    expect(found("https://github.com/acme/ledger", [github("acme", "ledger", { host: "gitlab.com" })])).toEqual([]);
  });

  it("wants more than the name for the assistant's own and for everyday words", () => {
    expect(found("ARIA, what's running?", all)).toEqual([]);
    expect(found("thanks aria", all)).toEqual([]);
    expect(found("fix the header in aria", all)).toEqual(["words:aria=aria"]);
    expect(found("the ARIA repo is red", all)).toEqual(["words:ARIA=aria"]);
    expect(found("fix a typo in the docs", all)).toEqual([]);
    expect(found("fix a typo in the docs project", all)).toEqual(["words:docs=docs"]);
    expect(found("in project docs", all)).toEqual(["words:docs=docs"]);
  });

  it("leaves hidden projects out", () => {
    const hidden = project("ledger", { hidden: true });
    expect(found("ledger and #ledger", [hidden])).toEqual([]);
    expect(projectReference(hidden, [hidden])).toBeUndefined();
  });
});

describe("a # reference", () => {
  it("is one project, with - for spaces, in any letter case", () => {
    expect(found("fix #billing", all)).toEqual(["ref:#billing=billing"]);
    expect(found("(#Billing), #garden-castle-defense.", all)).toEqual(["ref:#Billing=billing", "ref:#garden-castle-defense=Garden Castle Defense"]);
    expect(found("#aria and #docs", all)).toEqual(["ref:#aria=aria", "ref:#docs=docs"]);
    expect(found("#acme/billing", all)).toEqual(["ref:#acme/billing=billing"]);
    expect(found("#billing-web", all)).toEqual(["ref:#billing-web=billing-web"]);
    expect(projectReference(castle, all)).toBe("#Garden-Castle-Defense");
  });

  it("isn't a number, an unknown name, or inside a word or a link", () => {
    const year = project("2048");
    for (const text of ["#123", "#todo", "#billings", "#billing-old", "#billing/src", "a#billing", "https://x.dev/page#billing", "https://x.dev/#billing", "# billing notes"]) {
      expect(matchProjects(text, [billing]).filter((m) => m.kind === "reference"), text).toEqual([]);
    }
    expect(found("fix #2048", [year])).toEqual([]);
    expect(projectReference(year, [year])).toBe("#src/2048");
  });

  it("goes with the project: one that's gone is plain text", () => {
    expect(found("fix #billing", [castle])).toEqual([]);
  });

  it("says which of two projects with one name", () => {
    const mine = github("robbie", "tower");
    const theirs = github("castle", "tower", { path: "/home/you/other/tower" });
    const local = project("tower", { path: "C:\\work\\tower" });
    const projects = [mine, theirs, local];
    expect(projects.map((p) => projectReference(p, projects))).toEqual(["#robbie/tower", "#castle/tower", "#work/tower"]);
    // The short form fits all three, so it's only words.
    expect(matchProjects("#tower", projects)).toEqual([{ start: 1, end: 6, kind: "words", projects }]);
    for (const p of projects) expect(matchedProjects(matchProjects(`in ${projectReference(p, projects)}`, projects), "reference")).toEqual([p]);
  });

  it("tells two clones of one repository apart by their folders", () => {
    const one = github("acme", "ledger", { path: "/home/you/a/x/ledger" });
    const two = github("acme", "ledger", { path: "/home/you/b/x/ledger" });
    expect([one, two].map((p) => projectReference(p, [one, two]))).toEqual(["#a/x/ledger", "#b/x/ledger"]);
  });
});

describe("the # list", () => {
  it("opens for the # at the cursor", () => {
    expect(referenceAt("fix #bil", 8)).toEqual({ start: 4, end: 8, query: "bil" });
    expect(referenceAt("fix #billing now", 8)).toEqual({ start: 4, end: 12, query: "bil" });
    expect(referenceAt("#", 1)).toEqual({ start: 0, end: 1, query: "" });
    for (const [text, cursor] of [["#billing now", 12], ["fix #12", 7], ["a#b", 3], ["fix", 3], ["#b", 0]] as const) expect(referenceAt(text, cursor), text).toBeUndefined();
  });

  it("offers what starts with it first, then what has it in the name or owner", () => {
    const names = (query: string) => projectCandidates(all, query).map((p) => p.name);
    expect(names("bill")).toEqual(["billing", "billing-web"]);
    expect(names("web")).toEqual(["billing-web"]);
    expect(names("acme")).toEqual(["billing", "billing-web"]);
    expect(names("zzz")).toEqual([]);
    expect(projectCandidates([billing, { ...web, pinned: true }], "").map((p) => p.name)).toEqual(["billing-web", "billing"]);
  });
});

it("reads a long paste fast enough for every key press", () => {
  const projects = Array.from({ length: 300 }, (_, i) => project(`some-project-${i}-api`));
  const text = "some project 12 api, # heading and some words about src/things\n".repeat(800);
  matchProjects(text, projects);
  const start = performance.now();
  matchProjects(text, projects);
  expect(performance.now() - start).toBeLessThan(250);
});
