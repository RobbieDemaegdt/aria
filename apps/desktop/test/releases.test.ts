/** What's new leads somewhere: every place a release's notes name is still in Customize, also for stable ARIA. */
import { RELEASES } from "@aria/core";
import { compareVersions } from "@aria/protocol";
import { expect, it } from "vitest";
import { pageInfo, sectionsIn } from "../src/renderer/src/settingsIndex";

it("every place in the release notes exists in stable ARIA", () => {
  const places = RELEASES.flatMap((r) => [
    ...r.features.flatMap((f) => (f.action?.kind === "view" && f.action.customizePage ? [{ at: `${r.version}: ${f.title}`, page: f.action.customizePage, section: f.action.customizeSection }] : [])),
    ...(r.newSettings ?? []).map((s) => ({ at: `${r.version}: ${s.title}`, page: s.customizePage, section: s.customizeSection })),
  ]);
  expect(places.length).toBeGreaterThan(5);
  for (const { at, page, section } of places) {
    expect(pageInfo(page).page, at).toBe(page);
    if (section) expect(sectionsIn(pageInfo(page), "stable").map((s) => s.id), at).toContain(section);
  }
});

it("the releases are newest first, once each", () => {
  for (let i = 1; i < RELEASES.length; i++) expect(compareVersions(RELEASES[i - 1]!.version, RELEASES[i]!.version), RELEASES[i]!.version).toBeGreaterThan(0);
});
