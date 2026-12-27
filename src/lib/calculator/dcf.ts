// Discounted free cash flow, its inverse, and how it moves with the assumptions. Pure.
import type { Basis } from "./basis";

export type Assumptions = { growth: number; rate: number; terminal: number; years: number };
export type Bridge = { fcf: number; cash: number; debt: number; shares: number };

export const MIN_SPREAD = 0.01;
export const DEFAULT_RATE = 0.1, DEFAULT_TERMINAL = 0.025, DEFAULT_YEARS = 10, MIN_GROWTH = 0.03, MAX_GROWTH = 0.3, MAX_SWING = 0.1;

/** Why no cash-flow value can be worked out, or the figures it needs. */
export function bridgeFrom(basis: Basis): { bridge: Bridge } | { reason: string; loses: boolean } {
  const fcf = basis.years[0]?.freeCashFlow ?? null;
  const no = (reason: string, loses = false) => ({ reason, loses });
  if (!basis.convertible) return no("The statements can’t be converted into the currency the shares trade in.");
  if (fcf === null) return no("Free cash flow isn’t reported for the latest year.");
  if (fcf <= 0) return no("Free cash flow was negative last year, so a cash-flow value isn’t meaningful. Use the break-even model below.", true);
  if (basis.cash === null) return no("Cash isn’t reported on the latest balance sheet.");
  if (basis.debt === null) return no("Total debt isn’t reported, so the value can’t be moved from the business to the shares.");
  if (!basis.shares) return no("The number of shares isn’t reported.");
  return { bridge: { fcf, cash: basis.cash + basis.shortTerm, debt: basis.debt, shares: basis.shares } };
}

/** Value per share, or null when the discount rate is too close to the long-run growth. */
export function perShare({ fcf, cash, debt, shares }: Bridge, { growth, rate, terminal, years }: Assumptions): number | null {
  if (rate - terminal < MIN_SPREAD - 1e-9 || shares <= 0 || years < 1) return null;
  let flow = fcf, value = 0;
  for (let t = 1; t <= years; t++) { flow *= 1 + growth; value += flow / (1 + rate) ** t; }
  value += (flow * (1 + terminal)) / (rate - terminal) / (1 + rate) ** years;
  return (value + cash - debt) / shares;
}

/** The yearly growth that gives today's price, or null when none between −50% and 100% does. */
export function impliedGrowth(bridge: Bridge, price: number, assumptions: Assumptions): number | null {
  const at = (growth: number) => perShare(bridge, { ...assumptions, growth });
  let low = -0.5, high = 1;
  const first = at(low), last = at(high);
  if (first === null || last === null || price < first || price > last) return null;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (at(middle)! < price) low = middle; else high = middle;
  }
  return (low + high) / 2;
}

export function sensitivity(bridge: Bridge, a: Assumptions) {
  const rates = [-0.02, -0.01, 0, 0.01, 0.02].map((d) => a.rate + d), terminals = [-0.005, 0, 0.005].map((d) => a.terminal + d);
  return { terminals, rows: rates.map((rate) => ({ rate, values: terminals.map((terminal) => perShare(bridge, { ...a, rate, terminal })) })) };
}

const median = (values: number[]) => {
  const sorted = [...values].sort((x, y) => x - y), half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};
/** Yearly growth of a newest-first series, only between two positive years. */
export function yearlyGrowth(newestFirst: (number | null)[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < newestFirst.length; i++) {
    const now = newestFirst[i], before = newestFirst[i + 1];
    if (now !== null && before !== null && now > 0 && before > 0) out.push(now / before - 1);
  }
  return out;
}
const spread = (values: number[]) => {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1));
};

export type Defaults = Assumptions & { from: string; swing: number };
export function defaultsFrom(basis: Basis): Defaults {
  const years = basis.years.slice(0, 6);
  const cash = yearlyGrowth(years.map((y) => y.freeCashFlow)), sales = yearlyGrowth(years.map((y) => y.revenue));
  const [used, from] = cash.length ? [cash, "the middle yearly growth of free cash flow"] : sales.length ? [sales, "the middle yearly growth of revenue"] : [[], "a floor, as there is no history"];
  const growth = Math.min(MAX_GROWTH, Math.max(MIN_GROWTH, used.length ? median(used) : MIN_GROWTH));
  return { growth, rate: DEFAULT_RATE, terminal: DEFAULT_TERMINAL, years: DEFAULT_YEARS, from, swing: Math.min(MAX_SWING, 0.75 * spread(used)) };
}

export function scenarios(bridge: Bridge, a: Assumptions, swing: number) {
  return ([["Slower", -swing], ["As set", 0], ["Faster", swing]] as const).map(([name, d]) => ({ name, growth: a.growth + d, value: perShare(bridge, { ...a, growth: a.growth + d }) }));
}

/** Small seeded generator (mulberry32), so the same inputs always give the same range. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 1,000 draws around the assumptions: growth varies with the company's history, the rates by up to 1 and 0.5 points. */
export function monteCarlo(bridge: Bridge, a: Assumptions, swing: number, draws = 1000, seed = 1): { low: number; middle: number; high: number } | null {
  const random = seeded(seed), values: number[] = [];
  for (let i = 0; i < draws; i++) {
    const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    const value = perShare(bridge, { growth: Math.max(-0.5, a.growth + normal * Math.max(swing, 0.01)), rate: a.rate + (random() * 2 - 1) * 0.01, terminal: a.terminal + (random() - 0.5) * 0.01, years: a.years });
    if (value !== null) values.push(value);
  }
  if (values.length < draws / 2) return null;
  values.sort((x, y) => x - y);
  const at = (q: number) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  return { low: at(0.1), middle: at(0.5), high: at(0.9) };
}

export { median };
