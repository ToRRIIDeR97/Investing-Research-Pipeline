// Chart patterns. A swing low is only known after five later bars, so every signal is dated on the bar that confirmed it.
import { rsi, sma, type Ohlcv } from "@/lib/indicators";

export type PatternType = "double_bottom" | "inverse_head_shoulders" | "bullish_divergence" | "capitulation";
export type Pattern = { type: PatternType; day: string; index: number };

export const SWING = 5;
const WINDOW = 60;
const MERGE_WITHIN = 10;

/** Indexes of bars whose low is under the five before and no higher than the five after. */
export function swingLows(bars: Ohlcv[], order = SWING): number[] {
  const out: number[] = [];
  for (let i = order; i + order < bars.length; i++) {
    let low = true;
    for (let k = 1; k <= order && low; k++) low = bars[i].low < bars[i - k].low && bars[i].low <= bars[i + k].low;
    if (low) out.push(i);
  }
  return out;
}

const peakBetween = (bars: Ohlcv[], a: number, b: number) => {
  let best = a + 1;
  for (let i = a + 1; i < b; i++) if (bars[i].high > bars[best].high) best = i;
  return best;
};
const apart = (a: number, b: number) => Math.abs(a - b) / Math.max(a, b);

export function detectPatterns(bars: Ohlcv[]): Pattern[] {
  const found: { type: PatternType; index: number }[] = [];
  const lows = swingLows(bars), strength = rsi(bars.map((b) => b.close));
  for (let k = 1; k < lows.length; k++) {
    const a = lows[k - 1], b = lows[k];
    if (b - a > WINDOW || b - a < 2) continue;
    const first = bars[a].low, second = bars[b].low, peak = bars[peakBetween(bars, a, b)].high;
    if (apart(first, second) <= 0.03 && (peak - Math.min(first, second)) / peak >= 0.05) found.push({ type: "double_bottom", index: b + SWING });
    if (second < first && strength[a] !== null && strength[b]! > strength[a]!) found.push({ type: "bullish_divergence", index: b + SWING });
  }
  for (let k = 2; k < lows.length; k++) {
    const [left, head, right] = [lows[k - 2], lows[k - 1], lows[k]];
    if (right - left > 90) continue;
    const l = bars[left].low, h = bars[head].low, r = bars[right].low;
    const p1 = peakBetween(bars, left, head), p2 = peakBetween(bars, head, right);
    if (!(h < l && h < r) || apart(l, r) > 0.05 || !(bars[p1].high > l && bars[p2].high > r)) continue;
    const slope = (bars[p2].high - bars[p1].high) / (p2 - p1);
    // The neckline must break after the right shoulder is confirmed.
    for (let i = right + SWING; i < Math.min(bars.length, right + WINDOW); i++) {
      if (bars[i].close > bars[p1].high + slope * (i - p1)) { found.push({ type: "inverse_head_shoulders", index: i }); break; }
    }
  }
  const volume = sma(bars.map((b) => b.volume), 20);
  for (let i = 21; i < bars.length; i++) {
    const usual = volume[i - 1], v = bars[i].volume;
    if (usual && v !== null && bars[i].close / bars[i - 1].close - 1 <= -0.05 && v > usual * 3) found.push({ type: "capitulation", index: i });
  }
  found.sort((a, b) => a.index - b.index);
  const last = new Map<PatternType, number>(), out: Pattern[] = [];
  for (const f of found) {
    const before = last.get(f.type);
    if (before !== undefined && f.index - before <= MERGE_WITHIN) continue;
    last.set(f.type, f.index);
    out.push({ ...f, day: bars[f.index].day });
  }
  return out;
}
