// Headlines from Yahoo Finance search and RSS. Everything in them is untrusted: only text and http(s) links leave here.
import { cheerio } from "@/lib/html-dom";
import { readCapped } from "@/lib/net";
import { timedFetch } from "@/lib/market-data/price-history";
import { yahooSlot } from "@/lib/market-data/providers/yahoo-series";

export const SEARCH_URL = "https://query1.finance.yahoo.com/v1/finance/search";
export const RSS_URL = "https://feeds.finance.yahoo.com/rss/2.0/headline";
const MAX_BYTES = 2_000_000;
const MAX_ITEMS = 40;
const CACHE_MS = 15 * 60_000;
const MAX_CACHED = 100;
const SIMILAR = 0.85;
const TRUSTED = /reuters|bloomberg|financial times|wall street journal|barron|cnbc|associated press|marketwatch|nikkei/i;

export type RawNews = { title: string; url: string; publisher: string; published: string | null };
export type NewsItem = RawNews & { tickers: string[]; importance: number };

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

export function safeLink(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2000) return null;
  try {
    const url = new URL(raw.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

const iso = (ms: number) => (Number.isFinite(ms) && ms > 0 && ms < 8e15 ? new Date(ms).toISOString() : null);

function item(title: unknown, link: unknown, publisher: unknown, published: number): RawNews | null {
  const t = clean(title, 200), url = safeLink(link);
  return t && url ? { title: t, url, publisher: clean(publisher, 80) || "Unknown publisher", published: iso(published) } : null;
}

export function parseSearchNews(body: unknown): RawNews[] {
  const news = (body as { news?: unknown })?.news;
  return (Array.isArray(news) ? news.slice(0, MAX_ITEMS) : []).flatMap((n) => item(n?.title, n?.link, n?.publisher, Number(n?.providerPublishTime) * 1000) ?? []);
}

export function parseRss(xml: string): RawNews[] {
  const $ = cheerio().load(xml, { xml: true });
  return $("item").slice(0, MAX_ITEMS).toArray().flatMap((el) => {
    const node = $(el);
    return item(node.children("title").text(), node.children("link").text(), node.children("source").text() || "Yahoo Finance", Date.parse(node.children("pubDate").text())) ?? [];
  });
}

/** Share of characters two titles have in common, in order (0 to 1). */
export function similarity(a: string, b: string): number {
  const x = a.toLowerCase(), y = b.toLowerCase();
  if (!x.length || !y.length) return 0;
  const row = new Array<number>(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    let diagonal = 0;
    for (let j = 1; j <= y.length; j++) {
      const above = row[j];
      row[j] = x[i - 1] === y[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1]);
      diagonal = above;
    }
  }
  return (2 * row[y.length]) / (x.length + y.length);
}

export function dedupe<T extends RawNews>(items: T[]): T[] {
  const kept: T[] = [];
  for (const next of items) if (!kept.some((k) => k.url === next.url || similarity(k.title, next.title) > SIMILAR)) kept.push(next);
  return kept;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Symbols from our own list that the title names as whole words. One or two letters count only as $T or (T). */
export function matchTickers(title: string, symbols: string[]): string[] {
  return symbols.filter((s) => {
    const bare = s.split(".")[0].length <= 2 || /^\d+$/.test(s);
    const pattern = bare ? `(\\$|\\()${escape(s)}(?![A-Za-z0-9])` : `(?<![A-Za-z0-9.^])${escape(s)}(?![A-Za-z0-9]|\\.[A-Za-z0-9])`;
    return new RegExp(pattern).test(title);
  }).slice(0, 8);
}

export function rankNews(items: RawNews[], symbols: string[], now: Date): NewsItem[] {
  return dedupe(items).map((n) => {
    const tickers = matchTickers(n.title, symbols);
    const hours = n.published ? Math.max(0, (now.getTime() - Date.parse(n.published)) / 3_600_000) : 168;
    const importance = (TRUSTED.test(n.publisher) ? 1 : 0.5) * 0.4 + Math.exp(-hours / 24) * 0.4 + Math.min(tickers.length / 2, 1) * 0.2;
    return { ...n, tickers, importance: Math.round(importance * 100) / 100 };
  }).sort((a, b) => b.importance - a.importance || String(b.published).localeCompare(String(a.published))).slice(0, 30);
}

export type NewsReply = { symbol: string | null; items: NewsItem[]; unavailable: string[] };

const cache = new Map<string, { at: number; raw: { items: RawNews[]; unavailable: string[] } }>();

async function text(url: string, fetchImpl: typeof fetch): Promise<string> {
  const response = await yahooSlot(() => fetchImpl(url));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new TextDecoder().decode(await readCapped(response, MAX_BYTES));
}

/** `symbol` null means the market as a whole. */
export async function loadNews(symbol: string | null, symbols: string[], options: { fetchImpl?: typeof fetch; now?: Date; companyName?: () => Promise<string | null> } = {}): Promise<NewsReply> {
  const now = options.now ?? new Date(), fetchImpl = options.fetchImpl ?? timedFetch;
  const key = symbol ?? "";
  let raw = options.fetchImpl ? undefined : cache.get(key);
  if (!raw || now.getTime() - raw.at > CACHE_MS) {
    const unavailable: string[] = [];
    const find = (q: string) => text(`${SEARCH_URL}?q=${encodeURIComponent(q)}&newsCount=20&quotesCount=0`, fetchImpl).then((t) => parseSearchNews(JSON.parse(t)));
    // Yahoo's search finds nothing for many non-US symbols, so those are searched again by company name.
    const search = find(symbol ?? "stock market").then(async (found) => {
      if (found.length || !symbol || !options.companyName) return found;
      const name = await options.companyName().catch(() => null);
      return name ? find(name) : found;
    }).catch(() => { unavailable.push("Yahoo Finance search"); return [] as RawNews[]; });
    const rss = text(`${RSS_URL}?s=${encodeURIComponent(symbol ?? "^GSPC")}&region=US&lang=en-US`, fetchImpl)
      .then(parseRss).catch(() => { unavailable.push("Yahoo Finance RSS"); return [] as RawNews[]; });
    const [a, b] = await Promise.all([search, rss]);
    raw = { at: now.getTime(), raw: { items: [...a, ...b], unavailable: unavailable.sort() } };
    if (!options.fetchImpl && unavailable.length < 2) {
      cache.delete(key); cache.set(key, raw);
      while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
    }
  }
  const own = symbol && !symbol.startsWith("^") && !symbols.includes(symbol) ? [symbol, ...symbols] : symbols;
  return { symbol, items: rankNews(raw.raw.items, own, now), unavailable: raw.raw.unavailable };
}
