// Long or flat. `positions[t]` is decided from data up to the close of day t and held into day t+1.
import { atr, ema, macd, rsi, sma, superTrend, type Ohlcv, type Series } from "@/lib/indicators";

export type Position = 0 | 1;
export type Params = Record<string, number>;

export type Strategy = {
  id: string;
  name: string;
  rule: (p: Params) => string;
  defaults: Params;
  grid: Params[];
  positions: (bars: Ohlcv[], p: Params) => Position[];
};

const combos = (axes: Record<string, number[]>) =>
  Object.entries(axes).reduce<Params[]>((rows, [key, values]) => rows.flatMap((row) => values.map((v) => ({ ...row, [key]: v }))), [{}]);
const above = (a: Series, b: Series): Position[] => a.map((v, i) => (v !== null && b[i] !== null && v > b[i]! ? 1 : 0));
const closes = (bars: Ohlcv[]) => bars.map((b) => b.close);

/** Holds after RSI climbs back above `buy` until it drops back below `sell`. */
function rsiPositions(bars: Ohlcv[], { buy, sell }: Params): Position[] {
  const r = rsi(closes(bars), 14);
  let held: Position = 0;
  return r.map((v, i) => {
    const before = i ? r[i - 1] : null;
    if (v !== null && before !== null) {
      if (before <= buy && v > buy) held = 1;
      else if (before >= sell && v < sell) held = 0;
    }
    return held;
  });
}

function macdPositions(bars: Ohlcv[], { fast, slow, signal }: Params): Position[] {
  const m = macd(closes(bars), fast, slow, signal);
  return above(m.macd, m.signal);
}

const smaPositions = (bars: Ohlcv[], { fast, slow }: Params) => above(sma(closes(bars), fast), sma(closes(bars), slow));

/** Up or down days. Buy when, after the same last `n` days, the next day was up often enough, counting only the past. */
export function markovPositions(bars: Ohlcv[], { n, p, min }: Params): Position[] {
  const counts = new Map<number, [number, number]>(), mask = (1 << n) - 1;
  let state = 0, seen = 0;
  return bars.map((bar, t) => {
    if (t === 0) return 0;
    const up = bar.close > bars[t - 1].close ? 1 : 0;
    // The move into day t completes the example that started from the state at t-1.
    if (seen >= n) {
      const c = counts.get(state) ?? [0, 0];
      c[up]++;
      counts.set(state, c);
    }
    state = ((state << 1) | up) & mask;
    seen++;
    const c = seen >= n ? counts.get(state) : undefined;
    return c && c[0] + c[1] >= min && c[1] / (c[0] + c[1]) >= p ? 1 : 0;
  });
}

export const STRATEGIES: Strategy[] = [
  { id: "sma", name: "Moving-average cross", rule: (p) => `Hold while the ${p.fast}-day average is above the ${p.slow}-day.`,
    defaults: { fast: 20, slow: 50 }, grid: combos({ fast: [10, 20, 50], slow: [50, 100, 200] }).filter((p) => p.fast < p.slow), positions: smaPositions },
  { id: "ema", name: "Exponential-average cross", rule: (p) => `Hold while the ${p.fast}-day exponential average is above the ${p.slow}-day.`,
    defaults: { fast: 10, slow: 50 }, grid: combos({ fast: [5, 10, 20], slow: [30, 50, 100] }),
    positions: (bars, p) => above(ema(closes(bars), p.fast), ema(closes(bars), p.slow)) },
  { id: "rsi", name: "RSI", rule: (p) => `Buy when RSI climbs back above ${p.buy}; sell when it drops back below ${p.sell}.`,
    defaults: { buy: 30, sell: 70 }, grid: combos({ buy: [25, 30, 35], sell: [65, 70, 75] }), positions: rsiPositions },
  { id: "macd", name: "MACD", rule: (p) => `Hold while MACD (${p.fast}, ${p.slow}) is above its ${p.signal}-day signal.`,
    defaults: { fast: 12, slow: 26, signal: 9 }, grid: combos({ fast: [8, 12], slow: [21, 26, 35], signal: [9] }), positions: macdPositions },
  { id: "consensus", name: "Two of three", rule: () => "Hold while at least two of the average cross, RSI and MACD rules say hold.",
    defaults: {}, grid: [], positions: (bars) => {
      const votes = [smaPositions(bars, { fast: 20, slow: 50 }), rsiPositions(bars, { buy: 30, sell: 70 }), macdPositions(bars, { fast: 12, slow: 26, signal: 9 })];
      return bars.map((_, i) => (votes[0][i] + votes[1][i] + votes[2][i] >= 2 ? 1 : 0));
    } },
  { id: "bmsb", name: "Support band", rule: (p) => `Hold while the ${p.fast}-day exponential average is above the ${p.slow}-day and the price is above the slower one less ${p.mult} × its 50-day daily range.`,
    defaults: { fast: 30, slow: 70, mult: 0.3 }, grid: combos({ fast: [20, 30], slow: [50, 70, 90], mult: [0.2, 0.3, 0.5] }),
    positions: (bars, p) => {
      const c = closes(bars), fast = ema(c, p.fast), slow = ema(c, p.slow), range = atr(bars, 50);
      return c.map((v, i) => (fast[i] !== null && slow[i] !== null && range[i] !== null && fast[i]! > slow[i]! && v > slow[i]! - p.mult * range[i]! ? 1 : 0));
    } },
  { id: "supertrend", name: "SuperTrend with 200-day", rule: (p) => `Hold while SuperTrend (${p.period}, ${p.mult}) points up and the price is above its 200-day exponential average.`,
    defaults: { period: 14, mult: 3 }, grid: combos({ period: [7, 10, 14], mult: [2, 3, 4] }),
    positions: (bars, p) => {
      const trend = superTrend(bars, p.period, p.mult), long = ema(closes(bars), 200);
      return bars.map((b, i) => (trend.up[i] === true && long[i] !== null && b.close > long[i]! ? 1 : 0));
    } },
  { id: "markov", name: "Up and down days", rule: (p) => `Hold when, after the same last ${p.n} up or down days, the next day had been up at least ${Math.round(p.p * 100)}% of the time.`,
    defaults: { n: 3, p: 0.55, min: 20 }, grid: combos({ n: [2, 3, 4], p: [0.5, 0.55, 0.6], min: [20] }), positions: markovPositions },
];
