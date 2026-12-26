import { FINANCIAL_STATEMENTS, type FinancialStatement } from "./contracts";

type Row = Record<string, any>;
export interface StatementTable { unit: string; columns: string[]; rows: (string | number | null)[][] }
export type StatementLines = Record<FinancialStatement, StatementTable>;

const MAX_LINES = 60;
const QUARTERS = 8;
const YEARS = 5;

const isMoney = (row: Row) => /^[A-Z]{3}$/.test(String(row.unit ?? ""));
const periodOf = (row: Row) => row.periodicity === "annual" ? `FY${row.fiscal_year}` : `${row.fiscal_year}Q${row.fiscal_quarter}`;
const order = (row: Row) => Number(row.metadata_json?.statement_order ?? Number.MAX_SAFE_INTEGER);
const newer = (a: Row, b: Row) => Number(a.restatement_version ?? 0) - Number(b.restatement_version ?? 0)
  || String(a.available_at ?? "").localeCompare(String(b.available_at ?? ""));

export function buildStatementLines(observations: Row[], cutoff: string): StatementLines {
  const usable = observations.filter((row) => !row.segment && !row.geography && !row.metadata_json?.dimensions
    && typeof row.value_numeric === "number" && Number.isFinite(row.value_numeric)
    && (row.periodicity === "annual" || (row.periodicity === "quarterly" && Number.isInteger(row.fiscal_quarter)))
    && (!row.available_at || String(row.available_at).slice(0, 10) <= cutoff));
  const table = (statement: FinancialStatement): StatementTable => {
    const rows = usable.filter((row) => row.metadata_json?.statement === statement);
    const money = rows.find(isMoney);
    const recent = (periodicity: string, count: number) => [...new Map(rows.filter((row) => row.periodicity === periodicity)
      .map((row) => [periodOf(row), Number(row.fiscal_year) * 10 + Number(row.fiscal_quarter ?? 0)] as const))]
      .sort((a, b) => a[1] - b[1]).slice(-count).map(([period]) => period);
    const periods = [...recent("annual", YEARS), ...recent("quarterly", QUARTERS)];
    const shown = new Set(periods);
    const lines = new Map<string, { label: string; order: number; cells: Map<string, Row> }>();
    for (const row of rows) {
      const period = periodOf(row);
      if (!shown.has(period)) continue;
      const line = lines.get(row.metric_key) ?? { label: String(row.metadata_json?.statement_label ?? row.metric_key), order: order(row), cells: new Map<string, Row>() };
      const kept = line.cells.get(period);
      if (!kept || newer(row, kept) > 0) line.cells.set(period, row);
      if (order(row) < line.order) line.order = order(row);
      lines.set(row.metric_key, line);
    }
    const ranked = [...lines].sort((a, b) => b[1].cells.size - a[1].cells.size || a[1].order - b[1].order).slice(0, MAX_LINES)
      .sort((a, b) => a[1].order - b[1].order);
    return { unit: money ? `${money.unit} millions, except per-share amounts and counts` : "as reported",
      columns: ["key", "line", ...periods],
      rows: ranked.map(([key, line]) => [key, line.label, ...periods.map((period) => {
        const cell = line.cells.get(period);
        return cell ? isMoney(cell) ? Number((cell.value_numeric / 1e6).toFixed(1)) : cell.value_numeric : null;
      })]) };
  };
  return Object.fromEntries(FINANCIAL_STATEMENTS.map((statement) => [statement, table(statement)])) as StatementLines;
}
