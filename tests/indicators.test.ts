import { test } from "node:test";
import assert from "node:assert/strict";
import { atr, bollinger, choppiness, donchian, ema, macd, obv, percentileRank, roc, rsi, sma, superTrend, type Ohlcv } from "../src/lib/indicators";
import { cagr, calmar, maxDrawdown, periodsPerYear, profitFactor, sharpe, sortino, volatility, winRate } from "../src/lib/indicators/performance";

const close = (a: number | null | undefined, b: number, eps = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) < eps, `${a} != ${b}`);
const bar = (h: number, l: number, c: number, volume = 100): Ohlcv => ({ day: "2020-01-01", open: c, high: h, low: l, close: c, volume });

test("sma and ema are aligned, null in warm-up, ema seeded with the first average", () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  // seed (1+2+3)/3 = 2, then k = 0.5: 4*.5+2*.5 = 3, 5*.5+3*.5 = 4
  assert.deepEqual(ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
});

test("Wilder RSI: hand-computed, 100 with no losses, 50 when flat", () => {
  // changes +1, -1, +2 with n=2: first avg gain .5 loss .5 -> 50; then gain (.5+2)/2=1.25, loss .25 -> 100-100/6
  const out = rsi([10, 11, 10, 12], 2);
  assert.equal(out[1], null);
  close(out[2], 50);
  close(out[3], 100 - 100 / 6);
  assert.equal(rsi([1, 2, 3], 2)[2], 100);
  assert.equal(rsi([5, 5, 5], 2)[2], 50);
});

test("MACD signal waits for enough MACD values", () => {
  const m = macd(Array.from({ length: 40 }, (_, i) => i + 1));
  assert.equal(m.macd[24], null);
  assert.ok(m.macd[25] !== null);
  assert.equal(m.signal[32], null);
  close(m.signal[33], 7); // a straight line keeps EMA12 - EMA26 at (26-12)/2
});

test("ATR, Bollinger, Donchian, choppiness, OBV, ROC", () => {
  const bars = [bar(11, 9, 10), bar(13, 11, 12), bar(12, 10, 11)];
  // TR: 2, max(2,3,1)=3, max(2,0,2)=2 -> seed (2+3)/2=2.5 then (2.5+2)/2=2.25
  assert.deepEqual(atr(bars, 2), [null, 2.5, 2.25]);
  const bb = bollinger([1, 2, 3], 3);
  close(bb.upper[2], 4); close(bb.lower[2], 0); // mean 2, sample sd 1
  assert.equal(donchian(bars, 3).upper[2], 13);
  assert.equal(donchian(bars, 3).lower[2], 9);
  close(choppiness(bars, 3)[2], (100 * Math.log10(7 / 4)) / Math.log10(3));
  assert.deepEqual(obv(bars), [0, 100, 0]);
  close(roc([10, 11, 12], 2)[2], 20);
});

test("percentile rank needs a full window and ranks ties at their average", () => {
  assert.deepEqual(percentileRank([1, 2, 3], 3), [null, null, 100]);
  close(percentileRank([2, 2, 2, 2], 4)[3], 62.5); // average rank 2.5 of 4
});

test("SuperTrend flips down on a close through the lower band", () => {
  const up = Array.from({ length: 20 }, (_, i) => bar(101 + i, 99 + i, 100 + i));
  const st = superTrend([...up, bar(80, 60, 61)], 14, 3);
  assert.equal(st.up[12], null);
  assert.equal(st.up[19], true);
  assert.equal(st.up[20], false);
});

test("performance figures from hand-worked series", () => {
  close(cagr([{ day: "2020-01-01", value: 100 }, { day: "2022-01-01", value: 121 }]), 1.21 ** (365.25 / 731) - 1);
  close(volatility([0.01, -0.01], 252), Math.sqrt(0.0002) * Math.sqrt(252));
  close(sharpe([0.02, 0], 4), (Math.sqrt(4) * 0.01) / Math.sqrt(0.0002));
  close(sharpe([0.02, 0], 4, 0.04), 0); // rf 4% a year is 1% a period
  close(sortino([0.02, -0.01], 252), (Math.sqrt(252) * 0.005) / Math.sqrt(0.0001 / 2));
  close(maxDrawdown([100, 120, 90, 130]), -0.25);
  close(calmar([{ day: "2020-01-01", value: 100 }, { day: "2020-07-01", value: 50 }, { day: "2021-01-01", value: 110 }])!,
    (1.1 ** (365.25 / 366) - 1) / 0.5);
  assert.equal(winRate([0.1, -0.05, 0.02, -0.01]), 0.5);
  close(profitFactor([0.1, -0.05]), 2);
  assert.equal(profitFactor([0.1]), null);
  assert.equal(periodsPerYear(true), 365);
  assert.equal(periodsPerYear(false), 252);
});

test("a later bar never changes an earlier indicator value", () => {
  const bars = Array.from({ length: 80 }, (_, i) => bar(100 + Math.sin(i) * 5 + 2, 100 + Math.sin(i) * 5 - 2, 100 + Math.sin(i) * 5));
  const changed = [...bars.slice(0, 60), ...bars.slice(60).map(() => bar(500, 400, 450))];
  for (const f of [(b: Ohlcv[]) => rsi(b.map((x) => x.close)), (b: Ohlcv[]) => atr(b), (b: Ohlcv[]) => superTrend(b).line, (b: Ohlcv[]) => macd(b.map((x) => x.close)).signal]) {
    assert.deepEqual(f(changed).slice(0, 60), f(bars).slice(0, 60));
  }
});
