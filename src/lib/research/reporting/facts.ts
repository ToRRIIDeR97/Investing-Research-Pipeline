/**
 * report_facts: valuation and market figures computed by code from the stored schedules and the financial
 * analytics pack, so report writers cite them instead of deriving them in prose. Schedules and the pack are
 * both in currency millions; per-share values are currency per share.
 */
import { calculateValuationSchedule, type ValuationMethodInput } from "../valuation/schedules";
import { withheldValuationReason } from "../valuation/contracts";
import { FinancialAnalytics, tableRows, type AnalyticsTable } from "../history/analytics";

type Row = Record<string, any>;
type Num = number | null;
const CASES = ["bear", "base", "bull"] as const;
const r4 = (v: Num) => v === null || !Number.isFinite(v) ? null : Number(v.toFixed(4));
const r2 = (v: Num) => v === null || !Number.isFinite(v) ? null : Number(v.toFixed(2));
const latestContent = (artifacts: Row[], type: string) => artifacts.filter((a) => a.artifact_type === type)
  .sort((a, b) => Number(b.artifact_version ?? 0) - Number(a.artifact_version ?? 0))[0]?.content_json ?? null;

export const REPORT_FACT_DEFINITIONS: Record<string, string> = {
  pv_per_share: "Today's value per share: explicit-year cash flows and the terminal value discounted to today, plus the equity bridge, over diluted shares",
  return_to_pv: "PV per share ÷ market price − 1 (not annualized)",
  terminal_price_target: "Undiscounted value per share at the end of the terminal year (the scenario anchor)",
  undiscounted_return_to_terminal: "Terminal price target ÷ market price − 1, cumulative and undiscounted",
  tv_share_of_ev: "Present value of the terminal value alone (after any fade years) ÷ enterprise value; for a bank's excess-return method, the terminal excess return ÷ the whole equity value, today's tangible book included",
  value_beyond_explicit_share: "Present value of everything after the explicit forecast (fade years and terminal value) ÷ enterprise value (÷ equity value for the excess-return method); information, not a gate",
  explicit_cash_flow_sum: "Sum of the explicit-year cash flows, undiscounted (currency millions); fade years excluded. For the excess-return method, the sum of excess returns (net income − cost of equity × opening tangible equity)",
  no_rerating_return: "Return to the terminal year if today's multiple holds: (today's EV/NOPAT × terminal-year NOPAT + equity bridge + explicit cash flows) ÷ diluted shares ÷ market price − 1; for equity methods (FCFE, dividends) today's P/E × terminal-year net income; for a bank's excess-return method, the valuation stage's figure: today's price-to-tangible-book × terminal-year tangible equity plus capital distributed",
  tangible_book_per_share: "Opening tangible common equity ÷ diluted shares (excess-return method)",
  price_to_tangible_book: "Market price ÷ tangible book per share (excess-return method)",
  no_rerating_return_annualized: "no_rerating_return compounded per explicit year",
  scenario_assumptions: "The operating scenarios' analyst assumptions by driver, case and fiscal year, in the stated unit; model inputs, not company figures or guidance",
  weighted_pv_per_share: "Probability-weighted PV per share over bear, base and bull",
  fcf_yield: "TTM free cash flow ÷ market cap at the market price",
  fcf_ex_sbc_yield: "(TTM free cash flow − TTM stock-based compensation) ÷ market cap",
  ev_to_nopat_ttm: "(Market price × diluted shares − equity bridge) ÷ TTM NOPAT at the normalized tax rate",
  ev_to_nopat_next: "The same enterprise value ÷ the base case's first forecast-year NOPAT (FCFF only)",
  net_income_ttm: "Net income, trailing 12 months",
  pe_ttm: "Market price × diluted shares ÷ TTM net income",
  pe_next: "The same market cap ÷ the base case's first forecast-year net income (equity methods only)",
  earnings_yield: "TTM net income ÷ market cap; the cash-yield cross-check for banks and other firms valued on equity",
};

/**
 * Weighted value per share against the market price outside this band (below 40% or above 3x) is far more likely a
 * modelling error than a mispricing. SoFi 0c9a2731 valued a $14.28 share at $1.38.
 */
export const VALUE_TO_PRICE_BAND = { low: 0.4, high: 3 };
/** Terminal value above this share of enterprise value in the base case leaves the forecast years carrying almost nothing. */
export const MAX_BASE_TV_SHARE = 0.9;
export interface ValuationCheck { status: "pass" | "flagged"; reasons: string[] }

/**
 * Checks by code that the stored valuation is plausible before the report is written: value against price, explicit
 * cash flows negative in every case (growth funded in a way the model may double count) and the base case resting on
 * its terminal value. Reasons are reader-facing. A bank's excess-return method (residual_income) is exempt from the
 * negative-cash-flow reason: its explicit sum is excess returns, negative whenever the bank earns below its cost of
 * equity, and its value rests on today's tangible book rather than on those flows.
 */
export function valuationCheck(cases: { case: string; method?: string; explicit_cash_flow_sum: Num; tv_share_of_ev: Num }[], weighted: Num, price: Num): ValuationCheck {
  const reasons: string[] = [];
  if (weighted !== null && price) {
    const ratio = weighted / price;
    if (ratio < VALUE_TO_PRICE_BAND.low || ratio > VALUE_TO_PRICE_BAND.high)
      reasons.push(`The probability-weighted value of ${weighted.toFixed(2)} per share is ${Math.round(ratio * 100)}% of the ${price.toFixed(2)} market price, a gap more likely to come from the model than from the market.`);
  }
  if (cases.length === 3 && cases.every((c) => c.method !== "residual_income" && c.explicit_cash_flow_sum !== null && c.explicit_cash_flow_sum < 0))
    reasons.push("Cash flows over the forecast years are negative in every case, including the bull case; check that growth funding is not counted twice.");
  const base = cases.find((c) => c.case === "base");
  if (base?.tv_share_of_ev != null && base.tv_share_of_ev > MAX_BASE_TV_SHARE)
    reasons.push(`The terminal value is ${Math.round(base.tv_share_of_ev * 100)}% of the base case's value, so the forecast years carry almost none of it.`);
  return { status: reasons.length ? "flagged" : "pass", reasons };
}

export function scenarioAssumptions(operating: Row | null) {
  const scenarios: Row[] = Array.isArray(operating?.scenarios) ? operating.scenarios : [];
  const entries = CASES.flatMap((type) => {
    const list = scenarios.find((s) => s.scenario_type === type)?.numeric_assumptions;
    return (Array.isArray(list) ? list as Row[] : [])
      .filter((a) => a.driver_key && typeof a.value === "number" && Number.isFinite(a.value) && Number.isInteger(Number(a.fiscal_year)))
      .map((a) => ({ driver: String(a.driver_key), unit: String(a.unit ?? ""), type, year: Number(a.fiscal_year), value: a.value as number }));
  });
  if (!entries.length) return null;
  const years = [...new Set(entries.map((e) => e.year))].sort((a, b) => a - b);
  const drivers = [...new Set(entries.map((e) => e.driver))];
  const sameMeasure = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);
  const rows: { driver: string; type: string; units: { from: number; unit: string }[]; values: Num[] }[] = [];
  for (const e of [...entries].sort((a, b) => a.year - b.year)) {
    const at = years.indexOf(e.year);
    let row = rows.find((r) => r.driver === e.driver && r.type === e.type && r.values[at] === null && r.units.every((u) => sameMeasure(u.unit, e.unit)));
    if (!row) rows.push(row = { driver: e.driver, type: e.type, units: [], values: years.map(() => null) });
    row.values[at] = r4(e.value);
    if (row.units.at(-1)?.unit !== e.unit) row.units.push({ from: e.year, unit: e.unit });
  }
  const unitText = (units: { from: number; unit: string }[]) => units.length === 1 ? units[0].unit : units.map((u) => `from ${u.from}: ${u.unit}`).join("; ");
  const rank = (r: { driver: string; type: string }) => drivers.indexOf(r.driver) * CASES.length + CASES.findIndex((c) => c === r.type);
  return { columns: ["driver", "case", "unit", ...years.map(String)], rows: rows.sort((a, b) => rank(a) - rank(b)).map((r) => [r.driver, r.type, unitText(r.units), ...r.values]) };
}

/** The facts writers cite; withheld valuations give only the market block. Null when nothing is stored. */
export function buildReportFacts(artifacts: Row[]) {
  const valuation = latestContent(artifacts, "valuation_scenario_set");
  const parsed = FinancialAnalytics.safeParse(latestContent(artifacts, "financial_analytics"));
  const pack = parsed.success ? parsed.data : null;
  if (!valuation && !pack) return null;
  const withheld = valuation ? withheldValuationReason(valuation) : null;
  const price = Number(valuation?.current_market_price) > 0 ? Number(valuation.current_market_price) : null;
  const schedules: ValuationMethodInput[] = Array.isArray(valuation?.method_inputs) ? valuation.method_inputs : [];
  const schedule = (type: string) => schedules.find((s) => s.scenario_type === type && s.method === "fcff") ?? schedules.find((s) => s.scenario_type === type);
  const latest = (table: AnalyticsTable) => tableRows(table).at(-1) ?? {};
  const cash = pack ? latest(pack.cash_conversion.quarterly) : {}, capital = pack ? latest(pack.capital_allocation.quarterly) : {};
  const nopatTtm = typeof cash.nopat_ttm === "number" ? cash.nopat_ttm : null;
  const netIncomeTtm = typeof cash.net_income_ttm === "number" ? cash.net_income_ttm : null;
  const fcfTtm = typeof cash.fcf_ttm === "number" ? cash.fcf_ttm : null;
  const sbcTtm = typeof capital.sbc_ttm === "number" ? capital.sbc_ttm : null;

  const base = schedule("base");
  // The excess-return method's bridge is today's tangible book, not net cash: its market cap is its enterprise value.
  const residual = base?.method === "residual_income";
  const shares = base?.diluted_shares ?? null, bridge = residual ? 0 : base?.equity_bridge ?? null;
  const tangibleBook = residual && shares ? base!.equity_bridge / shares : null;
  const marketCap = price !== null && shares !== null ? price * shares : null;
  const ev = marketCap !== null && bridge !== null ? marketCap - bridge : null;
  const multiple = ev !== null && nopatTtm !== null && nopatTtm > 0 ? ev / nopatTtm : null;
  // Equity methods (FCFE, dividends, earnings or book exits) start each year from net income, so they re-rate on P/E.
  const equityMethod = (s: ValuationMethodInput | undefined) => !!s && s.method !== "fcff";
  const peTtm = marketCap !== null && netIncomeTtm !== null && netIncomeTtm > 0 ? marketCap / netIncomeTtm : null;
  const firstProfit = base?.years?.[0]?.build?.starting_profit ?? null;
  const firstNopat = equityMethod(base) ? null : firstProfit;
  const firstNetIncome = equityMethod(base) ? firstProfit : null;

  const unrounded = new Map<string, number>();
  const cases = withheld ? [] : CASES.flatMap((type) => {
    const s = schedule(type);
    if (!s) return [];
    let calc: ReturnType<typeof calculateValuationSchedule>;
    try { calc = calculateValuationSchedule(s); } catch { return []; }
    // Fade years (valuation v2) are valued but are not part of the explicit forecast.
    const explicitYears = calc.years.filter((y) => !y.fade);
    const explicitPv = explicitYears.reduce((n, y) => n + y.present_value, 0);
    // For residual income the opening tangible book is part of the value, so the shares are of the whole equity value.
    const book = s.method === "residual_income" ? calc.equity_bridge : 0;
    const enterprise = calc.years.reduce((n, y) => n + y.present_value, 0) + calc.terminal_present_value + book;
    const explicit = explicitYears.reduce((n, y) => n + ((y as { counted_cash_flow?: number }).counted_cash_flow ?? y.cash_flow), 0);
    const lastProfit = explicitYears.at(-1)?.build?.starting_profit ?? null;
    const rerate = equityMethod(s) ? peTtm : multiple;
    // The valuation stage's own no-rerating figure wins when it computed one.
    const staged = valuation?.cross_checks?.no_rerating?.[type]?.return;
    const noRerating = typeof staged === "number" ? staged : price !== null && rerate !== null && lastProfit !== null
      ? (rerate * lastProfit + calc.equity_bridge + explicit) / calc.diluted_shares / price - 1 : null;
    const anchor = Number(valuation?.[`terminal_anchor_${type}`]);
    unrounded.set(type, calc.value_per_share);
    return [{
      case: type, probability: r4(Number.isFinite(Number(valuation?.[`probability_${type}`])) ? Number(valuation[`probability_${type}`]) : null),
      method: s.method, discount_rate: s.discount_rate,
      terminal: s.terminal.type === "multiple" ? `${s.terminal.multiple}x ${s.terminal.metric}` : `perpetuity growth ${s.terminal.growth_rate}`,
      pv_per_share: r2(calc.value_per_share), return_to_pv: r4(price ? calc.value_per_share / price - 1 : null),
      terminal_year: explicitYears.at(-1)!.fiscal_year,
      terminal_price_target: r2(Number.isFinite(anchor) ? anchor : null),
      undiscounted_return_to_terminal: r4(price && Number.isFinite(anchor) ? anchor / price - 1 : null),
      tv_share_of_ev: r4(enterprise > 0 ? calc.terminal_present_value / enterprise : null),
      value_beyond_explicit_share: r4(enterprise > 0 ? (enterprise - explicitPv - book) / enterprise : null),
      explicit_cash_flow_sum: r2(explicit),
      no_rerating_return: r4(noRerating),
      no_rerating_return_annualized: r4(noRerating !== null && noRerating > -1 ? (1 + noRerating) ** (1 / explicitYears.length) - 1 : null),
    }];
  });
  const weights = cases.map((c) => c.probability);
  const weighted = cases.length === 3 && weights.every((w) => w !== null) && Math.abs(weights.reduce((a, b) => a! + b!, 0)! - 1) <= 0.001
    ? cases.reduce((n, c) => n + unrounded.get(c.case)! * c.probability!, 0) : null;
  const check = cases.length ? valuationCheck(cases, weighted, price) : null;
  const assumptions = scenarioAssumptions(latestContent(artifacts, "operating_scenario_set"));
  return {
    artifact_type: "report_facts",
    note: "Computed by code from valuation_scenario_set and financial_analytics. Per-share values are currency per share; amounts are currency millions. Cite these instead of deriving figures.",
    valuation_status: withheld ? "withheld" : valuation ? "complete" : "missing",
    ...(withheld ? { withheld_reason: withheld } : {}),
    currency: base?.currency ?? pack?.currency ?? null,
    market_price: price,
    cases: { columns: ["case", "probability", "method", "discount_rate", "terminal", "pv_per_share", "return_to_pv", "terminal_year",
      "terminal_price_target", "undiscounted_return_to_terminal", "tv_share_of_ev", "value_beyond_explicit_share", "explicit_cash_flow_sum", "no_rerating_return", "no_rerating_return_annualized"],
      rows: cases.map((c) => Object.values(c)) },
    weighted: { pv_per_share: r2(weighted), return_to_pv: r4(weighted !== null && price ? weighted / price - 1 : null) },
    ...(check ? { valuation_check: check } : {}),
    ...(assumptions ? { scenario_assumptions: assumptions } : {}),
    market: {
      analytics_period: typeof cash.period === "string" ? cash.period : null,
      diluted_shares: shares, equity_bridge: bridge, market_cap: r2(marketCap), enterprise_value: r2(ev),
      fcf_ttm: fcfTtm, nopat_ttm: nopatTtm,
      fcf_yield: r4(marketCap && fcfTtm !== null ? fcfTtm / marketCap : null),
      fcf_ex_sbc_yield: r4(marketCap && fcfTtm !== null && sbcTtm !== null ? (fcfTtm - sbcTtm) / marketCap : null),
      ev_to_nopat_ttm: r2(multiple),
      ev_to_nopat_next: r2(ev !== null && firstNopat !== null && firstNopat > 0 ? ev / firstNopat : null),
      net_income_ttm: netIncomeTtm,
      pe_ttm: r2(peTtm),
      pe_next: r2(marketCap !== null && firstNetIncome !== null && firstNetIncome > 0 ? marketCap / firstNetIncome : null),
      earnings_yield: r4(peTtm !== null ? 1 / peTtm : null),
      ...(residual ? { tangible_book_per_share: r2(tangibleBook), price_to_tangible_book: r2(price !== null && tangibleBook ? price / tangibleBook : null) } : {}),
    },
    definitions: REPORT_FACT_DEFINITIONS,
  };
}
