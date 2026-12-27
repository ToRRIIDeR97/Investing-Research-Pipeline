import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { loadDailySeries, normalizeSymbol, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { testStrategies, WARM_UP } from "./backtest";

export const HISTORY_YEARS = 10;
export const MIN_BARS = WARM_UP + 252;

export const strategyRequest = z.object({
  symbol: z.string().max(30).transform((s, ctx) => {
    const symbol = normalizeSymbol(s);
    if (!symbol) { ctx.addIssue({ code: "custom", message: "Use the symbol as Yahoo Finance writes it." }); return z.NEVER; }
    return symbol;
  }),
  cost_bps: z.number().min(0).max(200).default(10),
  search: z.boolean().default(false),
});

export async function runStrategies(request: z.infer<typeof strategyRequest>, load: SeriesLoader = loadDailySeries) {
  const series = await load(request.symbol, { years: HISTORY_YEARS });
  if (series.bars.length < MIN_BARS) {
    throw new ApiError(`${series.symbol} has ${series.bars.length} trading days; a test needs at least ${MIN_BARS}.`, 422, "NOT_ENOUGH_HISTORY");
  }
  return { symbol: series.symbol, name: series.name, currency: series.currency, cost_bps: request.cost_bps,
    ...testStrategies(series.bars, { costBps: request.cost_bps, search: request.search, cryptoOnly: series.instrument_type === "CRYPTOCURRENCY" }) };
}
export type StrategyReport = Awaited<ReturnType<typeof runStrategies>>;
