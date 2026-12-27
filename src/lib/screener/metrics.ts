// One company's measures from its statements and price. Pure.
import { basisFrom } from "@/lib/calculator/basis";
import { multipleOf } from "@/lib/calculator/multiples";
import { value, type CanonicalCode, type Fundamentals } from "@/lib/fundamentals/contracts";
import type { Market } from "@/lib/fundamentals/market";
import { scoreQuality } from "@/lib/quality/score";
import type { Values } from "./fields";

export const DEFAULT_TAX = 0.21;
export const MIN_BETA_MONTHS = 24;
type Bar = { day: string; close: number };

const div = (top: number | null, bottom: number | null) => (top === null || bottom === null || bottom === 0 ? null : top / bottom);
const positive = (v: number | null) => (v !== null && v > 0 ? v : null);
const grew = (now: number | null, before: number | null) => (now === null || before === null || before <= 0 ? null : now / before - 1);

/** Slope of monthly returns against the benchmark's, over the months both have. */
export function beta(closes: Bar[], benchmark: Bar[]): number | null {
  const returns = (bars: Bar[]) => {
    const byMonth = new Map(bars.map((b) => [b.day.slice(0, 7), b.close]));
    const months = [...byMonth.keys()].sort();
    return new Map(months.slice(1).map((m, i) => [m, byMonth.get(m)! / byMonth.get(months[i])! - 1]));
  };
  const own = returns(closes), other = returns(benchmark);
  const pairs = [...own].flatMap(([m, r]) => (other.has(m) ? [[r, other.get(m)!] as const] : [])).slice(-60);
  if (pairs.length < MIN_BETA_MONTHS) return null;
  const mean = (i: 0 | 1) => pairs.reduce((s, p) => s + p[i], 0) / pairs.length;
  const x = mean(0), y = mean(1);
  const variance = pairs.reduce((s, p) => s + (p[1] - y) ** 2, 0);
  return variance ? pairs.reduce((s, p) => s + (p[0] - x) * (p[1] - y), 0) / variance : null;
}

export function metricsFrom(f: Fundamentals, market: Market, usdRate: number | null, benchmark: Bar[], turnaround: number | null = null): Values {
  const basis = basisFrom(f, market);
  const [now, before] = f.annual;
  const get = (code: CanonicalCode, p = now) => (p ? value(p, code) : null);
  // Ratios within the statements need no conversion; anything against the price uses the converted basis.
  const revenue = positive(get("revenue")), net = get("net_income"), equity = positive(get("stockholders_equity"));
  const cap = basis.shares ? basis.price * basis.shares : null;
  const rate = market.fx?.rate ?? 1;
  const converted = (code: CanonicalCode) => { const v = get(code); return v === null || !basis.convertible ? null : Math.abs(v) * rate; };
  // A negative multiple is kept: it ranks worst, and never passes an "at most" rule.
  const signed = (metric: number | null | undefined) => (cap === null || !metric ? null : cap / metric);
  const year = basis.years[0];
  const ev = cap === null || basis.debt === null || basis.cash === null ? null : cap + basis.debt - basis.cash - basis.shortTerm;
  const pe = signed(year?.netIncome), earningsGrowth = grew(net, get("net_income", before));
  const operating = get("operating_income"), tax = get("income_tax_expense");
  const actual = tax !== null && net !== null && net + tax > 0 ? tax / (net + tax) : null;
  const taxRate = actual !== null && actual >= 0 && actual <= 0.5 ? actual : DEFAULT_TAX;
  const debt = get("total_debt"), cash = get("cash_and_equivalents"), owned = get("stockholders_equity");
  const invested = debt === null || cash === null || owned === null ? null : positive(debt + owned - cash - (get("short_term_investments") ?? 0));
  const interest = get("interest_expense");
  return {
    price: market.price,
    market_cap: cap === null || usdRate === null ? null : cap * usdRate,
    pe,
    ps: multipleOf(basis, "ps"),
    pb: signed(year?.equity),
    ev_ebitda: ev === null || !year?.ebitda ? null : ev / year.ebitda,
    pfcf: signed(year?.freeCashFlow),
    peg: pe === null || !earningsGrowth ? null : pe < 0 || earningsGrowth < 0 ? -Math.abs(pe / (earningsGrowth * 100)) : pe / (earningsGrowth * 100),
    dividend_yield: div(converted("dividends_paid"), cap),
    payout_ratio: get("dividends_paid") === null || !net ? null : Math.abs(get("dividends_paid")!) / net,
    roe: div(net, equity),
    roic: operating === null || invested === null ? null : (operating * (1 - taxRate)) / invested,
    gross_margin: div(get("gross_profit"), revenue),
    operating_margin: div(operating, revenue),
    net_margin: div(net, revenue),
    fcf_margin: div(get("free_cash_flow"), revenue),
    debt_to_equity: div(debt, equity),
    current_ratio: div(get("total_current_assets"), positive(get("total_current_liabilities"))),
    interest_cover: div(operating, positive(interest === null ? null : Math.abs(interest))),
    revenue_growth: grew(get("revenue"), get("revenue", before)),
    earnings_growth: earningsGrowth,
    sbc_to_revenue: div(get("share_based_compensation"), revenue),
    buyback_yield: div(converted("share_repurchases"), cap),
    beta: beta(market.closes, benchmark),
    week52_position: market.high52 === null || market.low52 === null || market.high52 <= market.low52 ? null
      : Math.min(1, Math.max(0, (market.price - market.low52) / (market.high52 - market.low52))),
    turnaround,
    red_flags: scoreQuality(f).score,
  };
}
