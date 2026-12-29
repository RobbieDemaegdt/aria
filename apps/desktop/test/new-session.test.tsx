import type { AriaApi, ModelOption, Profile, Project, Task } from "@aria/protocol";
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

import { NewSessionPage } from "../src/renderer/src/components/NewSessionPage";
import { SessionView } from "../src/renderer/src/components/SessionView";
import { Sidebar } from "../src/renderer/src/components/Sidebar";
import { EMPTY_DRAFT, firstBranch, rerunDraft, resolveDraft, startInput, suggestedProject, withProfile, withProject } from "../src/renderer/src/newSession";
import { useAria } from "../src/renderer/src/store";

type StartInput = Parameters<AriaApi["startTask"]>[0];
const starts: Array<{ input: StartInput; answer: (task: Task) => void; fail: (error: Error) => void }> = [];
const api: Partial<AriaApi> = {
  startTask: (input) => new Promise<Task>((answer, fail) => starts.push({ input, answer, fail })),
  getTranscript: async () => ({ entries: [], omitted: 0, plan: false }),
  getConductorTranscript: () => new Promise(() => {}),
  releaseConductorTranscript: async () => {},
  setUiState: async () => {},
  resolveFilePaths: async ({ paths }) => paths.map((path, i) => ({ id: `r${i}`, kind: "file" as const, name: "resolved", path, size: 7 })),
};
(globalThis as { window?: unknown }).window = { aria: api };

const project = (id: number, name: string, over: Partial<Project> = {}): Project => ({ id, name, path: `C:\\${name}`, addedVia: "scan", pinned: false, hidden: false, ...over });
const fast: Profile = { id: "p1", name: "Fast", model: "haiku", reasoningEffort: "low", mode: "autopilot", isDefault: true };
const deep: Profile = { id: "p2", name: "Deep", model: "opus", reasoningEffort: "high", mode: "plan", agent: "reviewer", isDefault: false };
const model = (id: string, efforts: string[], over: Partial<ModelOption> = {}): ModelOption => ({ id, name: id.toUpperCase(), efforts, enabled: true, ...over });
const models = [
  model("haiku", ["low", "medium"]),
  model("opus", ["none", "medium", "high"]),
  model("plain", []),
  model("off", ["low"], { enabled: false }),
  model("chat-only", ["low"], { kinds: ["conductor"] }),
];
const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  slug: id,
  title: id,
  brief: "Implement feature",
  repoId: 1,
  repoName: "Alpha",
  repoPath: "C:\\Alpha",
  profileId: "p2",
  profileName: "Deep",
  model: "opus",
  reasoningEffort: "high",
  mode: "interactive",
  state: "done",
  costCredits: 0,
  startedBy: "you",
  createdAt: 1000,
  updatedAt: 1000,
  ...over,
});
const alpha = project(1, "Alpha", { owner: "acme", repo: "alpha" });
const notes = project(2, "notes", { kind: "folder" });
const state = () => useAria.getState();
const html = () => renderToStaticMarkup(<NewSessionPage />);

beforeEach(() => {
  starts.length = 0;
  useAria.setState({
    projects: [notes, alpha],
    profiles: [fast, deep],
    models,
    integrations: { servers: [], tools: [], runtimeUp: true, refreshing: false },
    tasks: [task("t1"), task("t2")],
    newSessionPage: null,
    newSessions: { draft: EMPTY_DRAFT, rerun: EMPTY_DRAFT },
    stagedFiles: {},
    openTaskId: null,
    inspecting: false,
    inspector: null,
    myWorkOpen: false,
    sessionFull: false,
    transcripts: {},
    actionError: null,
  });
});

describe("what a draft comes down to", () => {
  const resolve = (over: Partial<typeof EMPTY_DRAFT>) => resolveDraft({ ...EMPTY_DRAFT, ...over }, { projects: [notes, alpha], profiles: [fast, deep], models });

  it("follows the project and the profile until you pick something yourself", () => {
    expect(resolve({})).toMatchObject({ projectId: 1, isGit: true, mode: "autopilot", agent: "", where: "local" });
    expect(resolve({ profileId: "p2" })).toMatchObject({ mode: "plan", agent: "reviewer" });
    expect(resolve({ profileId: "p2", mode: "interactive", agent: "" })).toMatchObject({ mode: "interactive", agent: "" });
    // A profile that's gone since: the default one.
    expect(resolve({ profileId: "gone" }).profile?.id).toBe("p1");
  });

  it("runs only a GitHub project in the cloud, and Chats interactively", () => {
    expect(resolve({ where: "cloud", remote: true })).toMatchObject({ where: "cloud", remote: false });
    expect(resolve({ projectId: 2, where: "cloud" })).toMatchObject({ where: "local", isFolder: true, isGit: false });
    expect(resolve({ projectId: 0, profileId: "p2" })).toMatchObject({ isChat: true, mode: "interactive" });
  });

  it("leaves another project's branch behind, and a mode when it goes to Chats", () => {
    const draft = { ...EMPTY_DRAFT, projectId: 1, base: "next", mode: "plan" as const, brief: "Keep me" };
    expect(withProject(draft, 1)).toBe(draft);
    expect(withProject(draft, 2)).toMatchObject({ projectId: 2, base: "", mode: "plan", brief: "Keep me" });
    expect(withProject(draft, 0)).toMatchObject({ projectId: 0, mode: null, brief: "Keep me" });
  });

  it("sends only what counts for that project, without a file's thumbnail", () => {
    const context = { projects: [notes, alpha], profiles: [fast, deep], models, hasTracker: false };
    const file = { id: "a", kind: "image" as const, name: "a.png", path: "C:\\a.png", previewDataUrl: "data:image/png;base64,AA" };
    expect(startInput({ ...EMPTY_DRAFT, projectId: 2, brief: " Sort them ", base: "next", trackerTask: "ACME-1", title: " " }, [file], context)).toEqual({
      repoId: 2,
      brief: "Sort them",
      profileId: "p1",
      agent: null,
      mode: "autopilot",
      where: "local",
      files: ["C:\\a.png"],
      attachments: [{ id: "a", kind: "image", name: "a.png", path: "C:\\a.png" }],
    });
    expect(startInput({ ...EMPTY_DRAFT, brief: "Go", base: " next ", trackerTask: " ACME-1 ", extraContext: "Specs", remote: true }, [], { ...context, hasTracker: true })).toMatchObject({
      repoId: 1,
      baseBranch: "next",
      trackerTaskId: "ACME-1",
      extraContext: "Specs",
      remote: true,
    });
  });

  it("sends a cloud session the plain name of a branch you picked on origin", () => {
    const context = { projects: [alpha], profiles: [fast], models, hasTracker: false };
    const base = (draft: Partial<typeof EMPTY_DRAFT>) => startInput({ ...EMPTY_DRAFT, brief: "Go", ...draft }, [], context).baseBranch;
    expect(base({ base: "origin/feature/login" })).toBe("origin/feature/login");
    expect(base({ base: "origin/feature/login", where: "cloud" })).toBe("feature/login");
    expect(base({ base: "feature/login", where: "cloud" })).toBe("feature/login");
  });

  it("starts from the project's default branch when you pick none, and a rerun from its session's", () => {
    expect(firstBranch(undefined, { defaultBranch: "main" })).toEqual({ name: "main", base: "", note: "project default" });
    expect(firstBranch(undefined, {})).toEqual({ name: "", base: "", note: "project default" });
    expect(firstBranch(task("t1", { baseBranch: "next" }), { defaultBranch: "main" })).toEqual({ name: "next", base: "next", note: "same commit as that session" });
  });

  it("follows the profile's model and effort until you pick one, for this session only", () => {
    expect(resolve({})).toMatchObject({ model: "haiku", effort: "low", ownModel: false });
    expect(resolve({}).offered.map((m) => m.id)).toEqual(["haiku", "opus", "plain"]);
    // The profile's effort when the model has it, else its lowest real one; a model without efforts has none.
    expect(resolve({ profileId: "p2", model: "haiku" })).toMatchObject({ model: "haiku", effort: "low", ownModel: true });
    expect(resolve({ model: "opus" })).toMatchObject({ model: "opus", effort: "medium", ownModel: true });
    expect(resolve({ model: "opus", effort: "high" })).toMatchObject({ effort: "high" });
    expect(resolve({ model: "plain", effort: "high" })).toMatchObject({ model: "plain", effort: "", efforts: [] });
    expect(resolve({ effort: "medium" })).toMatchObject({ model: "haiku", effort: "medium", ownModel: true });
    // Picking what the profile has anyway isn't a pick of your own.
    expect(resolve({ model: "haiku", effort: "low" }).ownModel).toBe(false);
    // One a task can't run on, or not anymore: the profile's.
    for (const gone of ["off", "chat-only", "gone"]) expect(resolve({ model: gone })).toMatchObject({ model: "haiku", effort: "low", ownModel: false });
  });

  it("brings another profile's model, effort and mode along, and keeps the agent you picked", () => {
    const draft = { ...EMPTY_DRAFT, model: "opus", effort: "medium", mode: "interactive" as const, agent: "explore" };
    expect(resolve(withProfile(draft, "p2"))).toMatchObject({ model: "opus", effort: "high", ownModel: false, mode: "plan", agent: "explore" });
  });

  it("sends a model only when it isn't the profile's, and always the agent the page shows", () => {
    const send = (over: Partial<typeof EMPTY_DRAFT>) => startInput({ ...EMPTY_DRAFT, brief: "Go", ...over }, [], { projects: [alpha], profiles: [fast, deep], models, hasTracker: false });
    expect(send({})).not.toHaveProperty("model");
    expect(send({})).not.toHaveProperty("reasoningEffort");
    expect(send({ model: "opus", effort: "high" })).toMatchObject({ model: "opus", reasoningEffort: "high" });
    expect(send({ model: "plain" })).toMatchObject({ model: "plain" });
    expect(send({ model: "plain" })).not.toHaveProperty("reasoningEffort");
    expect(send({ profileId: "p2" }).agent).toBe("reviewer");
    // Default coding agent, over the profile's own.
    expect(send({ profileId: "p2", agent: "" }).agent).toBeNull();
  });

  it("fills a rerun in from its task", () => {
    expect(rerunDraft(task("t1", { baseBranch: "next", extraContext: "Specs", trackerTaskId: "9", remote: true }), [fast, deep])).toMatchObject({
      rerunTaskId: "t1",
      projectId: 1,
      brief: "Implement feature",
      profileId: "p2",
      model: "opus",
      effort: "high",
      // Its profile has an agent, and it ran without one.
      agent: "",
      mode: "interactive",
      base: "next",
      extraContext: "Specs",
      trackerTask: "9",
      remote: true,
    });
    // A model it was switched to is still there, also when its profile is gone.
    const context = { projects: [alpha], profiles: [fast], models };
    expect(resolveDraft(rerunDraft(task("t1", { model: "opus", reasoningEffort: "medium" }), [fast]), context)).toMatchObject({ model: "opus", effort: "medium", ownModel: true });
    expect(resolveDraft(rerunDraft(task("t1", { model: "gone" }), [fast]), context)).toMatchObject({ model: "haiku", ownModel: false });
  });
});

describe("the project an empty page starts with", () => {
  const beta = project(3, "Beta");
  const projects = [notes, alpha, beta, project(4, "Aaa hidden", { hidden: true })];

  it("is the open session's, else the one you last started a session in, else the first", () => {
    const tasks = [task("old", { repoId: 1, createdAt: 1 }), task("new", { repoId: 2, createdAt: 9 }), task("arias", { repoId: 3, createdAt: 99, startedBy: "aria" })];
    expect(suggestedProject(projects, tasks, "arias")).toBe(3);
    expect(suggestedProject(projects, tasks, null)).toBe(2);
    expect(suggestedProject(projects, [], null)).toBe(1);
    expect(suggestedProject([], [], null)).toBeNull();
    // Neither Chats nor a project you hid.
    const others = [task("chat", { repoId: 0, kind: "chat", createdAt: 50 }), task("hidden", { repoId: 4, createdAt: 60 }), ...tasks];
    for (const open of [null, "chat", "hidden", "gone"]) expect(suggestedProject(projects, others, open)).toBe(2);
  });

  it("is picked each time the page opens empty, and not under something you wrote", () => {
    useAria.setState({ projects, tasks: [task("a", { repoId: 1, createdAt: 5 }), task("b", { repoId: 3, createdAt: 1 })] });
    state().openNewSession(2);
    // Again while it's in front of you: the project you came with stays.
    state().openNewSession();
    expect(state().newSessions.draft.projectId).toBe(2);
    // Left empty: a project alone isn't a draft.
    state().openTask("b");
    state().openNewSession();
    expect(state().newSessions.draft.projectId).toBe(3);
    state().editNewSession("draft", { brief: "Go", base: "next" });
    state().openTask("a");
    state().openNewSession();
    expect(state().newSessions.draft).toMatchObject({ projectId: 3, base: "next" });
    // From a rerun's page, "the open session" is the one behind it.
    state().clearNewSession("draft");
    state().openTask("b");
    state().openRerunTask("a");
    state().openNewSession();
    expect(state().newSessions.draft.projectId).toBe(3);
  });
});

describe("the dot on + New session", () => {
  it("says there's a draft while its page isn't open", () => {
    const dot = () => renderToStaticMarkup(<Sidebar />).includes('data-testid="nav-new-session-draft"');
    state().openNewSession(1);
    state().closeNewSession();
    expect(dot()).toBe(false);
    state().openNewSession();
    state().editNewSession("draft", { brief: "Go" });
    expect(dot()).toBe(false);
    state().closeNewSession();
    expect(dot()).toBe(true);
    // A rerun's page is another one.
    state().openRerunTask("t1");
    expect(dot()).toBe(true);
    state().clearNewSession("draft");
    expect(dot()).toBe(false);
    state().setStagedFiles("new-session", [{ id: "a", kind: "file", name: "a.txt", path: "C:\\a.txt" }]);
    expect(dot()).toBe(true);
  });
});

describe("the New session page in the session pane", () => {
  it("keeps the draft while something else is open, one at a time", () => {
    state().openNewSession(1);
    state().editNewSession("draft", { brief: "Add a toggle" });
    state().setStagedFiles("new-session", [{ id: "a", kind: "file", name: "a.txt", path: "C:\\a.txt" }]);
    const others: Array<[() => void, () => boolean]> = [
      [() => state().openTask("t1"), () => state().openTaskId === "t1"],
      [() => state().continueTask("t2"), () => state().openTaskId === "t2"],
      [() => state().openMyWork(), () => state().myWorkOpen],
      [() => state().openInspector(), () => state().inspecting],
    ];
    for (const [open, isOpen] of others) {
      open();
      expect(isOpen()).toBe(true);
      expect(state().newSessionPage).toBeNull();
      state().openNewSession();
      expect(state()).toMatchObject({ openTaskId: null, myWorkOpen: false, inspecting: false, newSessionPage: { kind: "draft" } });
      expect(state().newSessions.draft.brief).toBe("Add a toggle");
      expect(state().stagedFiles["new-session"]).toHaveLength(1);
    }
  });

  it("changes only the project or the agent you came with", () => {
    state().openNewSession(1);
    state().editNewSession("draft", { brief: "Add a toggle", mode: "plan" });
    state().openNewSession(2);
    expect(state().newSessions.draft).toMatchObject({ projectId: 2, brief: "Add a toggle", mode: "plan", more: false });
    state().openNewSession(undefined, "explore");
    expect(state().newSessions.draft).toMatchObject({ projectId: 2, brief: "Add a toggle", agent: "explore", more: true });
  });

  it("goes back to what was open, at the width it had", () => {
    state().openTask("t1", "diff");
    state().openNewSession(1);
    expect(state().sessionFull).toBe(true);
    // Another + while it's open doesn't forget where you came from.
    state().openNewSession(2);
    state().closeNewSession();
    expect(state()).toMatchObject({ openTaskId: "t1", sessionTab: "diff", sessionFull: false, newSessionPage: null });

    state().setSessionFull(true);
    state().openNewSession();
    state().closeNewSession();
    expect(state()).toMatchObject({ openTaskId: "t1", sessionFull: true });

    state().openMyWork();
    state().openNewSession();
    state().closeNewSession();
    expect(state().myWorkOpen).toBe(true);

    // The session is gone meanwhile: the chat.
    state().openTask("t1");
    state().openNewSession();
    state().apply({ type: "task_removed", taskId: "t1" });
    state().closeNewSession();
    expect(state()).toMatchObject({ openTaskId: null, myWorkOpen: false, sessionFull: false });
  });

  it("gives another session you open the width from before the page", () => {
    state().openNewSession();
    state().openTask("t1");
    expect(state().sessionFull).toBe(false);
  });

  it("gives a rerun a page of its own, which keeps your changes too", async () => {
    useAria.setState({ tasks: [task("t1", { files: ["C:\\spec.pdf", "src\\utils.ts"], extraContext: "Preserved" }), task("t2")] });
    state().openNewSession(2);
    state().editNewSession("draft", { brief: "Mine" });
    state().openRerunTask("t1");
    expect(state().newSessionPage?.kind).toBe("rerun");
    expect(state().newSessions.rerun).toMatchObject({ rerunTaskId: "t1", extraContext: "Preserved", more: true });
    expect(state().stagedFiles.rerun?.map((f) => f.path)).toEqual(["C:\\spec.pdf", "src\\utils.ts"]);
    // One you take out before the engine has looked at them doesn't come back.
    state().setStagedFiles("rerun", (files) => files.slice(1));
    await vi.waitFor(() => expect(state().stagedFiles.rerun?.map((f) => [f.path, f.size])).toEqual([["src\\utils.ts", 7]]));

    state().editNewSession("rerun", { brief: "Changed" });
    state().openTask("t2");
    state().openRerunTask("t1");
    expect(state().newSessions.rerun.brief).toBe("Changed");
    state().clearNewSession("rerun");
    expect(state().newSessions.rerun.brief).toBe("Implement feature");
    state().openRerunTask("t2");
    expect(state().newSessions.rerun.rerunTaskId).toBe("t2");
    expect(state().stagedFiles.rerun).toBeUndefined();
    expect(state().newSessions.draft.brief).toBe("Mine");

    // Its task is discarded: nothing left to rerun.
    state().apply({ type: "task_removed", taskId: "t2" });
    expect(state()).toMatchObject({ newSessionPage: null, newSessions: { rerun: EMPTY_DRAFT } });
  });
});

describe("starting from the New session page", () => {
  const started = task("new", { state: "queued" });

  it("becomes the session, in the same place and at the same width", async () => {
    state().openNewSession(1);
    state().editNewSession("draft", { brief: "Go" });
    const start = state().startNewSession("draft");
    // A second Enter while it starts does nothing.
    await state().startNewSession("draft");
    expect(starts).toHaveLength(1);
    starts[0]!.answer(started);
    await start;
    expect(state()).toMatchObject({ openTaskId: "new", newSessionPage: null, sessionFull: true, newSessions: { draft: EMPTY_DRAFT } });
  });

  it("doesn't take you away from what you opened meanwhile, and can't start twice from there", async () => {
    state().openNewSession(1);
    state().editNewSession("draft", { brief: "Go" });
    const start = state().startNewSession("draft");
    state().openTask("t1");
    state().openNewSession(2);
    await state().startNewSession("draft");
    expect(starts).toHaveLength(1);
    expect(state().newSessions.draft.projectId).toBe(1);
    state().openTask("t1");
    starts[0]!.answer(started);
    await start;
    expect(state()).toMatchObject({ openTaskId: "t1", newSessions: { draft: EMPTY_DRAFT } });
  });

  it("keeps everything when it fails, and says so where you are", async () => {
    state().openNewSession(1);
    state().editNewSession("draft", { brief: "Go", base: "nope" });
    state().setStagedFiles("new-session", [{ id: "a", kind: "file", name: "a.txt", path: "C:\\a.txt" }]);
    let start = state().startNewSession("draft");
    starts[0]!.fail(new Error("No branch nope"));
    await start;
    expect(state().newSessions.draft).toMatchObject({ brief: "Go", base: "nope", starting: false, error: "No branch nope" });
    expect(state().stagedFiles["new-session"]).toHaveLength(1);
    expect(state().actionError).toBeNull();
    expect(html()).toContain("No branch nope");

    start = state().startNewSession("draft");
    state().openTask("t1");
    starts[1]!.fail(new Error("No branch nope"));
    await start;
    expect(state().actionError).toBe("The new session didn't start: No branch nope");
  });

  it("needs a text or a file, and a profile", async () => {
    state().openNewSession(1);
    await state().startNewSession("draft");
    state().editNewSession("draft", { brief: "Go" });
    useAria.setState({ profiles: [] });
    await state().startNewSession("draft");
    expect(starts).toHaveLength(0);
  });
});

describe("what the New session page shows", () => {
  it("draws nothing until it's opened", () => {
    expect(html()).toBe("");
  });

  it("shows a git project its branch and where it runs, and Chats and folders neither", () => {
    state().openNewSession(1);
    expect(html()).toContain('data-testid="new-session-base"');
    expect(html()).toContain('data-testid="new-session-where"');
    for (const id of [0, 2]) {
      state().openNewSession(id);
      expect(html()).not.toContain('data-testid="new-session-base"');
      expect(html()).not.toContain('data-testid="new-session-where"');
    }
    state().openNewSession(0);
    expect(html()).toContain("New chat");
  });

  it("offers the models a task can run on, marks your own pick, and says when the profile's isn't available", () => {
    state().openNewSession(1);
    const options = (testId: string) => [...(new RegExp(`data-testid="new-session-${testId}".*?</select>`).exec(html())?.[0] ?? "").matchAll(/<option[^>]*>(.*?)<\/option>/g)].map((m) => m[1]!.replaceAll("<!-- -->", ""));
    expect(options("model")).toEqual(["HAIKU", "OPUS", "PLAIN"]);
    expect(options("effort")).toEqual(["low", "medium"]);
    expect(html()).not.toContain("new-session-model-reset");
    state().editNewSession("draft", { model: "plain" });
    expect(html()).toContain("new-session-model-reset");
    expect(html()).not.toContain('data-testid="new-session-effort"');
    useAria.setState({ profiles: [{ ...fast, model: "off" }] });
    state().editNewSession("draft", { model: null });
    expect(options("model")).toEqual(["OFF (not available)", "HAIKU", "OPUS", "PLAIN"]);
  });

  it("names what's set under More options while that's closed", () => {
    state().openNewSession(1);
    expect(html()).not.toContain('data-testid="new-session-set"');
    // An agent that comes with the profile counts as well.
    state().editNewSession("draft", { profileId: "p2", title: "Toggle", extraContext: "Specs", remote: true });
    const closed = html();
    for (const text of ["Agent: reviewer", "Title: Toggle", "Extra context: Specs", "Shared to GitHub"]) expect(closed).toContain(text);
    expect(closed).not.toContain('data-testid="new-session-options"');
    state().editNewSession("draft", { agent: "" });
    expect(html()).toContain("Agent: default");
    state().editNewSession("draft", { more: true });
    const open = html();
    expect(open).not.toContain('data-testid="new-session-set"');
    for (const id of ["agent", "title", "extra-context", "file-input", "add-file-btn", "remote"]) expect(open).toContain(`data-testid="new-session-${id}"`);
  });

  it("fixes a rerun's project and lists its files", () => {
    useAria.setState({ tasks: [task("t1", { title: "Sprint report", files: ["C:\\docs\\design.md"] })] });
    state().openRerunTask("t1");
    const page = html();
    expect(page).toContain("Rerun “Sprint report”");
    expect(page).toMatch(/<select[^>]*data-testid="new-session-project"[^>]*disabled=""/);
    expect(page).toContain("design.md");
    expect(page).toContain('data-testid="new-session-remove-file-0"');
  });
});

describe("SessionView", () => {
  it("renders session files badge in SessionView when task has files", () => {
    const withFiles: Task = {
      id: "task-with-files",
      slug: "task-with-files",
      title: "Task with files",
      brief: "Implement feature",
      repoId: 1,
      repoName: "Demo Project",
      repoPath: "C:\\Demo",
      profileName: "Fast",
      model: "claude-haiku-5.5",
      mode: "autopilot",
      state: "running",
      costCredits: 0,
      startedBy: "you",
      createdAt: 1000,
      updatedAt: 1000,
      extraContext: "Some extra context",
      files: ["C:\\docs\\spec.pdf", "C:\\data\\test.json"],
    };

    useAria.setState({
      tasks: [withFiles],
      openTaskId: "task-with-files",
    });

    const html = renderToStaticMarkup(<SessionView />);
    expect(html).toContain('data-testid="session-files-badge"');
    expect(html).toContain("2 files");
  });
});
