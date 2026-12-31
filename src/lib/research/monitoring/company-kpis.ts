// Checks a report's KPIs against the company's own operating figures, for the ones its financial statements don't hold.
import { kpiStatus } from "../reporting/kpi-health";
import { parseUnit } from "../reporting/dashboard-series";
import type { KpiSeriesRow } from "@/lib/financials/kpis";
import type { MonitorItemResult } from "./monitor-score";

type Item = Record<string, any>;
const FILLER = new Set(["total", "number", "of", "the", "and", "a", "in", "at", "end", "ending", "period", "quarter", "quarterly", "gaap", "non", "reported", "company", "count", "pct", "percent", "percentage", "usd", "millions", "thousands", "billions", "as", "for", "ended"]);
const words = (text: unknown) => new Set(String(text ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).map((w) => (w.length > 3 ? w.replace(/ies$/, "y").replace(/(?<!s)s$/, "") : w)).filter((w) => w && !FILLER.has(w)));
const same = (a: Set<string>, b: Set<string>) => a.size > 0 && a.size === b.size && [...a].every((w) => b.has(w));

/** The one series whose name says the same as the KPI's key or name. Two candidates mean none. */
export function matchKpi(item: Item, series: KpiSeriesRow[]): KpiSeriesRow | null {
  const segment = item.segment ? ` ${item.segment}` : "";
  for (const name of [item.metric_key, item.kpi]) {
    const wanted = words(`${name ?? ""}${segment}`), found = series.filter((s) => same(words(s.label), wanted) || (!segment && same(words(s.key), wanted)));
    if (found.length === 1) return found[0];
    if (found.length > 1) return null;
  }
  return null;
}

/** The value in the unit the KPI's danger line is written in, or null when the two can't be compared. */
export function inUnitOf(item: Item, unit: KpiSeriesRow["unit"], value: number): number | null {
  const wanted = parseUnit(item.unit);
  if (!wanted) return null;
  if (typeof item.display_scale === "number" && Number.isFinite(item.display_scale)) return value * item.display_scale;
  if ((wanted.base === "%") !== (unit === "percent")) return null;
  if (unit === "percent") return Number((value * 100).toPrecision(12));
  if ((wanted.currency || /\$|usd/.test(wanted.base)) !== (unit === "money" || unit === "perUnit")) return null;
  return value / wanted.scale;
}

/** Fills in the results the statements couldn't give, from figures in filings made after the report. */
export function checkCompanyKpis(items: Item[], results: MonitorItemResult[], series: KpiSeriesRow[], cutoff: string): MonitorItemResult[] {
  return results.map((result, i) => {
    if (result.status !== "not_checkable" || result.value !== null) return result;
    const match = matchKpi(items[i], series);
    if (!match) return result;
    const newest = [...match.points.values()].filter((p) => p.months !== 12).sort((a, b) => a.end.localeCompare(b.end)).at(-1);
    if (!newest || newest.filed <= cutoff) return result;
    const value = inUnitOf(items[i], match.unit, newest.value);
    if (value === null) return { ...result, reason: `The company reports ${match.label}, but in a different unit from this KPI.` };
    const status = kpiStatus(value, items[i].bear_threshold, items[i].bull_threshold), shown = Number(value.toPrecision(5)).toLocaleString("en-US"), line = result.bear_threshold;
    if (!status) return { ...result, value, period: newest.end, reason: "No danger line is set for this KPI." };
    const where = status === "danger" ? "past" : status === "caution" ? "within 5% of" : "clear of";
    return { ...result, status, value, period: newest.end, reason: `Period to ${newest.end}: ${shown} is ${where} the danger line of ${line}, from the company’s own ${match.label} figure.` };
  });
}
