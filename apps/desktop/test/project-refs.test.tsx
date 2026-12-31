import type { AriaApi, Project, Task, TimelineItem } from "@aria/protocol";
import { matchProjects } from "@aria/protocol";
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

import { Chat } from "../src/renderer/src/components/Chat";
import { goesToTask, ProjectLine, projectOptions, withReference, WithReferences, type ProjectRefs } from "../src/renderer/src/components/ProjectRefs";
import { useAria } from "../src/renderer/src/store";

(globalThis as { window?: unknown }).window = { aria: {} as Partial<AriaApi> };

const project = (id: number, name: string): Project => ({ id, name, path: `/src/${name}`, addedVia: "scan", pinned: false, hidden: false });
const projects = [project(1, "billing"), project(2, "billing-web"), project(3, "Garden Castle")];
const plain = (html: string) => html.replace(/<[^>]+>/g, "");

const line = (text: string) => renderToStaticMarkup(<ProjectLine refs={{ matches: matchProjects(text, projects) } as ProjectRefs} />);

describe("projects in the composer", () => {
  beforeEach(() => useAria.setState({ projects }));

  it("says in words what the marks mean", () => {
    expect(line("what did I do?")).toBe("");
    expect(plain(line("fix billing"))).toBe("Looks like project billingUse#billing");
    expect(plain(line("fix #billing"))).toBe("If this starts a session, it starts in billing");
    expect(plain(line("the same in #billing and #billing-web"))).toBe("If this starts a session, it starts in billing or billing-web");
    expect(plain(line("the same in billing and garden castle"))).toBe("Which project?#billing#Garden-Castle");
    expect(plain(line("the same in #billing and garden castle"))).toBe("If this starts a session, it starts in billingAlso#Garden-Castle");
  });

  it("labels the references in a sent message, and only those", () => {
    const html = renderToStaticMarkup(<WithReferences text={"In #billing, like garden castle\nand #123"} />);
    expect(html.match(/data-testid="msg-project"/g)).toHaveLength(1);
    expect(plain(html)).toBe("In #billing, like garden castle\nand #123");
  });

  it("opens the list for # anywhere, and for @ at the start", () => {
    const names = (text: string, cursor = text.length) => projectOptions(text, cursor, projects)?.projects.map((p) => p.name);
    expect(names("fix #bil")).toEqual(["billing", "billing-web"]);
    expect(names("fix #bil in", 11)).toBeUndefined();
    expect(names("@gar")).toEqual(["Garden Castle"]);
    expect(names("fix @gar")).toBeUndefined();
    expect(names("fix #12")).toBeUndefined();
  });

  it("writes the reference where it was typed", () => {
    expect(withReference("fix #bil", 4, 8, "#billing")).toEqual({ text: "fix #billing ", cursor: 13 });
    expect(withReference("fix #bil now", 4, 8, "#billing")).toEqual({ text: "fix #billing now", cursor: 13 });
    expect(withReference("fix billing.", 4, 11, "#billing", false)).toEqual({ text: "fix #billing.", cursor: 12 });
  });

  it("isn't for a message that goes straight to a task", () => {
    const tasks = [{ slug: "fix-login" }] as Task[];
    expect(goesToTask("@fix-login also in billing", tasks)).toBe(true);
    expect(goesToTask("@someone also in billing", tasks)).toBe(false);
  });
});

describe("which project a session started in", () => {
  const message = (started: unknown) => ({ kind: "chat", id: "m1", role: "user", content: "Fix it", createdAt: Date.now(), started }) as unknown as TimelineItem;
  const session = { taskId: "t1", repoId: 1, repoName: "billing", title: "Fix the test" };

  beforeEach(() => useAria.setState({ projects, status: { state: "ready" }, replyTo: null, streaming: [], tasks: [] }));

  it("is under your message, also for no project, and for a session that's gone", () => {
    useAria.setState({ tasks: [{ id: "t1", title: "Fix the invoice test", repoId: 1, repoName: "billing", state: "done", slug: "fix" } as Task], timeline: [message([session, { ...session, taskId: "t2", repoId: 0, repoName: "Chats", title: "Think" }])] });
    const lines = [...renderToStaticMarkup(<Chat />).matchAll(/data-testid="msg-started".*?<\/div>/g)].map((m) => plain(`<${m[0]}`));
    expect(lines).toEqual(["New session in billing · Fix the invoice test", "New chat session, no project · Think (discarded)"]);
  });

  it("isn't there for a message that started nothing", () => {
    useAria.setState({ timeline: [message(undefined)] });
    expect(renderToStaticMarkup(<Chat />)).not.toContain("msg-started");
  });
});
