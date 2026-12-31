import { macd, rsi, sma, type Series } from "@/lib/indicators";
import { loadDailySeries, type DailySeries, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { fallHistory, type Fall } from "./falls";
import { detectPatterns, type Pattern } from "./patterns";
import { topWarning, type TopPart } from "./top-warning";
import { turnaroundDetail, type Breakout, type TurnaroundParts } from "./turnaround";

export const TIMING_YEARS = 10;
const CHART_BARS = 1260;
const RECENT_DAYS = 183;

export type TimingReport = {
  symbol: string;
  as_of: string | null;
  from: string | null;
  bars: number;
  depth: { score: number | null; current: number; usual: number | null; past_falls: number } | null;
  falls: Fall[];
  chart: { day: string; close: number; average50: number | null; average200: number | null }[];
  rsi: number | null;
  macd: { value: number; signal: number } | null;
  top: { score: number | null; parts: TopPart[] };
  turnaround: { score: number | null; label: string; parts: TurnaroundParts | null };
  patterns: Pattern[];
  breakouts: Breakout[];
  tight_range: { start: string; end: string } | null;
};

const at = (series: Series, i: number) => (i >= 0 ? series[i] : null);

export function analyseTiming(series: DailySeries): TimingReport {
  const bars = series.bars, closes = bars.map((b) => b.close), last = bars.length - 1;
  const history = fallHistory(bars), today = history.days.at(-1);
  const a50 = sma(closes, 50), a200 = sma(closes, 200), m = macd(closes), turn = turnaroundDetail(bars);
  const since = last >= 0 ? new Date(Date.parse(bars[last].day) - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10) : "";
  const range = turn.ranges.at(-1);
  return {
    symbol: series.symbol,
    as_of: bars[last]?.day ?? null,
    from: bars[0]?.day ?? null,
    bars: bars.length,
    depth: today ? { score: today.score, current: today.current, usual: today.usual, past_falls: today.past_falls } : null,
    falls: history.falls.slice(-12),
    chart: bars.map((b, i) => ({ day: b.day, close: b.close, average50: a50[i], average200: a200[i] })).slice(-CHART_BARS),
    rsi: at(rsi(closes), last),
    macd: at(m.macd, last) !== null && at(m.signal, last) !== null ? { value: m.macd[last]!, signal: m.signal[last]! } : null,
    top: topWarning(bars),
    turnaround: { score: turn.score, label: turn.label, parts: turn.parts },
    patterns: detectPatterns(bars).filter((p) => p.day >= since).slice(-8),
    breakouts: turn.events.filter((e) => e.day >= since).slice(-5),
    tight_range: range && range.to >= last - 4 ? { start: range.start, end: range.end } : null,
  };
}

export async function timingFor(symbol: string, load: SeriesLoader = loadDailySeries): Promise<TimingReport> {
  return analyseTiming(await load(symbol, { years: TIMING_YEARS }));
}
