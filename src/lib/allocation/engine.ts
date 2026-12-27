// A base mix that shifts with the market trend. Weights set at the close of day t earn from day t+1.
import type { Regime } from "@/lib/markets/regime";

export const MAX_ASSETS = 8;
export const COST_BPS = 5;
export const REBALANCE = ["monthly", "quarterly", "yearly"] as const;
export type Rebalance = (typeof REBALANCE)[number];

export type Shifts = Record<Regime, number>;
/** Weights as fractions. The last slot of a mix is cash. */
export type Slot = { base: number; shifts: Shifts };

/** `prices[i][t]` is asset i on day t; every asset has every day. `regimes[t]` is read at the close of day t. */
export type Panel = { days: string[]; prices: number[][]; regimes: (Regime | null)[] };

export function targetWeights(slots: Slot[], regime: Regime | null): number[] {
  const raw = slots.map((s) => Math.max(0, s.base + (regime ? s.shifts[regime] : 0)));
  const total = raw.reduce((a, b) => a + b, 0);
  // Everything shifted to nothing means holding cash.
  return total > 1e-9 ? raw.map((w) => w / total) : slots.map((_, i) => (i === slots.length - 1 ? 1 : 0));
}

const periodOf = (day: string, rebalance: Rebalance) =>
  rebalance === "monthly" ? day.slice(0, 7) : rebalance === "yearly" ? day.slice(0, 4) : `${day.slice(0, 4)}-${Math.floor((Number(day.slice(5, 7)) - 1) / 3)}`;

export type Simulation = {
  values: number[];
  /** What is held after each day's close; the last slot is cash. */
  weights: number[][];
  turnover: number;
};

export function simulate(panel: Panel, slotsAt: (t: number) => Slot[], rebalance: Rebalance, options: { from?: number; to?: number; costBps?: number } = {}): Simulation {
  const from = options.from ?? 0, to = options.to ?? panel.days.length, cost = (options.costBps ?? COST_BPS) / 10_000;
  const values: number[] = [], weights: number[][] = [];
  let held = targetWeights(slotsAt(from), panel.regimes[from]), value = 1, turnover = 0, period = periodOf(panel.days[from], rebalance);
  values.push(value); weights.push(held);
  const assets = panel.prices.length;
  for (let t = from + 1; t < to; t++) {
    let change = 0;
    const grown = held.map((w, i) => {
      const r = i < assets ? panel.prices[i][t] / panel.prices[i][t - 1] - 1 : 0;
      change += w * r;
      return w * (1 + r);
    });
    value *= 1 + change;
    let next = grown.map((w) => w / (1 + change));
    const now = periodOf(panel.days[t], rebalance);
    if (now !== period) {
      period = now;
      const target = targetWeights(slotsAt(t), panel.regimes[t]);
      const traded = target.reduce((sum, w, i) => sum + Math.abs(w - next[i]), 0) / 2;
      value *= 1 - traded * cost;
      turnover += traded;
      next = target;
    }
    held = next;
    values.push(value); weights.push(held);
  }
  return { values, weights, turnover };
}
