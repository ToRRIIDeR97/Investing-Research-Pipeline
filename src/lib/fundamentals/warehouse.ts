// Read-only calls to the XBRL warehouse's query API. Its answers are filings data, treated as untrusted.
import { warehouseUrlFromEnv } from "@/lib/research/history/xbrl-warehouse";
import type { FilingSource } from "./contracts";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type Warehouse = { get: (path: string) => Promise<Record<string, unknown>[]> };

/** Null when XBRL_WAREHOUSE_URL isn't set. */
export function warehouseClient(env: NodeJS.ProcessEnv, fetchImpl: FetchLike): Warehouse | null {
  const base = warehouseUrlFromEnv(env);
  if (!base) return null;
  const key = String(env.XBRL_WAREHOUSE_API_KEY ?? "").trim();
  const headers: Record<string, string> = { Accept: "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  return {
    async get(path) {
      const response = await fetchImpl(`${base.origin}${base.pathname.replace(/\/+$/, "")}${path}`, { headers, redirect: "error", signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`XBRL warehouse returned ${response.status}`);
      const body = (await response.json()) as { items?: unknown };
      if (!Array.isArray(body?.items)) throw new Error("XBRL warehouse sent an unexpected answer");
      return body.items.filter((item): item is Record<string, unknown> => !!item && typeof item === "object");
    },
  };
}

export type WarehouseCompany = { key: string; name: string; tickers: string[] };

export async function warehouseCompanies(warehouse: Warehouse, q: string, source?: FilingSource, limit = 20): Promise<WarehouseCompany[]> {
  const term = q.trim().slice(0, 64);
  if (!term) return [];
  const query = new URLSearchParams({ q: term, limit: String(limit), ...(source ? { source } : {}) });
  const items = await warehouse.get(`/v1/companies?${query}`);
  return items.slice(0, limit).flatMap((item) => {
    const key = String(item.cik ?? "");
    const name = typeof item.name === "string" ? item.name.slice(0, 200) : "";
    const tickers = Array.isArray(item.tickers) ? item.tickers.filter((t): t is string => typeof t === "string").map((t) => t.toUpperCase()).slice(0, 20) : [];
    return /^\d{1,20}$/.test(key) && name ? [{ key, name, tickers }] : [];
  });
}

/** The filer's own identifier (LEI, EDINET code, DART corp code, ISIN, CIN or UEN), read from one of its facts. */
export async function warehouseEntityId(warehouse: Warehouse, key: string): Promise<string | null> {
  const [fact] = await warehouse.get(`/v1/facts?${new URLSearchParams({ cik: key, limit: "1" })}`);
  const id = fact?.entity_identifier;
  return typeof id === "string" && id.trim() ? id.trim().slice(0, 64) : null;
}
