// When a loss-making company would make money, on the reader's own path. Dilution is not modelled.
import type { Basis } from "./basis";

export type Path = { growth: number; targetMargin: number; years: number };
export type Breakeven = {
  startMargin: number;
  rows: { year: number; revenue: number; margin: number; operatingIncome: number }[];
  firstProfitable: number | null;
  /** Years the cash on hand lasts at last year's rate of burn; null when the company isn't burning cash. */
  runway: number | null;
};

export function breakeven(basis: Basis, { growth, targetMargin, years }: Path): Breakeven | null {
  const last = basis.years[0];
  if (!last || last.revenue === null || last.revenue <= 0 || last.operatingIncome === null) return null;
  const startMargin = last.operatingIncome / last.revenue;
  const rows = [];
  let revenue = last.revenue;
  for (let year = 1; year <= years; year++) {
    revenue *= 1 + growth;
    const margin = startMargin + ((targetMargin - startMargin) * year) / years;
    rows.push({ year, revenue, margin, operatingIncome: revenue * margin });
  }
  const burn = last.freeCashFlow;
  return { startMargin, rows, firstProfitable: rows.find((r) => r.operatingIncome > 0)?.year ?? null,
    runway: burn !== null && burn < 0 && basis.cash !== null ? (basis.cash + basis.shortTerm) / -burn : null };
}
