// A 0–5 score: where a company sits among the others checked, by group of measures. Pure.
import { metricInfo, type MetricKey, type Values } from "./fields";

export const MIN_UNIVERSE = 5;
export const MIN_SECTOR = 10;
export const GROUPS: { weight: number; metrics: MetricKey[] }[] = [
  { weight: 0.2, metrics: ["pe", "pfcf", "peg", "ev_ebitda"] },
  { weight: 0.15, metrics: ["revenue_growth", "earnings_growth"] },
  { weight: 0.15, metrics: ["roe", "roic", "net_margin", "fcf_margin", "gross_margin", "operating_margin"] },
  { weight: 0.15, metrics: ["debt_to_equity", "current_ratio", "interest_cover"] },
  { weight: 0.125, metrics: ["sbc_to_revenue", "buyback_yield", "roic"] },
  { weight: 0.125, metrics: ["dividend_yield", "payout_ratio"] },
];

/** Higher is always better here. */
function goodness(key: MetricKey, v: number): number {
  const info = metricInfo(key);
  if (info.negativeWorst && v < 0) return -Infinity;
  return info.better === "lower" ? -v : v;
}

type Row = { symbol: string; sector: string | null; values: Values };

export function scoreRows(rows: Row[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const sectors = new Map<string, Row[]>();
  for (const row of rows) if (row.sector) sectors.set(row.sector, [...(sectors.get(row.sector) ?? []), row]);
  for (const row of rows) {
    const sector = row.sector ? sectors.get(row.sector)! : [];
    const peers = sector.length >= MIN_SECTOR ? sector : rows;
    const rank = (key: MetricKey): number | null => {
      const own = row.values[key];
      if (own === null || own === undefined) return null;
      const mine = goodness(key, own);
      const all = peers.flatMap((p) => { const v = p.values[key]; return v === null || v === undefined ? [] : [goodness(key, v)]; });
      if (all.length < 2) return null;
      const worse = all.filter((v) => v < mine).length, same = all.filter((v) => v === mine).length;
      return ((worse + (same - 1) / 2) / (all.length - 1)) * 5;
    };
    let total = 0, weight = 0;
    for (const group of GROUPS) {
      const ranks = group.metrics.map(rank).filter((v): v is number => v !== null);
      if (!ranks.length) continue;
      total += (ranks.reduce((s, v) => s + v, 0) / ranks.length) * group.weight;
      weight += group.weight;
    }
    out.set(row.symbol, rows.length < MIN_UNIVERSE || !weight ? null : total / weight);
  }
  return out;
}
