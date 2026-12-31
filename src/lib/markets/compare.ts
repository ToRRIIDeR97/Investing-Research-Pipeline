import { periodsPerYear, returnsOf, summarise, type Point } from "@/lib/indicators/performance";
import { loadDailySeries, SeriesError, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { monthsBefore } from "@/lib/market-data/price-series";

export const MAX_COMPARE = 8;
export const MIN_SHARED_DAYS = 60;
export const COMPARE_RANGES = { "6M": 6, "1Y": 12, "3Y": 36, "5Y": 60 } as const;
export type CompareRange = keyof typeof COMPARE_RANGES;

export type CompareInput = { symbol: string; name: string; currency: string; crypto: boolean; points: Point[] };
export type CompareResult = {
  from: string | null; to: string | null; shared_days: number;
  items: { symbol: string; name: string; currency: string; price: Point[]; percent: Point[]; change: number | null; volatility: number | null; sharpe: number | null; max_drawdown: number | null }[];
  correlation: { symbols: string[]; values: (number | null)[][] };
  dropped: { symbol: string; reason: string }[];
};

/** Keeps only the days every series has, in date order. */
export function innerJoin(series: Point[][]): { days: string[]; values: number[][] } {
  const maps = series.map((s) => new Map(s.map((p) => [p.day, p.value])));
  const days = series.length ? [...maps[0].keys()].filter((d) => maps.every((m) => m.has(d))).sort() : [];
  return { days, values: maps.map((m) => days.map((d) => m.get(d)!)) };
}

export function correlation(a: number[], b: number[]): number | null {
  if (a.length < 2 || a.length !== b.length) return null;
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const ma = mean(a), mb = mean(b);
  let top = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { top += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? top / Math.sqrt(da * db) : null;
}

export function compareSeries(input: CompareInput[]): CompareResult {
  const dropped: CompareResult["dropped"] = [];
  const usable = input.filter((s) => {
    if (s.points.length >= MIN_SHARED_DAYS) return true;
    dropped.push({ symbol: s.symbol, reason: `${s.symbol} has fewer than ${MIN_SHARED_DAYS} days of prices in this range.` });
    return false;
  });
  const joined = innerJoin(usable.map((s) => s.points));
  const enough = joined.days.length >= MIN_SHARED_DAYS;
  const periods = periodsPerYear(usable.length > 0 && usable.every((s) => s.crypto));
  const items = enough ? usable.map((s, k) => {
    const price = joined.days.map((day, i) => ({ day, value: joined.values[k][i] }));
    const stats = summarise(price, periods);
    const first = price[0].value;
    return { symbol: s.symbol, name: s.name, currency: s.currency, price, percent: price.map((p) => ({ day: p.day, value: p.value / first - 1 })),
      change: price.at(-1)!.value / first - 1, volatility: stats.volatility, sharpe: stats.sharpe, max_drawdown: stats.max_drawdown };
  }) : [];
  const values = usable.map((a, i) => usable.map((b, j) => {
    const pair = innerJoin([a.points, b.points]);
    if (pair.days.length < MIN_SHARED_DAYS) return null;
    return i === j ? 1 : correlation(returnsOf(pair.values[0]), returnsOf(pair.values[1]));
  }));
  return { from: enough ? joined.days[0] : null, to: enough ? joined.days.at(-1)! : null, shared_days: joined.days.length, items,
    correlation: { symbols: usable.map((s) => s.symbol), values }, dropped };
}

export async function compareSymbols(symbols: string[], range: CompareRange, load: SeriesLoader = loadDailySeries, now = new Date()): Promise<CompareResult> {
  const from = monthsBefore(now.toISOString().slice(0, 10), COMPARE_RANGES[range]);
  const failed: CompareResult["dropped"] = [];
  const loaded = await Promise.all([...new Set(symbols)].slice(0, MAX_COMPARE).map(async (symbol): Promise<CompareInput | null> => {
    try {
      const s = await load(symbol, { years: 6 });
      return { symbol, name: s.name ?? symbol, currency: s.currency, crypto: s.instrument_type === "CRYPTOCURRENCY",
        points: s.bars.filter((b) => b.day >= from).map((b) => ({ day: b.day, value: b.close })) };
    } catch (error) {
      failed.push({ symbol, reason: error instanceof SeriesError ? error.message : `${symbol} couldn’t be read.` });
      return null;
    }
  }));
  const result = compareSeries(loaded.filter((s): s is CompareInput => s !== null));
  return { ...result, dropped: [...failed, ...result.dropped] };
}
