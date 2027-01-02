import type postgres from "postgres";
import { closeOnOrBefore, closeOnSplitBasis, loadStoredPriceHistory, PRIMARY_PRICE_PROVIDER } from "@/lib/market-data/price-history";
import { FINAL_DECISIONS } from "./run-status";

type Sql = ReturnType<typeof postgres>;
export type LastDecision = {
  run_id: string; status: string; decided_at: string; conviction: string | null;
  /** What the person wrote would change their mind. */
  note: string | null;
  /** The last stored close by the day of the decision, on today's share count, and the latest one. */
  then: { price: number; day: string } | null; now: { price: number; day: string } | null; currency: string | null;
};

/** The person's newest final decision on a company, whichever report it was made on. */
export async function lastDecision(sql: Sql, assetId: string): Promise<LastDecision | null> {
  const [row] = await sql`
    SELECT research_run_id, status, conviction, what_would_change_mind, reviewed_at FROM review_decisions
    WHERE asset_id = ${assetId} AND status = ANY(${[...FINAL_DECISIONS]}) ORDER BY reviewed_at DESC, created_at DESC LIMIT 1`;
  if (!row) return null;
  const decidedAt = new Date(row.reviewed_at).toISOString();
  const [listed] = await sql`
    SELECT b.provider_symbol FROM market_price_bars b JOIN instruments i ON i.id = b.instrument_id
    WHERE i.asset_id = ${assetId} AND b.provider = ${PRIMARY_PRICE_PROVIDER} ORDER BY b.trading_date DESC LIMIT 1`;
  const { bars, splits } = listed ? await loadStoredPriceHistory(sql, assetId, String(listed.provider_symbol), new Date()) : { bars: [], splits: [] };
  const latest = bars.at(-1) ?? null, at = closeOnOrBefore(bars, decidedAt.slice(0, 10));
  const price = (bar: typeof latest) => bar && latest && bar.currency === latest.currency ? { price: closeOnSplitBasis(bar.close, bar.day, bar.retrieved_day, latest.day, splits), day: bar.day } : null;
  return {
    run_id: String(row.research_run_id), status: String(row.status), decided_at: decidedAt,
    conviction: row.conviction ? String(row.conviction) : null, note: row.what_would_change_mind ? String(row.what_would_change_mind) : null,
    then: price(at), now: price(latest), currency: latest?.currency ?? null,
  };
}
