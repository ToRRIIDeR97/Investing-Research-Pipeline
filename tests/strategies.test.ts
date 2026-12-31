import { test } from "node:test";
import assert from "node:assert/strict";
import { markovPositions, STRATEGIES, type Position } from "../src/lib/strategies/signals";
import { backtest, choose, signalOf, testStrategies, WARM_UP } from "../src/lib/strategies/backtest";
import { runStrategies, strategyRequest } from "../src/lib/strategies/service";
import type { Ohlcv } from "../src/lib/indicators";

const day = (i: number) => new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const bar = (c: number, i: number): Ohlcv => ({ day: day(i), open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1 });
const wave = (n: number, bump = Infinity) => Array.from({ length: n }, (_, i) =>
  bar((100 + 15 * Math.sin(i / 17) + 8 * Math.sin(i / 5) + i * 0.03) * (i >= bump ? 1 + ((i * 7919) % 11) / 15 : 1), i));
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);

test("changing a future bar never changes a past position, for every rule and setting", () => {
  const bars = wave(700), changed = wave(700, 500);
  for (const s of STRATEGIES) {
    for (const p of [s.defaults, ...s.grid]) assert.deepEqual(s.positions(changed, p).slice(0, 500), s.positions(bars, p).slice(0, 500), s.id);
  }
});

test("a signal at close t earns from t+1; each change costs; hand-computed", () => {
  const bars = [100, 110, 121, 121, 60].map(bar);
  // Signal appears at the close of day 1, leaves at the close of day 3.
  const run = backtest(bars, [0, 1, 1, 0, 0] as Position[], 0, 5, 10);
  close(run.points[1].value, 0.999); // the 10% on day 1 isn't earned
  close(run.points[3].value, 0.999 * 1.1 * 0.999);
  close(run.points[4].value, 0.999 * 1.1 * 0.999); // out before the fall
  assert.equal(run.round_trips, 1);
  assert.equal(run.win_rate, 1);
  close(run.time_invested, 2 / 4);
  assert.deepEqual([signalOf([0, 1]), signalOf([1, 1]), signalOf([1, 0]), signalOf([0, 0])], ["Buy at last close", "Holding", "Sell at last close", "Out"]);
});

test("up-and-down-day counts come from the past only", () => {
  // Days alternate, so after one down day the next was always up.
  const bars = Array.from({ length: 12 }, (_, i) => bar(i % 2 ? 101 : 100, i));
  const positions = markovPositions(bars, { n: 1, p: 0.55, min: 3 });
  assert.equal(positions[5], 0); // state is "up"; the next day was never up after it
  assert.equal(positions[6], 0); // only two examples of up-after-down so far
  assert.equal(positions[8], 1);
});

test("the search reads training days only and reports both parts", () => {
  const bars = wave(900), split = WARM_UP + Math.floor((900 - WARM_UP) * 0.7);
  const sma = STRATEGIES[0];
  assert.deepEqual(choose(sma, wave(900, split), WARM_UP, split, 10, 252), choose(sma, bars, WARM_UP, split, 10, 252));
  const result = testStrategies(bars, { costBps: 10, search: true });
  assert.equal(result.split_day, bars[split].day);
  assert.equal(result.from, bars[WARM_UP].day);
  assert.ok(result.strategies.every((s) => s.split && s.split.kept_back.cagr !== null));
  assert.ok(result.hold.kept_back);
  assert.equal(testStrategies(bars, { costBps: 10, search: false }).strategies[0].split, null);
});

test("service refuses short histories and bad requests", async () => {
  const load = async () => ({ symbol: "NEW", name: null, currency: "USD", instrument_type: "EQUITY", quote: null,
    bars: wave(100).map((b) => ({ ...b, raw_high: b.high, raw_close: b.close })) });
  await assert.rejects(runStrategies(strategyRequest.parse({ symbol: "new" }), load), { code: "NOT_ENOUGH_HISTORY" });
  assert.equal(strategyRequest.safeParse({ symbol: "AAPL", cost_bps: -1 }).success, false);
});
