// The number each metric compares: prices and RSI from Yahoo Finance, fundamentals from the screener's stored rows.
import { rsi } from "@/lib/indicators";
import type { DailySeries } from "@/lib/market-data/providers/yahoo-series";
import type { AlertMetric } from "./rules";

export function priceValue(metric: AlertMetric, series: DailySeries): number | null {
  const last = series.bars.at(-1), quote = series.quote;
  if (metric === "rsi") return rsi(series.bars.map((b) => b.close), 14).at(-1) ?? null;
  const price = quote?.price ?? last?.raw_close ?? null;
  if (metric === "price") return price;
  if (metric === "day_change") {
    const previous = quote ? quote.previous_close : series.bars.at(-2)?.raw_close ?? null;
    return price !== null && previous ? (price / previous - 1) * 100 : null;
  }
  return null;
}

const KEYS: Partial<Record<AlertMetric, string[]>> = { pe: ["pe", "pe_ratio", "peRatio"], score: ["score", "overall_score"] };

/** Reads one metric out of a screener row's stored figures. */
export function screenerValue(metric: AlertMetric, metrics: unknown): number | null {
  if (!metrics || typeof metrics !== "object") return null;
  for (const key of KEYS[metric] ?? []) {
    const raw = (metrics as Record<string, unknown>)[key];
    const value = raw && typeof raw === "object" ? (raw as { value?: unknown }).value : raw;
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}
