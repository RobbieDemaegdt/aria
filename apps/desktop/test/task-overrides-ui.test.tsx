import type { AriaApi, CardItem, ModelOption, Profile, Task } from "@aria/protocol";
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

import { PlanCard } from "../src/renderer/src/components/CardsApproval";
import { ProposalCard, TaskCard } from "../src/renderer/src/components/CardsTask";
import { Chat } from "../src/renderer/src/components/Chat";
import {
  permissionPresetFor,
  permissionSummaryLabel,
} from "../src/renderer/src/components/TaskOverrideControls";
import { useAria } from "../src/renderer/src/store";

const api: Partial<AriaApi> = {};
(globalThis as { window?: unknown }).window = { aria: api };

const MODELS: ModelOption[] = [
  { id: "gpt-5-mini", name: "GPT-5 mini", category: "lightweight", efforts: ["low", "medium"], enabled: true },
  { id: "claude-opus-4.6", name: "Claude Opus 4.6", category: "powerful", efforts: ["medium", "high"], enabled: true },
];

const PROFILES: Profile[] = [
  { id: "p-default", name: "Default", model: "gpt-5-mini", reasoningEffort: "medium", mode: "autopilot", isDefault: true },
  { id: "p-deep", name: "Deep", model: "claude-opus-4.6", reasoningEffort: "high", mode: "plan", isDefault: false },
];

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    slug: "dark-mode",
    title: "Dark mode",
    brief: "Add dark mode",
    repoId: 1,
    repoName: "aria",
    repoPath: "C:\\wt\\aria",
    profileId: "p-deep",
    profileName: "Deep",
    model: "claude-opus-4.6",
    reasoningEffort: "high",
    mode: "plan",
    state: "waiting_plan",
    startedBy: "you",
    createdAt: 1000,
    updatedAt: 2000,
    costCredits: 0,
    ...overrides,
  };
}

describe("TaskOverrideControls & UI cards", () => {
  beforeEach(() => {
    useAria.setState({
      status: { state: "ready", model: "gpt-5-mini" },
      timeline: [],
      tasks: [],
      projects: [],
      profiles: PROFILES,
      models: MODELS,
      replyTo: null,
      quickPromptOpen: false,
      openTaskId: null,
      transcripts: {},
      actionError: null,
    });
  });

  it("maps permission posture presets and labels cleanly", () => {
    expect(permissionPresetFor("standard", null)).toBe("standard");
    expect(permissionPresetFor("ask_every", null)).toBe("ask_every");
    expect(permissionPresetFor("allow_all", "workspace")).toBe("allow_all_sandboxed");
    expect(permissionPresetFor("allow_all", "off")).toBe("allow_all_unrestricted");
    expect(permissionPresetFor("allow_all", "strict")).toBe("custom");
    expect(permissionSummaryLabel("ask_every", null)).toBe("Approve every step");
    expect(permissionSummaryLabel("allow_all", "off")).toBe("Full autopilot");
  });

  it("renders per-task override controls on ProposalCard and permission badge on TaskCard", () => {
    const proposalCard: Extract<CardItem, { cardType: "profile_proposal" }> = {
      kind: "card",
      id: "prop-1",
      cardType: "profile_proposal",
      createdAt: 1000,
      payload: {
        repoId: 1,
        repoName: "aria",
        title: "Add overrides",
        brief: "Implement overrides",
        profileId: "p-default",
        profileName: "Default",
        model: "gpt-5-mini",
        reasoningEffort: "medium",
        mode: "plan",
        permissionPolicy: "ask_every",
      },
    };
    const proposalHtml = renderToStaticMarkup(<ProposalCard card={proposalCard} />);
    expect(proposalHtml).toContain('data-testid="proposal-profile"');
    expect(proposalHtml).toContain('data-testid="proposal-mode"');
    expect(proposalHtml).toContain('data-testid="proposal-model"');
    expect(proposalHtml).toContain('data-testid="proposal-permissions-preset"');

    const task = makeTask({ permissionPolicy: "allow_all", sandboxOverride: "off", state: "running" });
    useAria.setState({ tasks: [task] });
    const taskCard: Extract<CardItem, { cardType: "task" }> = {
      kind: "card",
      id: "task-task-1",
      cardType: "task",
      createdAt: 1000,
      payload: { taskId: task.id },
    };
    const taskHtml = renderToStaticMarkup(<TaskCard card={taskCard} />);
    expect(taskHtml).toContain('data-testid="task-policy-badge"');
    expect(taskHtml).toContain("Full autopilot");
  });

  it("renders execution selection controls and fresh-session handoff hint on PlanCard", () => {
    const task = makeTask({
      plan: { id: "plan-1", shortId: "L-1", summary: "Plan summary", plan: "1. Do X", askedAt: 1500 },
      planExecution: { profileId: "p-default", permissionPolicy: "allow_all" },
    });
    useAria.setState({ tasks: [task] });
    const planCard: Extract<CardItem, { cardType: "task_plan" }> = {
      kind: "card",
      id: "plan-card-1",
      cardType: "task_plan",
      createdAt: 1500,
      payload: { taskId: task.id, planId: "plan-1", shortId: "L-1", summary: "Plan summary", plan: "1. Do X" },
    };
    const html = renderToStaticMarkup(<PlanCard card={planCard} />);
    expect(html).toContain('data-testid="plan-execution-controls"');
    expect(html).toContain('data-testid="plan-exec-profile"');
    expect(html).toContain('data-testid="plan-exec-permissions-preset"');
    expect(html).toContain('data-testid="plan-exec-fresh-session"');
    expect(html).toContain('data-testid="plan-autopilot"');
    expect(html).toContain('data-testid="plan-interactive"');
  });

  it("renders the composer overrides toggle in Chat", () => {
    const html = renderToStaticMarkup(<Chat />);
    expect(html).toContain('data-testid="composer-overrides-toggle"');
  });
});
