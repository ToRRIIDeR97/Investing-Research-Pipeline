import assert from "node:assert/strict";
import test from "node:test";
import {
  bankAssumptionsFormat, bankSchedule, buildBankValuation, currentCet1Ratio, filedCet1Ratios, isDepositFundedBank, type BankAssumptions,
} from "../src/lib/research/valuation/bank";
import { calculateValuationSchedule } from "../src/lib/research/valuation/schedules";
import { valuationPricePath } from "../src/lib/research/valuation/engine";
import { buildReportFacts } from "../src/lib/research/reporting/facts";
import { tableRows } from "../src/lib/research/history/analytics";
import { buildVisual } from "../src/lib/research/reporting/visuals";
import { SOFI, sofiInputs } from "./helpers/sofi-bank";

const build = (assumptions?: BankAssumptions, valuationDate = SOFI.valuationDate) => {
  const { base, statements, defaults } = sofiInputs();
  return buildBankValuation({ statements, assumptions: assumptions ?? defaults.assumptions, probabilities: SOFI.probabilities, price: SOFI.price,
    netIncomeTtm: SOFI.netIncomeTtm, fiscalYearEnd: "12-31",
    common: { base, shares: SOFI.shares, currency: "USD", valuationDate, fiscalYearEnd: "12-31", sourceNotes: ["SoFi fixture"] } });
};

test("SoFi's filings give tangible equity, the deposit share and the year-to-date net income in the opening book", () => {
  const { base, current } = sofiInputs();
  assert.equal(base.tangible_equity, 9661.9);
  assert.equal(base.book_date, "2026-09-30");
  assert.equal(base.deposit_share_of_assets, 0.7574, "51,325m deposits over 67,767m assets");
  assert.equal(base.first_year_reported_net_income, 564.3, "nine-month 2026 net income");
  assert.equal(base.preferred_equity, 0);
  assert.ok(isDepositFundedBank([], base), "deposits alone select the bank method");
  assert.ok(!isDepositFundedBank(["lender"], { deposit_share_of_assets: 0.1 }));
  assert.ok(isDepositFundedBank(["bank"], null), "the plan's bank archetype selects it too");
  assert.equal(current.ratio, 0.149, "the metric on the same basis as the scenarios' CET1 targets");
});

test("the current CET1 ratio prefers the targets' basis, then the filings, and reads percentages", () => {
  const metrics = [{ metric_key: "holding_cet1_ratio", value_numeric: 16.9, period_end: "2026-09-30" }, { metric_key: "bank_cet1_ratio", value_numeric: 0.149, period_end: "2026-09-30" }];
  assert.equal(currentCet1Ratio({ base: null, metrics, targetKeys: ["bank_cet1_ratio"] }).ratio, 0.149);
  assert.equal(currentCet1Ratio({ base: null, metrics, targetKeys: [] }).ratio, 0.169);
  assert.equal(currentCet1Ratio({ base: { cet1_ratio: 0.12, cet1_ratio_source: "tag" } as any, metrics, targetKeys: [] }).ratio, 0.12);
  assert.equal(currentCet1Ratio({ base: null, metrics: [{ metric_key: "cet1_minimum_ratio", value_numeric: 0.07 }], targetKeys: [] }).ratio, null);
});

const capitalTable = `The risk- and leverage-based capital ratios and amounts are presented below:
September 30, 2026 | December 31, 2025
($ in thousands) | Amount | Ratio | Amount | Ratio | Required Minimum(1) | Well-Capitalized Minimum(2)
SoFi Technologies(3)
CET1 risk-based capital | $ | 9,520,479 | 16.9 | % | $ | 8,473,542 | 22.8 | % | 7.0 | % | n/a
Tier 1 risk-based capital | 9,520,479 | 16.9 | % | 8,473,542 | 22.8 | % | 8.5 | % | n/a
SoFi Bank
CET1 risk-based capital | $ | 8,033,912 | 14.9 | % | $ | 5,789,629 | 16.4 | % | 7.0 | % | 6.5 | %`;

test("the filings' capital table gives the holding company and bank CET1 ratios at the book date only", () => {
  const read = (text: string, issuerName = "SoFi Technologies, Inc.", bookDate = "2026-09-30") => filedCet1Ratios(text, { issuerName, bookDate });
  assert.deepEqual(read(capitalTable), { issuer: 0.169, bank: 0.149 });
  assert.deepEqual(read(capitalTable, "SoFi Technologies, Inc.", "2025-12-31"), { issuer: null, bank: null }, "a prior-period column is never read as current");
  assert.deepEqual(read(capitalTable, "Another Lender Corp."), { issuer: null, bank: 0.149 });
  assert.deepEqual(read("CET1 risk-based capital | $ | 9,520,479 | 16.9 | %"), { issuer: null, bank: null }, "no entity or date");
  assert.deepEqual(read("September 30, 2026\nJPMorgan Chase & Co.\nCommon equity Tier 1 | 15.1% | 12.3%\nJPMorgan Chase Bank, N.A.\nCommon equity Tier 1 | 16.2% | 7.0%", "JPMorgan Chase & Co."), { issuer: 0.151, bank: 0.162 });
});

test("the filed CET1 ratio is used on the same basis as the scenarios' targets", () => {
  const filed = filedCet1Ratios(capitalTable, { issuerName: "SoFi Technologies, Inc.", bookDate: "2026-09-30" });
  const ratio = (targetKeys: string[], from = filed) => currentCet1Ratio({ base: null, metrics: [], targetKeys, filed: from }).ratio;
  assert.equal(ratio([]), 0.169);
  assert.equal(ratio(["cet1_ratio"]), 0.169);
  assert.equal(ratio(["sofi_bank_cet1_ratio"]), 0.149);
  assert.equal(ratio(["bank_holding_company_cet1_ratio"]), 0.169);
  assert.equal(ratio(["sofi_bank_cet1_ratio"], { issuer: 0.169, bank: null }), null, "a holding company ratio never pairs with bank targets");
});

test("code defaults take RWA growth from loan growth, CET1 targets from the scenarios and the CAPM cost of equity", () => {
  const { defaults } = sofiInputs();
  const baseCase = defaults.assumptions.scenarios.find((s) => s.scenario_type === "base")!;
  assert.deepEqual(baseCase.capital_path.map((p) => [p.rwa_growth, p.target_cet1_ratio]), [[0.4, 0.14], [0.2, 0.13], [0.15, 0.125], [0.12, 0.125], [0.1, 0.125]]);
  assert.equal(baseCase.cost_of_equity, 0.1267);
  assert.equal(baseCase.terminal_growth, 0.025, "2.5%, under the 4.92% risk-free rate");
  assert.equal(baseCase.terminal_rote, 0.1429);
  assert.match(defaults.basis.join(" "), /average_loan_growth/);
});

test("SoFi's base case: the capital path follows RWA and the CET1 target, and Q4 2026 alone counts in the first year", () => {
  const rows = tableRows(build().additions.capital_schedule.base as any);
  const first = rows[0], last = rows.at(-1)!;
  assert.equal(first.counted_net_income, 300.3);
  assert.equal(first.equity_charge, 294.9);
  assert.equal(first.closing_tangible_equity, 9881.8);
  assert.equal(last.closing_tangible_equity, 15000.6);
  assert.equal(last.rote, 0.1592);
  for (const row of rows) {
    assert.ok(Math.abs(row.excess_return - (row.counted_net_income - row.equity_charge)) < 0.2);
    assert.ok(Math.abs(row.distributable - (row.counted_net_income + row.opening_tangible_equity - row.closing_tangible_equity)) < 0.2);
  }
});

test("SoFi reproduces: value today per case, the weighted value and a terminal value well under 90% of value", () => {
  const built = build();
  const set = built.assembled.valuation_scenario_set as Record<string, any>;
  assert.deepEqual([set.value_today_bear, set.value_today_base, set.value_today_bull].map((v: number) => Number(v.toFixed(2))), [5.21, 8.69, 11.14]);
  assert.equal(Number(set.weighted_value_today.toFixed(2)), 8.14);
  assert.deepEqual(built.additions.terminal_value_share, { bear: -0.2077, base: 0.1242, bull: 0.2358 });
  for (const share of Object.values(built.additions.terminal_value_share)) assert.ok(share! < 0.5);
  assert.equal(built.reverse.implied_rote, 0.2055, "12.86 is 1.81x reported and 1.77x carried tangible book: a 20.6% ROTE for good at 12.67% and 2.5%");
  assert.equal(built.additions.cross_checks.price_to_tangible_book, 1.81);
  assert.ok(built.additions.sanity.flags.some((f) => f.flag === "capital_raise_bull"), "the bull case outgrows its earnings and must raise capital");
  const bull = built.additions.share_issuance.bull!, raised = built.additions.capital_raises.bull;
  assert.equal(bull.value_per_share.at_value, Number(set.value_today_bull.toFixed(2)), "selling at fair value leaves value per share unchanged");
  assert.deepEqual(bull.issues.map((i) => [i.fiscal_year, i.amount]), raised.map((i) => [i.fiscal_year, i.amount]));
  for (const issue of bull.issues) assert.ok(Math.abs(issue.new_shares * issue.issue_price - issue.amount) < issue.amount * 0.01);
  assert.ok(Math.abs(bull.shares_end - bull.shares_today - bull.issues.reduce((n, i) => n + i.new_shares, 0)) < 0.5);
  assert.ok(bull.stake_kept < 1 && bull.value_per_share.at_20pct_below_value! < bull.value_per_share.at_value);
  assert.ok(SOFI.price > bull.issues.at(-1)!.issue_price ? bull.value_per_share.at_market_price! > bull.value_per_share.at_value : true);
  assert.ok(bull.value_per_share.no_new_shares! > 0);
  for (const stress of built.additions.stress_cases) assert.ok(stress.value_per_share! < Number(set.value_today_bear.toFixed(2)));
});

test("report_facts passes SoFi's bank valuation on every valuationCheck criterion", () => {
  const built = build();
  const facts = buildReportFacts([{ artifact_type: "valuation_scenario_set", content_json: {
    ...built.assembled.valuation_scenario_set, ...built.additions, current_market_price: SOFI.price } }])!;
  const cases = tableRows(facts.cases as any);
  assert.equal(cases.length, 3);
  const base = cases.find((c) => c.case === "base")!;
  assert.equal(base.method, "residual_income");
  assert.equal(base.tv_share_of_ev, 0.1242, "the terminal share is of the whole equity value, book included");
  assert.ok(base.tv_share_of_ev <= 0.9);
  assert.ok(!cases.every((c) => c.explicit_cash_flow_sum < 0), "excess returns are not negative in every case");
  const ratio = facts.weighted.pv_per_share! / SOFI.price;
  assert.ok(ratio >= 0.4 && ratio <= 3, `weighted value / price ${ratio}`);
  assert.equal(base.no_rerating_return, 0.6463, "the stage's P/TBV no-rerating return wins");
  assert.equal(facts.market.price_to_tangible_book, 1.81);
  assert.equal(facts.market.enterprise_value, facts.market.market_cap, "no net-debt bridge for a bank");
});

test("excess returns on book equal discounted distributions plus terminal equity for any valuation date (clean surplus)", () => {
  for (const valuationDate of ["2026-09-30", "2026-10-15", "2026-11-24", "2026-12-21", "2026-12-31", "2027-02-10"]) {
    const built = build(undefined, valuationDate);
    for (const scenario of ["bear", "base", "bull"] as const) {
      const calc = calculateValuationSchedule(built.schedules[scenario]);
      const r = calc.discount_rate, last = calc.years.at(-1)!;
      const first = (Date.parse("2026-12-31") - Date.parse(valuationDate)) / (365 * 86_400_000);
      const ddm = calc.years.reduce((n, y, i) => n + y.equity_build!.distributable / (1 + r) ** (first + i), 0)
        + (last.equity_build!.closing_tangible_equity + calc.terminal_value) / (1 + r) ** (first + calc.years.length - 1);
      assert.ok(Math.abs(ddm - calc.equity_value) < 0.05, `${scenario} at ${valuationDate}: ${ddm} vs ${calc.equity_value}`);
      const distributed = calc.years.reduce((n, y) => n + y.equity_build!.distributable, 0);
      const anchor = valuationPricePath(built.schedules[scenario]).at(-1)!.price_target;
      assert.ok(Math.abs(anchor - (last.equity_build!.closing_tangible_equity + calc.terminal_value + distributed) / SOFI.shares) < 1e-9);
    }
  }
});

test("waiting costs the cost of equity: a later valuation date moves only the discounting, and reported tangible book stays put", () => {
  const early = build(undefined, "2026-09-30"), late = build(undefined, "2026-12-21");
  const value = (b: typeof early) => calculateValuationSchedule(b.schedules.base).equity_value;
  assert.ok(Math.abs(value(late) / value(early) - 1.1267 ** (82 / 365)) < 1e-5);
  assert.equal(early.schedules.base.opening_book!.carry, 0);
  assert.equal(late.schedules.base.opening_book!.tangible_equity, 9661.9);
  assert.equal(late.additions.cross_checks.tangible_book_per_share, early.additions.cross_checks.tangible_book_per_share);
  assert.ok(late.reverse.implied_rote! < early.reverse.implied_rote!, "the same price is a lower multiple of the carried book");
  assert.deepEqual(late.additions.sensitivity_grid.rows[4][2], Number((value(late) / SOFI.shares).toFixed(2)));
});

test("the displayed bridge adds up from reported tangible book to equity value", () => {
  const built = build(undefined, "2026-12-21");
  const valuation = { ...built.assembled.valuation_scenario_set, ...built.additions, current_market_price: SOFI.price };
  const visual = buildVisual({ kind: "valuation_bridge", artifact_id: "v", scenario: "base" } as any, [{ id: "v", artifact_type: "valuation_scenario_set", content_json: valuation }] as any);
  const steps = visual.points.map((p) => [p.period, p.values[0]] as [string, number]);
  assert.equal(steps[0][0], "Tangible book at 2026-09-30");
  assert.equal(steps[0][1], 9661.9);
  assert.ok(Math.abs(steps.slice(0, -1).reduce((n, [, v]) => n + v, 0) - steps.at(-1)![1]) < 1e-6);
  const facts = buildReportFacts([{ artifact_type: "valuation_scenario_set", content_json: valuation }])!;
  assert.equal(facts.market.tangible_book_per_share, Number((9661.9 / SOFI.shares).toFixed(2)));
});

test("the same inputs give the same value: nothing in the schedule is model-written", () => {
  assert.deepEqual(build().assembled.valuation_scenario_set, build().assembled.valuation_scenario_set);
});

test("the bank assumptions contract rejects rates, capital and terminals that break the method", () => {
  const { defaults } = sofiInputs();
  const format = bankAssumptionsFormat({ riskFree: SOFI.riskFree, horizon: [2026, 2027, 2028, 2029, 2030] });
  const answer = (change: (a: any) => void) => {
    const a = structuredClone({ artifact_type: "bank_valuation_assumptions", ...defaults.assumptions, omitted_methods: [], source_notes: [] });
    change(a);
    return format.validate!({ bank_valuation_assumptions: a }).map((e) => e.message).join(" | ");
  };
  assert.equal(answer(() => {}), "");
  assert.match(answer((a) => { a.scenarios[0].cost_of_equity = 0.04; }), /must exceed the risk-free rate/);
  assert.match(answer((a) => { a.scenarios[1].terminal_growth = 0.06; }), /must not exceed the risk-free rate/);
  assert.match(answer((a) => { a.scenarios[1].terminal_rote = 0.02; }), /terminal_rote 0.02 must exceed terminal_growth/);
  assert.match(answer((a) => { a.scenarios[2].capital_path[0].target_cet1_ratio = 0.05; }), /between 0.07/);
  assert.match(answer((a) => { a.scenarios[2].capital_path.pop(); }), /misses FY2030/);
  assert.match(answer((a) => { a.current_cet1_ratio = null; }), /needs current_cet1_ratio/);
});

test("the schedule maths keeps residual income to its own terminal and rejects a ROTE at or below growth", () => {
  const { base, statements, defaults } = sofiInputs();
  const common = { base, current: 0.149, shares: SOFI.shares, currency: "USD", valuationDate: SOFI.valuationDate, fiscalYearEnd: "12-31", sourceNotes: [] };
  const schedule = bankSchedule(statements.base, defaults.assumptions.scenarios[1], common);
  assert.throws(() => calculateValuationSchedule({ ...schedule, terminal: { type: "perpetuity", growth_rate: 0.02 } }), /excess_return terminal/);
  assert.throws(() => calculateValuationSchedule({ ...schedule, terminal: { ...schedule.terminal, rote: 0.02 } }), /must exceed terminal growth/);
  assert.throws(() => calculateValuationSchedule({ ...schedule, method: "fcfe" }), /excess_return terminal/);
});

test("the valuation summary reads a bank: excess-return rows, the book in the steps and the implied ROTE", async () => {
  const { valuationSummary } = await import("../src/lib/research/reporting/valuation-summary");
  const built = build();
  const valuation = { ...built.assembled.valuation_scenario_set, ...built.additions, current_market_price: SOFI.price,
    method_schedules: Object.values(built.schedules).map(calculateValuationSchedule) };
  const summary = valuationSummary([
    { artifact_type: "valuation_scenario_set", content_json: valuation },
    { artifact_type: "annual_price_target_path", content_json: built.assembled.annual_price_target_path },
    { artifact_type: "reverse_valuation", content_json: built.reverse },
  ])!;
  const base = summary.calculations.find((c) => c.type === "base")!;
  assert.deepEqual(base.rows.map((r) => r.label), ["Net income", "Cost of equity on tangible equity", "Excess return", "Tangible equity at year end"]);
  assert.match(base.steps.map((s) => s.text).join(" "), /\$9\.7B of tangible book at 2026-09-30, carried to the valuation date/);
  assert.equal(base.note, null, "the schedule's end value reconciles with the path's anchor");
  assert.match(summary.priceImplies.join(" "), /about 21% on its tangible equity for good, against a 13% cost of equity \(1\.81 times tangible book\)/);
});

test("the bank assumptions contract keeps the terminal ROTE near the default and the reported CET1 ratio", () => {
  const { defaults } = sofiInputs();
  const format = bankAssumptionsFormat({ riskFree: SOFI.riskFree, horizon: [2026, 2027, 2028, 2029, 2030], defaults: defaults.assumptions });
  const answer = (change: (a: any) => void) => {
    const a = structuredClone({ artifact_type: "bank_valuation_assumptions", ...defaults.assumptions, omitted_methods: [], source_notes: [] });
    change(a);
    return format.validate!({ bank_valuation_assumptions: a }).map((e) => e.message).join(" | ");
  };
  assert.equal(answer(() => {}), "");
  assert.equal(answer((a) => { a.scenarios[1].terminal_rote = 0.1329; }), "");
  assert.equal(answer((a) => { a.scenarios[1].terminal_rote = 0.1529; }), "");
  assert.match(answer((a) => { a.scenarios[1].terminal_rote = 0.1267; }), /base terminal_rote 0.1267 must stay within 0.01 of the default 0.1429 \(0.1329 to 0.1529\)/);
  assert.match(answer((a) => { a.current_cet1_ratio = 0.169; }), /current_cet1_ratio must be 0.149/);
});
