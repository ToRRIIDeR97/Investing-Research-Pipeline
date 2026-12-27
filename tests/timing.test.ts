import { test } from "node:test";
import assert from "node:assert/strict";
import { fallHistory } from "../src/lib/timing/falls";
import { detectPatterns, swingLows } from "../src/lib/timing/patterns";
import { topWarning } from "../src/lib/timing/top-warning";
import { turnaround, turnaroundDetail } from "../src/lib/timing/turnaround";
import { analyseTiming } from "../src/lib/timing/analyse";
import { loadDailySeries, normalizeSymbol, parseDailyChart } from "../src/lib/market-data/providers/yahoo-series";
import type { Ohlcv } from "../src/lib/indicators";

const day = (i: number) => new Date(Date.UTC(2015, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const bar = (i: number, close: number, spread = 0.5, volume = 1000): Ohlcv => ({ day: day(i), open: close, high: close + spread, low: close - spread, close, volume });
const wavy = (n: number) => Array.from({ length: n }, (_, i) => bar(i, 100 + 15 * Math.sin(i / 17) + 4 * Math.sin(i / 5) + i * 0.02, 1, 1000 + 500 * (i % 7)));

test("falls: hand-worked episodes, usual fall counts only completed ones before today", () => {
  const closes = [100, 80, 84, 100, 90, 94.5, 100, 70, 73.5, 100, 85];
  const { falls, days } = fallHistory(closes.map((c, i) => ({ day: day(i), close: c })));
  assert.deepEqual(falls.map((f) => Number(f.depth.toFixed(4))), [0.2, 0.1, 0.3]);
  assert.equal(days[1].score, null); // no past falls yet
  assert.equal(days[7].score, null); // only two
  const last = days.at(-1)!;
  assert.ok(Math.abs(last.usual! - 0.2) < 1e-12);
  assert.ok(Math.abs(last.current - 0.15) < 1e-12);
  assert.ok(Math.abs(last.score! - 75) < 1e-9);
  // The day a fall ends is still judged without it.
  assert.equal(days[8].past_falls, 2);
});

test("future bars never change past depth, patterns or turnaround", () => {
  const base = wavy(700);
  const changed = [...base.slice(0, 500), ...base.slice(500).map((b, i) => bar(500 + i, 20 + i, 3, 90_000))];
  assert.deepEqual(fallHistory(changed).days.slice(0, 500), fallHistory(base).days.slice(0, 500));
  const before = detectPatterns(base.slice(0, 500));
  assert.ok(before.length > 0);
  assert.deepEqual(detectPatterns(changed).filter((p) => p.index < 500), before);
  assert.deepEqual(detectPatterns(base).filter((p) => p.index < 500), before);
  const full = turnaroundDetail(base), cut = turnaroundDetail(base.slice(0, 500));
  assert.deepEqual(full.events.filter((e) => e.day <= day(499)), cut.events);
});

test("a swing low is dated on its confirmation bar, five bars later", () => {
  const closes = [20, 19, 18, 17, 16, 15, 16, 17, 18, 19, 20, 19, 18, 17, 16, 15.1, 16, 17, 18, 19, 20, 21];
  const bars = closes.map((c, i) => bar(i, c, 0.1));
  assert.deepEqual(swingLows(bars), [5, 15]);
  const found = detectPatterns(bars).find((p) => p.type === "double_bottom")!;
  assert.equal(found.index, 20);
  assert.equal(detectPatterns(bars.slice(0, 20)).some((p) => p.type === "double_bottom"), false);
});

test("capitulation needs a 5% drop on three times the usual volume", () => {
  const bars = Array.from({ length: 30 }, (_, i) => bar(i, 100));
  bars[25] = bar(25, 94, 0.5, 5000);
  assert.deepEqual(detectPatterns(bars).filter((p) => p.type === "capitulation").map((p) => p.index), [25]);
  bars[25] = bar(25, 94, 0.5, 2000);
  assert.equal(detectPatterns(bars).filter((p) => p.type === "capitulation").length, 0);
});

test("top warning: a strong rise scores on RSI, band and run; missing volume is left out", () => {
  const rising = Array.from({ length: 60 }, (_, i) => bar(i, 100 * 1.012 ** i));
  const r = topWarning(rising);
  const by = Object.fromEntries(r.parts.map((p) => [p.key, p.score]));
  assert.equal(by.rsi, 100);
  assert.equal(by.run, 70); // 1.012^20 - 1 = 26.9%
  assert.equal(by.volume, 0);
  const noVolume = topWarning(rising.map((b) => ({ ...b, volume: null })));
  assert.equal(noVolume.parts.find((p) => p.key === "volume")!.score, null);
  assert.ok(Math.abs(noVolume.score! - r.score! / 0.85) < 1e-9);
  assert.equal(topWarning(rising.slice(0, 49)).score, null);
});

test("turnaround needs over a year of bars and reports null, not a neutral guess", () => {
  assert.deepEqual(turnaround(wavy(271)), { score: null, label: "Not enough history", asOf: day(270) });
  const full = turnaround(wavy(600));
  assert.ok(full.score !== null && full.score >= 0 && full.score <= 100);
  assert.equal(full.asOf, day(599));
});

const chart = (closes: number[], adj?: number[]) => ({
  meta: { currency: "JPY", symbol: "7203.T", exchangeName: "JPX", instrumentType: "EQUITY", exchangeTimezoneName: "Asia/Tokyo", gmtoffset: 32400, timezone: "JST",
    firstTradeDate: 0, chartPreviousClose: 1, regularMarketPrice: closes.at(-1)!, regularMarketTime: Date.UTC(2026, 0, 2 + closes.length - 1, 6) / 1000, longName: "Toyota" },
  timestamp: closes.map((_, i) => Date.UTC(2026, 0, 2 + i, 0) / 1000),
  indicators: { quote: [{ open: closes, high: closes.map((c) => c + 2), low: closes.map((c) => c - 2), close: closes, volume: closes.map(() => 10) }], ...(adj ? { adjclose: [{ adjclose: adj }] } : {}) },
});

test("daily series: all four prices adjusted together, unfinished days left out", () => {
  const s = parseDailyChart("7203.T", chart([100, 110, 120], [50, 55, 120]) as never, new Date(Date.UTC(2026, 0, 4, 7)));
  assert.equal(s.bars.length, 2); // 4 January hasn't finished
  assert.deepEqual([s.bars[0].open, s.bars[0].high, s.bars[0].low, s.bars[0].close, s.bars[0].raw_close], [50, 51, 49, 50, 100]);
  assert.equal(s.quote!.price, 120);
  assert.equal(s.quote!.previous_close, 110);
  assert.equal(s.name, "Toyota");
});

test("symbols: suffixes, indices, pairs; junk refused", () => {
  for (const ok of ["AAPL", "7203.T", "005930.KS", "0700.HK", "^GSPC", "BTC-USD", "USDSGD=X", "M&M.NS"]) assert.equal(normalizeSymbol(ok), ok);
  for (const bad of ["", "a b", "../x", "AAPL?x=1", "^", "X".repeat(30), 5]) assert.equal(normalizeSymbol(bad), null);
});

test("loading: errors are plain and typed, the report is null-safe on an empty history", async () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  await assert.rejects(loadDailySeries("NOPE", { fetchImpl: reply(404, {}) }), { code: "unknown_symbol" });
  await assert.rejects(loadDailySeries("AAPL", { fetchImpl: reply(500, {}) }), { code: "unavailable" });
  const empty = await loadDailySeries("AAPL", { fetchImpl: reply(200, { chart: { result: [{ meta: { currency: "USD" }, indicators: {} }] } }) });
  const report = analyseTiming(empty);
  assert.equal(report.bars, 0);
  assert.equal(report.depth, null);
  assert.equal(report.top.score, null);
});
