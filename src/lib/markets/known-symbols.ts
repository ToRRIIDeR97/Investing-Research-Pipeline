import type postgres from "postgres";

type Sql = ReturnType<typeof postgres>;

/** The symbols this workspace knows about: watched, held or screened. */
export async function knownSymbols(sql: Sql): Promise<string[]> {
  const rows = await sql`
    SELECT ticker AS symbol FROM watchlist_items
    UNION SELECT symbol FROM portfolio_holdings
    UNION SELECT symbol FROM screener_rows
    LIMIT 1000`;
  return rows.map((r) => String(r.symbol));
}
