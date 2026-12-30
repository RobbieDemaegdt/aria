/**
 * This page in ARIA's app on another computer (docs/linux-plan.md, Phase I), which does what a browser can't: it shows toasts, knows whether
 * you're there, and opens a task's folder. All they say to each other is in @aria/protocol's in-app.ts. In a browser none of this is there.
 */
import type { InApp, Task, ToPageMessage } from "@aria/protocol";
import { useAria } from "../store";
import type { PcConnection } from "./connection";
import { openTarget } from "./target";

export const inApp = (): InApp | undefined => (typeof window !== "undefined" && window.ariaInApp?.v === 1 ? window.ariaInApp : undefined);

let there = false;
/** Whether you're looking at this ARIA in the app. A page there can't tell: it goes on behind another ARIA's. */
export const isThere = (): boolean => there;

/** Addresses a sign-in ended on, for the one who waits for it (SignInElsewhere.tsx). */
const answers = new Set<(answer: Extract<ToPageMessage, { hear: "signedIn" }>) => void>();
export function onSignedIn(listener: (answer: Extract<ToPageMessage, { hear: "signedIn" }>) => void): () => void {
  answers.add(listener);
  return () => answers.delete(listener);
}

const NEEDS_YOU = new Set<Task["state"]>(["waiting_input", "waiting_permission", "waiting_plan", "waiting_budget", "interrupted"]);
export const needsYou = (tasks: readonly Pick<Task, "state">[]): number => tasks.filter((task) => NEEDS_YOU.has(task.state)).length;

/** From here on the two know each other. Gives what ends it. */
export function joinApp(app: InApp, connection: Pick<PcConnection, "shown" | "look" | "onEvent">): () => void {
  const deaf = app.hear((message) => {
    switch (message.hear) {
      case "there":
        there = message.there;
        connection.shown(there);
        if (there) connection.look();
        break;
      case "name":
        useAria.setState({ where: message.others ? message.name : undefined });
        break;
      case "focus":
        openTarget({ ...(message.cardId ? { cardId: message.cardId } : {}), ...(message.taskId ? { taskId: message.taskId } : {}) });
        break;
      case "quick":
        if (message.open) useAria.getState().openQuickPrompt();
        else useAria.getState().closeQuickPrompt();
        break;
      case "signedIn":
        for (const listener of answers) listener(message);
        break;
    }
  });
  const quiet = connection.onEvent((event) => {
    if (event.type !== "toast") return;
    const { id, title, body, silent, replaces, taskId, cardId } = event;
    app.say({ say: "toast", id, title: title.slice(0, 300) || "ARIA", body: body.slice(0, 1_000), silent, ...(replaces ? { replaces } : {}), ...(taskId ? { taskId } : {}), ...(cardId ? { cardId } : {}) });
  });
  let count = -1;
  let quick = false;
  const tell = ({ tasks, quickPromptOpen, loaded }: ReturnType<typeof useAria.getState>) => {
    const now = needsYou(tasks);
    if (loaded && now !== count) app.say({ say: "needsYou", count: Math.min((count = now), 9_999) });
    if (quickPromptOpen !== quick) app.say({ say: "quick", open: (quick = quickPromptOpen) });
  };
  tell(useAria.getState());
  const still = useAria.subscribe(tell);
  app.say({ say: "hello", v: 1 });
  return () => {
    deaf();
    quiet();
    still();
  };
}
