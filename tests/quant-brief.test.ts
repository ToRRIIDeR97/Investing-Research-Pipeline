import "../Implementations/quant-page/acceptance/support";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildBriefModel, buildQuantBrief, DEFAULT_DISCOUNT_RATE, marketRate } from "../src/lib/quant/brief";
import { briefFacts, totalDebt, yearlyInterest } from "../src/lib/quant/brief-facts";
import { treasuryYield } from "../src/lib/quant/inputs";
import { buildQuantSnapshot, getQuantSnapshot, type QuantSnapshot } from "../src/lib/api/quant";
import type { FiledFacts } from "../src/lib/research/scoring/filed-facts";

(globalThis as { React?: typeof React }).React = React;

type Input = Parameters<typeof buildQuantBrief>[0];
const fixture = (name: string) => JSON.parse(readFileSync(`evals/fixtures/${name}.json`, "utf8")) as FiledFacts;
const sector = (name = "Technology", industry = "Software") => ({ sector: name, industry, etf: null }) as Input["sector"];
const input = (name: string, price: number, over: Partial<Input> = {}, filed = fixture(name)): Input => ({
  facts: { filed, annual_form: "10-K" }, price, priceDay: filed.cutoff, currency: "USD", sector: sector(), splits: [], discountRate: 0.1, stage: null, reason: null, ...over });
const brief = (...args: Parameters<typeof input>) => buildQuantBrief(input(...args));

test("a profitable company gets the revenue growth its price needs, and a higher price needs more", () => {
  const low = brief("META", 400), high = brief("META", 3000);
  assert.equal(low.status, "complete");
  assert.equal(low.implied?.kind, "growth");
  assert.ok(high.implied!.range.base > low.implied!.range.base + 0.05);
  assert.ok(low.implied!.range.low < low.implied!.range.base && low.implied!.range.base < low.implied!.range.high);
  assert.equal(high.verdict.key, "demanding");
  assert.match(high.verdict.line, /revenue growth of about .* for 5 years at today's margin/);
  assert.ok(low.periods.length >= 3);
});

test("a loss-making company gets a margin, and a lender gets a return on tangible equity", () => {
  assert.equal(brief("RIVN", 15).implied?.kind, "margin");
  const lender = brief("USB", 50, { sector: sector("Financial Services", "Banks") });
  assert.equal(lender.implied?.kind, "return");
  assert.equal(lender.net_cash, null);
  assert.ok(lender.periods.every((period) => period.free_cash_flow === null));
  assert.ok(lender.implied!.range.base > 0.05 && lender.implied!.range.base < 0.4);
});

test("a price no growth in range can explain is capped, not invented", () => {
  const above = brief("META", 50_000);
  assert.equal(above.implied?.range.capped, "above");
  assert.equal(above.verdict.key, "demanding");
  assert.match(above.verdict.line, /more than 60\.0%/);
});

test("the brief is withheld with a reason instead of guessing", () => {
  const withheld = (result: ReturnType<typeof brief>, reason: RegExp) => {
    assert.equal(result.implied, null);
    assert.equal(result.verdict.key, "unknown");
    assert.ok(result.gaps.some((gap) => reason.test(gap)), result.gaps.join(" | "));
  };
  withheld(brief("PLD", 125, { sector: sector("Real Estate", "REIT—Industrial") }), /Property trusts/);
  withheld(brief("META", 600, { facts: { filed: fixture("META"), annual_form: "20-F" } }), /foreign filer/);
  withheld(brief("META", 0.01), /another share class/);
  assert.equal(brief("META", 600, { currency: "EUR" }).status, "unavailable");
  assert.equal(brief("META", 600, { facts: null, reason: "No filings." }).reason, "No filings.");
});

test("a split after the filing raises the share count, so the market value holds", () => {
  const filed = fixture("META");
  const before = brief("META", 600), after = brief("META", 60, { splits: [{ ex_day: "2099-01-01", ratio: 10 } as Input["splits"][number]] }, filed);
  assert.ok(Math.abs(before.market_cap! / after.market_cap! - 1) < 0.001);
});

test("the discount rate falls back openly", () => {
  const result = brief("META", 600, { discountRate: null });
  assert.equal(result.discount_rate, DEFAULT_DISCOUNT_RATE);
  assert.ok(result.gaps.some((gap) => /market rates weren't available, so a 10\.0% discount rate/.test(gap)));
});

test("the rate follows today's market when the Treasury yield is known", () => {
  const market = (treasury: number, debt = 0, companySpread = 0) => marketRate({ treasury, day: "2026-10-01", marketCap: 100, debt, companySpread });
  assert.equal(market(0.05)!.rate, 0.0923);
  assert.equal(market(0.05, 100)!.rate, Number(((0.0923 + 0.065 * 0.79) / 2).toFixed(4)));
  assert.equal(market(0.05, 900)!.rate, market(0.05, 100)!.rate);
  assert.equal(market(0.05, 0, 0.02)!.rate, 0.1123);
  assert.equal(market(0.005)!.rate, 0.06);
  for (const bad of [0, -0.01, 5, Number.NaN]) assert.equal(market(bad), null);
  const fixed = buildBriefModel(input("META", 600)), live = buildBriefModel(input("META", 600, { treasuryYield: 0.04 }));
  assert.ok(live.brief.discount_rate < 0.1 && /10-year Treasury yield \(4\.0%\)/.test(live.brief.rate_basis!));
  assert.ok(fixed.brief.gaps.some((gap) => /market rates weren't available/.test(gap)) && !live.brief.gaps.some((gap) => /market rates/.test(gap)));
  if (live.valuer?.kind !== "cash_flow" || fixed.valuer?.kind !== "cash_flow") throw new Error("no cash-flow value");
  assert.ok(live.valuer.value(0.1, 0.4) > fixed.valuer.value(0.1, 0.4));
});

test("the Treasury yield comes from Yahoo, then FRED, then not at all", async () => {
  const now = new Date("2026-10-02T12:00:00Z"), refused = (async () => new Response("", { status: 429 })) as typeof fetch;
  const quote = (async () => Response.json({ chart: { result: [{ meta: { symbol: "^TNX", currency: "USD", regularMarketPrice: 4.5, regularMarketTime: 1790900000 }, timestamp: [], indicators: { quote: [{}] } }] } })) as typeof fetch;
  const fred = async () => new Response("observation_date,DGS10\n2026-09-30,4.10\n2026-10-01,.\n2026-10-09,9.99\n");
  assert.equal(await treasuryYield(quote, fred, now), 0.045);
  assert.ok(Math.abs((await treasuryYield(refused, fred, now))! - 0.041) < 1e-9);
  assert.equal(await treasuryYield(refused, refused, now), null);
});

const facts = (rows: Record<string, [string | null, string, number][]>): FiledFacts => ({ case: "X", cik: "1", cutoff: "2026-01-01", currency: "USD",
  facts: Object.fromEntries(Object.entries(rows).map(([name, cells]) => [`us-gaap:${name}`, cells.map(([start, end, value]) => [start, end, value, end])])) }) as unknown as FiledFacts;

test("debt is counted once, from the newest tag set", () => {
  const day = "2025-12-31";
  assert.equal(totalDebt(facts({ LongTermDebtNoncurrent: [[null, day, 90e6]], LongTermDebtCurrent: [[null, day, 10e6]], LongTermDebt: [[null, day, 100e6]], CommercialPaper: [[null, day, 5e6]] }))?.value, 105);
  assert.equal(totalDebt(facts({ LongTermDebtNoncurrent: [[null, day, 90e6]], DebtCurrent: [[null, day, 15e6]], LongTermDebtCurrent: [[null, day, 10e6]], ShortTermBorrowings: [[null, day, 5e6]] }))?.value, 105);
  assert.equal(totalDebt(facts({ LongTermDebtNoncurrent: [[null, "2020-12-31", 1e6]], LongTermDebt: [[null, day, 80e6]] }))?.value, 80);
  const leased = totalDebt(facts({ LongTermDebtAndCapitalLeaseObligations: [[null, day, 40e6]], LongTermDebtAndCapitalLeaseObligationsCurrent: [[null, day, 2e6]] }));
  assert.deepEqual([leased?.value, leased?.includes_leases], [42, true]);
  assert.equal(totalDebt(facts({ Assets: [[null, day, 1e6]] })), null);
});

test("a company that pays interest without tagged debt isn't treated as debt-free", () => {
  const filed = fixture("META");
  for (const name of Object.keys(filed.facts)) if (/Debt|Borrow|CommercialPaper|Notes/.test(name) && !/Interest/.test(name)) delete filed.facts[name];
  const year = filed.facts["us-gaap:StockholdersEquity"].at(-1)![1];
  filed.facts["us-gaap:InterestExpense"] = [[`${Number(year.slice(0, 4)) - 1}-${year.slice(5)}`, year, 9e9, year]] as unknown as FiledFacts["facts"][string];
  assert.ok(yearlyInterest(filed)! > 8000);
  const result = brief("META", 600, {}, filed);
  assert.equal(result.net_cash, null);
  assert.equal(result.implied, null);
  assert.match(result.verdict.line, /pays interest/);
});

const duration = (start: string, end: string, val: number) => ({ start, end, val, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-01" });
test("filings are read with substitute tags, and trailing-year figures aren't taken for fiscal years", () => {
  const rows = { RevenueFromContractWithCustomerIncludingAssessedTax: [duration("2025-01-01", "2025-12-31", 100e6), duration("2024-10-01", "2025-09-30", 95e6)], Depreciation: [duration("2025-01-01", "2025-12-31", 5e6)] };
  const companyFacts = { cik: 1, facts: { "us-gaap": Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, { units: { USD: list } }])) } };
  const read = briefFacts(companyFacts, { ticker: "X", cik: "1", now: new Date("2026-03-01"), submissions: { fiscalYearEnd: "1231", filings: { recent: { form: ["8-K", "10-Q", "10-K/A"] } } } });
  assert.equal(read.annual_form, "10-K");
  assert.deepEqual(read.filed.facts["us-gaap:Revenues"].map((cell) => cell[1]), ["2025-12-31"]);
  assert.ok(read.filed.facts["us-gaap:DepreciationDepletionAndAmortization"]);
});

const bars = Array.from({ length: 320 }, (_, i) => ({ day: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), close: 600 + i / 10, volume: 1000 }));
const inputs = (over: Record<string, unknown> = {}) => ({ ticker: "META", name: "Meta", cik: "0001326801", sic: null, sic_description: null, sector: sector(), bars, benchmark: { bars, symbol: "^GSPC" },
  benchmark_index: { symbol: "^GSPC", name: "S&P 500" }, sector_etf: null, fundamentals: null, fundamentals_reason: "none", company_facts_origin: null, currency: "USD", as_of: bars.at(-1)!.day, notes: [], transient: [],
  brief_facts: { filed: fixture("META"), annual_form: "10-K" }, splits: [], ...over }) as unknown as Parameters<typeof buildQuantSnapshot>[0];

test("the snapshot carries the brief, and one cached before briefs existed is rebuilt", async () => {
  const fresh = buildQuantSnapshot(inputs(), null, new Date());
  assert.equal(fresh.brief?.status, "complete");
  const run = async (stored: QuantSnapshot) => {
    let loads = 0;
    const result = await getQuantSnapshot("META", { store: { get: async () => stored, put: async () => {} }, research: async () => null, load: async () => { loads++; return inputs(); } });
    return { loads, brief: result.snapshot.brief };
  };
  const { brief: dropped, ...old } = fresh;
  assert.ok(dropped);
  assert.equal((await run(old as QuantSnapshot)).loads, 1);
  assert.equal((await run(fresh)).loads, 0);
});

test("the research status is read on every visit, not from the day's stored figures", async () => {
  const stored = buildQuantSnapshot(inputs(), { asset_id: "a", run_id: null, status: "Not started" }, new Date());
  const now = { asset_id: "a", run_id: "r", status: "Stopped" as const };
  const result = await getQuantSnapshot("META", { store: { get: async () => stored, put: async () => {} }, research: async () => now, load: async () => inputs() });
  assert.equal(result.cached, true);
  assert.deepEqual(result.snapshot.research, now);
});

test("the Brief tab shows the verdict, the figures and what is missing", async () => {
  const { BriefTab } = await import("../src/components/quant/brief-tab");
  const { parseQuantTab } = await import("../src/components/quant/quant-view");
  assert.equal(parseQuantTab(" Brief "), "brief");
  assert.equal(parseQuantTab(null), "value");
  const snapshot = buildQuantSnapshot(inputs(), null, new Date());
  const html = renderToStaticMarkup(React.createElement(BriefTab, { s: snapshot }));
  for (const text of [snapshot.brief!.verdict.title, "First look, not research", "needed and delivered", "Results, USD millions", "Calculated, not reviewed.", ">Market value</dt><dd>$1."]) assert.ok(html.includes(text), text);
  const none = renderToStaticMarkup(React.createElement(BriefTab, { s: buildQuantSnapshot(inputs({ cik: null, brief_facts: null }), null, new Date()) }));
  assert.match(none, /file with the SEC/);
  assert.doesNotMatch(none, /<table/);
});
