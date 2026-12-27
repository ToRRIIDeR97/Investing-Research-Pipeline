import type postgres from "postgres";
import { exchangeFor } from "@/lib/fundamentals/exchanges";
import { warehouseCompanies, type Warehouse } from "@/lib/fundamentals/warehouse";
import { fetchCapped } from "@/lib/net";
import { TICKER_PATTERN } from "./ticker";

type Sql = ReturnType<typeof postgres>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type DirectoryEntry = { ticker: string; name: string; exchange?: string | null };

export type FinderSnapshot = {
  ticker: string;
  name: string;
  price: number | null;
  currency: string | null;
  as_of: string | null;
  pq_grade: string | null;
  trend_label: string | null;
  stage: number | null;
  sparkline: number[];
};

export type FinderResult = DirectoryEntry & { snapshot: FinderSnapshot | null };

const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const SEC_USER_AGENT = "ResearchOS/0.1 research-pipeline@example.com";
const DIRECTORY_TTL_MS = 24 * 60 * 60 * 1000;
const NAME_MAX = 120;

export function parseSecDirectory(raw: unknown): DirectoryEntry[] {
  if (!raw || typeof raw !== "object") return [];
  const seen = new Set<string>();
  const out: DirectoryEntry[] = [];
  for (const value of Object.values(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const { ticker, title } = value as { ticker?: unknown; title?: unknown };
    if (typeof ticker !== "string" || typeof title !== "string") continue;
    const t = ticker.trim().toUpperCase();
    if (!TICKER_PATTERN.test(t) || seen.has(t)) continue;
    seen.add(t);
    out.push({ ticker: t, name: title.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) });
  }
  return out;
}

export function searchDirectory(entries: readonly DirectoryEntry[], query: string, limit = 8): DirectoryEntry[] {
  const q = query.trim().toUpperCase().replace(/\s+/g, " ");
  if (!q) return [];
  const scored: { entry: DirectoryEntry; rank: number; index: number }[] = [];
  entries.forEach((entry, index) => {
    const name = entry.name.toUpperCase();
    const rank = entry.ticker === q ? 0
      : entry.ticker.startsWith(q) ? 1
      : name.startsWith(q) || name.includes(` ${q}`) ? 2
      : q.length >= 3 && name.includes(q) ? 3
      : -1;
    if (rank >= 0) scored.push({ entry, rank, index });
  });
  scored.sort((a, b) => a.rank - b.rank || (a.rank === 1 ? a.entry.ticker.length - b.entry.ticker.length : 0) || a.index - b.index);
  return scored.slice(0, Math.max(1, Math.min(limit, 20))).map((s) => s.entry);
}

export function mergeFinderMatches(query: string, sec: readonly DirectoryEntry[], yahoo: readonly { symbol: string; name: string; exchange: string | null }[], limit = 10): DirectoryEntry[] {
  const q = query.trim().toUpperCase();
  const seen = new Set(sec.map((e) => e.ticker));
  const exact: DirectoryEntry[] = [], rest: DirectoryEntry[] = [];
  for (const y of yahoo) {
    if (seen.has(y.symbol) || !/\.[A-Z]{1,3}$/.test(y.symbol) || !TICKER_PATTERN.test(y.symbol)) continue;
    seen.add(y.symbol);
    const entry = { ticker: y.symbol, name: y.name.slice(0, NAME_MAX), exchange: y.exchange };
    (y.symbol === q || y.symbol.replace(/\.[A-Z]{1,3}$/, "") === q ? exact : rest).push(entry);
  }
  return [...exact, ...sec, ...rest].slice(0, limit);
}

/** Filers in the warehouse under their Yahoo symbol, so a company another country's parser covers is findable. */
export async function warehouseDirectory(query: string, warehouse: Warehouse | null): Promise<{ symbol: string; name: string; exchange: string | null }[]> {
  if (!warehouse) return [];
  const companies = await warehouseCompanies(warehouse, query, undefined, 10);
  return companies.flatMap((c) => c.tickers.flatMap((symbol) => {
    const exchange = exchangeFor(symbol);
    return exchange.suffix ? [{ symbol, name: c.name, exchange: exchange.place }] : [];
  }));
}

let cache: { at: number; entries: DirectoryEntry[] } | null = null;
let inflight: Promise<DirectoryEntry[]> | null = null;

const fetchSec: FetchLike = (url, init) => fetchCapped(url, init, { timeoutMs: 15_000, maxBytes: 8_000_000 });

export async function secDirectory(fetchImpl: FetchLike = fetchSec, now = Date.now()): Promise<DirectoryEntry[]> {
  if (cache && now - cache.at < DIRECTORY_TTL_MS) return cache.entries;
  inflight ??= (async () => {
    try {
      const response = await fetchImpl(SEC_TICKERS_URL, { headers: { "User-Agent": SEC_USER_AGENT } });
      if (!response.ok) throw new Error(`SEC ticker map failed: ${response.status}`);
      const entries = parseSecDirectory(await response.json());
      if (!entries.length) throw new Error("SEC ticker map was empty");
      cache = { at: now, entries };
      return entries;
    } catch (error) {
      if (cache) return cache.entries;
      throw error;
    } finally { inflight = null; }
  })();
  return inflight;
}

export function resetSecDirectoryCache() { cache = null; inflight = null; }

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export function finderSnapshot(json: unknown): FinderSnapshot | null {
  if (!json || typeof json !== "object") return null;
  const s = json as Record<string, any>;
  const ticker = str(s.ticker);
  if (!ticker) return null;
  const closes = Array.isArray(s.trend?.charts?.sparkline) ? s.trend.charts.sparkline.map((p: any) => num(p?.close)).filter((v: number | null): v is number => v !== null) : [];
  return {
    ticker,
    name: str(s.name) ?? ticker,
    price: num(s.price),
    currency: str(s.currency),
    as_of: str(s.as_of),
    pq_grade: str(s.value?.pq_grade?.grade),
    trend_label: str(s.trend?.conditions?.score_label),
    stage: num(s.trend?.stage?.stage_number),
    sparkline: closes,
  };
}

export async function recentSnapshots(sql: Sql, limit = 8): Promise<FinderSnapshot[]> {
  const rows = await sql`
    SELECT snapshot_json FROM (
      SELECT DISTINCT ON (ticker) ticker, snapshot_json, computed_at FROM quant_snapshots
      WHERE status IN ('ok', 'partial') ORDER BY ticker, as_of_day DESC
    ) latest ORDER BY computed_at DESC LIMIT ${Math.max(1, Math.min(limit, 24))}`;
  return rows.map((r) => finderSnapshot(r.snapshot_json)).filter((s): s is FinderSnapshot => s !== null);
}

export async function snapshotsFor(sql: Sql, tickers: string[]): Promise<Map<string, FinderSnapshot>> {
  if (!tickers.length) return new Map();
  const rows = await sql`
    SELECT DISTINCT ON (ticker) snapshot_json FROM quant_snapshots
    WHERE ticker IN ${sql(tickers)} AND status IN ('ok', 'partial') ORDER BY ticker, as_of_day DESC`;
  const map = new Map<string, FinderSnapshot>();
  for (const r of rows) { const s = finderSnapshot(r.snapshot_json); if (s) map.set(s.ticker, s); }
  return map;
}
