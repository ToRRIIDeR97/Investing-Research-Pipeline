import { metricInfo, type MetricKey } from "./fields";

/** Which columns hold the better figure; none when fewer than two can be compared or all are equal. */
export function bestOf(metric: MetricKey, values: (number | null)[]): Set<number> {
  const { better, negativeWorst } = metricInfo(metric);
  if (!better) return new Set();
  const good = values.map((v) => (v === null || (negativeWorst && v < 0) ? null : better === "lower" ? -v : v));
  const known = good.filter((v): v is number => v !== null);
  if (values.filter((v) => v !== null).length < 2 || !known.length) return new Set();
  const top = Math.max(...known);
  const winners = new Set(good.flatMap((v, i) => (v === top ? [i] : [])));
  return winners.size === values.filter((v) => v !== null).length ? new Set() : winners;
}

/** Compare's order. Every measure appears once. */
export const METRIC_GROUPS: { title: string; keys: MetricKey[] }[] = [
  { title: "Price", keys: ["score", "price", "market_cap", "pe", "ps", "pb", "ev_ebitda", "pfcf", "peg"] },
  { title: "Growth", keys: ["revenue_growth", "earnings_growth", "turnaround"] },
  { title: "Returns and margins", keys: ["roe", "roic", "gross_margin", "operating_margin", "net_margin", "fcf_margin"] },
  { title: "Debt and safety", keys: ["debt_to_equity", "current_ratio", "interest_cover", "red_flags"] },
  { title: "Paid to shareholders", keys: ["dividend_yield", "payout_ratio", "buyback_yield", "sbc_to_revenue"] },
  { title: "Share price", keys: ["beta", "week52_position"] },
];
