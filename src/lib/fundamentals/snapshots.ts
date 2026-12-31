// Stored Fundamentals (table fundamental_snapshots).
import type postgres from "postgres";
import type { Fundamentals } from "./contracts";

type Sql = ReturnType<typeof postgres>;

export type SnapshotStore = {
  get: (symbol: string) => Promise<Fundamentals | null>;
  put: (fundamentals: Fundamentals) => Promise<void>;
  drop: (symbol: string) => Promise<void>;
};

export function sqlSnapshotStore(sql: Sql): SnapshotStore {
  return {
    async get(symbol) {
      const [row] = await sql`SELECT fundamentals_json FROM fundamental_snapshots WHERE symbol = ${symbol}`;
      return (row?.fundamentals_json as Fundamentals | undefined) ?? null;
    },
    async put(f) {
      await sql`
        INSERT INTO fundamental_snapshots (symbol, primary_origin, fundamentals_json, retrieved_at)
        VALUES (${f.symbol}, ${f.primary_origin}, ${sql.json(f as never)}, ${f.retrieved_at})
        ON CONFLICT (symbol) DO UPDATE SET primary_origin = EXCLUDED.primary_origin,
          fundamentals_json = EXCLUDED.fundamentals_json, retrieved_at = EXCLUDED.retrieved_at`;
    },
    async drop(symbol) {
      await sql`DELETE FROM fundamental_snapshots WHERE symbol = ${symbol}`;
    },
  };
}
