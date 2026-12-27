// Reads a few companies at a time and writes their rows. The page drives it in batches.
import type postgres from "postgres";
import { FundamentalsError } from "@/lib/fundamentals/contracts";
import { identityFetchers } from "@/lib/fundamentals/identity";
import { loadFundamentals, type LoadDeps } from "@/lib/fundamentals/load";
import { loadMarket, marketChart } from "@/lib/fundamentals/market";
import { loadDailySeries } from "@/lib/market-data/providers/yahoo-series";
import { benchmarkFor } from "@/lib/quant/benchmarks";
import { turnaround } from "@/lib/timing/turnaround";
import { metricsFrom } from "./metrics";
import { saveFailure, saveRow } from "./store";

type Sql = ReturnType<typeof postgres>;
export const BATCH = 10;
const PARALLEL = 3;

export async function refreshSymbols(sql: Sql, symbols: string[], deps: LoadDeps = {}): Promise<{ symbol: string; error: string | null }[]> {
  const loads: LoadDeps = { sql, ...deps };
  const { yahoo } = identityFetchers(loads);
  const shared = new Map<string, Promise<any>>();
  const once = <T>(key: string, work: () => Promise<T>): Promise<T> => shared.get(key) ?? (shared.set(key, work()), shared.get(key)!);

  const one = async (symbol: string) => {
    try {
      const f = await loadFundamentals(symbol, loads);
      const market = await loadMarket(symbol, f.currency, loads);
      if (!market) throw new Error("Yahoo Finance has no price for this listing.");
      const usd = market.currency === "USD" ? 1
        : (await once(`fx:${market.currency}`, () => marketChart(`${market.currency}USD=X`, "5d", yahoo)))?.price ?? null;
      const index = benchmarkFor(symbol).symbol;
      const bench = await once(`index:${index}`, () => marketChart(index, "10y", yahoo));
      // Needs daily bars, unlike the rest. Without them the row simply has no turnaround score.
      const turn = await loadDailySeries(symbol, { years: 2, fetchImpl: yahoo }).then((s) => turnaround(s.bars).score, () => null);
      await saveRow(sql, {
        symbol, name: f.name, sector: f.sector, industry: f.industry, country: f.identity.country, currency: market.currency,
        origin: f.primary_origin, filingSource: f.identity.filing_source, values: metricsFrom(f, market, usd, bench?.closes ?? [], turn),
      });
      return { symbol, error: null };
    } catch (error) {
      const message = error instanceof FundamentalsError ? error.message : error instanceof Error && error.message.startsWith("Yahoo") ? error.message : "The company couldn’t be read just now.";
      await saveFailure(sql, symbol, message);
      return { symbol, error: message };
    }
  };

  const queue = [...new Set(symbols)].slice(0, BATCH), results: { symbol: string; error: string | null }[] = [];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let symbol = queue.shift(); symbol; symbol = queue.shift()) results.push(await one(symbol));
  }));
  return results;
}
