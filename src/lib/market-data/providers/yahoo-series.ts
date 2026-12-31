// Daily prices straight from Yahoo, for the pages that need open, high, low and close on one basis.
// The stored price bars were retrieved on different days, so their split and dividend bases differ; one request has one basis.
import { readCapped } from "@/lib/net";
import type { Ohlcv } from "@/lib/indicators";
import { timedFetch } from "../price-history";
import { YAHOO_BASE_URL, type YahooChartResult } from "./yahoo";

/** Plain tickers, exchange suffixes (7203.T), indices (^GSPC), crypto (BTC-USD) and currency pairs (USDSGD=X). */
export const MARKET_SYMBOL = /^(?:\^[A-Z0-9][A-Z0-9.-]{0,11}|[A-Z0-9][A-Z0-9&.-]{0,14}(?:=X|=F)?)$/;

export function normalizeSymbol(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  const s = raw.trim().toUpperCase();
  return MARKET_SYMBOL.test(s) ? s : null;
}

/** `open`..`close` are adjusted for splits and dividends; `raw_high` and `raw_close` are the prices as quoted (split-adjusted only). */
export type DailyBar = Ohlcv & { raw_high: number; raw_close: number };

export type DailySeries = {
  symbol: string;
  name: string | null;
  currency: string;
  instrument_type: string | null;
  /** The latest trade, which may be from a session that hasn't closed. */
  quote: { price: number; day: string; at: string; previous_close: number | null; day_high: number | null } | null;
  /** Completed days only, oldest first. */
  bars: DailyBar[];
};

export class SeriesError extends Error {
  constructor(readonly code: "unknown_symbol" | "unavailable", message: string) { super(message); }
}

const DAY = 86_400_000;
const MAX_BYTES = 20_000_000;
const CACHE_MS = 15 * 60_000;
const MAX_CACHED = 200;
const MAX_PARALLEL = 4;

let running = 0;
const waiting: (() => void)[] = [];
/** Every Yahoo request made by these pages goes through here: at most four at a time. */
export async function yahooSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try { return await work(); }
  finally {
    const next = waiting.shift();
    if (next) next(); else running--;
  }
}

function localDay(seconds: number, timeZone: string | undefined): string {
  const date = new Date(seconds * 1000);
  try {
    if (timeZone) return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  } catch { /* an unknown zone falls back to UTC */ }
  return date.toISOString().slice(0, 10);
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

export function parseDailyChart(symbol: string, result: YahooChartResult & { meta: { longName?: string; shortName?: string } }, now: Date): DailySeries {
  const meta = result.meta, zone = meta.exchangeTimezoneName;
  const q = result.indicators?.quote?.[0], adjusted = result.indicators?.adjclose?.[0]?.adjclose;
  const byDay = new Map<string, DailyBar>();
  for (let i = 0; q && i < (result.timestamp?.length ?? 0); i++) {
    const open = q.open[i], high = q.high[i], low = q.low[i], close = q.close[i], volume = q.volume?.[i];
    if (!positive(open) || !positive(high) || !positive(low) || !positive(close)) continue;
    const day = localDay(result.timestamp[i], zone);
    // A day counts only once it is over, so a signal never reads a half-finished bar.
    if (Date.parse(`${day}T00:00:00Z`) + DAY > now.getTime()) continue;
    const adj = adjusted?.[i], factor = positive(adj) ? adj / close : 1;
    byDay.set(day, { day, open: open * factor, high: high * factor, low: low * factor, close: close * factor,
      volume: typeof volume === "number" && volume > 0 ? volume : null, raw_high: high, raw_close: close });
  }
  const bars = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  let quote: DailySeries["quote"] = null;
  if (positive(meta.regularMarketPrice) && positive(meta.regularMarketTime)) {
    const day = localDay(meta.regularMarketTime, zone);
    const before = bars.filter((b) => b.day < day).at(-1);
    quote = { price: meta.regularMarketPrice, day, at: new Date(meta.regularMarketTime * 1000).toISOString(),
      previous_close: before?.raw_close ?? null, day_high: positive(meta.regularMarketDayHigh) ? meta.regularMarketDayHigh : null };
  }
  const name = String(meta.longName || meta.shortName || "").trim().slice(0, 200);
  return { symbol, name: name || null, currency: String(meta.currency || ""), instrument_type: meta.instrumentType ?? null, quote, bars };
}

const cache = new Map<string, { at: number; series: Promise<DailySeries> }>();

export type SeriesOptions = { years?: number; fetchImpl?: typeof fetch; now?: Date };
export type SeriesLoader = (symbol: string, options?: SeriesOptions) => Promise<DailySeries>;

async function request(symbol: string, years: number, fetchImpl: typeof fetch, now: Date): Promise<DailySeries> {
  const period2 = Math.floor(now.getTime() / 1000), period1 = Math.floor(period2 - years * 365.25 * 86_400);
  const url = `${YAHOO_BASE_URL}/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=1d&events=history&includeAdjustedClose=true`;
  const unavailable = () => new SeriesError("unavailable", `Yahoo Finance prices for ${symbol} couldn’t be fetched. Try again shortly.`);
  let body: { chart?: { result?: YahooChartResult[] } };
  try {
    const response = await yahooSlot(() => fetchImpl(url));
    if (response.status === 404) throw new SeriesError("unknown_symbol", `Yahoo Finance has no prices for ${symbol}.`);
    if (!response.ok) throw unavailable();
    body = JSON.parse(new TextDecoder().decode(await readCapped(response, MAX_BYTES)));
  } catch (error) {
    throw error instanceof SeriesError ? error : unavailable();
  }
  const result = body.chart?.result?.[0];
  if (!result?.meta) throw unavailable();
  return parseDailyChart(symbol, result, now);
}

/** Cached for 15 minutes, in a bounded map. An injected fetch skips the cache. */
export const loadDailySeries: SeriesLoader = async (rawSymbol, options = {}) => {
  const symbol = normalizeSymbol(rawSymbol);
  if (!symbol) throw new SeriesError("unknown_symbol", `“${String(rawSymbol).slice(0, 20)}” isn’t a symbol.`);
  const years = Math.min(30, Math.max(1, options.years ?? 6)), now = options.now ?? new Date();
  if (options.fetchImpl) return request(symbol, years, options.fetchImpl, now);
  const key = `${symbol}|${years}`, hit = cache.get(key);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.series;
  const series = request(symbol, years, timedFetch, now);
  // A series is some 300 KB, so one that is too old to be used is not left waiting for 200 others to push it out.
  for (const [other, entry] of cache) if (now.getTime() - entry.at >= CACHE_MS) cache.delete(other);
  cache.delete(key);
  cache.set(key, { at: now.getTime(), series });
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  series.catch(() => { if (cache.get(key)?.series === series) cache.delete(key); });
  return series;
};
