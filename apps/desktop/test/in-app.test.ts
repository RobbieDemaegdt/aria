/** The page's side of the bridge to ARIA's app on another computer (docs/linux-plan.md, Phase I). */
import type { EngineEvent, FromPageMessage, InApp, Task, ToPageMessage } from "@aria/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAria } from "../src/renderer/src/store";
import { inApp, isThere, joinApp, needsYou, onSignedIn } from "../src/renderer/src/web/in-app";

function joined() {
  const said: FromPageMessage[] = [];
  let hear!: (message: ToPageMessage) => void;
  let event!: (event: EngineEvent) => void;
  const calls: string[] = [];
  const app: InApp = { v: 1, say: (message) => said.push(message), hear: (listener) => ((hear = listener), () => calls.push("deaf")) };
  const leave = joinApp(app, {
    shown: (there) => void calls.push(`shown ${there}`),
    look: () => void calls.push("look"),
    onEvent: (listener) => ((event = listener), () => calls.push("quiet")),
  });
  return { said, calls, leave, hear: (message: ToPageMessage) => hear(message), event: (e: EngineEvent) => event(e) };
}

const task = (state: Task["state"]) => ({ id: state, state }) as Task;
const before = useAria.getState();
afterEach(() => {
  useAria.setState(before, true);
  vi.unstubAllGlobals();
});

describe("the bridge", () => {
  it("is only there in the app, of the version this page knows", () => {
    expect(inApp()).toBeUndefined();
    vi.stubGlobal("window", { ariaInApp: { v: 2 } });
    expect(inApp()).toBeUndefined();
    vi.stubGlobal("window", { ariaInApp: { v: 1 } });
    expect(inApp()).toBeDefined();
  });

  it("says hello, how much needs you, and each toast", () => {
    const { said, event, leave, calls } = joined();
    expect(said).toEqual([{ say: "hello", v: 1 }]);
    useAria.setState({ loaded: true, tasks: [task("waiting_input"), task("running"), task("waiting_permission")] });
    useAria.setState({ tasks: [task("waiting_input"), task("done"), task("waiting_permission")] });
    expect(said.slice(1)).toEqual([{ say: "needsYou", count: 2 }]);
    event({ type: "toast", id: "t", priority: "blocking", title: "x".repeat(400), body: "b", silent: true, taskId: "T" });
    event({ type: "delta", itemId: "i", text: "x" });
    expect(said.slice(2)).toEqual([{ say: "toast", id: "t", title: "x".repeat(300), body: "b", silent: true, taskId: "T" }]);
    leave();
    useAria.setState({ tasks: [] });
    expect([said.length, calls]).toEqual([3, ["deaf", "quiet"]]);
    expect(needsYou([task("queued"), task("waiting_plan"), task("interrupted")])).toBe(2);
  });

  it("knows whether you're there, opens the quick prompt, says where it goes, and hands on a sign-in's answer", () => {
    const { said, hear, calls } = joined();
    hear({ hear: "there", there: true });
    expect([isThere(), calls]).toEqual([true, ["shown true", "look"]]);
    hear({ hear: "there", there: false });
    expect([isThere(), calls.at(-1)]).toEqual([false, "shown false"]);
    hear({ hear: "quick", open: true });
    expect([useAria.getState().quickPromptOpen, said.at(-1)]).toEqual([true, { say: "quick", open: true }]);
    hear({ hear: "quick", open: false });
    expect([useAria.getState().quickPromptOpen, said.at(-1)]).toEqual([false, { say: "quick", open: false }]);
    hear({ hear: "name", name: "homeserver", others: true });
    expect(useAria.getState().where).toBe("homeserver");
    hear({ hear: "name", name: "homeserver", others: false });
    expect(useAria.getState().where).toBeUndefined();
    const answers: unknown[] = [];
    const stop = onSignedIn((answer) => answers.push(answer));
    hear({ hear: "signedIn", server: "Mail", address: "http://127.0.0.1:5000/?code=x" });
    stop();
    hear({ hear: "signedIn", server: "Mail" });
    expect(answers).toEqual([{ hear: "signedIn", server: "Mail", address: "http://127.0.0.1:5000/?code=x" }]);
  });
});
