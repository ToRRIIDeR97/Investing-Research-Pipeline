import postgres from "postgres";
import { fetchCapped } from "@/lib/net";
import {
  PRIMARY_PRICE_PROVIDER, closeOnSplitBasis, loadBenchmarkPriceHistory, loadStoredPriceHistory,
  syncAssetPriceHistory, syncBenchmarkPriceHistory, timedFetch, type SplitEvent, type StoredBar,
} from "@/lib/market-data/price-history";
import { createYahooMarketDataProvider } from "@/lib/market-data/providers/yahoo";
import { parseFredCsv } from "@/lib/research/sources/demand";
import { resolveSecCik } from "@/lib/research/sources/sec-cik";
import { sqlLedger } from "@/lib/research/history/filing-ledger";
import { loadCompanyFacts, type CompanyFactsOrigin } from "@/lib/research/history/xbrl-warehouse";
import { searchListedCompanies } from "@/lib/market-data/company-search";
import { briefFacts, type BriefFacts } from "./brief-facts";
import { annualFundamentals, type AnnualFundamentals } from "./fundamentals";
import { sectorFromSic, type SectorInfo } from "./sic";
import { benchmarkFor, listingUnit, US_BENCHMARK, type Benchmark } from "./benchmarks";
import { loadFundamentals } from "@/lib/fundamentals/load";
import { FundamentalsError, type Fundamentals, type FundamentalsOrigin } from "@/lib/fundamentals/contracts";
import { originNotes, toAnnualFundamentals } from "@/lib/fundamentals/to-annual";

type Sql = ReturnType<typeof postgres>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const SEC_USER_AGENT = "ResearchOS/0.1 research-pipeline-test@example.com";

export type QuantBar = { day: string; close: number; volume: number | null };

export class QuantInputError extends Error {
  constructor(readonly code: "invalid_ticker" | "unknown_ticker" | "not_equity" | "no_prices" | "upstream_unavailable", message: string) { super(message); }
}

export type QuantInputs = {
  ticker: string;
  name: string;
  cik: string | null;
  sic: string | null;
  sic_description: string | null;
  sector: SectorInfo;
  instrument_type: string | null;
  fundamentals: AnnualFundamentals | null;
  fundamentals_reason: string | null;
  company_facts_origin: CompanyFactsOrigin | null;
  fundamentals_origin: FundamentalsOrigin | null;
  currency: string;
  benchmark_index: Benchmark;
  bars: QuantBar[];
  benchmark: { symbol: string; bars: QuantBar[] };
  sector_etf: { symbol: string; bars: QuantBar[] } | null;
  asset: { id: string; researched: boolean };
  as_of: string;
  notes: string[];
  transient: string[];
  brief_facts?: BriefFacts | null;
  splits?: SplitEvent[];
  treasury_yield?: number | null;
};

import { TICKER_PATTERN } from "./ticker";
export { TICKER_PATTERN };

export function quantBars(bars: StoredBar[], splits: SplitEvent[]): QuantBar[] {
  const toDay = bars[bars.length - 1]?.day;
  if (!toDay) return [];
  return bars.map((bar) => {
    const close = closeOnSplitBasis(bar.close, bar.day, bar.retrieved_day, toDay, splits);
    const factor = bar.close > 0 ? close / bar.close : 1;
    const volume = bar.volume === null || bar.volume === undefined ? null : factor > 0 ? Math.round(bar.volume / factor) : bar.volume;
    return { day: bar.day, close, volume };
  });
}

async function secJson(fetchImpl: FetchLike, url: string): Promise<any> {
  const response = await fetchImpl(url, { headers: { "User-Agent": SEC_USER_AGENT } });
  if (!response.ok) throw new Error(`SEC request failed: ${response.status} ${new URL(url).pathname}`);
  return response.json();
}

/** The company on file for a ticker, leaving out assets kept only for their prices. */
export async function researchedAsset(sql: Sql, ticker: string): Promise<{ id: string; name: string } | null> {
  const [row] = await sql`
    SELECT a.id, a.canonical_name FROM assets a
    JOIN instruments i ON i.asset_id = a.id
    WHERE a.status IS DISTINCT FROM 'reference'
      AND (EXISTS (SELECT 1 FROM listings l WHERE l.instrument_id = i.id AND upper(l.symbol) = ${ticker})
        OR EXISTS (SELECT 1 FROM market_price_bars b WHERE b.instrument_id = i.id AND b.provider_symbol = ${ticker}))
    ORDER BY a.created_at LIMIT 1`;
  return row ? { id: String(row.id), name: String(row.canonical_name) } : null;
}

async function quantAsset(sql: Sql, ticker: string, name: string): Promise<{ id: string; name: string; researched: boolean }> {
  const known = await researchedAsset(sql, ticker);
  if (known) return { ...known, researched: true };
  const slug = `quant-${ticker.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  await sql`
    INSERT INTO assets (canonical_name, slug, asset_kind, base_currency, status, description)
    VALUES (${name}, ${slug}, 'equity', 'USD', 'reference', ${`Quant page prices for ${ticker}; not a research subject.`})
    ON CONFLICT (slug) DO NOTHING`;
  const [row] = await sql`SELECT id, canonical_name FROM assets WHERE slug = ${slug}`;
  return { id: String(row.id), name: String(row.canonical_name), researched: false };
}

async function syncEtf(sql: Sql, symbol: string, fetchImpl: FetchLike | undefined, label = `${symbol} sector ETF`, kind: "fund" | "index" = "fund"): Promise<{ etf: { symbol: string; bars: QuantBar[] } | null; synced: boolean }> {
  const slug = `benchmark-${symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`;
  await sql`
    INSERT INTO assets (canonical_name, slug, asset_kind, base_currency, status, description)
    VALUES (${label}, ${slug}, ${kind}, ${kind === "fund" ? "USD" : null}, 'reference', ${`Benchmark (${symbol}) for the Quant page; not a research subject.`})
    ON CONFLICT (slug) DO NOTHING`;
  const [row] = await sql`SELECT id FROM assets WHERE slug = ${slug}`;
  const assetId = String(row.id);
  const sync = await syncAssetPriceHistory(sql, { assetId, assetName: label, symbol, cutoffAt: null }, { crossCheck: false, ...(fetchImpl ? { fetchImpl: fetchImpl as typeof fetch } : {}) });
  const stored = await loadStoredPriceHistory(sql, assetId, symbol, new Date());
  return { etf: stored.bars.length ? { symbol, bars: quantBars(stored.bars, stored.splits) } : null, synced: sync.status === "synced" };
}

export async function fetchSubmissions(cik: string, fetchImpl: FetchLike): Promise<any> {
  try { return await secJson(fetchImpl, `https://data.sec.gov/submissions/CIK${cik}.json`); }
  catch { throw new QuantInputError("upstream_unavailable", "SEC filings could not be fetched for this issuer. Try again shortly."); }
}

export function priceSyncOutcome(ticker: string, synced: boolean, storedBars: number): { notes: string[]; transient: string[] } {
  if (!synced && !storedBars) throw new QuantInputError("upstream_unavailable", `Prices for ${ticker} could not be fetched. Try again shortly.`);
  if (!storedBars) throw new QuantInputError("no_prices", `No daily prices are stored for ${ticker}.`);
  if (!synced) return { notes: ["The price provider could not be reached, so the stored prices were used; Refresh later for today's close."], transient: ["prices"] };
  return { notes: [], transient: [] };
}

export function benchmarkSyncOutcome(o: { spxSynced: boolean; etf: string | null; etfSynced: boolean; etfStored: boolean }): { notes: string[]; transient: string[] } {
  const notes: string[] = [], transient: string[] = [];
  if (!o.spxSynced) { notes.push("S&P 500 prices could not be refreshed; relative strength uses the stored series."); transient.push("benchmark"); }
  if (o.etf && !o.etfSynced) {
    notes.push(o.etfStored ? `Sector ETF ${o.etf} prices could not be refreshed; RS uses the stored series.` : `Sector ETF ${o.etf} prices could not be synced; RS uses the S&P 500 only.`);
    transient.push("sector_etf");
  }
  return { notes, transient };
}

export type QuantIo = {
  asset: (ticker: string, name: string) => Promise<{ id: string; name: string; researched: boolean }>;
  syncPrices: (asset: { id: string; name: string }, ticker: string) => Promise<{ status: string }>;
  storedPrices: (assetId: string, ticker: string) => Promise<{ bars: StoredBar[]; splits: SplitEvent[] }>;
  syncBenchmark: () => Promise<{ status: string }>;
  storedBenchmark: () => Promise<{ bars: StoredBar[]; splits: SplitEvent[] }>;
  sectorEtf: (symbol: string) => Promise<{ etf: { symbol: string; bars: QuantBar[] } | null; synced: boolean }>;
  marketIndex?: (index: Benchmark) => Promise<{ etf: { symbol: string; bars: QuantBar[] } | null; synced: boolean }>;
};

function sqlIo(sql: Sql, fetchImpl: FetchLike | undefined, now: Date): QuantIo {
  const f = { crossCheck: false, ...(fetchImpl ? { fetchImpl: fetchImpl as typeof fetch } : {}) };
  return {
    asset: (ticker, name) => quantAsset(sql, ticker, name),
    syncPrices: (asset, ticker) => syncAssetPriceHistory(sql, { assetId: asset.id, assetName: asset.name, symbol: ticker, cutoffAt: null }, { ...f, now }),
    storedPrices: (assetId, ticker) => loadStoredPriceHistory(sql, assetId, ticker, now),
    syncBenchmark: () => syncBenchmarkPriceHistory(sql, null, f),
    storedBenchmark: () => loadBenchmarkPriceHistory(sql, now),
    sectorEtf: (symbol) => syncEtf(sql, symbol, fetchImpl),
    marketIndex: (index) => syncEtf(sql, index.symbol, fetchImpl, index.name, "index"),
  };
}

export async function loadQuantInputs(sql: Sql, rawTicker: string, options: { fetchImpl?: FetchLike; now?: Date; io?: QuantIo; statements?: (ticker: string) => Promise<Fundamentals> } = {}): Promise<QuantInputs> {
  const ticker = rawTicker.trim().toUpperCase();
  if (!TICKER_PATTERN.test(ticker)) throw new QuantInputError("invalid_ticker", `"${rawTicker}" is not a ticker symbol.`);
  const fetchImpl = options.fetchImpl ?? fetchCapped;
  const now = options.now ?? new Date();
  const notes: string[] = [];

  const issuer = await resolveIssuer(ticker, { fetchImpl, yahooFetch: options.fetchImpl ?? timedFetch });
  const { instrumentType, cik } = issuer;
  notes.push(...issuer.notes);
  const transient = [...issuer.transient];

  let name = ticker, sic: string | null = null, sicDescription: string | null = null;
  let fundamentals = null as AnnualFundamentals | null, fundamentalsReason: string | null = null, origin: CompanyFactsOrigin | null = null;
  let fundamentalsOrigin: QuantInputs["fundamentals_origin"] = null;
  let filed: BriefFacts | null = null;
  let yahooSector: SectorInfo | null = null;
  const yahooFetch = (options.fetchImpl ?? timedFetch) as typeof fetch;
  // Statements come from the filings spine: parsers first, Yahoo Finance only when they can't supply them.
  const statements = options.statements ?? ((symbol: string) => loadFundamentals(symbol, { sql, fetchImpl: options.fetchImpl, now }));
  // `secProblem` is set when SEC facts already failed: then the spine is only worth its Yahoo fallback.
  const fromSpine = async (secProblem: string | null = null) => {
    try {
      const loaded = await statements(ticker);
      const annual = toAnnualFundamentals(loaded);
      if (!annual) { fundamentalsReason = secProblem ?? "No annual revenue or operating income was found."; return; }
      fundamentals = annual;
      fundamentalsReason = null;
      fundamentalsOrigin = loaded.primary_origin;
      if (secProblem) notes.push(secProblem);
      notes.push(...originNotes(loaded));
    } catch (error) {
      if (secProblem) { fundamentalsReason = secProblem; return; }
      const known = error instanceof FundamentalsError ? error : null;
      const last = known?.code === "no_statements" ? known.attempts.at(-1)?.reason : null;
      fundamentalsReason = last ?? known?.message ?? "The statements could not be read; try Refresh later.";
      if (!known || known.code === "upstream_unavailable") transient.push("fundamentals");
    }
  };
  if (cik) {
    const submissions = await fetchSubmissions(cik, fetchImpl);
    name = String(submissions.name || ticker);
    sic = submissions.sic ? String(submissions.sic) : null;
    sicDescription = submissions.sicDescription ? String(submissions.sicDescription) : null;
    try {
      const loaded = await loadCompanyFacts({ cik, submissions, cutoffDate: now.toISOString().slice(0, 10), userAgent: SEC_USER_AGENT, fetchImpl, ledger: options.fetchImpl ? null : sqlLedger(sql) });
      origin = loaded.origin;
      fundamentalsOrigin = loaded.origin.provider;
      fundamentals = annualFundamentals(loaded.companyFacts, { years: 5 });
      try { filed = briefFacts(loaded.companyFacts, { ticker, cik, submissions, now }); } catch { filed = null; }
      if (!fundamentals.years.length) { fundamentalsReason = "Companyfacts has no annual revenue or operating income."; fundamentals = null; }
    } catch {
      fundamentalsReason = "SEC companyfacts could not be fetched; try Refresh later.";
      transient.push("companyfacts");
    }
    if (!fundamentals) await fromSpine(fundamentalsReason);
  } else {
    const profile = await yahooProfile(ticker, yahooFetch).catch(() => { transient.push("profile"); return null; });
    if (profile) {
      name = profile.name;
      if (profile.sector) yahooSector = { sector: profile.sector, industry: profile.industry ?? "Unknown", etf: null };
    }
    await fromSpine();
  }

  const io = options.io ?? sqlIo(sql, options.fetchImpl, now);
  const asset = await io.asset(ticker, name);
  const index = cik ? US_BENCHMARK : benchmarkFor(ticker);
  const sector = yahooSector ?? sectorFromSic(sic);
  const priceHistory = async () => {
    const sync = await io.syncPrices(asset, ticker);
    return { synced: sync.status === "synced", stored: await io.storedPrices(asset.id, ticker) };
  };
  const indexHistory = async (): Promise<{ bars: QuantBar[]; synced: boolean }> => {
    if (index.symbol !== US_BENCHMARK.symbol) {
      return io.marketIndex!(index).then((r) => ({ bars: r.etf?.bars ?? [], synced: r.synced }), () => ({ bars: [], synced: false }));
    }
    const synced = (await io.syncBenchmark()).status === "synced", storedBench = await io.storedBenchmark();
    return { bars: quantBars(storedBench.bars, storedBench.splits), synced };
  };
  const etfHistory = async (): Promise<{ etf: QuantInputs["sector_etf"]; synced: boolean }> => sector.etf
    ? io.sectorEtf(sector.etf).catch(() => ({ etf: null, synced: false })) : { etf: null, synced: false };
  const [prices, bench, sectorFund, unit, treasury] = await Promise.all([priceHistory(), indexHistory(), etfHistory(), listingCurrency(ticker, yahooFetch).catch(() => null),
    filed ? (options.fetchImpl ? treasuryYield : currentTreasury)(yahooFetch, fetchImpl, now).catch(() => null) : null]);
  if (filed && treasury === null) transient.push("treasury");
  const { stored } = prices, benchBars = bench.bars, benchSynced = bench.synced, sectorEtf = sectorFund.etf, etfSynced = sectorFund.synced;
  const priced = priceSyncOutcome(ticker, prices.synced, stored.bars.length);
  notes.push(...priced.notes);
  transient.push(...priced.transient);
  const benched = benchmarkSyncOutcome({ spxSynced: benchSynced, etf: sector.etf, etfSynced, etfStored: !!sectorEtf });
  notes.push(...benched.notes.map((n) => n.replace("S&P 500", index.name)));
  transient.push(...benched.transient);
  const currency = unit?.currency ?? fundamentals?.currency ?? "USD";
  const priceFactor = unit?.factor ?? 1;
  if (priceFactor !== 1) notes.push(`Yahoo quotes ${ticker} in hundredths of ${currency}; prices are shown in ${currency}.`);
  if (fundamentals && fundamentals.currency !== currency) {
    fundamentalsReason = `Statements are in ${fundamentals.currency} but the listing trades in ${currency}, so per-share values would mix currencies.`;
    fundamentals = null;
  }

  return {
    ticker, name, cik, sic, sic_description: sicDescription, sector, instrument_type: instrumentType,
    fundamentals, fundamentals_reason: fundamentalsReason, company_facts_origin: origin, fundamentals_origin: fundamentals ? fundamentalsOrigin : null,
    currency, benchmark_index: index,
    bars: quantBars(stored.bars, stored.splits).map((b) => (priceFactor === 1 ? b : { ...b, close: b.close * priceFactor })),
    benchmark: { symbol: index.symbol, bars: benchBars },
    sector_etf: sectorEtf,
    asset: { id: asset.id, researched: asset.researched },
    as_of: stored.bars[stored.bars.length - 1].day,
    notes: [...notes, `Prices: ${PRIMARY_PRICE_PROVIDER} daily closes; volume where the provider gave it.`],
    transient,
    treasury_yield: treasury,
    brief_facts: filed,
    splits: stored.splits,
  };
}

async function yahooProfile(ticker: string, fetchImpl: typeof fetch): Promise<{ name: string; sector: string | null; industry: string | null } | null> {
  const hits = await searchListedCompanies(ticker, fetchImpl, { international: true, withQuotes: false });
  const hit = hits.find((h) => h.symbol === ticker);
  return hit ? { name: hit.name, sector: hit.sector, industry: hit.industry } : null;
}

const FRED_TREASURY_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10", TREASURY_KEEP_MS = 3_600_000;
let keptTreasury: { at: number; value: number } | null = null;

export async function treasuryYield(yahooFetch: typeof fetch, fetchImpl: FetchLike, now: Date): Promise<number | null> {
  try {
    const { price } = await createYahooMarketDataProvider(yahooFetch).getQuote("^TNX");
    if (Number.isFinite(price) && price > 0) return price / 100;
  } catch {}
  const response = await fetchImpl(FRED_TREASURY_URL, { headers: { "User-Agent": SEC_USER_AGENT } });
  const latest = response.ok ? parseFredCsv(await response.text(), now.toISOString().slice(0, 10)).at(-1)?.value : undefined;
  return latest !== undefined && latest > 0 ? latest / 100 : null;
}

async function currentTreasury(yahooFetch: typeof fetch, fetchImpl: FetchLike, now: Date): Promise<number | null> {
  if (keptTreasury && Date.now() - keptTreasury.at < TREASURY_KEEP_MS) return keptTreasury.value;
  const value = await treasuryYield(yahooFetch, fetchImpl, now);
  if (value !== null) keptTreasury = { at: Date.now(), value };
  return value;
}

async function listingCurrency(ticker: string, fetchImpl: typeof fetch): Promise<{ currency: string; factor: number } | null> {
  const meta = await createYahooMarketDataProvider(fetchImpl).getInstrumentMetadata(ticker);
  return listingUnit(typeof meta.currency === "string" ? meta.currency : null);
}

const isCikNotFound = (error: unknown) => error instanceof Error && /CIK not found/i.test(error.message);

export async function resolveIssuer(ticker: string, deps: { fetchImpl: FetchLike; yahooFetch: FetchLike }):
  Promise<{ instrumentType: string | null; cik: string | null; notes: string[]; transient: string[] }> {
  const notes: string[] = [], transient: string[] = [];
  let instrumentType: string | null = null;
  try {
    const meta = await createYahooMarketDataProvider(deps.yahooFetch as typeof fetch).getInstrumentMetadata(ticker);
    instrumentType = meta.instrument_type ? String(meta.instrument_type).toUpperCase() : null;
  } catch {
    notes.push("The listing type could not be checked (Yahoo unavailable), so the equity check was skipped.");
    transient.push("listing_type");
  }
  if (instrumentType && instrumentType !== "EQUITY") {
    throw new QuantInputError("not_equity", `${ticker} is a ${instrumentType.toLowerCase()}, not an individual stock. PragValue values individual equities.`);
  }
  let cik: string | null = null;
  try {
    cik = await resolveSecCik(ticker, deps.fetchImpl);
  } catch (error) {
    if (!isCikNotFound(error)) throw new QuantInputError("upstream_unavailable", "SEC could not be reached to identify the issuer. Try again shortly.");
    if (!instrumentType) throw new QuantInputError("unknown_ticker", `No listing or SEC filer found for ${ticker}.`);
    notes.push(`${ticker} is not an SEC filer.`);
  }
  return { instrumentType, cik, notes, transient };
}
