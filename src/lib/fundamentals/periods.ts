// Shared period handling for every statement source.
import type { CanonicalCode, FundamentalPeriod, FundamentalsOrigin, FundamentalValue } from "./contracts";

export type Statements = { currency: string; annual: FundamentalPeriod[]; quarterly: FundamentalPeriod[] };
export const ANNUAL_LIMIT = 10;
export const QUARTER_LIMIT = 12;

const DAY = 86_400_000;
export const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY;
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
/** A year ending in the first days of January belongs to the year before. */
export const fiscalYear = (end: string) => Number(end.slice(0, 4)) - (end.slice(5) <= "01-10" ? 1 : 0);

function derived(value: number, concept: string, parts: FundamentalValue[], origin: FundamentalsOrigin): FundamentalValue {
  return { value, concept, origin: parts.some((p) => p.origin === "yahoo") ? "yahoo" : origin, accession: parts[0]?.accession ?? null };
}

/** Free cash flow and total debt, only when every part is there. A filed total is kept. */
export function finishPeriod(period: FundamentalPeriod, origin: FundamentalsOrigin): FundamentalPeriod {
  const v = period.values;
  const ocf = v.operating_cash_flow, capex = v.capital_expenditures;
  if (ocf && capex) v.free_cash_flow = derived(ocf.value - capex.value, "derived:operating_cash_flow - capital_expenditures", [ocf, capex], origin);
  else delete v.free_cash_flow;
  const current = v.current_debt, long = v.long_term_debt;
  if (!v.total_debt && current && long) v.total_debt = derived(current.value + long.value, "derived:current_debt + long_term_debt", [current, long], origin);
  return period;
}

export function periodsFrom(values: Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>, ends: Iterable<string>, limit: number, origin: FundamentalsOrigin): FundamentalPeriod[] {
  return [...new Set(ends)].sort().reverse().slice(0, limit)
    .map((end) => finishPeriod({ period_end: end, fiscal_year: fiscalYear(end), values: values.get(end) ?? {} }, origin));
}

/** A period exists when the source reports a top or bottom line for it. */
export const ANCHORS: CanonicalCode[] = ["revenue", "net_income", "operating_income", "net_interest_income"];
