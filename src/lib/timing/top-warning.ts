// How stretched a price looks after a run, 0-100, at the last bar. Bands from the bottom-predictor app.
import { bollinger, macd, rsi, type Ohlcv } from "@/lib/indicators";

export type TopPart = { key: "rsi" | "macd" | "bollinger" | "volume" | "run"; label: string; score: number | null; weight: number };
export const TOP_MIN_BARS = 50;

const average = (values: (number | null)[]) => values.every((v) => v !== null) && values.length ? (values as number[]).reduce((a, b) => a + b, 0) / values.length : null;

export function topWarning(bars: Ohlcv[]): { score: number | null; parts: TopPart[] } {
  if (bars.length < TOP_MIN_BARS) return { score: null, parts: [] };
  const closes = bars.map((b) => b.close), last = closes.length - 1, price = closes[last];
  const strength = rsi(closes)[last]!;
  const rsiScore = strength > 80 ? 100 : strength > 70 ? 70 + ((strength - 70) / 10) * 30 : strength > 60 ? ((strength - 60) / 10) * 70 : 0;
  const m = macd(closes), gap = m.histogram;
  let macdScore: number | null = null;
  if (gap[last] !== null) {
    macdScore = 0;
    if (gap[last]! < 0) macdScore = gap.slice(last - 4, last + 1).some((v, i, window) => i > 0 && (window[i - 1] ?? 0) > 0 && v! < 0) ? 80 : 60;
  }
  const upper = bollinger(closes).upper[last]!;
  const bandScore = price > upper ? 80 : price > upper * 0.98 ? 50 : 0;
  const recent = average(bars.slice(-10).map((b) => b.volume)), usual = average(bars.slice(-50).map((b) => b.volume));
  const volumeScore = recent === null || usual === null ? null : recent > usual * 1.5 ? 60 : recent > usual * 1.2 ? 30 : 0;
  const run = (price / closes[last - 20] - 1) * 100;
  const parts: TopPart[] = [
    { key: "rsi", label: "Momentum (RSI)", score: rsiScore, weight: 0.3 },
    { key: "macd", label: "Trend turning (MACD)", score: macdScore, weight: 0.25 },
    { key: "bollinger", label: "Above its usual range", score: bandScore, weight: 0.2 },
    { key: "volume", label: "Heavy trading", score: volumeScore, weight: 0.15 },
    { key: "run", label: "20-day run", score: run > 20 ? 70 : run > 10 ? 40 : 0, weight: 0.1 },
  ];
  const usable = parts.filter((p) => p.score !== null), weight = usable.reduce((a, p) => a + p.weight, 0);
  return { score: weight ? usable.reduce((a, p) => a + p.score! * p.weight, 0) / weight : null, parts };
}
