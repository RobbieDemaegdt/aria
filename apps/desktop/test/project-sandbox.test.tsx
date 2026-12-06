/**
 * Phase C of docs/sandbox-access-plan.md in the window: a project's sandbox in Customize › Permissions (C1, C2), and
 * the badges a task gets for it.
 */
import type { AriaApi, CardItem, PolicySettings, Project, Task } from "@aria/protocol";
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

import { Card } from "../src/renderer/src/components/Cards";
import { ProjectSandboxSettings } from "../src/renderer/src/components/ProjectSandboxSettings";
import { SandboxRolloutSettings } from "../src/renderer/src/components/SandboxRolloutSettings";
import { useAria } from "../src/renderer/src/store";

(globalThis as { window?: unknown }).window = { aria: {} as Partial<AriaApi> };

const NOW = Date.now();
const project = (id: number, name: string): Project => ({ id, name, path: `C:\\GitHub\\${name}`, addedVia: "scan", pinned: false, hidden: false });
const policy = (sandbox: Partial<PolicySettings["sandbox"]> = {}): PolicySettings => ({
  rules: [],
  sandbox: { supported: true, enabled: true, allowedHosts: ["registry.npmjs.org"], allowedPaths: [], ...sandbox },
});
const makeTask = (over: Partial<Task> = {}): Task => ({
  id: "t1",
  slug: "t1",
  title: "Task t1",
  brief: "b",
  repoId: 1,
  repoName: "Moonrise",
  repoPath: "/repo",
  mode: "autopilot",
  startedBy: "you",
  state: "running",
  profileName: "Fast",
  model: "claude-haiku",
  costCredits: 0,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});
const taskCard: CardItem = { kind: "card", id: "task-t1", cardType: "task", payload: { taskId: "t1" }, createdAt: NOW };
const settings = () => renderToStaticMarkup(<ProjectSandboxSettings busy={false} run={async () => {}} />);

beforeEach(() => {
  useAria.setState({ projects: [project(1, "Moonrise"), project(2, "Other")], policy: policy(), tasks: [] });
});

describe("a task's sandbox on its card (C1)", () => {
  it("shows Off as a badge, and Strict when explicitly locked down, and nothing extra for Workspace", () => {
    useAria.setState({ tasks: [makeTask({ sandboxed: false, sandboxProfile: "off" })] });
    expect(renderToStaticMarkup(<Card card={taskCard} />)).toContain('data-testid="task-sandbox-off"');
    useAria.setState({ tasks: [makeTask({ sandboxed: true, sandboxProfile: "strict" })] });
    const strict = renderToStaticMarkup(<Card card={taskCard} />);
    expect(strict).toContain('data-testid="task-strict-sandbox"');
    expect(strict).not.toContain('data-testid="task-sandbox-off"');
    useAria.setState({ tasks: [makeTask({ sandboxed: true, sandboxProfile: "workspace" })] });
    const workspace = renderToStaticMarkup(<Card card={taskCard} />);
    expect(workspace).not.toContain('data-testid="task-sandbox-off"');
    expect(workspace).not.toContain('data-testid="task-strict-sandbox"');
  });

  it("shows no Off badge for a PC that can't run the sandbox", () => {
    useAria.setState({ tasks: [makeTask({ sandboxed: false })] });
    expect(renderToStaticMarkup(<Card card={taskCard} />)).not.toContain('data-testid="task-sandbox-off"');
  });
});

describe("Sandbox per project in Customize › Permissions (C1, C2)", () => {
  it("shows a project following the switch as Default, with nothing of its own", () => {
    const html = settings();
    expect(html).toMatch(/<option value="default" selected="">Default: Workspace<\/option>/);
    expect(html).not.toContain('data-testid="project-sandbox-own"');
    expect(html).not.toContain('data-testid="project-sandbox-opens"');
  });

  it("opens on a project with its own setting, says what Off opens, and lists it", () => {
    useAria.setState({ policy: policy({ projects: [{ repoId: 2, profile: "off", allowedHosts: ["pkgs.example.com"], allowedPaths: [] }] }) });
    const html = settings();
    expect(html).toMatch(/<option value="2" selected="">Other<\/option>/);
    expect(html).toMatch(/<option value="off" selected="">Off<\/option>/);
    expect(html).toMatch(/data-testid="project-sandbox-opens"[^>]*>Tasks run without the sandbox/);
    expect(html).toMatch(/data-testid="project-sandbox-hosts"[^>]*>pkgs\.example\.com<\/textarea>/);
    expect(html).toContain("Other: Off (+1)");
  });

  it("says the default is Off when the switch is off, and that a PC without the sandbox ignores it", () => {
    useAria.setState({ policy: policy({ enabled: false, supported: false }) });
    const html = settings();
    expect(html).toContain("Default: Off");
    expect(html).toContain('data-testid="project-sandbox-unsupported"');
  });
});

describe("Rolling out in Customize › Permissions (Phase D)", () => {
  const rolloutHtml = () => renderToStaticMarkup(<SandboxRolloutSettings busy={false} run={async () => {}} />);
  /** Whether the switch's checkbox is checked in the markup (undefined: no such switch). */
  const isOn = (html: string, key: string) => new RegExp(`data-switch="${key}"><input([^>]*)>`).exec(html)?.[1]?.includes('checked=""');

  it("shows a switch for each new behaviour, all on until you turn one off, with what off brings back", () => {
    const on = rolloutHtml();
    for (const key of ["codeLinks", "fetchForTasks", "projectSandbox"]) expect(isOn(on, key)).toBe(true);
    expect(on).toContain("Off: Tasks get no fetch_ref or request_access");
    useAria.setState({ policy: policy({ rollout: { codeLinks: true, fetchForTasks: false, projectSandbox: true } }) });
    const off = rolloutHtml();
    expect(isOn(off, "fetchForTasks")).toBe(false);
    expect(isOn(off, "codeLinks")).toBe(true);
  });

  it("says a project's own setting waits while Sandbox per project is off", () => {
    expect(settings()).not.toContain('data-testid="project-sandbox-paused"');
    useAria.setState({ policy: policy({ rollout: { codeLinks: true, fetchForTasks: true, projectSandbox: false } }) });
    expect(settings()).toContain('data-testid="project-sandbox-paused"');
  });
});
