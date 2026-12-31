import type postgres from "postgres";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { loadDailySeries, normalizeSymbol, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { ALERT_METRICS, CHECK_EVERY_MS, fires, FROM_SCREENER, MAX_ALERTS, type Alert, type AlertMetric } from "./rules";
import { priceValue, screenerValue } from "./values";

type Sql = ReturnType<typeof postgres>;

export const alertInput = z.object({
  symbol: z.string().max(30).transform((s, ctx) => {
    const symbol = normalizeSymbol(s);
    if (!symbol) { ctx.addIssue({ code: "custom", message: "Use the symbol as Yahoo Finance writes it." }); return z.NEVER; }
    return symbol;
  }),
  metric: z.enum(ALERT_METRICS),
  direction: z.enum(["above", "below"]),
  threshold: z.number().finite().min(-1e12).max(1e12),
});

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

async function screenerRows(sql: Sql, symbols: string[]) {
  const rows = symbols.length ? await sql`SELECT symbol, metrics_json FROM screener_rows WHERE symbol IN ${sql(symbols)}` : [];
  return new Map(rows.map((r) => [String(r.symbol), r.metrics_json as unknown]));
}

export async function listAlerts(sql: Sql): Promise<Alert[]> {
  const rows = await sql`SELECT * FROM stock_alerts ORDER BY created_at DESC LIMIT ${MAX_ALERTS}`;
  const screener = await screenerRows(sql, [...new Set(rows.filter((r) => FROM_SCREENER.includes(r.metric)).map((r) => String(r.symbol)))]);
  return rows.map((r) => {
    const metric = r.metric as AlertMetric, symbol = String(r.symbol), last = num(r.last_value);
    const note = FROM_SCREENER.includes(metric)
      ? !screener.has(symbol) ? "Not in the screener yet, so it can’t be checked" : screenerValue(metric, screener.get(symbol)) === null ? "The screener has no figure for this" : null
      : r.checked_at && last === null ? "Yahoo Finance gave no value at the last check" : null;
    return { id: String(r.id), symbol, metric, direction: r.direction, threshold: Number(r.threshold), is_active: Boolean(r.is_active), last_value: last,
      checked_at: iso(r.checked_at), triggered_at: iso(r.triggered_at), dismissed_at: iso(r.dismissed_at), note };
  });
}

/** Adds a rule; adding one that exists switches it on again. */
export async function addAlert(sql: Sql, input: z.infer<typeof alertInput>) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('stock_alerts'))`;
    const [{ count }] = await tx`SELECT count(*)::int AS count FROM stock_alerts
      WHERE NOT (symbol = ${input.symbol} AND metric = ${input.metric} AND direction = ${input.direction} AND threshold = ${input.threshold})`;
    if (count >= MAX_ALERTS) throw new ApiError(`You can keep ${MAX_ALERTS} alerts. Remove one first.`, 409, "TOO_MANY_ALERTS");
    const [row] = await tx`INSERT INTO stock_alerts (symbol, metric, direction, threshold) VALUES (${input.symbol}, ${input.metric}, ${input.direction}, ${input.threshold})
      ON CONFLICT (symbol, metric, direction, threshold) DO UPDATE SET is_active = TRUE, triggered_at = NULL, dismissed_at = NULL, checked_at = NULL, last_value = NULL
      RETURNING id`;
    return { id: String(row.id) };
  });
}

export async function updateAlert(sql: Sql, id: string, change: { active?: boolean; dismissed?: true }) {
  const rows = change.active === true
    ? await sql`UPDATE stock_alerts SET is_active = TRUE, triggered_at = NULL, dismissed_at = NULL, checked_at = NULL, last_value = NULL WHERE id = ${id} RETURNING id`
    : change.active === false
      ? await sql`UPDATE stock_alerts SET is_active = FALSE WHERE id = ${id} RETURNING id`
      : await sql`UPDATE stock_alerts SET dismissed_at = NOW() WHERE id = ${id} AND triggered_at IS NOT NULL RETURNING id`;
  if (!rows.length) throw new ApiError("That alert no longer exists.", 404, "NOT_FOUND");
  return { id };
}

export async function removeAlert(sql: Sql, id: string) {
  const rows = await sql`DELETE FROM stock_alerts WHERE id = ${id} RETURNING id`;
  if (!rows.length) throw new ApiError("That alert no longer exists.", 404, "NOT_FOUND");
  return { id };
}

/** Checks the active rules not looked at in the last 15 minutes. Each rule fires once. */
export async function checkAlerts(sql: Sql, deps: { load?: SeriesLoader; now?: Date } = {}) {
  const load = deps.load ?? loadDailySeries, now = deps.now ?? new Date();
  const due = await sql`SELECT id, symbol, metric, direction, threshold FROM stock_alerts
    WHERE is_active AND (checked_at IS NULL OR checked_at <= ${new Date(now.getTime() - CHECK_EVERY_MS).toISOString()}::timestamptz)
    ORDER BY checked_at NULLS FIRST LIMIT ${MAX_ALERTS}`;
  const symbols = (metricFilter: (m: AlertMetric) => boolean) => [...new Set(due.filter((r) => metricFilter(r.metric)).map((r) => String(r.symbol)))];
  const series = new Map(await Promise.all(symbols((m) => !FROM_SCREENER.includes(m)).map(async (s) => [s, await load(s, { years: 1 }).catch(() => null)] as const)));
  const screener = await screenerRows(sql, symbols((m) => FROM_SCREENER.includes(m)));
  let triggered = 0;
  for (const r of due) {
    const metric = r.metric as AlertMetric, loaded = series.get(String(r.symbol));
    const value = FROM_SCREENER.includes(metric) ? screenerValue(metric, screener.get(String(r.symbol))) : loaded ? priceValue(metric, loaded) : null;
    const hit = fires(r.direction, value, Number(r.threshold));
    const [updated] = await sql`UPDATE stock_alerts SET last_value = ${value}, checked_at = ${now.toISOString()}::timestamptz,
        is_active = ${!hit}, triggered_at = ${hit ? now.toISOString() : null}::timestamptz
      WHERE id = ${r.id} AND is_active RETURNING id`;
    if (updated && hit) triggered++;
  }
  return { checked: due.length, triggered };
}
