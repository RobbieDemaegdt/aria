import type { ModelOption, NativeRuntimeKindState } from "@aria/protocol";

/**
 * Whether a picker for this kind of session (conductor, worker, timekeeper, utility) offers the model: with sessions on
 * two runtimes (D92), each kind runs only on its own runtime's models.
 */
export const offeredTo = (m: ModelOption, kind: string): boolean => !m.kinds || m.kinds.includes(kind);

/** What ARIA Preview's engine dropdowns call each runtime (D96). */
export const ENGINE_LABELS: Record<NativeRuntimeKindState["runtime"], string> = {
  copilot: "GitHub Copilot",
  native: "Claude (ARIA's own)",
};

/** The engine `model` runs on, by its id: ARIA's own runtime has Anthropic's only so far, as `anthropic/<model>`. */
export function engineOf(model: string): { runtime: NativeRuntimeKindState["runtime"]; name: string; model: string } {
  const own = "anthropic/";
  return model.startsWith(own) ? { runtime: "native", name: "Claude", model: model.slice(own.length) } : { runtime: "copilot", name: "Copilot", model };
}
