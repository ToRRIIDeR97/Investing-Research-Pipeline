import { FinancialAnalytics, tableRows } from "../history/analytics";
import { columnKind } from "../history/column-kind";
import { addDays } from "./economic-series";

type Row = Record<string, any>;
export type MetricKind = "amount" | "ratio" | "level";
export interface MetricPoint { period: string; period_end: string; public_on: string; value: number }
export interface CompanyMetric { key: string; label: string; kind: MetricKind; points: MetricPoint[] }

const PRICE_BASED = /market_cap|fcf_yield|earnings_yield|price|(?:^|_)(?:pe|ps|pb|ev)(?:_|$)|multiple/;
const FILED_TAG = /^us_gaap_|^[a-z]+_[A-Z]/;
const MIN_QUARTERS = 8;
const MAX_STATEMENT_METRICS = 60;
const KIND_OF: Record<ReturnType<typeof columnKind>, MetricKind> = { money: "amount", shares: "amount", ratio: "ratio", x: "level", days: "level" };
const readable = (key: string) => key.replace(/^us_gaap_/, "").replace(/^[a-z]{2,8}_(?=[A-Z])/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
const words = (key: string) => { const text = readable(key); return text.charAt(0).toUpperCase() + text.slice(1); };

export interface QuarterEnd { period: string; end: string }

export function companyQuarters(observations: Row[]): QuarterEnd[] {
  const counts = new Map<string, Map<string, number>>();
  for (const row of observations) {
    if (row.periodicity !== "quarterly" || !Number.isInteger(row.fiscal_quarter) || !row.period_end) continue;
    const period = `${row.fiscal_year}Q${row.fiscal_quarter}`, end = String(row.period_end).slice(0, 10);
    const ends = counts.get(period) ?? new Map<string, number>();
    ends.set(end, (ends.get(end) ?? 0) + 1);
    counts.set(period, ends);
  }
  return [...counts].map(([period, ends]) => ({ period, end: [...ends].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0][0] }))
    .sort((a, b) => a.end.localeCompare(b.end));
}

const filedBy = (period: string, end: string) => addDays(end, period.endsWith("Q4") ? 75 : 45);

export function companyMetrics(input: { observations: Row[]; analytics: unknown; cutoff: string }): Map<string, CompanyMetric> {
  const ends = new Map(companyQuarters(input.observations).map((quarter) => [quarter.period, quarter.end]));
  const out = new Map<string, CompanyMetric>();
  const add = (key: string, label: string, kind: MetricKind, points: MetricPoint[]) => {
    const kept = points.filter((point) => point.public_on <= input.cutoff).sort((a, b) => a.period_end.localeCompare(b.period_end));
    if (!out.has(key) && !PRICE_BASED.test(key) && kept.length >= MIN_QUARTERS) out.set(key, { key, label, kind, points: kept });
  };
  const pack = FinancialAnalytics.safeParse(input.analytics);
  if (pack.success) for (const table of [pack.data.quarterly, pack.data.cash_conversion.quarterly, pack.data.working_capital.quarterly, pack.data.capital_allocation.quarterly]) {
    const rows = tableRows(table);
    for (const column of table.columns) if (column !== "period") add(column, words(column), KIND_OF[columnKind(column)], rows.flatMap((row) => {
      const end = ends.get(String(row.period));
      return end && typeof row[column] === "number" ? [{ period: String(row.period), period_end: end, public_on: filedBy(String(row.period), end), value: row[column] }] : [];
    }));
  }
  const statements = new Map<string, { label: string; points: Map<string, MetricPoint & { version: string }> }>();
  for (const row of input.observations) {
    if (row.periodicity !== "quarterly" || row.segment || row.geography || row.metadata_json?.dimensions || typeof row.value_numeric !== "number" || !Number.isFinite(row.value_numeric)) continue;
    if (!/^[A-Z]{3}$/.test(String(row.unit ?? ""))) continue;
    const period = `${row.fiscal_year}Q${row.fiscal_quarter}`, end = ends.get(period);
    if (!end) continue;
    const metric = statements.get(row.metric_key) ?? { label: String((FILED_TAG.test(row.metric_key) ? row.metadata_json?.statement_label : null) ?? words(row.metric_key)), points: new Map() };
    const filed = row.available_at ? String(row.available_at).slice(0, 10) : filedBy(period, end);
    const public_on = [filed, filedBy(period, end)].sort()[0];
    const known = metric.points.get(period);
    const version = `${String(Number(row.restatement_version ?? 0)).padStart(4, "0")}|${filed}`;
    if (!known || version > known.version) metric.points.set(period, { period, period_end: end, public_on: known && known.public_on < public_on ? known.public_on : public_on, value: row.value_numeric, version });
    else if (public_on < known.public_on) known.public_on = public_on;
    statements.set(row.metric_key, metric);
  }
  const ranked = [...statements].filter(([key]) => !out.has(key)).sort((a, b) => b[1].points.size - a[1].points.size || Number(FILED_TAG.test(a[0])) - Number(FILED_TAG.test(b[0])));
  for (const [key, metric] of ranked.slice(0, MAX_STATEMENT_METRICS)) add(key, metric.label, "amount",
    [...metric.points.values()].map(({ period, period_end, public_on, value }) => ({ period, period_end, public_on, value })));
  return out;
}

export const metricCatalogue = (metrics: ReadonlyMap<string, CompanyMetric>) => [...metrics.values()].map(({ key, label, kind, points }) => {
  const values = points.map((point) => point.value).sort((a, b) => a - b);
  return { key, label, kind, quarters: points.length, first: points[0].period, last: points.at(-1)!.period,
    lowest: values[0], middle: values[Math.floor(values.length / 2)], highest: values.at(-1)! };
});
