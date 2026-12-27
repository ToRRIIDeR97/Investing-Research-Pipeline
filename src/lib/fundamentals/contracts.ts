// Shared contract for company statements. Filing parsers come first and Yahoo Finance only fills what they can't.
// The codes are the XBRL warehouse's canonical metrics, so one name works for every source.

export const CANONICAL_CODES = [
  "revenue", "cost_of_revenue", "gross_profit", "research_and_development", "selling_general_administrative", "operating_income",
  "interest_expense", "income_tax_expense", "net_income", "basic_eps", "diluted_eps", "diluted_shares",
  "operating_cash_flow", "capital_expenditures", "free_cash_flow", "depreciation_amortization", "share_based_compensation",
  "share_repurchases", "dividends_paid",
  "cash_and_equivalents", "short_term_investments", "accounts_receivable", "inventory", "total_current_assets", "ppe_net", "goodwill",
  "intangible_assets", "total_assets", "accounts_payable", "deferred_revenue", "total_current_liabilities", "current_debt",
  "long_term_debt", "total_debt", "total_liabilities", "retained_earnings", "stockholders_equity", "shares_outstanding",
  "net_interest_income", "provision_for_credit_losses",
] as const;
export type CanonicalCode = (typeof CANONICAL_CODES)[number];

export const FILING_SOURCES = ["sec", "esef", "edinet", "dart", "nse", "mca", "acra", "cvm", "twse", "cninfo", "hkex", "idx", "bmv", "report"] as const;
export type FilingSource = (typeof FILING_SOURCES)[number];

/**
 * Where a number came from. Everything except "yahoo" is read from a filing: "exchange_filing" is structured data the app reads
 * from a regulator or exchange (or a filing dropped into the inbox); "report_pdf" is a table read from an annual report PDF.
 */
export type FundamentalsOrigin = "xbrl_warehouse" | "sec_companyfacts" | "exchange_filing" | "report_pdf" | "yahoo";

export type IdentityMatch = "sec_directory" | "exchange_code" | "isin" | "lei" | "legal_name" | "manual" | "none";

/** One row of the map between a Yahoo symbol and the filing parser that covers the company. */
export type SecurityIdentity = {
  yahoo_symbol: string;
  name: string | null;
  exchange_suffix: string | null;
  mic: string | null;
  country: string | null;
  /** The exchange's own code, e.g. 7203 for 7203.T. */
  local_code: string | null;
  filing_source: FilingSource | null;
  /** CIK, LEI, EDINET code, DART corp code or ISIN, as `entity_scheme` says. */
  entity_scheme: "cik" | "lei" | "edinet_code" | "dart_corp_code" | "isin" | "cvm_code" | "local_code" | null;
  entity_id: string | null;
  /** The company's key in the XBRL warehouse: the CIK for SEC filers, a synthetic key for the rest. */
  warehouse_key: string | null;
  match: IdentityMatch;
  /** "ambiguous" is never used for statements until a person picks a candidate. */
  status: "mapped" | "ambiguous" | "unmapped";
  candidates: { warehouse_key: string | null; entity_id: string; name: string; filing_source: FilingSource }[];
  reason: string | null;
  checked_at: string;
};

/** Expenses, capex, dividends and buybacks are positive amounts. Losses and outflows of cash from operations are negative. */
export type FundamentalValue = {
  value: number;
  origin: FundamentalsOrigin;
  /** The filed tag or Yahoo series, e.g. "ifrs-full:Revenue" or "yahoo:TotalRevenue"; "derived:" when we computed it. */
  concept: string;
  accession: string | null;
};

export type FundamentalPeriod = {
  period_end: string;
  fiscal_year: number | null;
  values: Partial<Record<CanonicalCode, FundamentalValue>>;
};

export type SourceAttempt = {
  origin: FundamentalsOrigin;
  filing_source: FilingSource | null;
  status: "used" | "filled_gaps" | "failed" | "not_available" | "skipped";
  /** One plain sentence a reader can understand. Never a raw error. */
  reason: string | null;
};

export type Fundamentals = {
  symbol: string;
  name: string;
  sector: string | null;
  industry: string | null;
  identity: SecurityIdentity;
  /** Reporting currency (ISO 4217), which can differ from the listing's. */
  currency: string;
  /** Newest first. */
  annual: FundamentalPeriod[];
  /** Newest first; empty when the source has none. */
  quarterly: FundamentalPeriod[];
  primary_origin: FundamentalsOrigin;
  attempts: SourceAttempt[];
  retrieved_at: string;
};

export class FundamentalsError extends Error {
  constructor(readonly code: "invalid_symbol" | "not_equity" | "no_statements" | "upstream_unavailable", message: string, readonly attempts: SourceAttempt[] = []) { super(message); }
}

export const value = (period: FundamentalPeriod | undefined, code: CanonicalCode): number | null => period?.values[code]?.value ?? null;

const SOURCE_NAMES: Record<FilingSource, string> = {
  sec: "SEC filings", esef: "ESEF filings", edinet: "EDINET filings", dart: "DART filings", nse: "NSE filings", mca: "MCA filings", acra: "ACRA filings",
  cvm: "CVM filings", twse: "TWSE filings", cninfo: "CNINFO filings", hkex: "HKEX annual reports", idx: "IDX filings", bmv: "Mexican filings (BIVA)", report: "the annual report you added",
};
export function originLabel(origin: FundamentalsOrigin, source: FilingSource | null = null): string {
  return origin === "yahoo" ? "Yahoo Finance" : SOURCE_NAMES[source ?? "sec"];
}
