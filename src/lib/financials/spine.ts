// The Financials tab for companies the SEC has no statements for: the spine's periods, laid out by the same builder.
import { originLabel, type CanonicalCode, type FundamentalPeriod, type Fundamentals } from "@/lib/fundamentals/contracts";
import { buildFinancials, reportingCalendar, type MonthClose, type Split } from "./dataset";
import type { FinancialsData } from "./types";

/** The tag each canonical line takes in the statement template. */
const TAGS: Partial<Record<CanonicalCode, string>> = {
  revenue: "Revenues", cost_of_revenue: "CostOfRevenue", gross_profit: "GrossProfit", research_and_development: "ResearchAndDevelopmentExpense",
  selling_general_administrative: "SellingGeneralAndAdministrativeExpense", operating_income: "OperatingIncomeLoss", interest_expense: "InterestExpense",
  income_tax_expense: "IncomeTaxExpenseBenefit", net_income: "NetIncomeLoss", basic_eps: "EarningsPerShareBasic", diluted_eps: "EarningsPerShareDiluted",
  diluted_shares: "WeightedAverageNumberOfDilutedSharesOutstanding", operating_cash_flow: "NetCashProvidedByUsedInOperatingActivities",
  capital_expenditures: "PaymentsToAcquirePropertyPlantAndEquipment", depreciation_amortization: "DepreciationDepletionAndAmortization",
  share_based_compensation: "ShareBasedCompensation", share_repurchases: "PaymentsForRepurchaseOfCommonStock", dividends_paid: "PaymentsOfDividends",
  cash_and_equivalents: "CashAndCashEquivalentsAtCarryingValue", short_term_investments: "ShortTermInvestments", accounts_receivable: "AccountsReceivableNetCurrent",
  inventory: "InventoryNet", total_current_assets: "AssetsCurrent", ppe_net: "PropertyPlantAndEquipmentNet", goodwill: "Goodwill",
  intangible_assets: "IntangibleAssetsNetExcludingGoodwill", total_assets: "Assets", accounts_payable: "AccountsPayableCurrent",
  deferred_revenue: "ContractWithCustomerLiabilityCurrent", total_current_liabilities: "LiabilitiesCurrent", current_debt: "LongTermDebtCurrent",
  long_term_debt: "LongTermDebtNoncurrent", total_liabilities: "Liabilities", retained_earnings: "RetainedEarningsAccumulatedDeficit",
  stockholders_equity: "StockholdersEquity", shares_outstanding: "CommonStockSharesOutstanding",
};
const INSTANT = new Set<CanonicalCode>(["cash_and_equivalents", "short_term_investments", "accounts_receivable", "inventory", "total_current_assets",
  "ppe_net", "goodwill", "intangible_assets", "total_assets", "accounts_payable", "deferred_revenue", "total_current_liabilities", "current_debt",
  "long_term_debt", "total_liabilities", "retained_earnings", "stockholders_equity", "shares_outstanding"]);

const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function factsFrom(f: Fundamentals) {
  const gaap: Record<string, { units: Record<string, object[]> }> = {};
  // Filed "today": these figures are already on the current share basis, so no split adjustment applies.
  const filed = f.retrieved_at.slice(0, 10);
  const add = (periods: FundamentalPeriod[], form: "10-K" | "10-Q", days: number) => {
    for (const period of periods) for (const [code, item] of Object.entries(period.values) as [CanonicalCode, NonNullable<FundamentalPeriod["values"][CanonicalCode]>][]) {
      const tag = TAGS[code];
      if (!tag) continue;
      const unit = code === "basic_eps" || code === "diluted_eps" ? `${f.currency}/shares` : code === "diluted_shares" || code === "shares_outstanding" ? "shares" : f.currency;
      const rows = ((gaap[tag] ??= { units: {} }).units[unit] ??= []);
      rows.push({ ...(INSTANT.has(code) ? {} : { start: shift(period.period_end, -days) }), end: period.period_end, val: item.value, form, filed, fy: period.fiscal_year, accn: item.accession ?? `${form}-${period.period_end}` });
    }
  };
  add(f.quarterly, "10-Q", 91);
  add(f.annual, "10-K", 364);
  return { "us-gaap": gaap };
}

/** The fiscal calendar of a company whose statements don't come from the SEC. */
export const calendarOf = (f: Fundamentals) => reportingCalendar(factsFrom(f));

export function statementSource(f: Pick<Fundamentals, "primary_origin" | "identity" | "attempts" | "annual">): NonNullable<FinancialsData["source"]> {
  return { origin: f.primary_origin, filingSource: f.identity.filing_source, asOf: f.annual[0]?.period_end ?? null, attempts: f.attempts };
}

export function financialsFromSpine(f: Fundamentals, market: { closes: MonthClose[]; splits: Split[]; price: FinancialsData["price"]; currency: string | null }): FinancialsData | null {
  const data = buildFinancials({ facts: factsFrom(f), ticker: f.symbol, name: f.name, closes: market.closes, splits: [], price: market.price, priceCurrency: market.currency, filingsUrl: null });
  if (!data) return null;
  data.source = statementSource(f);
  data.notes.push(`Statements are from ${originLabel(f.primary_origin, f.identity.filing_source)}, which gives fewer lines than a full SEC filing.`);
  return data;
}
