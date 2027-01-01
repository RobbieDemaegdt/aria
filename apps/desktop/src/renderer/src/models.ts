import type { ModelOption, NativeRuntimeKindState } from "@aria/protocol";

/**
 * Whether a picker for this kind of session (conductor, worker, timekeeper, utility) offers the model: with sessions on
 * two runtimes (D92), each kind runs only on its own runtime's models.
 */
export const offeredTo = (m: ModelOption, kind: string): boolean => !m.kinds || m.kinds.includes(kind);

/** What ARIA Preview's engine dropdowns call each runtime (D96). */
export const ENGINE_LABELS: Record<NativeRuntimeKindState["runtime"], string> = {
  copilot: "GitHub Copilot",
  native: "ARIA's own runtime",
};

/** Who answers on ARIA's own runtime, by the start of a model's id there: `<provider>/<model>`. */
const OWN_PROVIDERS: Record<string, string> = { anthropic: "Claude", openai: "OpenAI", ollama: "Ollama" };

/** The engine `model` runs on, by its id, and the name the chat's header gives it. */
export function engineOf(model: string): { runtime: NativeRuntimeKindState["runtime"]; name: string; model: string } {
  const slash = model.indexOf("/");
  const name = slash > 0 ? OWN_PROVIDERS[model.slice(0, slash)] : undefined;
  return name ? { runtime: "native", name, model: model.slice(slash + 1) } : { runtime: "copilot", name: "Copilot", model };
}
