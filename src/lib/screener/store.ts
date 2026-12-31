import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type postgres from "postgres";
import { jsonbText } from "@/db/pipeline-sql";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import type { Values } from "./fields";
import type { Rule } from "./rules";
import type { StoredRow } from "./results";

type Sql = ReturnType<typeof postgres>;
export const MAX_ROWS = 2000;
export const MAX_SAVED = 100;
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

const toRow = (r: Record<string, any>): StoredRow => ({
  symbol: r.symbol, name: r.name, sector: r.sector, industry: r.industry, country: r.country, currency: r.currency, origin: r.primary_origin,
  filingSource: r.metrics_json?.filing_source ?? null, values: (r.metrics_json?.values ?? {}) as Values, error: r.error,
  updatedAt: new Date(r.updated_at).toISOString(),
});

export async function screenerRows(sql: Sql, symbols?: string[]): Promise<StoredRow[]> {
  const rows = symbols
    ? await sql`SELECT * FROM screener_rows WHERE symbol IN ${sql(symbols)}`
    : await sql`SELECT * FROM screener_rows ORDER BY symbol LIMIT ${MAX_ROWS}`;
  return rows.map(toRow);
}

/** Adds symbols as waiting rows; ones already there are left alone. */
export async function addSymbols(sql: Sql, symbols: string[]): Promise<number> {
  if (!symbols.length) return 0;
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM screener_rows`;
  const rows = symbols.slice(0, Math.max(0, MAX_ROWS - count)).map((symbol) => ({ symbol, name: symbol, updated_at: new Date(0) }));
  if (!rows.length) return 0;
  return (await sql`INSERT INTO screener_rows ${sql(rows)} ON CONFLICT (symbol) DO NOTHING RETURNING 1`).length;
}

/** The reader's own companies: watchlist, holdings and researched assets. */
export async function ownSymbols(sql: Sql): Promise<string[]> {
  const rows = await sql`
    SELECT upper(ticker) AS symbol FROM watchlist_items
    UNION SELECT upper(symbol) FROM portfolio_holdings WHERE lower(asset_class) IN ('equity', 'stock', 'shares')
    UNION SELECT upper(l.symbol) FROM listings l JOIN instruments i ON i.id = l.instrument_id
      JOIN assets a ON a.id = i.asset_id WHERE a.asset_kind IN ('equity', 'public_equity') AND EXISTS (SELECT 1 FROM research_runs r WHERE r.asset_id = a.id)
    LIMIT ${MAX_ROWS}`;
  return rows.map((r) => String(r.symbol)).filter((s) => TICKER_PATTERN.test(s));
}

export async function largeUsList(): Promise<string[]> {
  const text = await readFile(join(process.cwd(), "src/lib/screener/data/us-large.csv"), "utf8");
  return text.split(/\r?\n/).slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && TICKER_PATTERN.test(l));
}

/** Rows never read, or read more than a day ago, oldest first. */
export async function staleSymbols(sql: Sql, now = new Date()): Promise<string[]> {
  const rows = await sql`SELECT symbol FROM screener_rows WHERE updated_at < ${new Date(now.getTime() - STALE_AFTER_MS)} ORDER BY updated_at, symbol LIMIT ${MAX_ROWS}`;
  return rows.map((r) => r.symbol);
}

export type RowWrite = Omit<StoredRow, "updatedAt" | "error">;
export async function saveRow(sql: Sql, row: RowWrite) {
  const metrics = jsonbText({ values: row.values, filing_source: row.filingSource });
  await sql`
    INSERT INTO screener_rows (symbol, name, sector, industry, country, currency, primary_origin, metrics_json, error, updated_at)
    VALUES (${row.symbol}, ${row.name}, ${row.sector}, ${row.industry}, ${row.country}, ${row.currency}, ${row.origin}, ${metrics}::text::jsonb, NULL, now())
    ON CONFLICT (symbol) DO UPDATE SET name = EXCLUDED.name, sector = EXCLUDED.sector, industry = EXCLUDED.industry, country = EXCLUDED.country,
      currency = EXCLUDED.currency, primary_origin = EXCLUDED.primary_origin, metrics_json = EXCLUDED.metrics_json, error = NULL, updated_at = now()`;
}
/** A failed read keeps the last good figures and records why. */
export async function saveFailure(sql: Sql, symbol: string, error: string) {
  await sql`INSERT INTO screener_rows (symbol, name, error, updated_at) VALUES (${symbol}, ${symbol}, ${error.slice(0, 300)}, now())
    ON CONFLICT (symbol) DO UPDATE SET error = EXCLUDED.error, updated_at = now()`;
}
export async function removeRow(sql: Sql, symbol: string) {
  await sql`DELETE FROM screener_rows WHERE symbol = ${symbol}`;
}

export type SavedScreen = { id: string; name: string; rules: Rule[] };
export async function savedScreens(sql: Sql): Promise<SavedScreen[]> {
  const rows = await sql`SELECT id, name, definition_json FROM saved_screens ORDER BY lower(name) LIMIT ${MAX_SAVED}`;
  return rows.map((r) => ({ id: r.id, name: r.name, rules: r.definition_json?.rules ?? [] }));
}
