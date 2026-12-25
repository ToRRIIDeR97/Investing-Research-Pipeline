import type { ValuationFinancialInputs } from "../valuation/financial-inputs";
import { MAX_NORMAL_TAX_RATE, MIN_CURRENT_TAX_RATE } from "../valuation/tax-rate";
import { calculateValuationSchedule, type ValuationMethodInput } from "../valuation/schedules";
import { withheldValuationReason } from "../valuation/contracts";

type Row = Record<string, any>;
type Num = number | null;
export interface ValuationInputCheck { id: string; label: string; status: "pass" | "fail" | "n/a"; detail: string; value?: number | null }

export const TAX_TOLERANCE = 0.05;
export const MAX_FORECAST_TAX_RATE = 0.35;
export const RUN_RATE_BAND = { low: 0.85, high: 1.25 };
export const GUIDANCE_TOLERANCE = 0.1;
export const TERMINAL_MULTIPLE_BAND = { low: 5, high: 30 };
export const IDENTITY_TOLERANCE = 0.005;
const FIRST_YEAR_END_TOLERANCE_DAYS = 10;
const DAY = 86_400_000;

const LABELS = {
  valuation_tax_rate: "Forecast tax rate fits the latest year-to-date rate",
  valuation_cash_flow_inputs: "Depreciation and capital expenditure are captured and stay plausible",
  valuation_first_year_profit: "First-year profit fits the reported run rate",
  valuation_guidance: "First-year profit fits company guidance",
  valuation_terminal_multiple: `Terminal value is ${TERMINAL_MULTIPLE_BAND.low}x to ${TERMINAL_MULTIPLE_BAND.high}x final-year profit in every case`,
  valuation_date_identity: "Flows, book value and dates tie out at the valuation date",
};
type CheckId = keyof typeof LABELS;
const check = (id: CheckId, pass: boolean | null, detail: string, value?: Num): ValuationInputCheck =>
  ({ id, label: LABELS[id], status: pass === null ? "n/a" : pass ? "pass" : "fail", detail, ...(value !== undefined ? { value } : {}) });
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const money = (value: number) => value.toFixed(1);

function cells(fi: ValuationFinancialInputs, rows: unknown[][], key: string): Num[] {
  const at = fi.columns.indexOf(key);
  return rows.map((row) => at >= 0 && finite(row[at]) ? row[at] as number : null);
}
const total = (values: Num[]): Num => values.length && values.every(finite) ? values.reduce((sum: number, value) => sum + value!, 0) : null;
const yearRows = (fi: ValuationFinancialInputs, year: number) => fi.quarterly.filter((row) => Number(row[1]) === year).sort((a, b) => String(a[0]).localeCompare(String(b[0]))).slice(0, 4);

export function profitRunRate(fi: ValuationFinancialInputs, year: number, key: "operating_income" | "pretax_income") {
  const rows = yearRows(fi, year), values = cells(fi, rows, key), reported = total(values);
  if (reported === null) return null;
  const remaining = 4 - rows.length, estimates = [reported + remaining * values.at(-1)!];
  const lastYear = fi.annual.find((row) => Number(row[1]) === year - 1);
  const same = rows.map((row) => fi.quarterly.find((prior) => Number(prior[1]) === year - 1 && prior[2] === row[2]));
  if (remaining > 0 && lastYear && same.every((row) => row !== undefined)) {
    const full = cells(fi, [lastYear], key)[0], prior = total(cells(fi, same as unknown[][], key));
    if (full !== null && prior !== null && prior > 0 && full > 0 && reported > 0) estimates.push(full * reported / prior);
  }
  return { quarters: rows.length, reported, low: Math.min(...estimates), high: Math.max(...estimates) };
}

const GUIDES = /\b(?:guid(?:ance|es|ed|ing)|expects?|outlook|forecasts?|anticipates?|raised)\b/i;
const MEASURES: { label: string; key: "net_income" | "operating_income"; said: RegExp }[] = [
  { label: "net income", key: "net_income", said: /\b(?:adjusted |GAAP )*net income\b/i },
  { label: "operating income", key: "operating_income", said: /\b(?:adjusted |GAAP |non-GAAP )*(?:operating income|income from operations)\b/i },
];
const AMOUNT = "\\$\\s?([\\d,]+(?:\\.\\d+)?)\\s*(million|billion)?";
export interface GuidanceClaim { claim_text: string; published_at?: string | Date | null }
export interface Guided { measure: "net_income" | "operating_income"; adjusted: boolean; low: number; high: number; claim: string }

export function guidedProfit(claims: GuidanceClaim[], year: number): Guided | null {
  const at = (claim: GuidanceClaim) => claim.published_at ? new Date(claim.published_at).getTime() || 0 : 0;
  for (const claim of [...claims].sort((a, b) => at(b) - at(a))) {
    const text = claim.claim_text;
    if (!GUIDES.test(text) || !text.includes(String(year)) || !/\b(?:full[- ]year|fiscal(?: year)?|FY|annual|for 20\d\d|in 20\d\d|20\d\d (?:adjusted |GAAP )*(?:net|operating) income)/i.test(text) || /\b(?:quarter|Q[1-4])\b/i.test(text)) continue;
    for (const measure of MEASURES) {
      const said = measure.said.exec(text);
      if (!said) continue;
      const found = new RegExp(`^[^.;$]{0,60}${AMOUNT}(?:\\s*(?:to|-|–|and)\\s*${AMOUNT})?`, "i").exec(text.slice(said.index + said[0].length));
      const unit = found?.[4] ?? found?.[2];
      if (!found || !unit) continue;
      const scaled = (raw: string, own: string | undefined) => Number(raw.replace(/,/g, "")) * ((own ?? unit).toLowerCase() === "billion" ? 1000 : 1);
      const low = scaled(found[1], found[2]), high = found[3] ? scaled(found[3], found[4]) : low;
      if (low > 0 && high >= low) return { measure: measure.key, adjusted: /adjusted|non-GAAP/i.test(said[0]), low, high, claim: text.slice(0, 240) };
    }
  }
  return null;
}

function dateIdentity(schedule: ValuationMethodInput, fiscalYearEnd: string | null): { gap: number; reason: string } | null {
  const calc = calculateValuationSchedule(schedule), timing = schedule.timing;
  if (!timing) return null;
  if (fiscalYearEnd) {
    const end = Date.parse(`${schedule.years[0].fiscal_year}-${fiscalYearEnd}T00:00:00Z`), start = Date.parse(`${timing.valuation_date.slice(0, 10)}T00:00:00Z`);
    const days = Math.abs((end - start) / DAY - timing.first_year_fraction * 365);
    if (days > FIRST_YEAR_END_TOLERANCE_DAYS && (end - start) / DAY < 365 && end > start) return { gap: days / 365, reason: `the first year is discounted ${Math.round(days)} days off its real end` };
  }
  const r = calc.discount_rate, times = calc.years.map((_, i) => timing.first_year_fraction + i), last = calc.years.length - 1;
  const discount = (value: number, i: number) => value / (1 + r) ** times[i];
  const builds = calc.years.map((year) => year.equity_build);
  const expected = builds.every(Boolean)
    ? builds.reduce((sum, build, i) => sum + discount(build!.distributable, i), 0) + discount(builds[last]!.closing_tangible_equity + calc.terminal_value, last)
    : calc.years.reduce((sum, year, i) => sum + discount(i ? year.cash_flow : year.cash_flow - timing.first_year_reported_cash_flow, i), 0) + discount(calc.terminal_value, last) + calc.equity_bridge;
  const gap = (calc.equity_value - expected) / Math.max(Math.abs(expected), 1);
  return { gap, reason: `equity value ${money(calc.equity_value)}m against ${money(expected)}m from ${builds.every(Boolean) ? "discounted distributions plus terminal equity" : "discounted cash flows"}` };
}

export function valuationInputChecks(input: { valuation: Row | null; financialInputs: ValuationFinancialInputs | null; claims?: GuidanceClaim[] }): ValuationInputCheck[] {
  const { valuation, financialInputs: fi } = input;
  const ids = Object.keys(LABELS) as CheckId[];
  const withheld = valuation ? withheldValuationReason(valuation) : "no valuation";
  if (!valuation || withheld) return ids.map((id) => check(id, null, withheld ?? "no valuation"));
  const schedules: ValuationMethodInput[] = Array.isArray(valuation.method_inputs) ? valuation.method_inputs : [];
  const base: Row[] = Array.isArray(valuation.scenario_statements?.base) ? valuation.scenario_statements.base : [];
  const first = base[0], bank = schedules.some((schedule) => schedule.method === "residual_income");
  const profitKey = bank || (fi && total(cells(fi, yearRows(fi, Number(first?.fiscal_year)), "operating_income")) === null) ? "pretax_income" as const : "operating_income" as const;
  const fx = finite(valuation.currency_conversion?.rate) ? valuation.currency_conversion.rate : 1;
  const out: ValuationInputCheck[] = [];

  const filed = fi && first ? yearRows(fi, Number(first.fiscal_year)) : [];
  const pretax = fi ? total(cells(fi, filed, "pretax_income")) : null, tax = fi ? total(cells(fi, filed, "income_tax_expense")) : null;
  const current = pretax !== null && tax !== null && pretax > 0 && filed.length >= 2 ? tax / pretax : null;
  const comparable = current !== null && current >= MIN_CURRENT_TAX_RATE && current <= MAX_NORMAL_TAX_RATE;
  if (!first || !finite(first.tax_rate)) out.push(check("valuation_tax_rate", null, "no yearly statements in the valuation"));
  else {
    const reasons: string[] = [];
    if (comparable && Math.abs(first.tax_rate - current!) > TAX_TOLERANCE) reasons.push(`FY${first.fiscal_year} is taxed at ${percent(first.tax_rate)}`);
    const history = fi ? cells(fi, fi.annual.slice(-3), "pretax_income").map((income, i) => { const paid = cells(fi, fi.annual.slice(-3), "income_tax_expense")[i]; return income !== null && paid !== null && income > 0 ? paid / income : null; }) : [];
    const lowTaxed = history.length === 3 && history.every((past) => past !== null && past >= 0 && past < MIN_CURRENT_TAX_RATE);
    const later = lowTaxed ? [] : base.slice(1).filter((year) => finite(year.tax_rate) && year.operating_income > 0 && (year.tax_rate < MIN_CURRENT_TAX_RATE || year.tax_rate > MAX_FORECAST_TAX_RATE));
    if (later.length) reasons.push(`${later.map((year) => `FY${year.fiscal_year} ${percent(year.tax_rate)}`).join(", ")} is outside ${percent(MIN_CURRENT_TAX_RATE)} to ${percent(MAX_FORECAST_TAX_RATE)}`);
    const seen = current === null ? "no usable year-to-date rate" : `year-to-date rate ${percent(current)} over ${filed.length} quarters${comparable ? "" : ", not a normal rate"}`;
    out.push(check("valuation_tax_rate", reasons.length === 0, `${reasons.join("; ") || `FY${first.fiscal_year} ${percent(first.tax_rate)}`}; ${seen}`, first.tax_rate));
  }

  if (bank || !base.length) out.push(check("valuation_cash_flow_inputs", null, bank ? "a bank is valued on net income and capital" : "no yearly statements in the valuation"));
  else {
    const bad = base.filter((year) => year.depreciation_amortization < 0 || year.depreciation_amortization > year.revenue || (finite(year.net_ppe_closing) && year.net_ppe_closing < 0));
    const uncovered = base.every((year) => year.depreciation_amortization > 0 && !(year.capital_expenditures > 0));
    out.push(check("valuation_cash_flow_inputs", !bad.length && !uncovered, bad.length ? `FY${bad[0].fiscal_year} D&A ${money(bad[0].depreciation_amortization)}m on revenue of ${money(bad[0].revenue)}m, net PP&E ${finite(bad[0].net_ppe_closing) ? `${money(bad[0].net_ppe_closing)}m` : "not modelled"}`
      : uncovered ? "D&A is added back but no capital expenditure is subtracted: it isn't captured" : `D&A ${money(first!.depreciation_amortization)}m, capital expenditure ${money(first!.capital_expenditures)}m in FY${first!.fiscal_year}`));
  }

  const rate = fi && first ? profitRunRate(fi, Number(first.fiscal_year), profitKey) : null;
  if (!rate || !finite(first?.operating_income)) out.push(check("valuation_first_year_profit", null, "no reported quarter of the first forecast year"));
  else {
    const slack = (value: number, share: number) => value + Math.abs(value) * share;
    const low = slack(rate.low * fx, RUN_RATE_BAND.low - 1), high = slack(rate.high * fx, RUN_RATE_BAND.high - 1);
    out.push(check("valuation_first_year_profit", first.operating_income >= low && first.operating_income <= high,
      `FY${first.fiscal_year} ${profitKey.replace("_", " ")} ${money(first.operating_income)}m; ${rate.quarters} reported quarter${rate.quarters === 1 ? "" : "s"} hold ${money(rate.reported * fx)}m and point to ${money(rate.low * fx)}m to ${money(rate.high * fx)}m`,
      Number((first.operating_income / (((rate.low + rate.high) / 2 * fx) || 1)).toFixed(4))));
  }

  const guided = first && fx === 1 ? guidedProfit(input.claims ?? [], Number(first.fiscal_year)) : null;
  const guidedAgainst = guided?.measure === "net_income" ? (bank ? first?.nopat : null) : guided ? first?.operating_income : null;
  if (!guided || !finite(guidedAgainst)) out.push(check("valuation_guidance", null, guided ? `guided ${guided.measure.replace("_", " ")} isn't modelled by this method` : "no full-year profit guidance among the accepted claims"));
  else out.push(check("valuation_guidance", guidedAgainst >= guided.low * (1 - GUIDANCE_TOLERANCE) && guidedAgainst <= guided.high * (1 + GUIDANCE_TOLERANCE),
    `FY${first!.fiscal_year} ${guided.measure.replace("_", " ")} ${money(guidedAgainst)}m against guided ${guided.adjusted ? "adjusted " : ""}${money(guided.low)}m${guided.high > guided.low ? ` to ${money(guided.high)}m` : ""}: "${guided.claim}"`,
    Number((guidedAgainst / ((guided.low + guided.high) / 2)).toFixed(4))));

  if (!schedules.length) return [...out, check("valuation_terminal_multiple", null, "no schedules"), check("valuation_date_identity", null, "no schedules")];
  const multiples = schedules.map((schedule) => {
    const calc = calculateValuationSchedule(schedule), lastYear = calc.years.at(-1)!;
    const profit = lastYear.equity_build?.net_income ?? lastYear.build?.starting_profit ?? null;
    const terminal = calc.terminal_value + (lastYear.equity_build?.closing_tangible_equity ?? 0);
    return { scenario: schedule.scenario_type, multiple: profit !== null && profit > 0 ? terminal / profit : null, known: profit !== null };
  }).filter((row) => row.known);
  const outside = multiples.filter((row) => row.multiple === null || row.multiple < TERMINAL_MULTIPLE_BAND.low || row.multiple > TERMINAL_MULTIPLE_BAND.high);
  out.push(check("valuation_terminal_multiple", multiples.length ? outside.length === 0 : null,
    multiples.map((row) => `${row.scenario} ${row.multiple === null ? "no profit in the final year" : `${row.multiple.toFixed(1)}x`}`).join(", ") || "no final-year profit in the schedules",
    multiples.find((row) => row.scenario === "base")?.multiple ?? null));

  const fiscalYearEnd = fi?.annual.at(-1) ? String(fi.annual.at(-1)![0]).slice(5, 10) : null;
  const gaps = schedules.map((schedule) => ({ scenario: schedule.scenario_type, found: dateIdentity(schedule, fiscalYearEnd) })).filter((row) => row.found !== null);
  const worst = [...gaps].sort((a, b) => Math.abs(b.found!.gap) - Math.abs(a.found!.gap))[0];
  out.push(check("valuation_date_identity", gaps.length ? Math.abs(worst.found!.gap) <= IDENTITY_TOLERANCE : null,
    worst ? `${worst.scenario}: ${worst.found!.reason}` : "the schedules carry no valuation date", worst ? Number(worst.found!.gap.toFixed(5)) : null));
  return out;
}
