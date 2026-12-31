import { test } from "node:test";
import assert from "node:assert/strict";
import { currentRegime, regimeSeries } from "../src/lib/markets/regime";
import { lowPointGauge } from "../src/lib/markets/gauge";
import { marketRow, marketsOverview } from "../src/lib/markets/overview";
import { compareSeries, compareSymbols, correlation, innerJoin } from "../src/lib/markets/compare";
import { dedupe, loadNews, matchTickers, parseRss, parseSearchNews, similarity } from "../src/lib/markets/news";
import { SeriesError, type DailySeries, type SeriesLoader } from "../src/lib/market-data/providers/yahoo-series";

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const series = (closes: number[], extra: Partial<DailySeries> = {}): DailySeries => ({ symbol: "X", name: "X", currency: "USD", instrument_type: "EQUITY", quote: null,
  bars: closes.map((c, i) => ({ day: day(i), open: c, high: c + 1, low: c - 1, close: c, volume: 1, raw_high: c + 1, raw_close: c })), ...extra });

test("regime: rising after a climb, dated from where it began, unaffected by later days", () => {
  const closes = [...Array(100).fill(100), ...Array.from({ length: 80 }, (_, i) => 100 + i * 2)];
  const bars = series(closes).bars;
  const now = currentRegime(bars)!;
  assert.equal(now.regime, "rising");
  assert.ok(now.since > day(99) && now.since < day(110));
  assert.deepEqual(regimeSeries(bars).slice(0, 120), regimeSeries(bars.slice(0, 120)));
  assert.equal(currentRegime(bars.slice(0, 59)), null);
});

test("gauge: no score under two readings, weights renormalised over what exists", () => {
  assert.equal(lowPointGauge({ vix: 45 }).score, null);
  const two = lowPointGauge({ vix: 30, cape: 18 }); // yellow 70 × .35, green 100 × .25
  assert.ok(Math.abs(two.score! - (70 * 0.35 + 100 * 0.25) / 0.6) < 1e-9);
  assert.equal(two.used, 2);
  assert.equal(two.readings.find((r) => r.key === "pb")!.value, null);
});

test("market row: day, three months, year and the true 52-week high from real bars", () => {
  const closes = Array.from({ length: 400 }, () => 100);
  closes[200] = 160; closes[399] = 120;
  const row = marketRow("X", "X", series(closes));
  assert.ok(Math.abs(row.day! - 0.2) < 1e-9);
  assert.ok(Math.abs(row.year1! - 0.2) < 1e-9);
  assert.ok(Math.abs(row.from_high! - (120 / 161 - 1)) < 1e-9);
  assert.equal(marketRow("X", "X", series(closes.slice(-100))).year1, null);
  assert.equal(marketRow("X", "X", series(closes.slice(-100))).from_high, null);
});

test("overview: one failed series doesn't sink the page", async () => {
  const load: SeriesLoader = async (symbol) => { if (symbol === "^HSI") throw new SeriesError("unavailable", "no"); return series(Array(300).fill(10)); };
  const o = await marketsOverview(load);
  assert.equal(o.indices.length, 8);
  assert.equal(o.sectors.length, 11);
  assert.equal(o.indices.find((r) => r.symbol === "^HSI")!.error, "no");
  assert.equal(o.gauge.score, null);
});

const points = (values: number[], from = 0) => values.map((value, i) => ({ day: day(from + i), value }));

test("compare joins by date, not by position, and drops pairs under 60 shared days", () => {
  assert.deepEqual(innerJoin([points([1, 2, 3]), points([9, 8], 1)]), { days: [day(1), day(2)], values: [[2, 3], [9, 8]] });
  assert.ok(Math.abs(correlation([1, 2, 3], [2, 4, 6])! - 1) < 1e-12);
  const wave = Array.from({ length: 100 }, (_, i) => 100 + Math.sin(i) * 5);
  const item = (symbol: string, from: number) => ({ symbol, name: symbol, currency: "USD", crypto: false, points: points(wave, from) });
  const ok = compareSeries([item("A", 0), item("B", 0)]);
  assert.ok(Math.abs(ok.correlation.values[0][1]! - 1) < 1e-9);
  assert.equal(ok.shared_days, 100);
  const apart = compareSeries([item("A", 0), item("B", 50)]); // 50 shared days
  assert.equal(apart.correlation.values[0][1], null);
  assert.equal(apart.items.length, 0);
  assert.equal(compareSeries([{ ...item("C", 0), points: points([1, 2]) }]).dropped[0].symbol, "C");
});

test("compare reports symbols that can't be read", async () => {
  const load: SeriesLoader = async (s) => { if (s === "NOPE") throw new SeriesError("unknown_symbol", "no prices"); return series(Array(100).fill(1)); };
  const r = await compareSymbols(["AAA", "NOPE"], "1Y", load, new Date(Date.UTC(2025, 5, 1)));
  assert.deepEqual(r.dropped, [{ symbol: "NOPE", reason: "no prices" }]);
  assert.equal(r.items.length, 1);
});

const rss = `<rss><channel><item><title>Apple (AAPL) beats estimates</title><link>https://example.com/a</link><pubDate>Fri, 25 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title><![CDATA[<img src=x onerror=alert(1)> Bad link]]></title><link>javascript:alert(1)</link></item></channel></rss>`;

test("news: only http links survive, duplicates merge, tickers match as whole words", async () => {
  assert.deepEqual(parseRss(rss).map((n) => n.url), ["https://example.com/a"]);
  assert.equal(parseSearchNews({ news: [{ title: "x", link: "data:text/html,1" }] }).length, 0);
  assert.ok(similarity("Apple beats estimates again", "Apple beats estimates again!") > 0.85);
  const items = dedupe([{ title: "Apple beats estimates again", url: "https://a.com/1", publisher: "A", published: null },
    { title: "Apple beats estimates again.", url: "https://b.com/2", publisher: "B", published: null }]);
  assert.equal(items.length, 1);
  assert.deepEqual(matchTickers("AAPL and Ford (F) rally; A new dawn for PINEAPPLE", ["AAPL", "F", "A", "APPL"]), ["AAPL", "F"]);
  const fetchImpl = (async (url: string | URL | Request) => String(url).includes("feeds.")
    ? new Response("", { status: 403 })
    : new Response(JSON.stringify({ news: [{ title: "Markets close higher", link: "https://example.com/m", publisher: "Reuters", providerPublishTime: 1798300000 }] }))) as typeof fetch;
  const reply = await loadNews(null, [], { fetchImpl, now: new Date(1798303600_000) });
  assert.deepEqual(reply.unavailable, ["Yahoo Finance RSS"]);
  assert.equal(reply.items[0].publisher, "Reuters");
});
