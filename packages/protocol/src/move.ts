import type { Task } from "./index.ts";

/**
 * Whether a session can go to another project ("Wrong project?" on its card, docs/chat-project-target-plan.md, D130): one ARIA started,
 * since you pick the project of your own yourself. Not one that belongs to its repository: it fixes a check or a review
 * there, took over a branch or gave its own away, or has a pull request.
 */
export const canMoveTask = (task: Pick<Task, "startedBy" | "fixing" | "adoptedFrom" | "adoptedBy" | "pr" | "movedTo">): boolean =>
  task.startedBy === "aria" && !task.fixing && !task.adoptedFrom && !task.adoptedBy && !task.pr && !task.movedTo;
