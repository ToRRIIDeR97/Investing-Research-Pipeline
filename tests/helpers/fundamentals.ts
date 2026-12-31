// Fakes for the filings spine: an in-memory symbol map and a fetch that answers by address.
import type { SecurityIdentity } from "@/lib/fundamentals/contracts";
import type { IdentityStore } from "@/lib/fundamentals/identity-store";

export function memoryIdentityStore(rows: SecurityIdentity[] = []): IdentityStore & { rows: Map<string, SecurityIdentity> } {
  const map = new Map(rows.map((r) => [r.yahoo_symbol, r]));
  return {
    rows: map,
    get: async (symbol) => map.get(symbol) ?? null,
    put: async (i) => { if (map.get(i.yahoo_symbol)?.match === "manual" && i.match !== "manual") return; map.set(i.yahoo_symbol, i); },
    putIfAbsent: async (i) => { if (!map.has(i.yahoo_symbol)) map.set(i.yahoo_symbol, i); },
    symbols: async (source, id) => [...map.values()].filter((r) => r.filing_source === source && r.entity_id === id && r.status === "mapped").map((r) => r.yahoo_symbol).sort(),
  };
}

export type Route = (url: URL) => unknown;

/** `undefined` from a route means "not mine"; a Response is returned as is; anything else becomes JSON. */
export function fakeFetch(...routes: Route[]) {
  const calls: string[] = [];
  const fetchImpl = async (url: string | URL | Request): Promise<Response> => {
    const parsed = new URL(String(url));
    calls.push(parsed.href);
    for (const route of routes) {
      const answer = route(parsed);
      if (answer instanceof Response) return answer;
      if (answer !== undefined) return Response.json(answer);
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl: fetchImpl as typeof fetch, calls };
}

export const secTickers = (entries: Record<string, number>): Route => (url) => url.pathname === "/files/company_tickers.json"
  ? Object.fromEntries(Object.entries(entries).map(([ticker, cik], i) => [i, { ticker, cik_str: cik, title: `${ticker} Inc.` }])) : undefined;

export const yahooListing = (listings: Record<string, { name: string; sector?: string; industry?: string; currency?: string; type?: string }>): Route => (url) => {
  if (url.pathname === "/v1/finance/search") {
    const hit = listings[url.searchParams.get("q") ?? ""];
    return { quotes: hit ? [{ symbol: url.searchParams.get("q"), longname: hit.name, quoteType: hit.type ?? "EQUITY", sector: hit.sector, industry: hit.industry }] : [] };
  }
  const chart = /^\/v8\/finance\/chart\/(.+)$/.exec(url.pathname);
  if (chart) {
    const hit = listings[decodeURIComponent(chart[1])];
    return hit ? { chart: { result: [{ meta: { symbol: decodeURIComponent(chart[1]), longName: hit.name, currency: hit.currency ?? "USD", instrumentType: hit.type ?? "EQUITY", regularMarketPrice: 100 }, timestamp: [], indicators: { quote: [{}] } }] } } : new Response("{}", { status: 404 });
  }
  return undefined;
};

export type FakeCompany = { cik: number; name: string; tickers?: string[]; source: string; entityId: string };

/** Answers like query/service.py: /v1/companies, /v1/facts and /v1/series. */
export const warehouseRoutes = (companies: FakeCompany[], series: Record<number, Record<string, unknown>[]> = {}): Route => (url) => {
  if (url.hostname !== "127.0.0.1") return undefined;
  if (url.pathname === "/v1/companies") {
    const q = url.searchParams.get("q")!.toUpperCase(), source = url.searchParams.get("source");
    const items = companies.filter((c) => (!source || c.source === source)
      && ((c.tickers ?? []).some((t) => t.toUpperCase().startsWith(q)) || c.name.toUpperCase().includes(q)))
      .map((c) => ({ cik: c.cik, name: c.name, tickers: c.tickers ?? [], exchanges: [], sic: null, fiscal_year_end: null }));
    return { items, count: items.length };
  }
  if (url.pathname === "/v1/facts") {
    const company = companies.find((c) => String(c.cik) === url.searchParams.get("cik"));
    return { items: company ? [{ cik: company.cik, entity_identifier: company.entityId }] : [] };
  }
  const match = /^\/v1\/series\/(\d+)$/.exec(url.pathname);
  if (match) {
    const wanted = new Set(url.searchParams.get("metrics")!.split(",")), kinds = new Set(url.searchParams.getAll("period_type"));
    const items = (series[Number(match[1])] ?? []).filter((r) => wanted.has(String(r.metric)) && (!kinds.size || kinds.has(String(r.period_type))));
    return { cik: Number(match[1]), items };
  }
  return undefined;
};

export const WAREHOUSE_ENV = { XBRL_WAREHOUSE_URL: "http://127.0.0.1:8080" } as unknown as NodeJS.ProcessEnv;
export const NO_ENV = {} as NodeJS.ProcessEnv;
