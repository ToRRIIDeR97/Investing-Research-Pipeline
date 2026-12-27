// The spine's periods in the shape PragValue reads.
import { FIELDS, type AnnualFundamentals, type AnnualRow, type Field } from "@/lib/quant/fundamentals";
import { originLabel, value, type CanonicalCode, type FundamentalPeriod, type Fundamentals } from "./contracts";

const FROM: Record<Exclude<Field, "tangible_book">, CanonicalCode> = {
  revenue: "revenue", gross_profit: "gross_profit", ebit: "operating_income", net_income: "net_income", da: "depreciation_amortization",
  rnd: "research_and_development", interest_expense: "interest_expense", ocf: "operating_cash_flow", capex: "capital_expenditures",
  dividends: "dividends_paid", cash: "cash_and_equivalents", debt: "total_debt", equity: "stockholders_equity", goodwill: "goodwill",
  intangibles: "intangible_assets", diluted_shares: "diluted_shares",
};

function yearRow(period: FundamentalPeriod): AnnualRow {
  const values = {} as Record<Field, number | null>, concepts = {} as Record<Field, string | null>;
  for (const field of FIELDS) {
    values[field] = null; concepts[field] = null;
    if (field === "tangible_book") continue;
    values[field] = value(period, FROM[field]);
    concepts[field] = period.values[FROM[field]]?.concept ?? null;
  }
  // PragValue's cash includes short-term investments.
  const invested = value(period, "short_term_investments");
  if (values.cash !== null && invested !== null) {
    values.cash += invested;
    concepts.cash = `${concepts.cash} + ${period.values.short_term_investments!.concept}`;
  }
  if (values.equity !== null) {
    values.tangible_book = values.equity - (values.goodwill ?? 0) - (values.intangibles ?? 0);
    concepts.tangible_book = "equity − goodwill − intangibles";
  }
  return { period_end: period.period_end, fiscal_year: period.fiscal_year, values, concepts };
}

export function toAnnualFundamentals(f: Fundamentals, years = 5): AnnualFundamentals | null {
  const rows = f.annual.filter((p) => value(p, "revenue") !== null || value(p, "operating_income") !== null).slice(0, years).map(yearRow);
  if (!rows.length) return null;
  const missing: AnnualFundamentals["missing"] = {};
  const source = originLabel(f.primary_origin, f.identity.filing_source);
  for (const field of FIELDS) if (rows.every((r) => r.values[field] === null)) missing[field] = `${source} report no annual ${field.replace(/_/g, " ")}`;
  const counted = [...f.quarterly.slice(0, 1), ...f.annual.slice(0, 1)].sort((a, b) => b.period_end.localeCompare(a.period_end)).find((p) => p.values.shares_outstanding);
  const shares = counted
    ? { value: value(counted, "shares_outstanding")!, as_of: counted.period_end, concept: counted.values.shares_outstanding!.concept }
    : rows[0].values.diluted_shares ? { value: rows[0].values.diluted_shares, as_of: rows[0].period_end, concept: rows[0].concepts.diluted_shares ?? "diluted shares" } : null;
  const quarters = f.quarterly.filter((q) => value(q, "revenue") !== null && value(q, "operating_income") !== null).slice(0, 4)
    .map((q) => ({ period_end: q.period_end, revenue: value(q, "revenue")!, ebit: value(q, "operating_income")! }));
  return { currency: f.currency, taxonomy: "ifrs-full", years: rows, missing, shares_outstanding: shares, quarters };
}

/** Sentences a reader sees about where the statements came from. */
export function originNotes(f: Fundamentals): string[] {
  const notes = [f.primary_origin === "yahoo"
    ? "Annual statements are from Yahoo Finance."
    : `Annual statements are from ${originLabel(f.primary_origin, f.identity.filing_source)}.`];
  const why = f.primary_origin === "yahoo" ? f.attempts.find((a) => a.origin !== "yahoo" && a.reason)?.reason : null;
  if (why) notes.push(why);
  if (f.primary_origin !== "yahoo" && f.attempts.some((a) => a.status === "filled_gaps")) notes.push("Yahoo Finance fills the lines the filing doesn’t tag.");
  return notes;
}
