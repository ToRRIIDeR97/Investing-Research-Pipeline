// Stored rows of the symbol map (table security_identities).
import type postgres from "postgres";
import type { FilingSource, SecurityIdentity } from "./contracts";

type Sql = ReturnType<typeof postgres>;

export type IdentityStore = {
  get: (symbol: string) => Promise<SecurityIdentity | null>;
  /** Never overwrites a manual choice with an automatic one. */
  put: (identity: SecurityIdentity) => Promise<void>;
  putIfAbsent: (identity: SecurityIdentity) => Promise<void>;
  symbols: (source: FilingSource, entityId: string) => Promise<string[]>;
};

export function sqlIdentityStore(sql: Sql): IdentityStore {
  const columns = (i: SecurityIdentity) => ({
    yahoo_symbol: i.yahoo_symbol, name: i.name, exchange_suffix: i.exchange_suffix, mic: i.mic, country: i.country,
    local_code: i.local_code, filing_source: i.filing_source, entity_scheme: i.entity_scheme, entity_id: i.entity_id,
    warehouse_key: i.warehouse_key, match: i.match, status: i.status, candidates_json: sql.json(i.candidates as never),
    reason: i.reason, checked_at: i.checked_at,
  });
  return {
    async get(symbol) {
      const [row] = await sql`SELECT * FROM security_identities WHERE yahoo_symbol = ${symbol}`;
      if (!row) return null;
      return {
        ...(row as unknown as SecurityIdentity),
        warehouse_key: row.warehouse_key === null ? null : String(row.warehouse_key),
        candidates: Array.isArray(row.candidates_json) ? row.candidates_json : [],
        checked_at: new Date(row.checked_at).toISOString(),
      };
    },
    async put(identity) {
      const row = columns(identity);
      await sql`
        INSERT INTO security_identities ${sql(row as never)}
        ON CONFLICT (yahoo_symbol) DO UPDATE SET ${sql(row as never)}
        WHERE security_identities.match <> 'manual' OR EXCLUDED.match = 'manual'`;
    },
    async putIfAbsent(identity) {
      await sql`INSERT INTO security_identities ${sql(columns(identity) as never)} ON CONFLICT (yahoo_symbol) DO NOTHING`;
    },
    async symbols(source, entityId) {
      const rows = await sql`SELECT yahoo_symbol FROM security_identities
        WHERE filing_source = ${source} AND entity_id = ${entityId} AND status = 'mapped' ORDER BY yahoo_symbol LIMIT 50`;
      return rows.map((r) => String(r.yahoo_symbol));
    },
  };
}
