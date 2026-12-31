// Shared indicator maths. Every output is aligned with its input and is null during warm-up.
// A value at index i only reads inputs at or before i, so a later bar can never change it.

export type Series = (number | null)[];
export type Ohlcv = { day: string; open: number; high: number; low: number; close: number; volume: number | null };

const empty = (n: number): Series => new Array<number | null>(n).fill(null);
const firstValue = (values: Series) => values.findIndex((v) => v !== null);

export function sma(values: Series, n: number): Series {
  const out = empty(values.length);
  let sum = 0, run = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null) { sum = 0; run = 0; continue; }
    sum += v; run++;
    if (run > n) sum -= values[i - n] as number;
    if (run >= n) out[i] = sum / n;
  }
  return out;
}

/** Seeded with the simple average of the first n values. */
export function ema(values: Series, n: number): Series {
  const out = empty(values.length), start = firstValue(values);
  if (start < 0) return out;
  const k = 2 / (n + 1);
  let sum = 0, prev: number | null = null;
  for (let i = start; i < values.length; i++) {
    const v = values[i];
    if (v === null) continue;
    if (prev === null) {
      sum += v;
      if (i - start === n - 1) { prev = sum / n; out[i] = prev; }
    } else { prev = v * k + prev * (1 - k); out[i] = prev; }
  }
  return out;
}

/** Wilder's RSI: 100 when there are no losses, 50 when the price is flat. */
export function rsi(closes: number[], n = 14): Series {
  const out = empty(closes.length);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1], g = Math.max(change, 0), l = Math.max(-change, 0);
    if (i <= n) { gain += g / n; loss += l / n; } else { gain = (gain * (n - 1) + g) / n; loss = (loss * (n - 1) + l) / n; }
    if (i >= n) out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function macd(closes: number[], fast = 12, slow = 26, signal = 9): { macd: Series; signal: Series; histogram: Series } {
  const f = ema(closes, fast), s = ema(closes, slow);
  const line = closes.map((_, i) => (f[i] === null || s[i] === null ? null : (f[i] as number) - (s[i] as number)));
  const sig = ema(line, signal);
  return { macd: line, signal: sig, histogram: line.map((v, i) => (v === null || sig[i] === null ? null : v - (sig[i] as number))) };
}

export function trueRange(bars: Pick<Ohlcv, "high" | "low" | "close">[]): number[] {
  return bars.map((b, i) => i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)));
}

/** Wilder's ATR, seeded with the average of the first n true ranges. */
export function atr(bars: Pick<Ohlcv, "high" | "low" | "close">[], n = 14): Series {
  const tr = trueRange(bars), out = empty(bars.length);
  let value = 0;
  for (let i = 0; i < tr.length; i++) {
    if (i < n) value += tr[i] / n; else value = (value * (n - 1) + tr[i]) / n;
    if (i >= n - 1) out[i] = value;
  }
  return out;
}

export function sampleStdev(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1));
}

export function bollinger(closes: number[], n = 20, width = 2): { upper: Series; middle: Series; lower: Series } {
  const middle = sma(closes, n), upper = empty(closes.length), lower = empty(closes.length);
  for (let i = n - 1; i < closes.length; i++) {
    const sd = sampleStdev(closes.slice(i - n + 1, i + 1))!;
    upper[i] = middle[i]! + width * sd;
    lower[i] = middle[i]! - width * sd;
  }
  return { upper, middle, lower };
}

export function donchian(bars: Pick<Ohlcv, "high" | "low">[], n = 20): { upper: Series; middle: Series; lower: Series } {
  const upper = empty(bars.length), lower = empty(bars.length), middle = empty(bars.length);
  for (let i = n - 1; i < bars.length; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, bars[j].high); lo = Math.min(lo, bars[j].low); }
    upper[i] = hi; lower[i] = lo; middle[i] = (hi + lo) / 2;
  }
  return { upper, middle, lower };
}

/** 100 is directionless, 0 is a straight line. Null when the window has no range. */
export function choppiness(bars: Pick<Ohlcv, "high" | "low" | "close">[], n = 14): Series {
  const tr = trueRange(bars), range = donchian(bars, n), out = empty(bars.length);
  for (let i = n - 1; i < bars.length; i++) {
    const span = range.upper[i]! - range.lower[i]!;
    if (span <= 0) continue;
    let sum = 0;
    for (let j = i - n + 1; j <= i; j++) sum += tr[j];
    out[i] = (100 * Math.log10(sum / span)) / Math.log10(n);
  }
  return out;
}

export function obv(bars: Pick<Ohlcv, "close" | "volume">[]): Series {
  const out = empty(bars.length);
  let total = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i > 0) {
      const v = bars[i].volume;
      if (v === null) return out;
      total += Math.sign(bars[i].close - bars[i - 1].close) * v;
    }
    out[i] = total;
  }
  return out;
}

/** Percent change over n bars. */
export function roc(closes: number[], n: number): Series {
  return closes.map((c, i) => (i < n || closes[i - n] <= 0 ? null : (c / closes[i - n] - 1) * 100));
}

/** Percentile (0-100) of each value within its own trailing window, ties ranked at their average. Needs a full window. */
export function percentileRank(values: Series, window: number): Series {
  const out = empty(values.length);
  for (let i = window - 1; i < values.length; i++) {
    const x = values[i];
    if (x === null) continue;
    let below = 0, atOrBelow = 0, ok = true;
    for (let j = i - window + 1; j <= i; j++) {
      const v = values[j];
      if (v === null) { ok = false; break; }
      if (v < x) below++;
      if (v <= x) atOrBelow++;
    }
    if (ok) out[i] = ((below + atOrBelow + (atOrBelow > below ? 1 : 0)) * 50) / window;
  }
  return out;
}

export function superTrend(bars: Pick<Ohlcv, "high" | "low" | "close">[], n = 14, multiplier = 3): { line: Series; up: (boolean | null)[] } {
  const range = atr(bars, n), line = empty(bars.length), up: (boolean | null)[] = new Array(bars.length).fill(null);
  let lower = 0, upper = 0, rising = true, started = false;
  for (let i = 0; i < bars.length; i++) {
    const a = range[i];
    if (a === null) continue;
    const mid = (bars[i].high + bars[i].low) / 2, basicLower = mid - multiplier * a, basicUpper = mid + multiplier * a;
    if (!started) { lower = basicLower; upper = basicUpper; started = true; }
    else {
      const prevClose = bars[i - 1].close, prevLower = lower, prevUpper = upper;
      lower = prevClose > prevLower ? Math.max(basicLower, prevLower) : basicLower;
      upper = prevClose < prevUpper ? Math.min(basicUpper, prevUpper) : basicUpper;
      if (!rising && bars[i].close > prevUpper) rising = true;
      else if (rising && bars[i].close < prevLower) rising = false;
    }
    up[i] = rising;
    line[i] = rising ? lower : upper;
  }
  return { line, up };
}
