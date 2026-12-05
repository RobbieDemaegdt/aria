import type { AriaApi, AttachmentItem, CardItem, Task } from "@aria/protocol";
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

import {
  arrayBufferToBase64,
  AttachmentGallery,
  AttachmentStrip,
  formatAttachmentSize,
  parseFileUriList,
  shouldIgnoreRichTextImagePaste,
  toWireAttachments,
} from "../src/renderer/src/components/AttachmentStrip";
import { PermissionCard, PlanCard } from "../src/renderer/src/components/CardsApproval";
import { QuestionCard, TaskReplyForm } from "../src/renderer/src/components/CardsTask";
import { Chat } from "../src/renderer/src/components/Chat";
import { QuickPromptBar } from "../src/renderer/src/components/QuickPromptBar";
import { Entry, SessionView } from "../src/renderer/src/components/SessionView";
import { useAria } from "../src/renderer/src/store";

const calls: { method: string; args: unknown[] }[] = [];

const api: Partial<AriaApi> = {
  sendMessage: async (...args) => {
    calls.push({ method: "sendMessage", args });
  },
  reply: async (input) => {
    calls.push({ method: "reply", args: [input] });
  },
  messageTask: async (input) => {
    calls.push({ method: "messageTask", args: [input] });
  },
  answerQuestion: async (input) => {
    calls.push({ method: "answerQuestion", args: [input] });
  },
  decidePermission: async (input) => {
    calls.push({ method: "decidePermission", args: [input] });
  },
  reviewPlan: async (input) => {
    calls.push({ method: "reviewPlan", args: [input] });
  },
};

(globalThis as { window?: unknown }).window = { aria: api };

const SAMPLE_ATTACHMENT: AttachmentItem = {
  id: "att-1",
  kind: "image",
  name: "screenshot.png",
  path: "C:\\wt\\.aria\\attachments\\2026-04\\screenshot.png",
  mimeType: "image/png",
  size: 2048,
};

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    slug: "fix-ui",
    title: "Fix UI layout",
    brief: "Fix header spacing",
    repoId: 1,
    repoName: "aria",
    repoPath: "C:\\wt\\aria",
    profileId: "p1",
    profileName: "Default",
    model: "gpt-5",
    mode: "interactive",
    state: "running",
    startedBy: "you",
    createdAt: 1000,
    updatedAt: 2000,
    costCredits: 0,
    ...overrides,
  };
}

describe("Attachment clipboard & URI helpers", () => {
  it("distinguishes rich-text Word/Excel bitmaps from screenshots and standalone <img> pastes", () => {
    // Screenshot from Snipping Tool: no text/plain
    expect(shouldIgnoreRichTextImagePaste(["Files", "image/png"], "", "")).toBe(false);

    // Browser 'Copy image': HTML contains only an <img> element
    expect(
      shouldIgnoreRichTextImagePaste(
        ["text/plain", "text/html", "Files"],
        "https://example.com/chart.png",
        '<meta charset="utf-8"><img src="https://example.com/chart.png" alt="chart">',
      ),
    ).toBe(false);

    // Word / Excel / Teams rich text selection: has both plain text and styled HTML text + bitmap
    expect(
      shouldIgnoreRichTextImagePaste(
        ["text/plain", "text/html", "Files"],
        "Quarterly revenue table",
        "<table><tr><td>Quarterly revenue table</td></tr></table>",
      ),
    ).toBe(true);

    // Plain text + bitmap with no HTML
    expect(shouldIgnoreRichTextImagePaste(["text/plain", "Files"], "Copied code snippet", "")).toBe(true);
  });

  it("parses Windows drive, UNC, and POSIX file:// URIs from text/uri-list", () => {
    const raw = [
      "# comment line",
      "file:///C:/Users/Robbie/My%20Docs/spec.pdf",
      "file://fileserver/team/diagram.png",
      "file:///tmp/notes.md",
      "https://github.com/not-a-local-file",
    ].join("\r\n");

    expect(parseFileUriList(raw)).toEqual([
      "C:\\Users\\Robbie\\My Docs\\spec.pdf",
      "\\\\fileserver\\team\\diagram.png",
      "/tmp/notes.md",
    ]);
  });

  it("strips previewDataUrl for IPC wire items and encodes large ArrayBuffers safely", () => {
    const wire = toWireAttachments([
      { ...SAMPLE_ATTACHMENT, previewDataUrl: "data:image/png;base64,AAAA" },
    ]);
    expect(wire).toEqual([SAMPLE_ATTACHMENT]);
    expect("previewDataUrl" in wire[0]!).toBe(false);

    expect(formatAttachmentSize(512)).toBe("512 B");
    expect(formatAttachmentSize(2048)).toBe("2 KB");
    expect(formatAttachmentSize(2.5 * 1024 * 1024)).toBe("2.5 MB");

    // 70 KB buffer exercises multi-chunk encoding (> 32 KB chunk boundary)
    const bytes = new Uint8Array(70_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    const b64 = arrayBufferToBase64(bytes.buffer);
    expect(Buffer.from(b64, "base64").equals(Buffer.from(bytes))).toBe(true);
  });
});

describe("Attachment UI components and composer surfaces", () => {
  beforeEach(() => {
    calls.length = 0;
    useAria.setState({
      status: { state: "ready", model: "gpt-5" },
      timeline: [],
      tasks: [],
      projects: [],
      profiles: [],
      models: [],
      replyTo: null,
      quickPromptOpen: false,
      openTaskId: null,
      transcripts: {},
      actionError: null,
    });
  });

  it("renders nothing when AttachmentStrip is empty and renders thumbnails/chips/errors when populated", () => {
    expect(renderToStaticMarkup(<AttachmentStrip items={[]} onRemove={() => {}} />)).toBe("");

    const html = renderToStaticMarkup(
      <AttachmentStrip
        items={[
          {
            ...SAMPLE_ATTACHMENT,
            previewDataUrl: "data:image/png;base64,iVBORw0KGgo=",
          },
          {
            id: "att-dir",
            kind: "directory",
            name: "docs",
            path: "C:\\wt\\aria\\docs",
          },
        ]}
        onRemove={() => {}}
        busy
        error="Pasted attachments are limited to 25 MB."
      />,
    );
    expect(html).toContain('data-testid="attachment-strip"');
    expect(html).toContain("screenshot.png");
    expect(html).toContain("2 KB");
    expect(html).toContain("docs");
    expect(html).toContain('data-testid="attachment-busy"');
    expect(html).toContain("Pasted attachments are limited to 25 MB.");
  });

  it("renders attached files on user chat bubbles, attachment-only bubbles, and transcript entries", () => {
    useAria.setState({
      timeline: [
        {
          kind: "chat",
          id: "c-1",
          role: "user",
          content: "Please check this screenshot",
          attachments: [SAMPLE_ATTACHMENT],
          createdAt: 1000,
        },
        {
          kind: "chat",
          id: "c-2",
          role: "user",
          content: "",
          attachments: [{ id: "att-2", kind: "file", name: "crash.log", path: "C:\\logs\\crash.log", size: 4096 }],
          createdAt: 2000,
        },
      ],
    });

    const chatHtml = renderToStaticMarkup(<Chat />);
    expect(chatHtml).toContain('data-testid="attachment-gallery"');
    expect(chatHtml).toContain("screenshot.png");
    expect(chatHtml).toContain("crash.log");
    expect(chatHtml).toContain('data-testid="attach-button"');

    const stepHtml = renderToStaticMarkup(
      <Entry
        first={false}
        entry={{
          kind: "user",
          id: "u-1",
          at: 1000,
          text: "Attached error trace",
          attachments: [{ kind: "file", name: "trace.json", path: "C:\\tmp\\trace.json", size: 1024 }],
        }}
      />,
    );
    expect(stepHtml).toContain('data-testid="attachment-gallery"');
    expect(stepHtml).toContain("trace.json");

    expect(renderToStaticMarkup(<AttachmentGallery attachments={[]} />)).toBe("");
  });

  it("renders attach buttons in QuickPromptBar, SessionView, QuestionCard, and TaskReplyForm", () => {
    const questionTask = makeTask({
      id: "t-q",
      state: "waiting_input",
      question: { id: "q-1", shortId: "Q-1", question: "Upload design?", allowFreeform: true, askedAt: 1000 },
    });
    const runningTask = makeTask({ id: "t-run", state: "running" });

    useAria.setState({
      quickPromptOpen: true,
      tasks: [questionTask, runningTask],
      openTaskId: runningTask.id,
      transcripts: { [runningTask.id]: { entries: [], omitted: 0, plan: false } },
    });

    const qpHtml = renderToStaticMarkup(<QuickPromptBar />);
    expect(qpHtml).toContain('data-testid="quick-prompt-input"');
    expect(qpHtml).toContain('data-testid="attach-button"');

    const svHtml = renderToStaticMarkup(<SessionView />);
    expect(svHtml).toContain('data-testid="session-composer"');
    expect(svHtml).toContain('data-testid="attach-button"');

    const qCard: Extract<CardItem, { cardType: "task_question" }> = {
      kind: "card",
      id: "card-q1",
      cardType: "task_question",
      createdAt: 1000,
      payload: {
        taskId: questionTask.id,
        questionId: "q-1",
        shortId: "Q-1",
        question: "Upload design?",
      },
    };
    const qHtml = renderToStaticMarkup(<QuestionCard card={qCard} />);
    expect(qHtml).toContain('data-testid="question-reply"');
    expect(qHtml).toContain('data-testid="attach-button"');

    const replyHtml = renderToStaticMarkup(<TaskReplyForm task={runningTask} />);
    expect(replyHtml).toContain('data-testid="task-reply-input"');
    expect(replyHtml).toContain('data-testid="attach-button"');

    // Plan and Permission cards still render cleanly
    const planTask = makeTask({
      id: "t-plan",
      state: "waiting_plan",
      plan: { id: "pl-1", shortId: "PL-1", summary: "Summary", plan: "# Plan", askedAt: 1000 },
    });
    const permTask = makeTask({
      id: "t-perm",
      state: "waiting_permission",
      permissions: [{ id: "pm-1", shortId: "P-1", kind: "shell", what: "npm publish", scope: "run npm publish", reason: "Network", askedAt: 1000 }],
    });
    useAria.setState({ tasks: [planTask, permTask] });
    expect(
      renderToStaticMarkup(
        <PlanCard
          card={{
            kind: "card",
            id: "c-plan",
            cardType: "task_plan",
            createdAt: 1000,
            payload: { taskId: planTask.id, planId: "pl-1", shortId: "PL-1", summary: "Summary", plan: "# Plan" },
          }}
        />,
      ),
    ).toContain('data-testid="plan-revise"');
    expect(
      renderToStaticMarkup(
        <PermissionCard
          card={{
            kind: "card",
            id: "c-perm",
            cardType: "task_permission",
            createdAt: 1000,
            payload: {
              taskId: permTask.id,
              permissionId: "pm-1",
              shortId: "P-1",
              kind: "shell",
              what: "npm publish",
              scope: "run npm publish",
              reason: "Network",
              sandboxed: true,
            },
          }}
        />,
      ),
    ).toContain('data-testid="permission-reject"');
  });

  it("forwards attachments through store actions only when non-empty", async () => {
    const s = useAria.getState();
    await s.send("hello");
    await s.send("", [SAMPLE_ATTACHMENT]);

    useAria.setState({ replyTo: { taskId: "task-1", title: "Fix UI" } });
    await useAria.getState().sendReply("see attached", [SAMPLE_ATTACHMENT]);

    await s.messageTask("task-1", "steer with image", true, [SAMPLE_ATTACHMENT]);
    await s.answerQuestion("task-1", "q-1", "", true, [SAMPLE_ATTACHMENT]);
    await s.decidePermission("task-1", "pm-1", "reject", "use mock", false, [SAMPLE_ATTACHMENT]);
    await s.reviewPlan("task-1", "pl-1", "revise", "update layout", [SAMPLE_ATTACHMENT]);

    expect(calls).toEqual([
      { method: "sendMessage", args: ["hello"] },
      { method: "sendMessage", args: ["", [SAMPLE_ATTACHMENT]] },
      { method: "reply", args: [{ taskId: "task-1", text: "see attached", attachments: [SAMPLE_ATTACHMENT] }] },
      {
        method: "messageTask",
        args: [{ taskId: "task-1", text: "steer with image", steer: true, attachments: [SAMPLE_ATTACHMENT] }],
      },
      {
        method: "answerQuestion",
        args: [{ taskId: "task-1", questionId: "q-1", answer: "", wasFreeform: true, attachments: [SAMPLE_ATTACHMENT] }],
      },
      {
        method: "decidePermission",
        args: [{ taskId: "task-1", permissionId: "pm-1", decision: "reject", note: "use mock", attachments: [SAMPLE_ATTACHMENT] }],
      },
      {
        method: "reviewPlan",
        args: [{ taskId: "task-1", planId: "pl-1", decision: "revise", feedback: "update layout", attachments: [SAMPLE_ATTACHMENT] }],
      },
    ]);
  });
});
