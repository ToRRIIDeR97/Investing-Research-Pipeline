// Scoring, filtering, sorting, paging and CSV over stored rows. Pure.
import { originLabel, type FilingSource, type FundamentalsOrigin } from "@/lib/fundamentals/contracts";
import { METRIC_KEYS, METRICS, type MetricKey, type Values } from "./fields";
import { matches, type Rule } from "./rules";
import { scoreRows } from "./score";

export const PAGE_SIZE = 50;
export type StoredRow = {
  symbol: string; name: string; sector: string | null; industry: string | null; country: string | null; currency: string | null;
  origin: FundamentalsOrigin | null; filingSource: FilingSource | null; values: Values; error: string | null; updatedAt: string;
};
export type ResultRow = StoredRow & { statements: string };
export type Sort = { key: MetricKey | "company"; dir: "asc" | "desc" };

export function screen(rows: StoredRow[], rules: Rule[], sort: Sort) {
  const read = rows.filter((r) => r.origin !== null);
  const scores = scoreRows(read);
  const scored: ResultRow[] = read.map((r) => ({ ...r, values: { ...r.values, score: scores.get(r.symbol) ?? null }, statements: originLabel(r.origin!, r.filingSource) }));
  const found = scored.filter((r) => matches(r.values, rules));
  const sign = sort.dir === "asc" ? 1 : -1;
  found.sort((a, b) => {
    if (sort.key === "company") return a.name.localeCompare(b.name) * sign;
    const x = a.values[sort.key] ?? null, y = b.values[sort.key] ?? null;
    if (x === null || y === null) return x === y ? a.symbol.localeCompare(b.symbol) : x === null ? 1 : -1;
    return (x - y) * sign || a.symbol.localeCompare(b.symbol);
  });
  const updated = rows.filter((r) => r.origin !== null || r.error !== null).map((r) => r.updatedAt).sort();
  return {
    matches: found,
    checked: read.length,
    failed: rows.filter((r) => r.error !== null).length,
    waiting: rows.filter((r) => r.origin === null && r.error === null).length,
    total: rows.length,
    newest: updated.at(-1) ?? null,
    oldest: updated[0] ?? null,
  };
}

/** Text a spreadsheet would run as a formula gets a leading quote; every field is quoted. */
export function csvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows: ResultRow[]): string {
  const head = ["Symbol", "Company", "Sector", "Currency", ...METRIC_KEYS.map((k) => METRICS[k].label), "Statements", "Updated", "Last error"];
  const lines = rows.map((r) => [r.symbol, r.name, r.sector, r.currency, ...METRIC_KEYS.map((k) => r.values[k] ?? null), r.statements, r.updatedAt, r.error]);
  return [head, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
