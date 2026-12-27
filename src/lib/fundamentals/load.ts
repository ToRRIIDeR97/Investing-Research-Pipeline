// Company statements: filing parsers first, Yahoo Finance only for what they can't supply.
import type postgres from "postgres";
import { fetchCapped } from "@/lib/net";
import { loadCompanyFacts } from "@/lib/research/history/xbrl-warehouse";
import { sectorFromSic } from "@/lib/quant/sic";
import { FundamentalsError, value, type CanonicalCode, type FundamentalPeriod, type Fundamentals, type FundamentalsOrigin, type SecurityIdentity, type SourceAttempt } from "./contracts";
import { exchangeFor } from "./exchanges";
import { cleanSymbol, identityFetchers, resolveWithProfile, type IdentityDeps } from "./identity";
import { limited } from "./limit";
import { daysApart, finishPeriod, type Statements } from "./periods";
import { secStatements } from "./sec-extract";
import { sqlSnapshotStore, type SnapshotStore } from "./snapshots";
import { warehouseClient } from "./warehouse";
import { warehouseStatements } from "./warehouse-series";
import { yahooStatements } from "./yahoo";
import { yahooProfile } from "./yahoo-profile";

type Sql = ReturnType<typeof postgres>;
export type LoadDeps = IdentityDeps & { sql?: Sql; snapshots?: SnapshotStore; refresh?: boolean };

const SEC_AGENT = "ResearchOS/0.1 research-pipeline-test@example.com";
const FRESH_MS = 24 * 3_600_000;
const REFRESH_FLOOR_MS = 5 * 60_000;
const STALE_DAYS = 548;

/** Lines our features read; a gap in the newest two years is worth asking Yahoo about. */
const NEEDED: CanonicalCode[] = [
  "revenue", "gross_profit", "operating_income", "net_income", "diluted_eps", "diluted_shares", "operating_cash_flow", "capital_expenditures",
  "depreciation_amortization", "share_based_compensation", "share_repurchases", "dividends_paid", "cash_and_equivalents", "accounts_receivable",
  "inventory", "total_current_assets", "total_current_liabilities", "total_assets", "total_debt", "stockholders_equity", "interest_expense",
  "income_tax_expense", "shares_outstanding",
];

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
  const { companyFacts, origin } = await loadCompanyFacts({ cik, submissions, cutoffDate: now.toISOString().slice(0, 10), userAgent: SEC_AGENT, env: deps.env, fetchImpl });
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

async function load(symbol: string, deps: LoadDeps): Promise<Fundamentals> {
  const now = deps.now ?? new Date();
  const snapshots = deps.snapshots ?? (deps.sql ? sqlSnapshotStore(deps.sql) : null);
  const stored = snapshots ? await snapshots.get(symbol).catch(() => null) : null;
  if (stored && now.getTime() - Date.parse(stored.retrieved_at) < (deps.refresh ? REFRESH_FLOOR_MS : FRESH_MS)) return stored;

  const yahooFetch = identityFetchers(deps).yahoo;
  const [{ identity, upstreamFailed }, { profile }] = await Promise.all([resolveWithProfile(symbol, deps), yahooProfile(symbol, yahooFetch)]);
  if (profile.instrumentType && profile.instrumentType !== "EQUITY") {
    throw new FundamentalsError("not_equity", `${symbol} is a ${profile.instrumentType.toLowerCase()}, not a company's shares, so it has no statements.`);
  }

  const attempts: SourceAttempt[] = [];
  const source = identity.filing_source;
  let parsed: Parsed | null = null, transient = upstreamFailed;
  if (identity.status === "mapped" && source) {
    const where = source === "sec" ? "SEC filings" : `${source.toUpperCase()} filings`;
    try {
      const got = source === "sec" ? await fromSec(identity, deps, now) : await fromWarehouse(identity, deps);
      const verdict = parserSucceeds(got.statements, now);
      if (verdict.ok) { parsed = got; attempts.push({ origin: got.origin, filing_source: source, status: "used", reason: null }); }
      else attempts.push({ origin: got.origin, filing_source: source, status: "failed", reason: `${where} have ${verdict.reason}.` });
    } catch (error) {
      transient = true;
      console.warn(`${where} for ${symbol} failed: ${error instanceof Error ? error.message : String(error)}`);
      attempts.push({ origin: source === "sec" ? "sec_companyfacts" : "xbrl_warehouse", filing_source: source, status: "failed", reason: `${where} couldn't be read just now.` });
    }
  } else {
    attempts.push({
      origin: source === "sec" ? "sec_companyfacts" : "xbrl_warehouse", filing_source: source, status: "not_available",
      reason: identity.reason ?? `No filing parser covers ${exchangeFor(symbol).place} yet.`,
    });
  }

  let statements = parsed?.statements ?? null;
  if (parsed) {
    const gaps = parsed.statements.annual.slice(0, 2).some((p) => NEEDED.some((code) => value(p, code) === null));
    if (gaps) {
      try {
        const added = fillGaps(parsed.statements, await yahooStatements(symbol, yahooFetch, now), parsed.origin);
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

  const sic = parsed?.sic ? sectorFromSic(parsed.sic) : null;
  const result: Fundamentals = {
    symbol, name: profile.name ?? parsed?.name ?? identity.name ?? symbol,
    sector: profile.sector ?? (sic && sic.sector !== "Unknown" ? sic.sector : null),
    industry: profile.industry ?? parsed?.sicDescription ?? null,
    identity, currency: statements!.currency, annual: statements!.annual, quarterly: statements!.quarterly,
    primary_origin: parsed ? parsed.origin : "yahoo", attempts, retrieved_at: now.toISOString(),
  };
  // A fallback caused by an outage must not stand for a day in place of the filings.
  if (snapshots && !transient) await snapshots.put(result).catch((error) => console.warn(`Could not store statements for ${symbol}: ${error instanceof Error ? error.message : String(error)}`));
  return result;
}
