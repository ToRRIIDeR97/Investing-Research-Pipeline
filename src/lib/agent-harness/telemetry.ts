import { latestAliasWords, modelTokens, pickLatest } from "./model-family";

export interface ModelPricing {
  inputCostPerMillion: number;
  outputCostPerMillion: number;
  cacheReadCostPerMillion?: number;
  cacheWriteCostPerMillion?: number;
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
  "claude-haiku-5-5": { inputCostPerMillion: 0.1, outputCostPerMillion: 0.5, cacheReadCostPerMillion: 0.01, cacheWriteCostPerMillion: 0.125,
    longContext: { thresholdTokens: 100_000, multiplier: 5 } },
  "claude-opus-5-5": { inputCostPerMillion: 4, outputCostPerMillion: 20, cacheReadCostPerMillion: 0.2 },
  "claude-sonnet-5-5": { inputCostPerMillion: 2, outputCostPerMillion: 10, cacheReadCostPerMillion: 0.2 },
};

const DEFAULT_PRICING: ModelPricing = {
  inputCostPerMillion: 0.5,
  outputCostPerMillion: 1.0,
};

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

export function familyPricedModel(model: string): string | null {
  const words = latestAliasWords(model) ?? modelTokens(model).words;
  if (!words.length) return null;
  return pickLatest(words, Object.keys(PRICING_DB).map((id) => ({ id })))?.id ?? null;
}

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

export function oneHourCacheWriteSurcharge(model: string, tokens: number, promptTokens = 0): number {
  if (!(tokens > 0)) return 0;
  const pricing = pricingFor(model, promptTokens);
  const fiveMinute = pricing.cacheWriteCostPerMillion ?? pricing.inputCostPerMillion * CACHE_WRITE_PRICE_RATIO;
  return (tokens / 1_000_000) * (pricing.inputCostPerMillion * 2 - fiveMinute);
}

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
