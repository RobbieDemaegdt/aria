import type { ModelOption } from "@aria/protocol";

/**
 * Whether a picker for this kind of session (conductor, worker, timekeeper, utility) offers the model: with sessions on
 * two runtimes (D92), each kind runs only on its own runtime's models.
 */
export const offeredTo = (m: ModelOption, kind: string): boolean => !m.kinds || m.kinds.includes(kind);
