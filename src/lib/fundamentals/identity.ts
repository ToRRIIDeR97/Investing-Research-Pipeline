// The one map between a Yahoo symbol and the filing parser that covers the company.
import type postgres from "postgres";
import { fetchCapped } from "@/lib/net";
import { timedFetch } from "@/lib/market-data/price-history";
import { resolveSecCik } from "@/lib/research/sources/sec-cik";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import type { FilingSource, IdentityMatch, SecurityIdentity } from "./contracts";
import { FundamentalsError } from "./contracts";
import { exchangeFor, localCode } from "./exchanges";
import { sqlIdentityStore, type IdentityStore } from "./identity-store";
import { limited } from "./limit";
import { normalizeName, searchTerms } from "./names";
import type { FilingReader } from "./readers";
import { NO_READER, READERS } from "./readers/registry";
import { findCrossListing, type CrossListing } from "./readers/sec-cross-listing";
import { warehouseClient, warehouseCompanies, warehouseEntityId, type Warehouse, type WarehouseCompany } from "./warehouse";
import { yahooProfile } from "./yahoo-profile";

type Sql = ReturnType<typeof postgres>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type IdentityDeps = {
  sql?: Sql; store?: IdentityStore; fetchImpl?: FetchLike; now?: Date; env?: NodeJS.ProcessEnv;
  /** Installed filing readers; tests replace them. */
  readers?: Partial<Record<FilingSource, FilingReader>>;
};
export type Candidate = SecurityIdentity["candidates"][number];

const DAY = 86_400_000;
const MAPPED_MS = 30 * DAY;
const OTHER_MS = DAY;
const SCHEMES: Record<FilingSource, SecurityIdentity["entity_scheme"]> = {
  sec: "cik", esef: "lei", edinet: "edinet_code", dart: "dart_corp_code", nse: "isin", mca: "local_code", acra: "local_code",
  cvm: "cvm_code", twse: "local_code", cninfo: "local_code", hkex: "local_code", idx: "local_code", bmv: "local_code", report: "local_code",
};
const SOURCE_LABEL: Record<FilingSource, string> = {
  sec: "SEC", esef: "ESEF", edinet: "EDINET", dart: "DART", nse: "NSE", mca: "MCA", acra: "ACRA",
  cvm: "CVM", twse: "TWSE", cninfo: "CNINFO", hkex: "HKEX", idx: "IDX", bmv: "BMV", report: "report",
};
/** Sources the XBRL warehouse holds; the rest have readers of their own. */
export const WAREHOUSE_SOURCES: FilingSource[] = ["esef", "edinet", "dart", "nse", "mca", "acra"];

export function cleanSymbol(raw: string): string {
  const symbol = raw.trim().toUpperCase();
  if (!TICKER_PATTERN.test(symbol)) throw new FundamentalsError("invalid_symbol", `"${raw.slice(0, 40)}" is not a ticker symbol.`);
  return symbol;
}

// The SEC's ticker list is one large file; keep it a day instead of fetching it for every symbol.
let secList: { at: number; body: string } | null = null;
const secCached: FetchLike = async (url, init) => {
  if (secList && Date.now() - secList.at < DAY) return new Response(secList.body, { headers: { "content-type": "application/json" } });
  const response = await limited((u, i) => fetchCapped(u, i, { timeoutMs: 15_000, maxBytes: 8_000_000 }))(url, init);
  if (!response.ok) return response;
  const body = await response.text();
  secList = { at: Date.now(), body };
  return new Response(body, { headers: { "content-type": "application/json" } });
};

export function identityFetchers(deps: { fetchImpl?: FetchLike }) {
  return {
    sec: deps.fetchImpl ? limited(deps.fetchImpl) : secCached,
    yahoo: limited(deps.fetchImpl ?? timedFetch) as typeof fetch,
    submissions: deps.fetchImpl ? limited(deps.fetchImpl) : limited((url: string, init?: RequestInit) => fetchCapped(url, init, { timeoutMs: 20_000, maxBytes: 16_000_000 })),
    warehouse: deps.fetchImpl ?? ((url: string, init?: RequestInit) => fetchCapped(url, init, { timeoutMs: 20_000, maxBytes: 8_000_000 })),
  };
}

function storeFor(deps: IdentityDeps): IdentityStore | null {
  return deps.store ?? (deps.sql ? sqlIdentityStore(deps.sql) : null);
}

export async function resolveIdentity(rawSymbol: string, deps: IdentityDeps = {}): Promise<SecurityIdentity> {
  return (await resolveWithProfile(rawSymbol, deps)).identity;
}

export async function resolveWithProfile(rawSymbol: string, deps: IdentityDeps = {}) {
  const symbol = cleanSymbol(rawSymbol);
  const now = deps.now ?? new Date();
  const store = storeFor(deps);
  const stored = store ? await store.get(symbol).catch(() => null) : null;
  if (stored) {
    const age = now.getTime() - Date.parse(stored.checked_at);
    if (stored.match === "manual" || age < (stored.status === "mapped" ? MAPPED_MS : OTHER_MS)) return { identity: stored, upstreamFailed: false };
  }

  const found = await lookUp(symbol, deps, now);
  // A mapping that worked before beats a lookup that failed just now.
  if (found.upstreamFailed && found.identity.status !== "mapped" && stored?.status === "mapped") return { identity: stored, upstreamFailed: true };
  if (store && !found.upstreamFailed && found.cacheable) {
    await store.put(found.identity).catch((error) => console.warn(`Could not store the identity of ${symbol}: ${error instanceof Error ? error.message : String(error)}`));
    for (const sibling of found.siblings) await store.putIfAbsent(sibling).catch(() => undefined);
  }
  return { identity: found.identity, upstreamFailed: found.upstreamFailed };
}

type Lookup = { identity: SecurityIdentity; upstreamFailed: boolean; cacheable: boolean; siblings: SecurityIdentity[] };

function blank(symbol: string, now: Date): SecurityIdentity {
  const exchange = exchangeFor(symbol);
  return {
    yahoo_symbol: symbol, name: null, exchange_suffix: exchange.suffix, mic: exchange.mic, country: exchange.country || null,
    local_code: localCode(symbol), filing_source: null, entity_scheme: null, entity_id: null, warehouse_key: null,
    match: "none", status: "unmapped", candidates: [], reason: null, checked_at: now.toISOString(),
  };
}

async function lookUp(symbol: string, deps: IdentityDeps, now: Date): Promise<Lookup> {
  const exchange = exchangeFor(symbol);
  const fetchers = identityFetchers(deps);
  const identity = blank(symbol, now);
  const done = (patch: Partial<SecurityIdentity>, extra: Partial<Lookup> = {}): Lookup =>
    ({ identity: { ...identity, ...patch }, upstreamFailed: false, cacheable: true, siblings: [], ...extra });

  let secFailed = false;
  try {
    const cik = await resolveSecCik(symbol, fetchers.sec);
    const { profile } = await yahooProfile(symbol, fetchers.yahoo);
    return done({
      name: profile.name, country: exchange.suffix ? identity.country : "US", filing_source: "sec", entity_scheme: "cik",
      entity_id: cik, warehouse_key: String(Number(cik)), match: "sec_directory", status: "mapped",
    });
  } catch (error) {
    // resolveSecCik strips "_TEST"-style tails; symbols here never carry one.
    if (!(error instanceof Error && /CIK not found/i.test(error.message))) secFailed = true;
  }

  const { profile, failed: profileFailed } = await yahooProfile(symbol, fetchers.yahoo);
  identity.name = profile.name;

  const [primary] = exchange.sources;
  if (primary && !WAREHOUSE_SOURCES.includes(primary) && primary !== "sec") {
    const reader = (deps.readers ?? READERS)[primary];
    let failed = false;
    if (reader) {
      try {
        const known = await reader.identify(symbol, { fetchImpl: deps.fetchImpl, now, env: deps.env, sql: deps.sql });
        if (known) return done({ name: identity.name ?? (known.name || null), filing_source: primary, entity_scheme: known.entity_scheme, entity_id: known.entity_id, match: "exchange_code", status: "mapped" });
      } catch (error) {
        console.warn(`${SOURCE_LABEL[primary]} could not identify ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
        failed = true;
      }
    }
    const why = failed ? `${SOURCE_LABEL[primary]} couldn't be reached to identify the company.`
      : reader ? `${SOURCE_LABEL[primary]} doesn't list ${symbol}.` : NO_READER[primary] ?? `No reader for ${SOURCE_LABEL[primary]} filings is installed yet.`;
    // A missing or unreachable reader is not remembered, so it is tried again.
    return crossOr({ filing_source: primary, reason: why }, { upstreamFailed: failed || secFailed, cacheable: !!reader && !failed });
  }
  if (!primary) return crossOr({ reason: `No filing parser covers ${exchange.place} yet.` }, { upstreamFailed: secFailed });
  // Declared here so every miss below can still find the company among SEC filers.
  async function crossOr(patch: Partial<SecurityIdentity>, extra: Partial<Lookup> = {}): Promise<Lookup> {
    try {
      const found = await findCrossListing(symbol, identity.name, { tickers: fetchers.sec, submissions: fetchers.submissions });
      if (found) return done(secLink(found), { cacheable: extra.cacheable ?? true });
    } catch (error) {
      console.warn(`The SEC cross-listing check for ${symbol} failed: ${error instanceof Error ? error.message : String(error)}`);
      return done(patch, { ...extra, upstreamFailed: true });
    }
    return done(patch, extra);
  }

  if (primary === "sec") {
    return secFailed
      ? done({ filing_source: "sec", reason: "The SEC couldn't be reached to identify the company." }, { upstreamFailed: true })
      : done({ filing_source: "sec", reason: `${symbol} isn't in the SEC's list of filers.` });
  }

  let warehouse: Warehouse | null = null;
  try { warehouse = warehouseClient(deps.env ?? process.env, fetchers.warehouse); }
  catch { return crossOr({ filing_source: primary, reason: "The filing warehouse address isn't valid, so its filings can't be read." }, { cacheable: false }); }
  if (!warehouse) return crossOr({ filing_source: primary, reason: `The filing warehouse isn't set up, so ${SOURCE_LABEL[primary]} filings can't be read.` }, { cacheable: false });

  try {
    const code = localCode(symbol);
    for (const source of exchange.sources) {
      const hits = await warehouseCompanies(warehouse, symbol, source);
      let exact = hits.filter((c) => c.tickers.includes(symbol));
      if (!exact.length) exact = (await warehouseCompanies(warehouse, code, source)).filter((c) => c.tickers.includes(code));
      if (exact.length === 1) return done(await mapped(warehouse, exact[0], source, "exchange_code", identity), { siblings: siblingsOf(exact[0], source, identity) });
      if (exact.length > 1) return done(await ambiguous(warehouse, exact, source, `Several ${SOURCE_LABEL[source]} filers use the code ${code}.`), { upstreamFailed: secFailed });
    }

    if (!identity.name) {
      return done({ filing_source: primary, reason: "The company's name couldn't be read, so it couldn't be matched to a filer." }, { upstreamFailed: profileFailed || secFailed });
    }
    const target = normalizeName(identity.name);
    let partial: { source: FilingSource; hits: WarehouseCompany[] } | null = null;
    for (const source of exchange.sources) {
      const seen = new Map<string, WarehouseCompany>();
      for (const term of searchTerms(identity.name)) {
        for (const hit of await warehouseCompanies(warehouse, term, source, 40)) seen.set(hit.key, hit);
      }
      const all = [...seen.values()];
      const exact = all.filter((c) => normalizeName(c.name) === target);
      if (exact.length === 1) return done(await mapped(warehouse, exact[0], source, "legal_name", identity), { upstreamFailed: secFailed, siblings: siblingsOf(exact[0], source, identity) });
      if (exact.length > 1) return done(await ambiguous(warehouse, exact, source, `Several ${SOURCE_LABEL[source]} filers are called ${identity.name}.`), { upstreamFailed: secFailed });
      const near = all.filter((c) => { const n = normalizeName(c.name); return n.startsWith(`${target} `) || target.startsWith(`${n} `); });
      if (near.length && !partial) partial = { source, hits: near };
    }
    if (partial) return done(await ambiguous(warehouse, partial.hits, partial.source, `Only a partial name match was found among ${SOURCE_LABEL[partial.source]} filers.`), { upstreamFailed: secFailed });
    return crossOr({ filing_source: primary, reason: `The filing warehouse has no ${exchange.sources.map((s) => SOURCE_LABEL[s]).join(" or ")} filings for ${identity.name}.` }, { upstreamFailed: secFailed });
  } catch {
    return crossOr({ filing_source: primary, reason: "The filing warehouse couldn't be reached." }, { upstreamFailed: true, cacheable: false });
  }
}

async function mapped(warehouse: Warehouse, company: WarehouseCompany, source: FilingSource, match: IdentityMatch, identity: SecurityIdentity): Promise<Partial<SecurityIdentity>> {
  const id = await warehouseEntityId(warehouse, company.key);
  return {
    name: identity.name ?? company.name, filing_source: source, entity_scheme: id ? SCHEMES[source] : "local_code",
    entity_id: id ?? company.key, warehouse_key: company.key, match, status: "mapped",
  };
}

async function ambiguous(warehouse: Warehouse, companies: WarehouseCompany[], source: FilingSource, reason: string): Promise<Partial<SecurityIdentity>> {
  const candidates: Candidate[] = [];
  for (const company of companies.slice(0, 5)) {
    candidates.push({ warehouse_key: company.key, entity_id: (await warehouseEntityId(warehouse, company.key)) ?? company.key, name: company.name, filing_source: source });
  }
  return { filing_source: source, status: "ambiguous", candidates, reason: `${reason} Pick the right one to read its filings.` };
}

/** The same filer's other Yahoo listings, so the map works from any of them. */
function siblingsOf(company: WarehouseCompany, source: FilingSource, identity: SecurityIdentity): SecurityIdentity[] {
  return company.tickers
    .filter((t) => t !== identity.yahoo_symbol && TICKER_PATTERN.test(t) && exchangeFor(t).suffix && exchangeFor(t).sources.includes(source))
    .slice(0, 5)
    .map((t) => ({
      ...blank(t, new Date(identity.checked_at)), name: company.name, filing_source: source, entity_scheme: "local_code" as const,
      entity_id: company.key, warehouse_key: company.key, match: "exchange_code" as const, status: "mapped" as const,
    }));
}

/** How an SEC cross-listing appears in the map. */
export function secLink(found: CrossListing): Partial<SecurityIdentity> {
  return { filing_source: "sec", entity_scheme: "cik", entity_id: found.cik, warehouse_key: String(Number(found.cik)), match: "legal_name", status: "mapped", reason: null };
}

/** A person picks one of the candidates the resolver offered. Anything else is refused. */
export async function chooseIdentity(rawSymbol: string, choice: { filing_source: FilingSource; entity_id: string }, deps: IdentityDeps): Promise<SecurityIdentity | null> {
  const identity = await resolveIdentity(rawSymbol, deps);
  const store = storeFor(deps);
  const picked = identity.candidates.find((c) => c.filing_source === choice.filing_source && c.entity_id === choice.entity_id);
  if (!picked || !store) return null;
  const next: SecurityIdentity = {
    ...identity, filing_source: picked.filing_source, entity_id: picked.entity_id, warehouse_key: picked.warehouse_key,
    entity_scheme: picked.entity_id === picked.warehouse_key ? "local_code" : SCHEMES[picked.filing_source],
    match: "manual", status: "mapped", reason: null, checked_at: (deps.now ?? new Date()).toISOString(),
  };
  await store.put(next);
  return next;
}

/** The reverse direction of the map: every known Yahoo symbol of a filer. */
export async function symbolsForEntity(source: FilingSource, entityId: string, deps: IdentityDeps): Promise<string[]> {
  const store = storeFor(deps);
  return store ? store.symbols(source, entityId) : [];
}
