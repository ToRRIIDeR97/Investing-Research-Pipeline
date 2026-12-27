import assert from "node:assert/strict";
import test from "node:test";
import { basisFrom, type Basis } from "@/lib/calculator/basis";
import { breakeven } from "@/lib/calculator/breakeven";
import { bridgeFrom, defaultsFrom, impliedGrowth, monteCarlo, perShare, sensitivity } from "@/lib/calculator/dcf";
import { againstPeers, multipleOf, ownHistory, priceAt, withoutOutliers } from "@/lib/calculator/multiples";
import { parseChart } from "@/lib/fundamentals/market";
import type { Fundamentals } from "@/lib/fundamentals/contracts";

const year = (end: string, fcf: number | null, revenue = 1000) => ({ end, revenue, operatingIncome: 200, netIncome: 100, freeCashFlow: fcf, equity: 500, ebitda: 250, shares: 10 });
const basis = (over: Partial<Basis> = {}): Basis => ({
  symbol: "EX", currency: "USD", price: 100, priceDay: "2026-12-24", years: [year("2025-12-31", 121), year("2024-12-31", 110), year("2023-12-31", 100)],
  shares: 10, cash: 50, shortTerm: 0, debt: 150, notes: [], convertible: true, ...over,
});
const A = { growth: 0, rate: 0.1, terminal: 0, years: 2 };
const bridge = { fcf: 100, cash: 50, debt: 150, shares: 10 };

test("DCF by hand: two flat years at 10% and no later growth is a perpetuity of 100", () => {
  // PV of flows 173.55 + terminal 1000/1.21 = 826.45 → 1000; plus cash 50 less debt 150 = 900; per share 90.
  assert.ok(Math.abs(perShare(bridge, A)! - 90) < 1e-9);
  assert.equal(perShare(bridge, { ...A, rate: 0.03, terminal: 0.025 }), null, "spread under one point");
});

test("reverse DCF finds the growth that gives the price back", () => {
  const price = perShare(bridge, { ...A, growth: 0.12 })!;
  assert.ok(Math.abs(impliedGrowth(bridge, price, A)! - 0.12) < 1e-6);
  assert.equal(impliedGrowth(bridge, 1e9, A), null);
});

test("sensitivity, seeded range and defaults", () => {
  const grid = sensitivity(bridge, A);
  assert.equal(grid.rows.length, 5);
  assert.ok(Math.abs(grid.rows[2].values[1]! - 90) < 1e-9);
  assert.deepEqual(monteCarlo(bridge, A, 0.05), monteCarlo(bridge, A, 0.05));
  const range = monteCarlo(bridge, A, 0.05)!;
  assert.ok(range.low < range.middle && range.middle < range.high);
  const d = defaultsFrom(basis());
  assert.ok(Math.abs(d.growth - 0.1) < 1e-9);
  assert.ok(d.swing < 1e-9);
  assert.equal(defaultsFrom(basis({ years: [year("2025-12-31", -5, 2000), year("2024-12-31", -9, 1000)] })).growth, 0.3, "revenue growth, clamped");
});

test("a value is withheld, not guessed", () => {
  const reason = (b: Basis) => { const r = bridgeFrom(b); return "reason" in r ? r.reason : ""; };
  assert.match(reason(basis({ years: [year("2025-12-31", -1)] })), /negative/);
  assert.match(reason(basis({ debt: null })), /debt isn’t reported/);
  assert.match(reason(basis({ convertible: false })), /converted/);
});

test("break-even path and runway", () => {
  const b = basis({ years: [{ ...year("2025-12-31", -25), operatingIncome: -200 }] });
  const r = breakeven(b, { growth: 0.1, targetMargin: 0.2, years: 4 })!;
  // Margin −20% to +20% in four steps: −10, 0, +10, +20.
  assert.deepEqual(r.rows.map((x) => Math.round(x.margin * 100)), [-10, 0, 10, 20]);
  assert.equal(r.firstProfitable, 3);
  assert.equal(r.runway, 2);
});

test("multiples: today's, own history and peers", () => {
  const b = basis();
  assert.equal(multipleOf(b, "pe"), 10);
  assert.equal(priceAt(b, "pe", 20), 200);
  assert.equal(multipleOf(b, "ev_ebitda"), 4.4); // (1000 + 150 − 50) / 250
  assert.equal(priceAt(b, "ev_ebitda", 4.4), 100);
  const history = ownHistory(b, [{ day: "2023-12-01", close: 80 }, { day: "2024-12-01", close: 100 }, { day: "2025-12-01", close: 120 }]);
  const pe = history.find((h) => h.multiple === "pe")!;
  // P/E 8, 10, 12 → mean 10, σ 2 → 80, 100, 120.
  assert.deepEqual([pe.years, pe.low, pe.usual, pe.high], [3, 80, 100, 120]);
  assert.deepEqual(withoutOutliers([10, 11, 12, 13, 100]), [10, 11, 12, 13]);
  const peers = againstPeers(b, [basis({ price: 200 })]);
  assert.equal(peers.rows.find((r) => r.multiple === "pe")!.value, 200);
});

const fundamentals = {
  symbol: "SAP.DE", currency: "EUR", quarterly: [],
  annual: [{ period_end: "2025-12-31", values: Object.fromEntries(Object.entries({ revenue: 100, cash_and_equivalents: 10, total_debt: 4, shares_outstanding: 20, diluted_shares: 10 }).map(([k, v]) => [k, { value: v }])) }],
} as unknown as Fundamentals;

test("statements convert into the listing currency, and splits restate old share counts", () => {
  const market = { currency: "USD", price: 5, day: "2026-12-24", closes: [], splits: [{ day: "2026-06-01", factor: 2 }], high52: null, low52: null, fx: { from: "EUR", to: "USD", rate: 1.5, day: "2026-12-24" }, fxMissing: false };
  const b = basisFrom(fundamentals, market);
  assert.deepEqual([b.years[0].revenue, b.cash, b.debt, b.shares, b.years[0].shares], [150, 15, 6, 20, 20]);
  assert.match(b.notes[0], /EUR.*USD.*1\.500/);
  const none = basisFrom(fundamentals, { ...market, fx: null, fxMissing: true });
  assert.equal(none.shares, null);
});

test("pence are turned into pounds", () => {
  const m = parseChart({ meta: { currency: "GBp", regularMarketPrice: 250, regularMarketTime: 1_798_000_000 }, timestamp: [1_790_000_000], indicators: { quote: [{ close: [200] }] } })!;
  assert.deepEqual([m.currency, m.price, m.closes[0].close], ["GBP", 2.5, 2]);
});
