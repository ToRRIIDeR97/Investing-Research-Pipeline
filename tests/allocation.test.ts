import { test } from "node:test";
import assert from "node:assert/strict";
import { simulate, targetWeights, type Panel, type Slot } from "../src/lib/allocation/engine";
import { firstTestDay, fitShifts, SHIFT_BOUND, walkForward } from "../src/lib/allocation/optimise";
import { allocationRequest, buildPanel, runAllocation } from "../src/lib/allocation/service";
import type { DailySeries, SeriesLoader } from "../src/lib/market-data/providers/yahoo-series";

const day = (i: number) => new Date(Date.UTC(2018, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const still = { rising: 0, falling: 0, sideways: 0 };
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("weights: shift, floor at zero, normalise; nothing left means cash", () => {
  const slots: Slot[] = [{ base: 0.6, shifts: { ...still, falling: -0.8 } }, { base: 0.4, shifts: { ...still, falling: 0.1 } }];
  assert.deepEqual(targetWeights(slots, "falling"), [0, 1]);
  assert.deepEqual(targetWeights(slots, null), [0.6, 0.4]);
  assert.deepEqual(targetWeights([{ base: 0.1, shifts: { ...still, falling: -1 } }, { base: 0, shifts: still }], "falling"), [0, 1]);
});

test("the regime at close t sets weights from t+1; turnover/2 costs 5 bps", () => {
  // All cash while falling, all asset while rising. The trend turns at the close of 1 February.
  const panel: Panel = { days: ["2020-01-30", "2020-01-31", "2020-02-03", "2020-02-04"], prices: [[100, 100, 200, 220]], regimes: ["falling", "falling", "rising", "rising"] };
  const slots: Slot[] = [{ base: 0, shifts: { ...still, rising: 1 } }, { base: 1, shifts: { ...still, rising: -1 } }];
  const run = simulate(panel, () => slots, "monthly");
  close(run.values[2], 1 - 1 * 0.0005); // the doubling on the turn day is not earned; one full switch is paid
  close(run.values[3], (1 - 0.0005) * 1.1);
  assert.deepEqual(run.weights[1], [0, 1]);
  assert.deepEqual(run.weights[2], [1, 0]);
});

test("between rebalances weights drift with prices", () => {
  const panel: Panel = { days: ["2020-01-02", "2020-01-03"], prices: [[1, 2]], regimes: [null, null] };
  const run = simulate(panel, () => [{ base: 0.5, shifts: still }, { base: 0.5, shifts: still }], "yearly");
  close(run.values[1], 1.5);
  close(run.weights[1][0], 2 / 3);
});

const synthetic = (n: number, bump = 0): Panel => ({
  days: Array.from({ length: n }, (_, i) => day(i)),
  prices: [0, 1].map((k) => Array.from({ length: n }, (_, i) => (100 + 20 * Math.sin(i / (40 + k * 17)) + i * (0.02 + k * 0.01)) * (bump && i >= bump ? 1 + ((i * 7919) % 13) / 20 : 1))),
  regimes: Array.from({ length: n }, (_, i) => (Math.sin(i / 40) > 0.3 ? "rising" : Math.sin(i / 40) < -0.3 ? "falling" : "sideways")),
});
const mix: Slot[] = [{ base: 0.5, shifts: still }, { base: 0.4, shifts: still }, { base: 0.1, shifts: still }];
const FAST = { trials: 25, budgetMs: 60_000 };

test("changing a future bar doesn't change a past weight, fitted or not", () => {
  const panel = synthetic(2600), changed = synthetic(2600, 2300);
  assert.deepEqual(simulate(changed, () => mix, "monthly").weights.slice(0, 2300), simulate(panel, () => mix, "monthly").weights.slice(0, 2300));
  const a = walkForward(panel, mix, "monthly", FAST)!, b = walkForward(changed, mix, "monthly", FAST)!;
  assert.equal(a.start, firstTestDay(panel));
  const upTo = 2300 - a.start;
  assert.deepEqual(b.simulation.weights.slice(0, upTo), a.simulation.weights.slice(0, upTo));
  for (const w of a.windows) assert.ok(w.fit_to < w.from);
  assert.ok(a.windows.every((w) => w.slots.every((s) => Object.values(s.shifts).every((v) => Math.abs(v) <= SHIFT_BOUND))));
});

test("the search is seeded, stops at its time budget, and walk-forward needs five years", () => {
  const panel = synthetic(600);
  const one = fitShifts(panel, mix, "monthly", 0, 500, FAST), two = fitShifts(panel, mix, "monthly", 0, 500, FAST);
  assert.deepEqual(one.slots, two.slots);
  let t = 0;
  const cut = fitShifts(panel, mix, "monthly", 0, 500, { trials: 100, budgetMs: 3, clock: () => t++ });
  assert.equal(cut.cut, true);
  assert.ok(cut.trials < 10);
  assert.equal(walkForward(panel, mix, "monthly", FAST), null);
});

const series = (symbol: string, from: number, n: number): DailySeries => ({ symbol, name: symbol, currency: "USD", instrument_type: "ETF", quote: null,
  bars: Array.from({ length: n }, (_, i) => { const c = 100 + i * 0.1 + Math.sin(i / 9) * 3; return { day: day(from + i), open: c, high: c + 1, low: c - 1, close: c, volume: 1, raw_high: c, raw_close: c }; }) });

test("no back-fill: a late asset starts the whole test later", () => {
  const panel = buildPanel([series("A", 0, 400), series("B", 200, 200)], series("P", 0, 400), day(0));
  assert.equal(panel.days[0], day(200));
  assert.equal(panel.days.length, 200);
  assert.equal(buildPanel([series("A", 0, 400)], series("P", 0, 400), day(0)).days[0], day(59));
});

test("service: compares the shifting mix, the fixed mix and the index", async () => {
  const load: SeriesLoader = async (s) => series(s, 0, 500);
  const request = allocationRequest.parse({ assets: [{ symbol: "voo", base: 1, shifts: still }], cash: { base: 0, shifts: still }, years: 2 });
  const result = await runAllocation(request, { load, now: new Date(Date.UTC(2019, 6, 1)) });
  assert.deepEqual(result.lines.map((l) => l.key), ["shifting", "fixed", "benchmark"]);
  assert.equal(result.lines[0].cagr, result.lines[1].cagr);
  assert.equal(allocationRequest.safeParse({ ...request, assets: [...request.assets, ...request.assets] }).success, false);
  await assert.rejects(runAllocation({ ...request, optimise: true }, { load, now: new Date(Date.UTC(2019, 6, 1)) }), { code: "NOT_ENOUGH_HISTORY" });
});
