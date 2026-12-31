// Walk-forward fitting: shifts are chosen on five past years, used on the next one, then rolled on.
// Only the joined years the settings never saw are reported.
import { returnsOf, sharpe } from "@/lib/indicators/performance";
import { monthsBefore } from "@/lib/market-data/price-series";
import { simulate, type Panel, type Rebalance, type Slot } from "./engine";

export const FIT_YEARS = 5;
export const SHIFT_BOUND = 0.5;

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number) => Math.min(SHIFT_BOUND, Math.max(-SHIFT_BOUND, v));

function candidate(start: Slot[], best: Slot[], random: () => number, local: boolean): Slot[] {
  return start.map((slot, i) => {
    const next = (from: number) => Math.round(clamp(local ? from + (random() - 0.5) * 0.2 : (random() - 0.5) * 2 * SHIFT_BOUND) * 100) / 100;
    return { base: slot.base, shifts: { rising: next(best[i].shifts.rising), falling: next(best[i].shifts.falling), sideways: next(best[i].shifts.sideways) } };
  });
}

export type FitOptions = { seed?: number; trials?: number; budgetMs?: number; clock?: () => number; periods?: number };

export function fitShifts(panel: Panel, slots: Slot[], rebalance: Rebalance, from: number, to: number, options: FitOptions = {}): { slots: Slot[]; trials: number; cut: boolean } {
  const { seed = 7, trials = 250, budgetMs = 2000, clock = Date.now, periods = 252 } = options;
  const random = seeded(seed + from), deadline = clock() + budgetMs;
  const score = (mix: Slot[]) => sharpe(returnsOf(simulate(panel, () => mix, rebalance, { from, to }).values), periods) ?? -Infinity;
  let best = slots, bestScore = score(slots), done = 1;
  for (; done < trials; done++) {
    if (clock() >= deadline) return { slots: best, trials: done, cut: true };
    const next = candidate(slots, best, random, done > trials / 2), value = score(next);
    if (value > bestScore) { best = next; bestScore = value; }
  }
  return { slots: best, trials: done, cut: false };
}

export type Window = { fit_from: string; fit_to: string; from: string; to: string; slots: Slot[] };

/** Index of the first day with five years of history behind it, or -1. */
export function firstTestDay(panel: Panel): number {
  return panel.days.findIndex((d) => monthsBefore(d, FIT_YEARS * 12) >= panel.days[0]);
}

export function walkForward(panel: Panel, slots: Slot[], rebalance: Rebalance, options: FitOptions = {}) {
  const start = firstTestDay(panel);
  if (start < 0 || panel.days.length - start < 20) return null;
  const windows: Window[] = [], byDay: Slot[][] = new Array(panel.days.length);
  const budget = options.budgetMs ?? 8000, count = Math.ceil((panel.days.length - start) / 252) + 1;
  let trials = 0, cut = false;
  for (let from = start; from < panel.days.length;) {
    const end = monthsBefore(panel.days[from], -12);
    let to = from;
    while (to < panel.days.length && panel.days[to] < end) to++;
    const since = monthsBefore(panel.days[from], FIT_YEARS * 12);
    const fitFrom = panel.days.findIndex((d) => d >= since);
    // Fitting reads days before `from` only.
    const fit = fitShifts(panel, slots, rebalance, fitFrom, from, { ...options, budgetMs: budget / count });
    trials += fit.trials; cut ||= fit.cut;
    for (let t = from; t < to; t++) byDay[t] = fit.slots;
    windows.push({ fit_from: panel.days[fitFrom], fit_to: panel.days[from - 1], from: panel.days[from], to: panel.days[to - 1], slots: fit.slots });
    from = to;
  }
  return { start, windows, trials, cut, simulation: simulate(panel, (t) => byDay[t], rebalance, { from: start }) };
}
