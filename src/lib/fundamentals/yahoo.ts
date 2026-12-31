// Yahoo Finance statements: the fallback when no filing parser can supply them.
import { readCapped } from "@/lib/net";
import { ALL_CODES, CONCEPTS, POSITIVE_CODES } from "./concepts";
import type { CanonicalCode, FundamentalValue } from "./contracts";
import { ANCHORS, ANNUAL_LIMIT, isDay, periodsFrom, QUARTER_LIMIT, type Statements } from "./periods";

const URL_BASE = "https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries";

export const yahooTypes = (prefix: "annual" | "quarterly") => [...new Set(ALL_CODES.flatMap((c) => CONCEPTS[c].yahoo))].map((n) => `${prefix}${n}`);

type Point = { date: string; value: number; currency: string | null };

function readSeries(body: unknown): Map<string, Map<string, Point>> {
  const out = new Map<string, Map<string, Point>>();
  const result = (body as { timeseries?: { result?: unknown } })?.timeseries?.result;
  if (!Array.isArray(result)) return out;
  for (const entry of result) {
    const name = (entry as { meta?: { type?: unknown[] } })?.meta?.type?.[0];
    const rows = typeof name === "string" ? (entry as Record<string, unknown>)[name] : null;
    if (typeof name !== "string" || !Array.isArray(rows)) continue;
    const points = new Map<string, Point>();
    for (const row of rows as { asOfDate?: unknown; currencyCode?: unknown; reportedValue?: { raw?: unknown } }[]) {
      const value = row?.reportedValue?.raw;
      if (!isDay(row?.asOfDate) || typeof value !== "number" || !Number.isFinite(value)) continue;
      points.set(row.asOfDate, { date: row.asOfDate, value, currency: typeof row.currencyCode === "string" && /^[A-Z]{3}$/.test(row.currencyCode) ? row.currencyCode : null });
    }
    if (points.size) out.set(name, points);
  }
  return out;
}

export function parseYahooStatements(annualBody: unknown, quarterlyBody: unknown): Statements {
  const bodies = [{ prefix: "annual", series: readSeries(annualBody) }, { prefix: "quarterly", series: readSeries(quarterlyBody) }] as const;
  const counts = new Map<string, number>();
  for (const { series } of bodies) for (const code of ALL_CODES) {
    if (CONCEPTS[code].unit !== "money") continue;
    for (const [name, points] of series) {
      if (!CONCEPTS[code].yahoo.some((n) => name.endsWith(n))) continue;
      for (const p of points.values()) if (p.currency) counts.set(p.currency, (counts.get(p.currency) ?? 0) + 1);
    }
  }
  const currency = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

  const [annual, quarterly] = bodies.map(({ prefix, series }) => {
    const values = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>(), ends = new Set<string>();
    for (const code of ALL_CODES) for (const name of CONCEPTS[code].yahoo) {
      for (const point of series.get(`${prefix}${name}`)?.values() ?? []) {
        if (CONCEPTS[code].unit !== "shares" && point.currency && point.currency !== currency) continue;
        const period = values.get(point.date) ?? {};
        values.set(point.date, period);
        // Yahoo writes the loan-loss charge as a deduction; here an expense is positive.
        const signed = code === "provision_for_credit_losses" ? -point.value : point.value;
        period[code] ??= { value: POSITIVE_CODES.has(code) ? Math.abs(point.value) : signed, origin: "yahoo", concept: `yahoo:${name}`, accession: null };
        if (ANCHORS.includes(code)) ends.add(point.date);
      }
    }
    return periodsFrom(values, ends, prefix === "annual" ? ANNUAL_LIMIT : QUARTER_LIMIT, "yahoo");
  });
  return { currency, annual, quarterly };
}

export async function yahooStatements(symbol: string, fetchImpl: typeof fetch, now: Date): Promise<Statements> {
  const one = async (prefix: "annual" | "quarterly") => {
    const params = new URLSearchParams({
      type: yahooTypes(prefix).join(","),
      period1: String(Math.floor(now.getTime() / 1000) - 12 * 366 * 86_400),
      period2: String(Math.floor(now.getTime() / 1000) + 86_400),
    });
    const response = await fetchImpl(`${URL_BASE}/${encodeURIComponent(symbol)}?${params}`,
      { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Yahoo fundamentals returned ${response.status}`);
    return JSON.parse(new TextDecoder().decode(await readCapped(response, 4_000_000)));
  };
  const [annual, quarterly] = await Promise.all([one("annual"), one("quarterly")]);
  return parseYahooStatements(annual, quarterly);
}
