/**
 * Which of the runtime's models ARIA may pick for you, and what to say when Copilot refuses one. One rule for every
 * pick (seeded profiles, the Conductor, the Timekeeper, the utility model), so none of them lands on a model a
 * session can't run on.
 */
import type { RuntimeModel } from "./types.ts";

/**
 * A model a session can run on: one the account's model list offers ARIA and its policy doesn't switch off. A model
 * only the runtime's built-in catalog names isn't one: Copilot refuses it for apps on the Copilot SDK (2026-12-02).
 */
export const usable = (model: RuntimeModel): boolean => model.enabled;

/** Cheapest first (input plus output price per 1M tokens; unpriced last), then by id so equal prices pick the same model every time. */
export const byPrice = (a: RuntimeModel, b: RuntimeModel): number =>
  (a.inputPrice ?? 1e9) + (a.outputPrice ?? 1e9) - ((b.inputPrice ?? 1e9) + (b.outputPrice ?? 1e9)) || a.id.localeCompare(b.id);

/** The usable models, cheapest first. */
export const usableByPrice = (models: readonly RuntimeModel[]): RuntimeModel[] => models.filter(usable).sort(byPrice);

/** The cheapest usable model in the first of `categories` that has one, else the cheapest usable model of any kind. */
export function cheapestUsable(models: readonly RuntimeModel[], ...categories: string[]): RuntimeModel | undefined {
  const sorted = usableByPrice(models);
  for (const category of categories) {
    const found = sorted.find((m) => m.category === category);
    if (found) return found;
  }
  return sorted[0];
}

/**
 * An effort the model accepts, so a profile saved with it passes the same check as one you save: the first of `prefer`
 * it offers, else its lowest (or highest) real effort, else "none" when that's all it has. Undefined only for a model
 * without an effort setting.
 */
export function effortFor(model: RuntimeModel, prefer: readonly string[], fallback: "low" | "high" = "low"): string | undefined {
  const real = model.efforts.filter((e) => e !== "none");
  return prefer.find((e) => real.includes(e)) ?? (fallback === "low" ? real[0] : real.at(-1)) ?? model.efforts[0];
}

/**
 * A model and effort you picked, checked in ARIA's own code (a profile's, a running session's switch, one session's own):
 * throws when a session can't run on them. The effort is left out for a model without an effort setting.
 */
export function checkedModel(models: readonly RuntimeModel[], id: string, effort: string | undefined): { model: string; reasoningEffort?: string } {
  const model = models.find((m) => m.id === id);
  if (!model || !usable(model)) throw new Error(`${id} isn't an available model.`);
  if (model.efforts.length === 0) return { model: model.id };
  if (!effort || !model.efforts.includes(effort)) throw new Error(`${model.name} supports these effort levels: ${model.efforts.join(", ")}.`);
  return { model: model.id, reasoningEffort: effort };
}

/** Copilot's refusal of a model it doesn't offer to apps on the Copilot SDK ("400 The requested model is not available for integrator "copilot-sdk""). */
export const isIntegratorRefusal = (text: string): boolean => /not available for integrator/i.test(text);

/** The model's name from the catalog, else its id. */
export const modelName = (id: string, models: readonly RuntimeModel[]): string => models.find((m) => m.id === id)?.name ?? id;
