// Price against the company's own past multiples, and against companies the reader picks. Pure.
import { median } from "./dcf";
import type { Basis, Year } from "./basis";

export type Multiple = "pe" | "pfcf" | "pb" | "ps" | "ev_ebitda" | "ev_revenue";
export const MULTIPLE_NAMES: Record<Multiple, string> = {
  pe: "Price to earnings", pfcf: "Price to free cash flow", pb: "Price to book", ps: "Price to sales", ev_ebitda: "Value to EBITDA", ev_revenue: "Value to revenue",
};
const METRIC: Record<Multiple, keyof Year> = { pe: "netIncome", pfcf: "freeCashFlow", pb: "equity", ps: "revenue", ev_ebitda: "ebitda", ev_revenue: "revenue" };
const enterprise = (m: Multiple) => m === "ev_ebitda" || m === "ev_revenue";

/** Today's multiple, or null when a part is missing or the figure isn't positive. */
export function multipleOf(basis: Basis, m: Multiple): number | null {
  const metric = basis.years[0]?.[METRIC[m]] as number | null | undefined;
  if (!metric || metric <= 0 || !basis.shares) return null;
  let worth = basis.price * basis.shares;
  if (enterprise(m)) {
    if (basis.debt === null || basis.cash === null) return null;
    worth += basis.debt - basis.cash - basis.shortTerm;
  }
  return worth > 0 ? worth / metric : null;
}

/** The share price a multiple implies for this company's latest figure. */
export function priceAt(basis: Basis, m: Multiple, multiple: number): number | null {
  const metric = basis.years[0]?.[METRIC[m]] as number | null | undefined;
  if (!metric || metric <= 0 || !basis.shares || multiple <= 0) return null;
  let worth = multiple * metric;
  if (enterprise(m)) {
    if (basis.debt === null || basis.cash === null) return null;
    worth += basis.cash + basis.shortTerm - basis.debt;
  }
  return worth > 0 ? worth / basis.shares : null;
}

export type OwnHistory = { multiple: Multiple; years: number; low: number | null; usual: number; high: number | null };
/** Mean ±1σ of the multiples at up to five year-ends, each applied to the latest figure. */
export function ownHistory(basis: Basis, closes: { day: string; close: number }[]): OwnHistory[] {
  const priceAtEnd = (end: string) => {
    // Monthly bars are dated at the start of their month, so the year-end month is the last one not after it.
    const bar = closes.filter((c) => c.day <= end).at(-1);
    return bar && Date.parse(end) - Date.parse(bar.day) <= 45 * 86_400_000 ? bar.close : null;
  };
  return (["pe", "pfcf", "pb", "ps"] as const).flatMap((m) => {
    const past = basis.years.slice(0, 5).flatMap((year) => {
      const price = priceAtEnd(year.end), metric = year[METRIC[m]] as number | null;
      return price !== null && year.shares && metric !== null && metric > 0 ? [(price * year.shares) / metric] : [];
    });
    if (past.length < 2) return [];
    const mean = past.reduce((s, v) => s + v, 0) / past.length;
    const sigma = Math.sqrt(past.reduce((s, v) => s + (v - mean) ** 2, 0) / (past.length - 1));
    const usual = priceAt(basis, m, mean);
    return usual === null ? [] : [{ multiple: m, years: past.length, low: priceAt(basis, m, mean - sigma), usual, high: priceAt(basis, m, mean + sigma) }];
  });
}

export const PEER_WEIGHTS: Partial<Record<Multiple, number>> = { ev_ebitda: 0.3, ev_revenue: 0.25, pe: 0.2, ps: 0.15, pb: 0.1 };

const quantile = (sorted: number[], q: number) => {
  const at = (sorted.length - 1) * q, low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
};
/** With more than three figures, those past 1.5 interquartile ranges are left out. */
export function withoutOutliers(values: number[]): number[] {
  if (values.length <= 3) return values;
  const sorted = [...values].sort((a, b) => a - b), q1 = quantile(sorted, 0.25), q3 = quantile(sorted, 0.75), reach = 1.5 * (q3 - q1);
  return sorted.filter((v) => v >= q1 - reach && v <= q3 + reach);
}

export type PeerResult = { rows: { multiple: Multiple; median: number; peers: number; value: number | null }[]; value: number | null };
export function againstPeers(basis: Basis, peers: Basis[]): PeerResult {
  const rows = (Object.keys(PEER_WEIGHTS) as Multiple[]).flatMap((m) => {
    const values = withoutOutliers(peers.map((p) => multipleOf(p, m)).filter((v): v is number => v !== null));
    return values.length ? [{ multiple: m, median: median(values), peers: values.length, value: priceAt(basis, m, median(values)) }] : [];
  });
  const usable = rows.filter((r) => r.value !== null);
  const weight = usable.reduce((s, r) => s + PEER_WEIGHTS[r.multiple]!, 0);
  return { rows, value: weight ? usable.reduce((s, r) => s + r.value! * PEER_WEIGHTS[r.multiple]!, 0) / weight : null };
}
