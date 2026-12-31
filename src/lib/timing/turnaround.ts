// Tight trading ranges, breakouts from them and the turnaround score, from the Stock Turnaround app.
// Its one-day change is replaced by the three-month decline.
import { atr, bollinger, choppiness, donchian, macd, percentileRank, rsi, sma, type Ohlcv, type Series } from "@/lib/indicators";

const LOOKBACK = 252;
/** The percentiles need a year of readings after their own warm-up. */
export const TURNAROUND_MIN_BARS = LOOKBACK + 20;
const QUARTER = 63;
const CONSOLIDATED = 0.6;

const squeeze = (percentile: number, threshold: number) => ((100 - percentile) / 100) * 0.7 + (percentile <= threshold ? 0.3 : 0);

/** 0-1 per day; null until every percentile has a full year behind it. */
export function consolidationScores(bars: Ohlcv[]): Series {
  const closes = bars.map((b) => b.close);
  const volatility = percentileRank(atr(bars), LOOKBACK);
  const bb = bollinger(closes);
  const bandwidth = percentileRank(closes.map((_, i) => (bb.middle[i] ? (bb.upper[i]! - bb.lower[i]!) / bb.middle[i]! : null)), LOOKBACK);
  const channel = donchian(bars);
  const width = channel.middle.map((m, i) => (m ? (channel.upper[i]! - channel.lower[i]!) / m : null));
  const channelRank = percentileRank(width, LOOKBACK);
  const chop = choppiness(bars);
  return bars.map((_, i) => {
    const v = volatility[i], b = bandwidth[i], c = channelRank[i], w = width[i];
    if (v === null || b === null || c === null || w === null) return null;
    const choppy = chop[i] !== null && chop[i]! >= 61.8 ? (chop[i]! - 61.8) / (100 - 61.8) : 0;
    const tight = w * 100 <= 5 ? (5 - w * 100) / 5 : 0;
    return squeeze(v, 25) * 0.25 + squeeze(b, 20) * 0.25 + choppy * 0.2 + squeeze(c, 30) * 0.15 + tight * 0.15;
  });
}

export type Range = { start: string; end: string; high: number; low: number; from: number; to: number };

/** Runs of 5 to 60 days at or above the threshold. */
export function consolidationRanges(bars: Ohlcv[], scores: Series): Range[] {
  const out: Range[] = [];
  let from = -1;
  for (let i = 0; i <= bars.length; i++) {
    const on = i < bars.length && scores[i] !== null && scores[i]! >= CONSOLIDATED;
    if (on && from < 0) from = i;
    if (!on && from >= 0) {
      const length = i - from;
      if (length >= 5 && length <= 60) {
        const slice = bars.slice(from, i);
        out.push({ start: bars[from].day, end: bars[i - 1].day, from, to: i - 1, high: Math.max(...slice.map((b) => b.high)), low: Math.min(...slice.map((b) => b.low)) });
      }
      from = -1;
    }
  }
  return out;
}

export type Breakout = { day: string; direction: "up" | "down"; score: number };

/** Price leaves a range within 30 days of its end, confirmed by volume and momentum on the same day. */
export function breakouts(bars: Ohlcv[], ranges: Range[]): { scores: number[]; events: Breakout[] } {
  const scores = new Array<number>(bars.length).fill(0), side = new Array<number>(bars.length).fill(0);
  for (const range of ranges) {
    const percent = Math.max(2, (((range.high - range.low) / ((range.high + range.low) / 2)) * 100) * 0.5) / 100;
    for (let i = range.to + 1; i < bars.length; i++) {
      if ((Date.parse(bars[i].day) - Date.parse(range.end)) / 86_400_000 > 30) break;
      if (side[i]) continue;
      if (bars[i].high > range.high * (1 + percent)) side[i] = 1;
      else if (bars[i].low < range.low * (1 - percent)) side[i] = -1;
    }
  }
  const closes = bars.map((b) => b.close), strength = rsi(closes), m = macd(closes), volume = sma(bars.map((b) => b.volume), 20);
  const events: Breakout[] = [];
  for (let i = 0; i < bars.length; i++) {
    if (!side[i] || bars[i].volume === null || !volume[i] || strength[i] === null || m.signal[i] === null) continue;
    const confirm = Math.min(1, Math.max(0, (bars[i].volume! / volume[i]! - 1.5) / 1.5));
    const line = m.macd[i]!, signal = m.signal[i]!, r = strength[i]!;
    const momentum = side[i] === 1
      ? (r >= 55 ? (r - 55) / 45 : 0) * 0.6 + (line > signal && line > 0 ? 0.4 : 0)
      : (r <= 45 ? (45 - r) / 45 : 0) * 0.6 + (line < signal && line < 0 ? 0.4 : 0);
    if (confirm < 0.5 || momentum < 0.5) continue;
    scores[i] = confirm * 0.4 + momentum * 0.4 + 0.2;
    events.push({ day: bars[i].day, direction: side[i] === 1 ? "up" : "down", score: scores[i] });
  }
  return { scores, events };
}

export type TurnaroundParts = { consolidation: number; breakout: number; rsi: number; volume: number | null; three_month_change: number };
export type TurnaroundDetail = { score: number | null; label: string; asOf: string; parts: TurnaroundParts | null; ranges: Range[]; events: Breakout[] };

export function turnaroundDetail(bars: Ohlcv[]): TurnaroundDetail {
  const asOf = bars.at(-1)?.day ?? "";
  const none = (label: string): TurnaroundDetail => ({ score: null, label, asOf, parts: null, ranges: [], events: [] });
  if (bars.length < TURNAROUND_MIN_BARS) return none("Not enough history");
  const scores = consolidationScores(bars), last = bars.length - 1;
  if (scores[last] === null) return none("Not enough history");
  const ranges = consolidationRanges(bars, scores), moves = breakouts(bars, ranges);
  const strength = rsi(bars.map((b) => b.close))[last]!;
  const average = sma(bars.map((b) => b.volume), 20)[last];
  const volumeScore = bars[last].volume === null || !average ? null : Math.min(bars[last].volume! / average / 2, 1);
  const change = (bars[last].close / bars[last - QUARTER].close - 1) * 100;
  const rsiScore = strength <= 35 ? 0.8 : strength <= 45 ? 0.6 : strength <= 55 ? 0.4 : 0.2;
  const declineScore = change <= -10 ? 0.8 : change <= -5 ? 0.6 : change <= 0 ? 0.4 : 0.2;
  const base = scores[last]! * 0.4 + moves.scores[last] * 0.3;
  const weighted: [number | null, number][] = [[base, 0.4], [rsiScore, 0.25], [volumeScore, 0.2], [declineScore, 0.15]];
  const used = weighted.filter((w): w is [number, number] => w[0] !== null);
  const score = Math.min(1, used.reduce((a, [v, w]) => a + v * w, 0) / used.reduce((a, [, w]) => a + w, 0)) * 100;
  const label = score >= 80 ? "Strong turnaround signs" : score >= 70 ? "Some turnaround signs" : score >= 50 ? "Weak turnaround signs"
    : scores[last]! >= CONSOLIDATED ? "Trading in a tight range" : moves.scores[last] >= 0.5 ? "Breaking out" : strength <= 30 ? "Oversold" : "No signal";
  return { score, label, asOf, ranges, events: moves.events,
    parts: { consolidation: scores[last]!, breakout: moves.scores[last], rsi: strength, volume: volumeScore, three_month_change: change } };
}

/** For the screener. `score` is 0-100, or null without about 13 months of daily bars. */
export function turnaround(bars: Ohlcv[]): { score: number | null; label: string; asOf: string } {
  const { score, label, asOf } = turnaroundDetail(bars);
  return { score, label, asOf };
}
