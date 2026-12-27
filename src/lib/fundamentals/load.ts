// Company statements: filing parsers first, Yahoo Finance only for what they can't supply.
import type postgres from "postgres";
import { fetchCapped } from "@/lib/net";
import { sqlFileStore } from "@/lib/research/history/filing-files";
import { loadCompanyFacts } from "@/lib/research/history/xbrl-warehouse";
import { sectorFromSic } from "@/lib/quant/sic";
import { FundamentalsError, value, type CanonicalCode, type FilingSource, type FundamentalPeriod, type Fundamentals, type FundamentalsOrigin, type SecurityIdentity, type SourceAttempt } from "./contracts";
import { exchangeFor } from "./exchanges";
import { cleanSymbol, identityFetchers, resolveWithProfile, secLink, WAREHOUSE_SOURCES, type IdentityDeps } from "./identity";
import { nextReportDue, sqlFiledStore, withHistory, type FiledStore, type Filer } from "./filed-store";
import { limited } from "./limit";
import { daysApart, finishPeriod, type Statements } from "./periods";
import { ReaderError, type FilingReader } from "./readers";
import { READERS } from "./readers/registry";
import { findCrossListing } from "./readers/sec-cross-listing";
import { secStatements } from "./sec-extract";
import { sqlSnapshotStore, type SnapshotStore } from "./snapshots";
import { warehouseClient } from "./warehouse";
import { warehouseStatements } from "./warehouse-series";
import { yahooStatements } from "./yahoo";
import { yahooProfile } from "./yahoo-profile";

type Sql = ReturnType<typeof postgres>;
export type LoadDeps = IdentityDeps & { sql?: Sql; snapshots?: SnapshotStore; filed?: FiledStore; refresh?: boolean };

const SEC_AGENT = "ResearchOS/0.1 research-pipeline-test@example.com";
const DAY_MS = 24 * 3_600_000;
/** Sources that keep every document they read, so their figures aren't stored twice. */
const KEEP_DOCUMENTS: ReadonlySet<FilingSource> = new Set(["report", "hkex"]);
const REFRESH_FLOOR_MS = 5 * 60_000;
const STALE_DAYS = 548;

/** Lines our features read; a gap in the newest two years is worth asking Yahoo about. */
const NEEDED: CanonicalCode[] = [
  "revenue", "gross_profit", "operating_income", "net_income", "diluted_eps", "diluted_shares", "operating_cash_flow", "capital_expenditures",
  "depreciation_amortization", "share_based_compensation", "share_repurchases", "dividends_paid", "cash_and_equivalents", "accounts_receivable",
  "inventory", "total_current_assets", "total_current_liabilities", "total_assets", "total_debt", "stockholders_equity", "interest_expense",
  "income_tax_expense", "shares_outstanding",
];

/** Whether the stored statements can be shown without asking any source. */
export function stillCurrent(stored: Fundamentals, now: Date, refresh = false): boolean {
  const age = now.getTime() - Date.parse(stored.retrieved_at);
  if (refresh) return age < REFRESH_FLOOR_MS;
  if (age < DAY_MS) return true;
  // Yahoo's figures stand for a day, then the filings are tried again.
  const due = stored.primary_origin === "yahoo" ? null : nextReportDue(stored);
  return due !== null && now < due;
}

const inflight = new Map<string, Promise<Fundamentals>>();

export function loadFundamentals(rawSymbol: string, deps: LoadDeps = {}): Promise<Fundamentals> {
  let symbol: string;
  try { symbol = cleanSymbol(rawSymbol); } catch (error) { return Promise.reject(error); }
  if (deps.fetchImpl) return load(symbol, deps);
  // Several cards ask for the same company at once; do the work once.
  const key = `${symbol}|${deps.refresh ? 1 : 0}`;
  let running = inflight.get(key);
  if (!running) {
    running = load(symbol, deps).finally(() => inflight.delete(key));
    inflight.set(key, running);
  }
  return running;
}

export function parserSucceeds(statements: Statements, now: Date): { ok: true } | { ok: false; reason: string } {
  const full = statements.annual.find((p) => (value(p, "revenue") !== null || value(p, "net_interest_income") !== null) && value(p, "net_income") !== null);
  if (!full) return { ok: false, reason: "no full year with both revenue and net income" };
  if (daysApart(full.period_end, now.toISOString().slice(0, 10)) > STALE_DAYS) return { ok: false, reason: `no annual figures newer than ${full.period_end}` };
  return { ok: true };
}

const agrees = (a: number, b: number) => Math.abs(a - b) <= 0.02 * Math.max(Math.abs(a), Math.abs(b));

/** Adds Yahoo values only where the filing has none, for periods that are plainly the same. Returns how many were added. */
export function fillGaps(filed: Statements, yahoo: Statements, origin: FundamentalsOrigin): number {
  if (!filed.currency || filed.currency !== yahoo.currency) return 0;
  let added = 0;
  const fill = (periods: FundamentalPeriod[], others: FundamentalPeriod[]) => {
    for (const period of periods) {
      const match = others.find((o) => daysApart(o.period_end, period.period_end) <= 7);
      if (!match) continue;
      const top = (["revenue", "net_interest_income"] as const).filter((c) => value(period, c) !== null && value(match, c) !== null);
      const bottom = value(period, "net_income"), otherBottom = value(match, "net_income");
      if (!top.length || bottom === null || otherBottom === null || !agrees(bottom, otherBottom) || !agrees(value(period, top[0])!, value(match, top[0])!)) continue;
      for (const [code, item] of Object.entries(match.values) as [CanonicalCode, FundamentalPeriod["values"][CanonicalCode]][]) {
        if (!period.values[code] && item && code !== "free_cash_flow") { period.values[code] = { ...item }; added++; }
      }
      finishPeriod(period, origin);
    }
  };
  fill(filed.annual, yahoo.annual);
  fill(filed.quarterly, yahoo.quarterly);
  return added;
}

type Parsed = { statements: Statements; origin: FundamentalsOrigin; name: string | null; sic: string | null; sicDescription: string | null };

async function fromSec(identity: SecurityIdentity, deps: LoadDeps, now: Date): Promise<Parsed> {
  const fetchImpl = limited(deps.fetchImpl ?? fetchCapped);
  const cik = identity.entity_id!;
  const response = await fetchImpl(`https://data.sec.gov/submissions/CIK${cik}.json`, { headers: { "User-Agent": SEC_AGENT } });
  if (!response.ok) throw new Error(`SEC submissions returned ${response.status}`);
  const submissions = await response.json();
  const { companyFacts, origin } = await loadCompanyFacts({ cik, submissions, cutoffDate: now.toISOString().slice(0, 10), userAgent: SEC_AGENT, env: deps.env, fetchImpl, files: !deps.fetchImpl && deps.sql ? sqlFileStore(deps.sql) : null });
  return {
    statements: secStatements(companyFacts, origin.provider), origin: origin.provider,
    name: submissions.name ? String(submissions.name) : null, sic: submissions.sic ? String(submissions.sic) : null,
    sicDescription: submissions.sicDescription ? String(submissions.sicDescription) : null,
  };
}

async function fromWarehouse(identity: SecurityIdentity, deps: LoadDeps): Promise<Parsed> {
  const warehouse = warehouseClient(deps.env ?? process.env, identityFetchers(deps).warehouse);
  if (!warehouse) throw new Error("warehouse not set up");
  return { statements: await warehouseStatements(warehouse, identity.warehouse_key!), origin: "xbrl_warehouse", name: null, sic: null, sicDescription: null };
}

async function fromReader(reader: FilingReader, identity: SecurityIdentity, deps: LoadDeps, now: Date): Promise<Parsed> {
  const { currency, annual, quarterly } = await reader.read(identity, { fetchImpl: deps.fetchImpl, now, env: deps.env, sql: deps.sql });
  return { statements: { currency, annual, quarterly }, origin: reader.origin, name: null, sic: null, sicDescription: null };
}

/** Which kind of filing a source gives. Sources without a reader of their own are the warehouse's, or an exchange's. */
function originOf(source: FilingSource | null, readers: Partial<Record<FilingSource, FilingReader>>): FundamentalsOrigin {
  if (source === "sec") return "sec_companyfacts";
  const reader = source ? readers[source] : undefined;
  if (reader) return reader.origin;
  if (source === "report") return "report_pdf";
  return !source || WAREHOUSE_SOURCES.includes(source) ? "xbrl_warehouse" : "exchange_filing";
}

async function load(symbol: string, deps: LoadDeps): Promise<Fundamentals> {
  const now = deps.now ?? new Date();
  const snapshots = deps.snapshots ?? (deps.sql ? sqlSnapshotStore(deps.sql) : null);
  const stored = snapshots ? await snapshots.get(symbol).catch(() => null) : null;
  if (stored && stillCurrent(stored, now, deps.refresh)) return stored;
  const filedStore = deps.filed ?? (deps.sql ? sqlFiledStore(deps.sql) : null);

  const yahooFetch = identityFetchers(deps).yahoo;
  const [{ identity, upstreamFailed }, { profile }] = await Promise.all([resolveWithProfile(symbol, deps), yahooProfile(symbol, yahooFetch)]);
  if (profile.instrumentType && profile.instrumentType !== "EQUITY") {
    throw new FundamentalsError("not_equity", `${symbol} is a ${profile.instrumentType.toLowerCase()}, not a company's shares, so it has no statements.`);
  }

  const attempts: SourceAttempt[] = [];
  const readers = deps.readers ?? READERS;
  let parsed: Parsed | null = null, transient = upstreamFailed, used: SecurityIdentity = identity;

  /** One filing source: recorded as used, or as a failure with its reason. */
  const tryFiling = async (who: SecurityIdentity, source: FilingSource) => {
    const reader = readers[source];
    const origin = originOf(source, readers);
    const where = source === "sec" ? "SEC filings" : source === "report" ? "Your added report's figures" : `${source.toUpperCase()} filings`;
    const filer: Filer | null = filedStore && who.entity_id && !KEEP_DOCUMENTS.has(source) ? { symbol, source, entityId: who.entity_id } : null;
    const copy = filer ? await filedStore!.get(filer).catch(() => null) : null;
    /** The figures read before stand in when the source can't be read, ahead of Yahoo. */
    const showSaved = () => {
      if (!copy || !parserSucceeds(copy.statements, now).ok) return;
      parsed = { statements: withHistory({ currency: copy.statements.currency, annual: [], quarterly: [] }, copy.statements), origin: copy.origin, name: null, sic: null, sicDescription: null };
      used = who;
      attempts.push({ origin: copy.origin, filing_source: source, status: "used", reason: `Figures saved on ${copy.savedAt.slice(0, 10)} are shown.` });
    };
    try {
      const got = source === "sec" ? await fromSec(who, deps, now) : reader ? await fromReader(reader, who, deps, now) : await fromWarehouse(who, deps);
      const verdict = parserSucceeds(got.statements, now);
      if (!verdict.ok) { attempts.push({ origin: got.origin, filing_source: source, status: "failed", reason: `${where} have ${verdict.reason}.` }); showSaved(); return; }
      if (filer) {
        await filedStore!.save(filer, got.statements, got.origin).catch((error) => console.warn(`Could not store filings for ${symbol}: ${error instanceof Error ? error.message : String(error)}`));
        got.statements = withHistory(got.statements, copy?.statements ?? null);
      }
      parsed = got; used = who;
      attempts.push({ origin: got.origin, filing_source: source, status: "used", reason: null });
    } catch (error) {
      if (!(error instanceof ReaderError)) {
        transient = true;
        console.warn(`${where} for ${symbol} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      attempts.push({ origin, filing_source: source, status: "failed", reason: error instanceof ReaderError ? error.message : `${where} couldn't be read just now.` });
      showSaved();
    }
  };

  const source = identity.filing_source;
  if (identity.status === "mapped" && source) await tryFiling(identity, source);
  else {
    attempts.push({
      origin: originOf(source, readers), filing_source: source, status: "not_available",
      reason: identity.reason ?? `No filing parser covers ${exchangeFor(symbol).place} yet.`,
    });
  }
  // The exchange's own source failed: the company may still file with the SEC.
  if (!parsed && identity.status === "mapped" && source !== "sec") {
    const fetchers = identityFetchers(deps);
    try {
      const found = await findCrossListing(symbol, profile.name ?? identity.name, { tickers: fetchers.sec, submissions: fetchers.submissions });
      if (found) await tryFiling({ ...identity, ...secLink(found) }, "sec");
    } catch { transient = true; }
  }
  // Then a report the reader added themselves.
  const documents = readers.report;
  if (!parsed && documents && await documents.identify(symbol, { fetchImpl: deps.fetchImpl, now, env: deps.env, sql: deps.sql }).then((found) => !!found, () => false)) {
    await tryFiling({ ...identity, filing_source: "report", entity_scheme: "local_code", entity_id: symbol, status: "mapped" }, "report");
  }

  // Assigned inside tryFiling, which the compiler can't follow.
  const filed = parsed as Parsed | null;
  let statements = filed?.statements ?? null;
  if (filed) {
    const gaps = filed.statements.annual.slice(0, 2).some((p) => NEEDED.some((code) => value(p, code) === null));
    if (gaps) {
      try {
        const added = fillGaps(filed.statements, await yahooStatements(symbol, yahooFetch, now), filed.origin);
        attempts.push(added ? { origin: "yahoo", filing_source: null, status: "filled_gaps", reason: null }
          : { origin: "yahoo", filing_source: null, status: "skipped", reason: "Yahoo Finance had no matching figures for the lines the filing lacks." });
      } catch {
        transient = true;
        attempts.push({ origin: "yahoo", filing_source: null, status: "failed", reason: "Yahoo Finance couldn't be reached to fill missing lines." });
      }
    }
  } else {
    let yahoo: Statements;
    try { yahoo = await yahooStatements(symbol, yahooFetch, now); }
    catch {
      if (stored) return stored;
      attempts.push({ origin: "yahoo", filing_source: null, status: "failed", reason: "Yahoo Finance couldn't be reached." });
      throw new FundamentalsError("upstream_unavailable", `The statements for ${symbol} couldn't be read just now. Try again shortly.`, attempts);
    }
    if (!yahoo.annual.length) {
      attempts.push({ origin: "yahoo", filing_source: null, status: "not_available", reason: "Yahoo Finance has no annual statements for this listing." });
      throw new FundamentalsError(transient ? "upstream_unavailable" : "no_statements", `No annual statements were found for ${symbol}.`, attempts);
    }
    attempts.push({ origin: "yahoo", filing_source: null, status: "used", reason: null });
    statements = yahoo;
  }

  const sic = filed?.sic ? sectorFromSic(filed.sic) : null;
  const result: Fundamentals = {
    symbol, name: profile.name ?? filed?.name ?? identity.name ?? symbol,
    sector: profile.sector ?? (sic && sic.sector !== "Unknown" ? sic.sector : null),
    industry: profile.industry ?? filed?.sicDescription ?? null,
    identity: used, currency: statements!.currency, annual: statements!.annual, quarterly: statements!.quarterly,
    primary_origin: filed ? filed.origin : "yahoo", attempts, retrieved_at: now.toISOString(),
  };
  // A fallback caused by an outage must not stand for a day in place of the filings.
  if (transient && !filed && stored && stored.primary_origin !== "yahoo") return stored;
  if (snapshots && !transient) await snapshots.put(result).catch((error) => console.warn(`Could not store statements for ${symbol}: ${error instanceof Error ? error.message : String(error)}`));
  return result;
}
