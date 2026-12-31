import { loadDailySeries, SeriesError, type DailySeries, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { monthsBefore } from "@/lib/market-data/price-series";
import { lowPointGauge } from "./gauge";
import { currentRegime, type Regime } from "./regime";

export const INDICES = [
  ["^GSPC", "S&P 500"], ["^DJI", "Dow Jones"], ["^IXIC", "Nasdaq Composite"], ["^FTSE", "FTSE 100"],
  ["^GDAXI", "DAX"], ["^N225", "Nikkei 225"], ["^HSI", "Hang Seng"], ["000001.SS", "Shanghai Composite"],
] as const;
export const SECTORS = [
  ["XLC", "Communications"], ["XLY", "Consumer discretionary"], ["XLP", "Consumer staples"], ["XLE", "Energy"], ["XLF", "Financials"],
  ["XLV", "Health care"], ["XLI", "Industrials"], ["XLB", "Materials"], ["XLRE", "Real estate"], ["XLK", "Technology"], ["XLU", "Utilities"],
] as const;

export type MarketRow = {
  symbol: string; name: string;
  last: number | null; last_day: string | null; day: number | null; months3: number | null; year1: number | null;
  from_high: number | null; error: string | null;
};

/** The last bar on or before a date, if it is close enough to stand for that date. */
function barOn(series: DailySeries, day: string) {
  const bar = series.bars.filter((b) => b.day <= day).at(-1);
  return bar && Date.parse(day) - Date.parse(bar.day) <= 10 * 86_400_000 ? bar : null;
}

export function marketRow(symbol: string, name: string, series: DailySeries): MarketRow {
  const latest = series.bars.at(-1);
  if (!latest) return { symbol, name, last: null, last_day: null, day: null, months3: null, year1: null, from_high: null, error: "No prices" };
  const quote = series.quote && series.quote.day >= latest.day ? series.quote : null;
  const last = quote?.price ?? latest.raw_close, lastDay = quote?.day ?? latest.day;
  const previous = quote ? quote.previous_close : series.bars.at(-2)?.raw_close ?? null;
  // Today's value on the adjusted basis, so dividends don't distort the longer changes.
  const adjustedNow = latest.close * (last / latest.raw_close);
  const since = (months: number) => { const base = barOn(series, monthsBefore(lastDay, months)); return base ? adjustedNow / base.close - 1 : null; };
  const yearAgo = monthsBefore(lastDay, 12);
  const highs = series.bars.filter((b) => b.day > yearAgo).map((b) => b.raw_high);
  const high = Math.max(...highs, quote?.day_high ?? 0, last);
  return { symbol, name, last, last_day: lastDay, day: previous ? last / previous - 1 : null, months3: since(3), year1: since(12),
    from_high: barOn(series, yearAgo) ? last / high - 1 : null, error: null };
}

export type MarketsOverview = {
  indices: MarketRow[];
  sectors: MarketRow[];
  regime: { regime: Regime; since: string } | null;
  vix: number | null;
  gauge: ReturnType<typeof lowPointGauge>;
};

export async function marketsOverview(load: SeriesLoader = loadDailySeries): Promise<MarketsOverview> {
  const series = new Map<string, DailySeries>();
  const row = async ([symbol, name]: readonly [string, string]): Promise<MarketRow> => {
    try {
      const loaded = await load(symbol, { years: 2 });
      series.set(symbol, loaded);
      return marketRow(symbol, name, loaded);
    } catch (error) {
      return { symbol, name, last: null, last_day: null, day: null, months3: null, year1: null, from_high: null,
        error: error instanceof SeriesError ? error.message : "Couldn’t be read" };
    }
  };
  const [indices, sectors, vixSeries] = await Promise.all([Promise.all(INDICES.map(row)), Promise.all(SECTORS.map(row)), load("^VIX", { years: 1 }).catch(() => null)]);
  const sp = series.get("^GSPC");
  const vix = vixSeries ? vixSeries.quote?.price ?? vixSeries.bars.at(-1)?.raw_close ?? null : null;
  return { indices, sectors, regime: sp ? currentRegime(sp.bars) : null, vix, gauge: lowPointGauge({ vix }) };
}
