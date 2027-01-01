/**
 * AI credits for what ARIA's own runtime spends (D92). A provider bills in US dollars; ARIA's daily budget and its model
 * prices are in AI credits, as Copilot's are. The rate comes from Copilot's own prices: for each model both list (Copilot's
 * `claude-haiku-5.5` is Anthropic's `claude-haiku-5-5`, its `gpt-6.2-sol` OpenAI's), Copilot's AI credits per million tokens over the provider's
 * dollars, the middle one when several match. A local model costs nothing at any rate.
 */
import type { RuntimeModel } from "../types.ts";
import type { ProviderModel } from "./model.ts";

/** Nano AI credits in one AI credit (the unit the daily budget records). */
export const NANO_PER_CREDIT = 1e9;

/**
 * Whether Copilot's model id names the provider's model: Copilot writes versions with dots, Anthropic with dashes, and
 * OpenAI with dots too (`gpt-6.2-sol`), so both are read with dashes.
 */
const sameModel = (copilotId: string, providerId: string): boolean => copilotId.replace(/\./g, "-") === providerId.replace(/\./g, "-");

/** AI credits per US dollar, from the models both runtimes price; undefined when none does. */
export function creditsPerUsd(copilotModels: readonly RuntimeModel[], providerModels: readonly ProviderModel[]): number | undefined {
  const ratios: number[] = [];
  for (const model of providerModels) {
    const usd = (model.inputUsd ?? 0) + (model.outputUsd ?? 0);
    if (usd <= 0) continue;
    const copilot = copilotModels.find((m) => sameModel(m.id, model.id) && m.inputPrice !== undefined && m.outputPrice !== undefined);
    if (copilot) ratios.push((copilot.inputPrice! + copilot.outputPrice!) / usd);
  }
  if (ratios.length === 0) return undefined;
  ratios.sort((a, b) => a - b);
  const middle = Math.floor(ratios.length / 2);
  return ratios.length % 2 === 1 ? ratios[middle] : (ratios[middle - 1]! + ratios[middle]!) / 2;
}

/** A rate set by hand (ARIA_NATIVE_CREDITS_PER_USD, development only): a positive number, else undefined. */
export function parseCreditsPerUsd(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const rate = Number(value);
  return Number.isFinite(rate) && rate > 0 ? rate : undefined;
}

/** US dollars in nano AI credits at this rate (whole nanos; nothing without a rate). */
export const usdToNano = (usd: number, rate: number | undefined): number => (rate && usd > 0 ? Math.round(usd * rate * NANO_PER_CREDIT) : 0);
