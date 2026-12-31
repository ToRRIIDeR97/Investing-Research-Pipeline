// What the calculator works from: the newest filed figures, turned into the listing's currency.
import { value, type CanonicalCode, type FundamentalPeriod, type Fundamentals } from "@/lib/fundamentals/contracts";
import type { Market } from "@/lib/fundamentals/market";

/** One fiscal year, in the listing currency. */
export type Year = {
  end: string;
  revenue: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  freeCashFlow: number | null;
  equity: number | null;
  ebitda: number | null;
  shares: number | null;
};

export type Basis = {
  symbol: string;
  currency: string;
  price: number;
  priceDay: string;
  /** Newest year first. */
  years: Year[];
  shares: number | null;
  cash: number | null;
  shortTerm: number;
  debt: number | null;
  /** Said under the answer: currency conversion and anything assumed. */
  notes: string[];
  /** False when the statements can't be turned into the listing currency. */
  convertible: boolean;
};

const distance = (a: number, b: number) => Math.abs(Math.log(a / b));

/** Older share counts filed before a split are restated to today's basis when that brings them closer to today's count. */
function onTodaysShares(shares: number | null, end: string, splits: Market["splits"], newest: number | null): number | null {
  if (shares === null || newest === null) return shares;
  const factor = splits.filter((s) => s.day > end).reduce((all, s) => all * s.factor, 1);
  return factor !== 1 && distance(shares * factor, newest) < distance(shares, newest) ? shares * factor : shares;
}

export function basisFrom(f: Fundamentals, market: Market): Basis {
  const rate = market.fx?.rate ?? 1;
  const money = (p: FundamentalPeriod | undefined, code: CanonicalCode) => {
    const v = p ? value(p, code) : null;
    return v === null ? null : v * rate;
  };
  // Balance sheet and share counts from the newest period that has them, quarter or year.
  const recent = [...f.quarterly, ...f.annual].sort((a, b) => b.period_end.localeCompare(a.period_end));
  const sheet = recent.find((p) => value(p, "cash_and_equivalents") !== null && value(p, "total_debt") !== null) ?? recent.find((p) => value(p, "cash_and_equivalents") !== null);
  const counted = recent.find((p) => value(p, "shares_outstanding") !== null);
  const shares = counted ? value(counted, "shares_outstanding") : f.annual.map((p) => value(p, "diluted_shares")).find((v) => v !== null) ?? null;
  const years = f.annual.map((p) => {
    const operating = money(p, "operating_income"), worn = money(p, "depreciation_amortization");
    return {
      end: p.period_end, revenue: money(p, "revenue"), operatingIncome: operating, netIncome: money(p, "net_income"),
      freeCashFlow: money(p, "free_cash_flow"), equity: money(p, "stockholders_equity"),
      ebitda: operating === null || worn === null ? null : operating + worn,
      shares: onTodaysShares(value(p, "diluted_shares") ?? value(p, "shares_outstanding"), p.period_end, market.splits, shares),
    };
  });
  const notes: string[] = [];
  if (market.fx) notes.push(`Statements are in ${market.fx.from} and the shares trade in ${market.fx.to}; converted at ${market.fx.rate.toPrecision(4)} (${market.fx.day}).`);
  if (market.fxMissing) notes.push(`Statements are in ${f.currency} and the shares trade in ${market.currency}, and no exchange rate could be read, so there is no value per share.`);
  const shortTerm = money(sheet, "short_term_investments");
  if (sheet && shortTerm === null) notes.push("No short-term investments are reported, so only cash is added.");
  return {
    symbol: f.symbol, currency: market.currency, price: market.price, priceDay: market.day, years,
    shares: market.fxMissing ? null : shares,
    cash: money(sheet, "cash_and_equivalents"), shortTerm: shortTerm ?? 0, debt: money(sheet, "total_debt"),
    notes, convertible: !market.fxMissing,
  };
}
