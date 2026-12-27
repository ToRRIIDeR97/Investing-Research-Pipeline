import { periodsPerYear, profitFactor, summarise, winRate, type Summary } from "@/lib/indicators/performance";
import type { Ohlcv } from "@/lib/indicators";
import { STRATEGIES, type Params, type Position, type Strategy } from "./signals";

/** Days needed before any rule is compared, so every one starts with the same history behind it. */
export const WARM_UP = 200;

export type Run = Summary & {
  round_trips: number;
  win_rate: number | null;
  profit_factor: number | null;
  time_invested: number;
  points: { day: string; value: number }[];
};

/** Trades at the close that gives the signal; that position first earns on the next day. Costs apply to each change. */
export function backtest(bars: Ohlcv[], positions: Position[], from: number, to: number, costBps: number, periods = 252): Run {
  const cost = costBps / 10_000, points: Run["points"] = [], trips: number[] = [];
  let value = 1, held = 0, entry: number | null = null, invested = 0;
  for (let t = from; t < to; t++) {
    if (t > from && held) { value *= bars[t].close / bars[t - 1].close; invested++; }
    const next = positions[t];
    if (next !== held) {
      if (next) entry = value;
      value *= 1 - cost;
      if (!next && entry !== null) { trips.push(value / entry - 1); entry = null; }
      held = next;
    }
    points.push({ day: bars[t].day, value });
  }
  // The summary is measured from the unit put in, so the first cost counts.
  const summary = summarise([{ day: bars[from].day, value: 1 }, ...points.slice(1)], periods);
  return { ...summary, round_trips: trips.length, win_rate: winRate(trips), profit_factor: profitFactor(trips),
    time_invested: to - from > 1 ? invested / (to - from - 1) : 0, points };
}

export type Signal = "Buy at last close" | "Sell at last close" | "Holding" | "Out";
export const signalOf = (positions: Position[]): Signal => {
  const now = positions.at(-1), before = positions.at(-2);
  return now ? (before ? "Holding" : "Buy at last close") : before ? "Sell at last close" : "Out";
};

/** The settings with the best Sharpe ratio on the training days. Later days are never read. */
export function choose(strategy: Strategy, bars: Ohlcv[], from: number, split: number, costBps: number, periods: number): Params {
  const train = bars.slice(0, split);
  let best = strategy.defaults, score = backtest(train, strategy.positions(train, best), from, split, costBps, periods).sharpe ?? -Infinity;
  for (const params of strategy.grid) {
    const s = backtest(train, strategy.positions(train, params), from, split, costBps, periods).sharpe ?? -Infinity;
    if (s > score) { best = params; score = s; }
  }
  return best;
}

export type StrategyResult = Run & {
  id: string; name: string; rule: string; signal: Signal;
  /** Present after a search: the same settings on the days used to choose them and on the days kept back. */
  split: { chosen_on: Omit<Run, "points">; kept_back: Omit<Run, "points"> } | null;
};

const withoutPoints = (run: Run): Omit<Run, "points"> => {
  const rest: Partial<Run> = { ...run };
  delete rest.points;
  return rest as Omit<Run, "points">;
};
const thin = <T,>(rows: T[]) => rows.filter((_, i) => i % 5 === 0 || i === rows.length - 1);

export function testStrategies(bars: Ohlcv[], options: { costBps: number; search: boolean; cryptoOnly?: boolean }) {
  const from = WARM_UP, to = bars.length, periods = periodsPerYear(options.cryptoOnly ?? false);
  const split = options.search ? from + Math.floor((to - from) * 0.7) : null;
  const strategies: StrategyResult[] = STRATEGIES.map((strategy) => {
    const params = split === null || !strategy.grid.length ? strategy.defaults : choose(strategy, bars, from, split, options.costBps, periods);
    const positions = strategy.positions(bars, params);
    const run = backtest(bars, positions, from, to, options.costBps, periods);
    return { ...run, points: thin(run.points), id: strategy.id, name: strategy.name, rule: strategy.rule(params), signal: signalOf(positions),
      split: split === null ? null : {
        chosen_on: withoutPoints(backtest(bars, positions, from, split, options.costBps, periods)),
        kept_back: withoutPoints(backtest(bars, positions, split - 1, to, options.costBps, periods)),
      } };
  });
  const always = bars.map((): Position => 1);
  const hold = backtest(bars, always, from, to, options.costBps, periods);
  return {
    from: bars[from].day, to: bars[to - 1].day, split_day: split === null ? null : bars[split].day, strategies,
    hold: { ...hold, points: thin(hold.points), kept_back: split === null ? null : withoutPoints(backtest(bars, always, split - 1, to, options.costBps, periods)) },
  };
}
