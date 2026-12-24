import { latestAliasWords, modelTokens, pickLatest } from "./model-family";

export interface ModelPricing {
  inputCostPerMillion: number;
  outputCostPerMillion: number;
  /** Defaults to CACHE_READ_PRICE_RATIO of the input price. */
  cacheReadCostPerMillion?: number;
  /** Defaults to CACHE_WRITE_PRICE_RATIO of the input price. */
  cacheWriteCostPerMillion?: number;
  /** A prompt (input tokens, cache reads and writes included) over thresholdTokens bills every rate at multiplier. */
  longContext?: { thresholdTokens: number; multiplier: number };
  peak?: { multiplier: number; utcHours: [number, number][] };
}

const DEEPSEEK_PEAK: ModelPricing["peak"] = { multiplier: 2, utcHours: [[1, 4], [6, 10]] };

const PRICING_DB: Record<string, ModelPricing> = {
  "deepseek-v4.1-flash-fast": { inputCostPerMillion: 0.3, outputCostPerMillion: 1.2, cacheReadCostPerMillion: 0.006, peak: DEEPSEEK_PEAK },
  "deepseek-v4.1-flash": { inputCostPerMillion: 0.15, outputCostPerMillion: 0.6, cacheReadCostPerMillion: 0.003, peak: DEEPSEEK_PEAK },
  "deepseek-v4-flash": { inputCostPerMillion: 0.05, outputCostPerMillion: 0.1 },
  "deepseek-v4-pro": { inputCostPerMillion: 0.14, outputCostPerMillion: 0.28 },
  "qwen3.7-plus": { inputCostPerMillion: 0.3, outputCostPerMillion: 0.6 },
  "qwen3.7-max": { inputCostPerMillion: 0.6, outputCostPerMillion: 1.2 },
  "glm-5.2": { inputCostPerMillion: 0.3, outputCostPerMillion: 0.6 },
  "kimi-k2.7-code": { inputCostPerMillion: 0.5, outputCostPerMillion: 1.0 },
  // $0.10/$0.50 for prompts up to 100K tokens; $0.50/$2.50 above, with the cache rates scaled the same way.
  "claude-haiku-5-5": { inputCostPerMillion: 0.1, outputCostPerMillion: 0.5, cacheReadCostPerMillion: 0.01, cacheWriteCostPerMillion: 0.125,
    longContext: { thresholdTokens: 100_000, multiplier: 5 } },
  "claude-opus-5-5": { inputCostPerMillion: 4, outputCostPerMillion: 20, cacheReadCostPerMillion: 0.2 },
  "claude-sonnet-5-5": { inputCostPerMillion: 2, outputCostPerMillion: 10, cacheReadCostPerMillion: 0.2 },
};

const DEFAULT_PRICING: ModelPricing = {
  inputCostPerMillion: 0.5,
  outputCostPerMillion: 1.0,
};

// Estimates in the same spirit as the table above: cache hits are typically billed at about a tenth
// of the input price. Only explicit-breakpoint (Anthropic-protocol) providers report cache writes,
// which they bill at a premium.
const CACHE_READ_PRICE_RATIO = 0.1;
const CACHE_WRITE_PRICE_RATIO = 1.25;

export interface CacheTokenUsage {
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export type BillingTime = Date[] | "peak";

function inPeakHours(peak: NonNullable<ModelPricing["peak"]>, at: Date) {
  const day = at.getUTCDay();
  const hour = at.getUTCHours();
  return day >= 1 && day <= 5 && peak.utcHours.some(([start, end]) => hour >= start && hour < end);
}

const warnedModels = new Set<string>();

/**
 * The newest priced model in the same family: a `latest:<family>` alias, or a release newer than this table
 * (`claude-haiku-6-0` is priced as `claude-haiku-5-5`). Null when no family member is priced.
 */
export function familyPricedModel(model: string): string | null {
  const words = latestAliasWords(model) ?? modelTokens(model).words;
  if (!words.length) return null;
  return pickLatest(words, Object.keys(PRICING_DB).map((id) => ({ id })))?.id ?? null;
}

/**
 * The model's rate card, scaled for a long prompt. A model missing from the table is priced as its family's newest
 * priced model (warned once per process). An unknown Claude model with no priced family falls back to
 * DEFAULT_PRICING, which is far below any Claude list price, so it is warned about too: the budget guard would
 * undercount its spend.
 */
function pricingFor(model: string, promptTokens = 0, billing: BillingTime = [new Date()]): ModelPricing {
  const normalized = model.toLowerCase();
  let found = Object.entries(PRICING_DB).find(([key]) => normalized.includes(key))?.[1];
  if (!found) {
    const relative = familyPricedModel(normalized);
    if (relative) {
      found = PRICING_DB[relative];
      if (!warnedModels.has(normalized) && !latestAliasWords(normalized)) {
        warnedModels.add(normalized);
        console.warn(`[telemetry] No pricing for ${model}; its cost is estimated at ${relative}'s rates.`);
      }
    }
  }
  if (!found && normalized.includes("claude-") && !warnedModels.has(normalized)) {
    warnedModels.add(normalized);
    console.warn(`[telemetry] No pricing for ${model}; its cost is estimated at the default rate and is likely understated.`);
  }
  const pricing = found ?? DEFAULT_PRICING;
  const long = pricing.longContext;
  const multiplier = (long && promptTokens > long.thresholdTokens ? long.multiplier : 1)
    * (pricing.peak && (billing === "peak" || billing.some((at) => inPeakHours(pricing.peak!, at))) ? pricing.peak.multiplier : 1);
  if (multiplier === 1) return pricing;
  const scale = (value: number | undefined) => value === undefined ? undefined : value * multiplier;
  return { inputCostPerMillion: pricing.inputCostPerMillion * multiplier, outputCostPerMillion: pricing.outputCostPerMillion * multiplier,
    cacheReadCostPerMillion: scale(pricing.cacheReadCostPerMillion), cacheWriteCostPerMillion: scale(pricing.cacheWriteCostPerMillion) };
}

/**
 * Extra cost of 1-hour cache writes, billed at 2x input, over the 5-minute write price calculateCost applies.
 * `promptTokens` (the whole prompt) selects the long-prompt rate as calculateCost does.
 */
export function oneHourCacheWriteSurcharge(model: string, tokens: number, promptTokens = 0): number {
  if (!(tokens > 0)) return 0;
  const pricing = pricingFor(model, promptTokens);
  const fiveMinute = pricing.cacheWriteCostPerMillion ?? pricing.inputCostPerMillion * CACHE_WRITE_PRICE_RATIO;
  return (tokens / 1_000_000) * (pricing.inputCostPerMillion * 2 - fiveMinute);
}

/** inputTokens includes cached prompt tokens; cache reads and writes are priced separately from the rest. */
export function calculateCost(model: string, inputTokens = 0, outputTokens = 0, cache: CacheTokenUsage = {}, billing: BillingTime = [new Date()]): number {
  const pricing = pricingFor(model, inputTokens, billing);
  const cacheRead = Math.min(Math.max(0, cache.cacheReadTokens ?? 0), inputTokens);
  const cacheWrite = Math.min(Math.max(0, cache.cacheWriteTokens ?? 0), inputTokens - cacheRead);
  const uncached = inputTokens - cacheRead - cacheWrite;
  const inputCost = (uncached / 1_000_000) * pricing.inputCostPerMillion
    + (cacheRead / 1_000_000) * (pricing.cacheReadCostPerMillion ?? pricing.inputCostPerMillion * CACHE_READ_PRICE_RATIO)
    + (cacheWrite / 1_000_000) * (pricing.cacheWriteCostPerMillion ?? pricing.inputCostPerMillion * CACHE_WRITE_PRICE_RATIO);
  const outputCost = (outputTokens / 1_000_000) * pricing.outputCostPerMillion;
  return Number((inputCost + outputCost).toFixed(6));
}
