// Rising, falling or sideways: the gap between the 30 and 60 day averages against 0.3 of the 60 day true range.
import { atr, ema, type Ohlcv } from "@/lib/indicators";

export type Regime = "rising" | "falling" | "sideways";
export const REGIME_MARGIN = 0.3;

/** Null until both averages are warm. The value at day t uses closes up to t only. */
export function regimeSeries(bars: Pick<Ohlcv, "high" | "low" | "close">[]): (Regime | null)[] {
  const closes = bars.map((b) => b.close), fast = ema(closes, 30), slow = ema(closes, 60), range = atr(bars, 60);
  return bars.map((_, i) => {
    if (fast[i] === null || slow[i] === null || range[i] === null) return null;
    const gap = fast[i]! - slow[i]!, margin = REGIME_MARGIN * range[i]!;
    return gap > margin ? "rising" : gap < -margin ? "falling" : "sideways";
  });
}

export function currentRegime(bars: { day: string; high: number; low: number; close: number }[]): { regime: Regime; since: string } | null {
  const series = regimeSeries(bars);
  let i = series.length - 1;
  const regime = series[i];
  if (!regime) return null;
  while (i > 0 && series[i - 1] === regime) i--;
  return { regime, since: bars[i].day };
}
