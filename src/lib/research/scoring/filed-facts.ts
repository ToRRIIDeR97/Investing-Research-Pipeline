import { valuationFinancialInputs, type ValuationFinancialInputs } from "../valuation/financial-inputs";
import { buildScenarioStatements, historyRatios, equityBridge, SCENARIOS, type Scenario, type StatementYear } from "../valuation/engine";
import { bankCapitalBase, buildBankValuation, currentCet1Ratio, defaultBankAssumptions, isDepositFundedBank, reportedToBook } from "../valuation/bank";
import { buildFcffValuation, defaultValuationSets, ronicDefault, valuationTiming } from "../valuation/v2";
import { profitRunRate } from "./valuation-inputs";

type Row = Record<string, any>;
type Cell = [start: string | null, end: string, value: number, filed: string];
export interface FiledFacts { case: string; cik: string; entity: string; cutoff: string; currency: string; facts: Record<string, Cell[]> }

const DAY = 86_400_000;
const FORMS = new Set(["10-K", "10-Q", "20-F", "40-F"]);
const FLOWS = ["us-gaap:Revenues", "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax", "us-gaap:RevenuesNetOfInterestExpense", "ifrs-full:Revenue",
  "us-gaap:OperatingIncomeLoss", "ifrs-full:ProfitLossFromOperatingActivities", "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
  "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", "ifrs-full:ProfitLossBeforeTax", "us-gaap:IncomeTaxExpenseBenefit",
  "ifrs-full:IncomeTaxExpenseContinuingOperations", "us-gaap:NetIncomeLoss", "ifrs-full:ProfitLoss", "us-gaap:DepreciationDepletionAndAmortization", "us-gaap:DepreciationAmortizationAndAccretionNet",
  "us-gaap:DepreciationAndAmortization", "ifrs-full:DepreciationAndAmortisationExpense", "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "us-gaap:PaymentsToAcquireProductiveAssets",
  "ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"];
const BALANCES = ["us-gaap:StockholdersEquity", "us-gaap:Goodwill", "us-gaap:IntangibleAssetsNetExcludingGoodwill", "us-gaap:PreferredStockValue", "us-gaap:Deposits", "us-gaap:Assets",
  "us-gaap:CashAndCashEquivalentsAtCarryingValue", "ifrs-full:CashAndCashEquivalents", "us-gaap:LongTermDebtNoncurrent", "us-gaap:PropertyPlantAndEquipmentNet"];
export const SHARES = "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding";
const days = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / DAY;
const before = (date: string, years: number) => `${Number(date.slice(0, 4)) - years}${date.slice(4)}`;

export function extractFiledFacts(companyFacts: Row, input: { case: string; cik: string; cutoff: string }, more: { flows: readonly string[]; balances: readonly string[] } = { flows: [], balances: [] }): FiledFacts {
  const balances = [...BALANCES, ...more.balances];
  const { cutoff } = input, facts: Record<string, Cell[]> = {};
  const units = (name: string): Record<string, Row[]> => { const [taxonomy, concept] = name.split(":"); return companyFacts.facts?.[taxonomy]?.[concept]?.units ?? {}; };
  const usable = (rows: Row[] | undefined) => (rows ?? []).filter((row) => row.filed <= cutoff && row.end <= cutoff && FORMS.has(String(row.form).replace("/A", "")) && Number.isFinite(row.val));
  const counts = new Map<string, number>();
  for (const name of FLOWS) for (const [unit, rows] of Object.entries(units(name))) if (/^[A-Z]{3}$/.test(unit)) counts.set(unit, (counts.get(unit) ?? 0) + usable(rows).length);
  const currency = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD";
  for (const name of [...FLOWS, ...more.flows, SHARES, ...balances]) {
    const latest = new Map<string, Cell>();
    for (const row of usable(units(name)[name === SHARES ? "shares" : currency])) {
      const length = row.start ? days(row.start, row.end) : 0;
      if (balances.includes(name) ? row.start || row.end < before(cutoff, 3) : !row.start || length < 80 || length > 380 || row.end < before(cutoff, length > 340 ? 4 : 2) || (length > 100 && length < 340 && row.end < before(cutoff, 2))) continue;
      const key = `${row.start ?? ""}|${row.end}`, kept = latest.get(key);
      if (!kept || row.filed >= kept[3]) latest.set(key, [row.start ?? null, row.end, row.val, row.filed]);
    }
    if (latest.size) facts[name] = [...latest.values()].sort((a, b) => a[1].localeCompare(b[1]) || String(a[0]).localeCompare(String(b[0])));
  }
  return { ...input, entity: String(companyFacts.entityName ?? input.case), currency, facts };
}

function periods(fixture: FiledFacts) {
  const ends = [...new Set(Object.values(fixture.facts).flat().filter(([start, end]) => start && days(start, end) > 340).map(([, end]) => end))].sort();
  return (end: string) => {
    const next = ends.find((date) => days(end, date) > -10) ?? null;
    const last = ends.at(-1);
    const year = next ? next : last ? before(last, -Math.ceil(days(last, end) / 366)) : end;
    const back = Math.round(days(end, year) / 91);
    return { fiscal_year: Number(year.slice(0, 4)) - Math.floor(back / 4), fiscal_quarter: 4 - (back % 4) };
  };
}

export function filedObservations(fixture: FiledFacts): Row[] {
  const place = periods(fixture);
  return Object.entries(fixture.facts).flatMap(([name, cells]) => {
    const metric_key = name.replace(/^us-gaap:/, "us_gaap_").replace(/^ifrs-full:/, "ifrs_full_");
    const row = (periodicity: string, end: string, value: number, filed: string) => ({ metric_key, periodicity, period_end: end, available_at: filed, value_numeric: value,
      currency: name === SHARES ? null : fixture.currency, metadata_json: { concept: name }, ...place(end), ...(periodicity === "annual" ? { fiscal_quarter: null } : {}) });
    if (cells.every(([start]) => start === null)) return cells.flatMap(([, end, value, filed]) => [row("quarterly", end, value, filed), ...(place(end).fiscal_quarter === 4 ? [row("annual", end, value, filed)] : [])]);
    const quarters = new Map<string, Row>();
    for (const [start, end, value, filed] of cells) if (days(start!, end) <= 100) quarters.set(end, row("quarterly", end, value, filed));
    if (name !== SHARES) for (const [start, end, value, filed] of cells) {
      if (days(start!, end) <= 100 || quarters.has(end)) continue;
      const shorter = cells.find(([from, to]) => from === start && to < end && days(to, end) >= 70 && days(to, end) <= 120);
      if (shorter) quarters.set(end, row("quarterly", end, value - shorter[2], filed));
    }
    return [...quarters.values(), ...cells.filter(([start, end]) => days(start!, end) > 340).map(([, end, value, filed]) => row("annual", end, value, filed))];
  });
}

export function filedInputs(fixture: FiledFacts): ValuationFinancialInputs | null {
  return valuationFinancialInputs({ statementObservations: filedObservations(fixture), cutoff: new Date(`${fixture.cutoff}T23:59:59Z`) });
}

const companyFactsOf = (fixture: FiledFacts) => {
  const facts: Row = {};
  for (const [name, cells] of Object.entries(fixture.facts)) {
    const [taxonomy, concept] = name.split(":");
    (facts[taxonomy] ??= {})[concept] = { units: { [name === SHARES ? "shares" : fixture.currency]: cells.map(([start, end, val, filed]) => ({ ...(start ? { start } : {}), end, val, filed, form: "10-Q", accn: filed })) } };
  }
  return { facts };
};

const CASES: Record<Scenario, { growth: number; margin: number }> = { bear: { growth: -0.04, margin: 0.85 }, base: { growth: 0, margin: 1 }, bull: { growth: 0.04, margin: 1.15 } };
const RISK_FREE = 0.045, COST_OF_EQUITY = 0.095, YEARS = 5;
const PROBABILITIES = { probability_bear: 0.25, probability_base: 0.5, probability_bull: 0.25 };

export function codeOnlyValuation(fixture: FiledFacts): { method: "fcff" | "bank" | "none"; reason?: string; valuation: Row | null; inputs: ValuationFinancialInputs | null } {
  const inputs = filedInputs(fixture), none = (reason: string) => ({ method: "none" as const, reason, valuation: null, inputs });
  const ratios = historyRatios(inputs), start = ratios.base_year;
  if (!inputs || !start) return none("no annual revenue");
  const horizon = Array.from({ length: YEARS }, (_, i) => start.fiscal_year + 1 + i), yearEnd = String(inputs.annual.at(-1)![0]).slice(5, 10);
  const base = bankCapitalBase({ companyFacts: companyFactsOf(fixture), currency: fixture.currency, cutoff: new Date(`${fixture.cutoff}T23:59:59Z`),
    firstForecastYearStart: new Date(Date.parse(String(inputs.annual.at(-1)![0])) + DAY).toISOString().slice(0, 10) });
  const bank = isDepositFundedBank([], base);
  const value = (rows: unknown[][], column: string) => rows.map((row) => row[inputs.columns.indexOf(column)]).map((cell) => typeof cell === "number" ? cell : null);
  const key = bank || value([inputs.annual.at(-1)!], "operating_income")[0] === null ? "pretax_income" as const : "operating_income" as const;
  const run = profitRunRate(inputs, horizon[0], key), last = value([inputs.annual.at(-1)!], key)[0];
  const profit = run ? (run.low + run.high) / 2 : last;
  if (profit === null) return none(`no operating or pretax income is tagged`);
  const quarters = inputs.quarterly.filter((row) => Number(row[1]) === horizon[0]), revenues = value(quarters, "revenue");
  const prior = value(quarters.map((row) => inputs.quarterly.find((q) => Number(q[1]) === horizon[0] - 1 && q[2] === row[2]) ?? []), "revenue");
  const sum = (list: (number | null)[]) => list.length && list.every((n) => n !== null) ? list.reduce((a, b) => a! + b!, 0) : null;
  const now = sum(revenues), then = sum(prior);
  const growth = Math.max(-0.2, Math.min(0.5, now !== null && then ? now / then - 1 : 0.05));
  const margin = profit / (start.revenue * (1 + growth));
  const statements = Object.fromEntries(SCENARIOS.map((scenario) => [scenario, buildScenarioStatements({ baseRevenue: start.revenue, baseYear: start.fiscal_year, ratios,
    firstYearReported: bank && base ? reportedToBook(base) : null,
    drivers: horizon.map((fiscal_year, i) => ({ fiscal_year, revenue_growth: i ? 0.04 + (growth - 0.04) * (1 - i / (YEARS - 1)) + CASES[scenario].growth : growth, operating_margin: i ? margin * CASES[scenario].margin : margin })) })])) as Record<Scenario, StatementYear[]>;
  const shares = [...inputs.quarterly, ...inputs.annual].map((row) => value([row], "diluted_shares")[0]).filter((n) => n !== null).at(-1) ?? value(inputs.annual, "diluted_shares").filter((n) => n !== null).at(-1) ?? 1;
  const statement = { scenario_statements: statements, history_ratios: ratios };
  if (bank && base) {
    const current = currentCet1Ratio({ base, targetKeys: [], metrics: [] });
    const assumptions = defaultBankAssumptions({ scenarios: SCENARIOS.map((scenario_type) => ({ scenario_type, numeric_assumptions: [] })), statements, base, current, capm: COST_OF_EQUITY, riskFree: RISK_FREE,
      valuationDate: fixture.cutoff, fiscalYearEnd: yearEnd, shares }).assumptions;
    const built = buildBankValuation({ statements, assumptions, probabilities: PROBABILITIES, price: 0, netIncomeTtm: null, fiscalYearEnd: yearEnd,
      common: { base, shares, currency: fixture.currency, valuationDate: fixture.cutoff, fiscalYearEnd: yearEnd, sourceNotes: ["Filed facts only."] } });
    return { method: "bank", valuation: { ...built.assembled.valuation_scenario_set, ...statement }, inputs };
  }
  if (!(statements.base.at(-1)!.nopat > 0)) return none("the reported run rate is a loss, so code alone has no terminal profit; scenarios must model the turn to profit");
  const ronic = ronicDefault({ historyRoic: null, baseStatements: statements.base, discountRate: COST_OF_EQUITY });
  const amount = (row: unknown[], column: string) => value([row], column)[0];
  const built = buildFcffValuation({ statements, sets: defaultValuationSets({ capm: COST_OF_EQUITY, riskFree: RISK_FREE, ronic: ronic.ronic }), probabilities: PROBABILITIES, price: 0,
    currency: fixture.currency, fiscalYearEnd: yearEnd, pack: null, fx: 1, capm: COST_OF_EQUITY, riskFree: RISK_FREE, historyRoic: null,
    common: { bridge: equityBridge(inputs)?.amount ?? 0, shares, currency: fixture.currency, sourceNotes: ["Filed facts only."], bridgeExplanation: "Latest filed balance sheet." },
    timing: valuationTiming({ valuationDate: fixture.cutoff, firstYearEnd: `${horizon[0]}-${yearEnd}`, taxRate: ratios.tax_rate, reportedQuarters: quarters.map((row) => ({ period_end: String(row[0]),
      operating_income: amount(row, key), depreciation_amortization: amount(row, "depreciation_amortization"), capital_expenditures: amount(row, "capital_expenditures") })) }) });
  return { method: "fcff", valuation: { ...built.assembled.valuation_scenario_set, ...statement }, inputs };
}
