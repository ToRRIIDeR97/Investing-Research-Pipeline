import assert from "node:assert/strict";
import test from "node:test";
import type { Fundamentals } from "@/lib/fundamentals/contracts";
import type { Market } from "@/lib/fundamentals/market";
import { bestOf, METRIC_GROUPS } from "@/lib/screener/compare";
import { METRIC_KEYS } from "@/lib/screener/fields";
import { readQuery } from "@/lib/screener/http";
import { beta, metricsFrom } from "@/lib/screener/metrics";
import { csvCell, screen, toCsv, type StoredRow } from "@/lib/screener/results";
import { passes, PRESETS, rulesSchema } from "@/lib/screener/rules";
import { scoreRows } from "@/lib/screener/score";
import { largeUsList } from "@/lib/screener/store";

const item = (value: number) => ({ value, origin: "yahoo" as const, concept: "x", accession: null });
const period = (end: string, values: Record<string, number>) => ({ period_end: end, fiscal_year: Number(end.slice(0, 4)), values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, item(v)])) });
const f = {
  symbol: "EX", name: "Example", currency: "EUR", sector: "Technology", industry: "Software", identity: { filing_source: null }, attempts: [], primary_origin: "yahoo", quarterly: [],
  annual: [
    period("2025-12-31", { revenue: 200, gross_profit: 100, operating_income: 50, net_income: 30, income_tax_expense: 10, stockholders_equity: 150, total_debt: 60,
      cash_and_equivalents: 10, shares_outstanding: 10, free_cash_flow: -15, dividends_paid: -6, total_current_assets: 90, total_current_liabilities: 45, depreciation_amortization: 10 }),
    period("2024-12-31", { revenue: 160, net_income: 25 }),
  ],
} as unknown as Fundamentals;
const market: Market = { currency: "USD", price: 30, day: "2026-12-24", high52: 40, low52: 20, closes: [], splits: [], fx: { from: "EUR", to: "USD", rate: 2, day: "2026-12-24" }, fxMissing: false };

test("metrics by hand, with the statements converted", () => {
  const m = metricsFrom(f, market, 1, []);
  // Market value 300; earnings 30 EUR → 60 USD.
  assert.deepEqual([m.market_cap, m.pe, m.ps, m.roe, m.gross_margin, m.net_margin, m.debt_to_equity, m.current_ratio], [300, 5, 0.75, 0.2, 0.5, 0.15, 0.4, 2]);
  assert.deepEqual([m.pfcf, m.dividend_yield, m.payout_ratio, m.week52_position], [-10, 0.04, 0.2, 0.5]);
  // Tax rate 10/40; invested 60 + 150 − 10 = 200; 50 × 0.75 / 200.
  assert.equal(m.roic, 0.1875);
  assert.ok(Math.abs(m.earnings_growth! - 0.2) < 1e-9 && Math.abs(m.peg! - 0.25) < 1e-9);
  assert.equal(m.interest_cover, null, "no interest expense, no figure");
  assert.equal(metricsFrom(f, { ...market, fx: null, fxMissing: true }, 1, []).pe, null);
});

test("beta of a stock that moves twice as much as its index", () => {
  let a = 100, b = 100;
  const own = [], index = [];
  for (let i = 0; i < 30; i++) {
    const r = i % 2 ? 0.02 : -0.01;
    a *= 1 + 2 * r; b *= 1 + r;
    const day = new Date(Date.UTC(2023, i, 1)).toISOString().slice(0, 10);
    own.push({ day, close: a }); index.push({ day, close: b });
  }
  assert.ok(Math.abs(beta(own, index)! - 2) < 1e-9);
  assert.equal(beta(own.slice(0, 10), index), null);
});

test("score ranks within the universe, losses last, and needs five companies", () => {
  const rows = [-5, 40, 30, 20, 10].map((pe, i) => ({ symbol: `S${i}`, sector: "Technology", values: { pe } }));
  const s = scoreRows(rows);
  assert.deepEqual(rows.map((r) => s.get(r.symbol)), [0, 1.25, 2.5, 3.75, 5]);
  assert.equal(scoreRows(rows.slice(0, 4)).get("S1"), null);
});

test("rules: a negative multiple is never cheap, missing never passes, zero counts", () => {
  assert.equal(passes({ pe: -3 }, { metric: "pe", op: "lte", value: 15 }), false);
  assert.equal(passes({}, { metric: "pe", op: "lte", value: 15 }), false);
  assert.equal(passes({ dividend_yield: 0 }, { metric: "dividend_yield", op: "lte", value: 0.01 }), true);
  assert.equal(passes({ roe: 0.2 }, { metric: "roe", op: "between", value: 0.3, value2: 0.1 }), true);
  assert.equal(rulesSchema.safeParse([{ metric: "drop table", op: "gte", value: 1 }]).success, false);
  assert.equal(rulesSchema.safeParse([{ metric: "pe", op: "between", value: 1 }]).success, false);
  for (const preset of PRESETS) assert.ok(rulesSchema.safeParse(preset.rules).success, preset.name);
  assert.throws(() => readQuery(new URLSearchParams({ rules: "{" })));
  assert.equal(readQuery(new URLSearchParams({ sort: "nope" })).sort.key, "score");
});

const stored = (symbol: string, over: Partial<StoredRow>): StoredRow => ({
  symbol, name: symbol, sector: null, industry: null, country: null, currency: "USD", origin: "yahoo", filingSource: null, values: {}, error: null, updatedAt: "2026-12-27T00:00:00.000Z", ...over,
});

test("results sort missing last, count failures, and the CSV holds every match safely", () => {
  const out = screen([stored("A", { values: { pe: 20 } }), stored("B", { values: {} }), stored("C", { values: { pe: 10 } }), stored("D", { origin: null, error: "no" }), stored("E", { origin: null })], [], { key: "pe", dir: "asc" });
  assert.deepEqual(out.matches.map((r) => r.symbol), ["C", "A", "B"]);
  assert.deepEqual([out.checked, out.failed, out.waiting, out.total], [3, 1, 1, 5]);
  assert.equal(csvCell("=HYPERLINK(1)"), "\"'=HYPERLINK(1)\"");
  assert.equal(csvCell(-3), '"-3"');
  assert.equal(csvCell('a "b"'), '"a ""b"""');
  assert.equal(toCsv(out.matches).trim().split("\r\n").length, 4);
});

test("compare marks the better figure", () => {
  assert.deepEqual([...bestOf("pe", [28, 10, -4])], [1]);
  assert.deepEqual([...bestOf("roe", [0.34, 0.15])], [0]);
  assert.deepEqual([...bestOf("roe", [0.1, 0.1])], []);
  assert.deepEqual([...bestOf("price", [1, 2])], []);
  assert.deepEqual([...bestOf("roe", [0.1, null])], []);
});

test("the checked-in US list reads", async () => {
  const list = await largeUsList();
  assert.equal(list.length, 99);
  assert.ok(list.includes("AAPL") && !list.includes("ATVI"));
});

test("Compare's groups hold every measure once", () => {
  assert.deepEqual(METRIC_GROUPS.flatMap((g) => g.keys).sort(), [...METRIC_KEYS].sort());
});
