// Canonical periods from the warehouse's /v1/series, for filers outside the SEC.
import { ALL_CODES, CONCEPTS, POSITIVE_CODES } from "./concepts";
import type { CanonicalCode, FundamentalValue } from "./contracts";
import { ANCHORS, ANNUAL_LIMIT, fiscalYear, isDay, periodsFrom, QUARTER_LIMIT, type Statements } from "./periods";
import type { Warehouse } from "./warehouse";

type Item = Record<string, unknown>;

export function seriesPath(key: string): string {
  const query = new URLSearchParams({ metrics: ALL_CODES.filter((c) => c !== "free_cash_flow").join(","), limit: "10000" });
  for (const type of ["annual", "instant", "quarter"]) query.append("period_type", type);
  return `/v1/series/${encodeURIComponent(key)}?${query}`;
}

const unitName = (unit: unknown) => String(unit ?? "").replace(/(iso4217|xbrli):/gi, "");
const known = new Set<string>(ALL_CODES);

export function parseSeries(items: Item[]): Statements {
  const usable = items.flatMap((item) => {
    const code = String(item.metric ?? "") as CanonicalCode;
    const value = typeof item.value === "number" ? item.value : typeof item.value === "string" && item.value.trim() ? Number(item.value) : NaN;
    return known.has(code) && Number.isFinite(value) && isDay(item.period_end) ? [{ item, code, value, end: item.period_end, unit: unitName(item.unit) }] : [];
  });
  const counts = new Map<string, number>();
  for (const row of usable) if (CONCEPTS[row.code].unit === "money" && /^[A-Z]{3}$/.test(row.unit)) counts.set(row.unit, (counts.get(row.unit) ?? 0) + 1);
  const currency = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

  const annual = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>(), quarterly = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>();
  const instants = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>();
  const annualEnds = new Set<string>(), quarterEnds = new Set<string>(), years = new Map<string, number>();
  for (const { item, code, value, end, unit } of usable) {
    const kind = CONCEPTS[code].unit;
    // Figures in another currency are left out rather than mixed in.
    if ((kind === "money" && unit !== currency) || (kind === "perShare" && unit !== `${currency}/shares`)) continue;
    const into = item.period_type === "annual" ? annual : item.period_type === "quarter" ? quarterly : item.period_type === "instant" ? instants : null;
    if (!into) continue;
    const accessions = Array.isArray(item.source_accessions) ? item.source_accessions : [];
    const values = into.get(end) ?? {};
    into.set(end, values);
    values[code] = {
      value: POSITIVE_CODES.has(code) ? Math.abs(value) : value, origin: "xbrl_warehouse",
      concept: typeof item.concept_qname === "string" && item.concept_qname ? item.concept_qname.slice(0, 200) : `derived:${String(item.derivation ?? "series")}`,
      accession: typeof accessions[0] === "string" ? accessions[0].slice(0, 128) : null,
    };
    if (into !== instants && ANCHORS.includes(code)) (into === annual ? annualEnds : quarterEnds).add(end);
    if (into === annual && Number.isInteger(item.fiscal_year)) years.set(end, item.fiscal_year as number);
  }
  for (const [end, values] of instants) {
    if (annual.has(end)) annual.set(end, { ...values, ...annual.get(end) });
    if (quarterly.has(end) || !annual.has(end)) quarterly.set(end, { ...values, ...quarterly.get(end) });
    else quarterly.set(end, { ...values });
  }
  const numbered = (periods: ReturnType<typeof periodsFrom>) => periods.map((p) => ({ ...p, fiscal_year: years.get(p.period_end) ?? fiscalYear(p.period_end) }));
  return {
    currency,
    annual: numbered(periodsFrom(annual, annualEnds, ANNUAL_LIMIT, "xbrl_warehouse")),
    quarterly: periodsFrom(quarterly, quarterEnds, QUARTER_LIMIT, "xbrl_warehouse"),
  };
}

export async function warehouseStatements(warehouse: Warehouse, key: string): Promise<Statements> {
  return parseSeries(await warehouse.get(seriesPath(key)));
}
