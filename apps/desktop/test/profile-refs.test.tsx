import type { AriaApi, Profile, ProfilePolicy, Project } from "@aria/protocol";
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

import { useProfileRefs } from "../src/renderer/src/components/ProfileRefs";
import { MarkedField, ProjectLine, useProjectRefs, WithReferences } from "../src/renderer/src/components/ProjectRefs";
import { useAria } from "../src/renderer/src/store";

(globalThis as { window?: unknown }).window = { aria: {} as Partial<AriaApi> };

const project: Project = { id: 1, name: "billing", path: "/src/billing", addedVia: "scan", pinned: false, hidden: false };
const profile = (name: string, more: Partial<Profile> = {}): Profile => ({ id: name, name, model: "light", mode: "autopilot", isDefault: false, ...more });
const profiles = [profile("Default", { isDefault: true }), profile("Quick"), profile("Deep", { model: "strong" }), profile("CI fix")];

function Composer({ text }: { text: string }) {
  const field = { current: null };
  const refs = useProjectRefs({ text, setText: () => {}, field, off: false, closedFor: null });
  const profileRefs = useProfileRefs({ text, setText: () => {}, field, off: false, closedFor: null });
  return (
    <>
      <MarkedField text={text} matches={refs.matches} profiles={profileRefs.references} field={field}>
        <textarea defaultValue="" />
      </MarkedField>
      <ProjectLine refs={refs} profile={profileRefs.segment} />
    </>
  );
}

const line = (text: string) => {
  const html = renderToStaticMarkup(<Composer text={text} />);
  const at = html.indexOf('role="status"');
  return at === -1 ? "" : html.slice(html.indexOf(">", at) + 1).replace(/<[^>]+>/g, "");
};

const use = (profilePolicy: ProfilePolicy) => useAria.setState({ projects: [project], profiles, profilePolicy, tasks: [], models: [] });

describe("the worker profile under the composer", () => {
  beforeEach(() => use("me"));

  it("says which profile a session starts with, and offers the others", () => {
    expect(line("fix #billing")).toBe("If this starts a session, it starts in billing with Default·!quick!deep!ci-fix");
    expect(line("!deep fix #billing")).toBe("If this starts a session, it starts in billing with Deep");
    expect(line("fix #billing, use deep")).toBe("If this starts a session, it starts in billing with Deep");
    expect(line("!quick the docs and !deep the code")).toBe("If this starts a session, it starts with Quick or Deep");
    expect(line("fix billing")).toBe("Looks like project billingUse#billing· Profile: Default·!quick!deep!ci-fix");
  });

  it("offers a profile a word sounds like, and doesn't take it", () => {
    expect(line("the deep copy in #billing loses the dates")).toBe("If this starts a session, it starts in billing with Default·Sounds like Deep:!deep");
  });

  it("says who picks under the other two settings, unless you chose with !", () => {
    use("aria");
    expect(line("fix #billing, use deep")).toBe("If this starts a session, it starts in billing with a profile ARIA picks·!quick!deep!ci-fix");
    expect(line("!quick fix #billing")).toBe("If this starts a session, it starts in billing with Quick");
    use("ask");
    expect(line("fix billing")).toBe("Looks like project billingUse#billing· Profile: ARIA proposes it·!quick!deep!ci-fix");
  });

  it("isn't there without a project or a !", () => {
    for (const text of ["what's running?", "make it fast", "use deep for this", "Done!", "!turbo"]) expect(line(text)).toBe("");
  });

  it("marks !deep as a reference, in the field and in your sent message, and reads no project in it", () => {
    useAria.setState({ projects: [{ ...project, name: "quick" }] });
    const field = renderToStaticMarkup(<Composer text="!quick fix it" />);
    expect(field.match(/data-testid="profile-ref"[^>]*>!quick</g)).toHaveLength(1);
    expect(field).not.toContain("project-words");
    const sent = renderToStaticMarkup(<WithReferences text="!deep and !quick, in #quick" />);
    expect([...sent.matchAll(/data-testid="(msg-\w+)"[^>]*>([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`)).toEqual(["msg-profile:!deep", "msg-profile:!quick", "msg-project:#quick"]);
  });

  it("puts no label on a routine's !deep: nothing holds it", () => {
    expect(renderToStaticMarkup(<WithReferences text="[Scheduled routine: Triage] !deep triage the builds" routine />)).not.toContain("msg-profile");
  });
});
