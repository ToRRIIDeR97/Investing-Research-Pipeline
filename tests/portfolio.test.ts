import { test } from "node:test";
import assert from "node:assert/strict";
import { averageCost, canonical, cents, formatScaled, fromNumber, parseDecimal, plain, roundDiv } from "../src/lib/portfolio/decimal";
import { valueHoldings, type Quote, type Rate } from "../src/lib/portfolio/value";
import { exchangeRate } from "../src/lib/portfolio/fx";
import { csvCell, readCsv, writeCsv } from "../src/lib/portfolio/csv";
import { holdingInput } from "../src/lib/portfolio/input";
import type { Holding } from "../src/lib/portfolio/types";
import { SeriesError, type SeriesLoader } from "../src/lib/market-data/providers/yahoo-series";

const dec = (s: string) => parseDecimal(s)!;
const holding = (o: Partial<Holding>): Holding => ({ id: o.symbol ?? "1", symbol: "A", name: "A", broker: "", currency: "USD", asset_class: "Equity",
  quantity: "1", unit_cost: null, manual_price: null, priced_on: null, ...o });
const rate = (v: string, source: Rate["source"] = "Yahoo Finance"): Rate => ({ rate: parseDecimal(v, 12)!, source, day: "2026-12-24" });

test("decimals: exact parsing, rounding half away from zero, no floats", () => {
  assert.equal(plain(dec("0.1") + dec("0.2")), "0.3");
  assert.equal(parseDecimal("1.123456789"), null);
  assert.equal(parseDecimal("-1"), null);
  assert.equal(parseDecimal("1,000"), null);
  assert.equal(canonical("40.000000"), "40");
  assert.equal(roundDiv(BigInt(5), BigInt(2)), BigInt(3));
  assert.equal(roundDiv(BigInt(-5), BigInt(2)), BigInt(-3));
  assert.equal(cents(BigInt(-105)), "-1.05");
  assert.equal(formatScaled(BigInt(5), 2), "0.05");
  assert.equal(fromNumber(Number.NaN), null);
});

test("buying more: weighted average cost, unknown stays unknown", () => {
  // 10 @ 100 + 5 @ 130 = 1650 / 15 = 110
  assert.equal(plain(averageCost(dec("10"), dec("100"), dec("5"), dec("130"))!), "110");
  assert.equal(plain(averageCost(dec("3"), dec("10"), dec("4"), dec("11"))!), "10.57142857");
  assert.equal(averageCost(dec("10"), null, dec("5"), dec("130")), null);
  assert.equal(averageCost(dec("10"), dec("100"), dec("5"), null), null);
  assert.equal(plain(averageCost(dec("0"), null, dec("5"), dec("7"))!), "7");
});

test("valuation: hand-computed worth and gain, cents rounded once at the end", () => {
  const holdings = [
    holding({ symbol: "A", quantity: "3", unit_cost: "1" }),
    holding({ symbol: "B", currency: "GBP", quantity: "10", unit_cost: "2", asset_class: "ETF" }),
  ];
  const quotes = new Map<string, Quote>([["A", { price: 0.335, currency: "USD", day: "2026-12-24" }], ["B", { price: 250, currency: "GBp", day: "2026-12-24" }]]);
  const v = valueHoldings(holdings, quotes, new Map([["GBP", rate("1.7")], ["USD", rate("1.3")]]), "SGD");
  // A: 3 × 0.335 × 1.3 = 1.3065; B: 10 × 2.50 × 1.7 = 42.5 (pence converted); total 43.8065 → 43.81
  assert.equal(v.total, "43.81");
  assert.equal(v.rows[0].worth, "1.31");
  assert.equal(v.rows[1].price, "2.5");
  // cost 3×1×1.3 + 10×2×1.7 = 37.9; gain 5.9065 → 5.91
  assert.equal(v.cost, "37.90");
  assert.equal(v.gain, "5.91");
  assert.deepEqual(v.classes.map((c) => c.name), ["ETF", "Equity"]);
});

test("a holding without a price, rate or matching currency is not counted and never worth 0", () => {
  const holdings = [holding({ symbol: "A" }), holding({ symbol: "B" }), holding({ symbol: "C", currency: "HKD" }), holding({ symbol: "D" })];
  const quotes = new Map<string, Quote>([
    ["A", { price: 10, currency: "USD", day: "2026-12-24" }], ["B", { error: "Yahoo Finance doesn’t know this symbol" }],
    ["C", { price: 5, currency: "HKD", day: "2026-12-24" }], ["D", { price: 5, currency: "EUR", day: "2026-12-24" }]]);
  const v = valueHoldings(holdings, quotes, new Map([["HKD", null]]), "USD");
  assert.equal(v.total, "10.00");
  assert.equal(v.counted, 1);
  assert.deepEqual(v.not_counted.map((n) => n.symbol), ["B", "C", "D"]);
  assert.match(v.not_counted[2].reason, /quotes this in EUR/);
  assert.equal(v.rows[1].worth, null);
  assert.equal(v.gain, null); // A has no cost
  assert.equal(valueHoldings([holdings[1]], quotes, new Map(), "USD").total, null);
});

test("a manual price wins only when dated on or after the quote's day", () => {
  const quotes = new Map<string, Quote>([["A", { price: 10, currency: "USD", day: "2026-12-24" }]]);
  const price = (priced_on: string) => valueHoldings([holding({ manual_price: "12", priced_on })], quotes, new Map(), "USD").rows[0];
  assert.deepEqual([price("2026-12-23").price, price("2026-12-23").price_source], ["10", "Yahoo Finance"]);
  assert.deepEqual([price("2026-12-24").price, price("2026-12-24").price_source], ["12", "your price"]);
});

test("cash is worth its quantity and never looked up", () => {
  const v = valueHoldings([holding({ symbol: "CASH", asset_class: "Cash", quantity: "250.5" })], new Map(), new Map(), "USD");
  assert.equal(v.total, "250.50");
});

test("exchange rates: Yahoo first, then Frankfurter, else none", async () => {
  const none: SeriesLoader = async () => { throw new SeriesError("unavailable", "down"); };
  const yahoo: SeriesLoader = async (symbol) => ({ symbol, name: null, currency: "SGD", instrument_type: "CURRENCY", bars: [],
    quote: { price: symbol === "USDSGD=X" ? 1.34 : symbol === "USDIDR=X" ? 16000 : 0.0001, day: "2026-12-24", at: "", previous_close: null, day_high: null } });
  const dead = (async () => { throw new Error("blocked"); }) as typeof fetch;
  assert.equal((await exchangeRate("USD", "SGD", { load: yahoo, fetchImpl: dead }))!.source, "Yahoo Finance");
  // A tiny rate is taken from the inverse pair: 1 / 16000 = 0.0000625
  assert.equal((await exchangeRate("IDR", "USD", { load: yahoo, fetchImpl: dead }))!.rate, BigInt(62_500_000));
  const asked: string[] = [];
  const ecb = (async (url: string | URL | Request) => { asked.push(String(url)); return new Response(JSON.stringify({ base: "USD", date: "2026-12-24", rates: { SGD: 1.3 } })); }) as typeof fetch;
  const fallback = await exchangeRate("USD", "SGD", { load: none, fetchImpl: ecb });
  assert.deepEqual([fallback!.source, fallback!.rate, fallback!.day], ["Frankfurter", BigInt(1_300_000_000_000), "2026-12-24"]);
  assert.equal(asked[0], "https://api.frankfurter.dev/v1/latest?base=USD&symbols=SGD");
  assert.equal(await exchangeRate("USD", "SGD", { load: none, fetchImpl: dead }), null);
});

test("CSV: semicolons with decimal commas, quoted commas, all errors named by row", () => {
  const read = readCsv('symbol;currency;quantity;unitcost;price;name\r\n7203.T;jpy;"1.200,5";2.000,25;;"Toyota; ""Motor"""\n');
  assert.deepEqual(read.errors, []);
  assert.deepEqual([read.rows[0].quantity, read.rows[0].unit_cost, read.rows[0].currency, read.rows[0].name], ["1200.5", "2000.25", "JPY", 'Toyota; "Motor"']);
  const bad = readCsv("symbol,currency,quantity\nAAPL,USD,1\nAAPL,USD,2\nBAD SYMBOL,USD,1\nMSFT,USD,\"1,000\"");
  assert.equal(bad.errors.length, 3);
  assert.match(bad.errors[0], /^Row 3:.*twice/);
  assert.match(bad.errors[2], /^Row 5: quantity/);
  assert.match(readCsv("symbol,quantity\nA,1").errors[0], /currency/);
  assert.match(readCsv(`symbol,currency,quantity\n${Array.from({ length: 501 }, (_, i) => `S${i},USD,1`).join("\n")}`).errors[0], /more than 500/);
});

test("CSV export escapes formulas and reads back the same", () => {
  assert.equal(csvCell("=HYPERLINK(1)"), `"'=HYPERLINK(1)"`);
  const holdings = [holding({ symbol: "^GSPC", name: "@evil, \"quoted\"", broker: "+broker", quantity: "2" })];
  const back = readCsv(writeCsv(holdings));
  assert.deepEqual(back.errors, []);
  assert.deepEqual([back.rows[0].symbol, back.rows[0].name, back.rows[0].broker], ["^GSPC", '@evil, "quoted"', "+broker"]);
});

test("input: no zero quantity, no future price date, symbol checked", () => {
  const base = { symbol: "aapl", currency: "usd", quantity: "1" };
  assert.equal(holdingInput.parse(base).symbol, "AAPL");
  assert.equal(holdingInput.safeParse({ ...base, quantity: "0" }).success, false);
  assert.equal(holdingInput.safeParse({ ...base, quantity: 1 }).success, false);
  assert.equal(holdingInput.safeParse({ ...base, manual_price: "1", priced_on: "2999-01-01" }).success, false);
  assert.ok(holdingInput.parse({ ...base, manual_price: "1" }).priced_on);
  assert.equal(holdingInput.parse({ ...base, priced_on: "2020-01-01" }).priced_on, null);
});
