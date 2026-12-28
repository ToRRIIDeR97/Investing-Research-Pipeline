import { pipelineSql } from "@/db/pipeline-sql";
import { ApiError } from "@/lib/api/errors";
import { FinancialsUnavailable, loadFinancials, loadKpis, loadSegments } from "@/lib/financials/load";
import { unreadMarketLimits } from "@/lib/financials/kpi-limits";
import type { SegmentsData } from "@/lib/financials/types";
import { loadFundamentals } from "@/lib/fundamentals/load";
import { fetchCapped } from "@/lib/net";
import { TICKER_PATTERN } from "@/lib/quant/ticker";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS: Record<FinancialsUnavailable["code"], [number, string]> = {
  not_filer: [404, "NOT_SEC_FILER"], no_statements: [404, "NO_STATEMENTS"], upstream: [503, "UPSTREAM_UNAVAILABLE"],
};

export async function listedCompany(id: string): Promise<{ ticker: string; name: string }> {
  if (!UUID.test(id)) throw new ApiError("Asset id must be a UUID.", 400, "INVALID_ID");
  const [row] = await pipelineSql()`
    SELECT a.canonical_name, a.slug, a.asset_kind,
      (SELECT l.symbol FROM listings l JOIN instruments i ON i.id = l.instrument_id WHERE i.asset_id = a.id ORDER BY l.is_primary DESC, l.symbol LIMIT 1) AS listed,
      (SELECT b.provider_symbol FROM market_price_bars b JOIN instruments i ON i.id = b.instrument_id WHERE i.asset_id = a.id ORDER BY b.trading_date DESC LIMIT 1) AS priced
    FROM assets a WHERE a.id = ${id}`;
  if (!row) throw new ApiError("Company not found.", 404, "NOT_FOUND");
  const name = String(row.canonical_name);
  if (/crypto|token|coin/i.test(String(row.asset_kind))) throw new ApiError(`${name} isn't a company, so it has no financial statements.`, 404, "NOT_SEC_FILER");
  const ticker = String(row.listed ?? row.priced ?? row.slug).trim().toUpperCase().replace(/_TEST.*$/, "");
  if (!TICKER_PATTERN.test(ticker)) throw new ApiError(`No ticker symbol is known for ${name}.`, 404, "NOT_SEC_FILER");
  return { ticker, name };
}

async function answered<T>(load: Promise<T>): Promise<T> {
  try { return await load; }
  catch (error) {
    if (error instanceof FinancialsUnavailable) { const [status, code] = STATUS[error.code]; throw new ApiError(error.message, status, code); }
    throw error;
  }
}

export async function assetFinancials(id: string) {
  const { ticker, name } = await listedCompany(id);
  return answered(loadFinancials(ticker, name, fetchCapped, (symbol) => loadFundamentals(symbol, { sql: pipelineSql() })));
}

async function secOnly(id: string, load: (ticker: string, name: string) => Promise<SegmentsData>, note: string, limits?: (ticker: string) => string[]): Promise<SegmentsData> {
  const { ticker, name } = await listedCompany(id);
  try { return await answered(load(ticker, name)); }
  catch (error) {
    if (!(error instanceof ApiError) || error.code !== "NOT_SEC_FILER") throw error;
    return { rows: [], a: {}, q: {}, note, ...(limits ? { limits: limits(ticker) } : {}) };
  }
}

export const assetSegments = (id: string) => secOnly(id, loadSegments, "Business segments are only read from SEC filings, and this company doesn’t file there.");
export const assetKpis = (id: string) => secOnly(id, (ticker, name) => loadKpis(ticker, name, fetchCapped, (symbol) => loadFundamentals(symbol, { sql: pipelineSql() })), "No KPIs could be read for this company.", unreadMarketLimits);
