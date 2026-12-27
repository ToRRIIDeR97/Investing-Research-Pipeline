// The one definition of every performance figure shown anywhere in the app.
import { sampleStdev } from "./index";

export type Point = { day: string; value: number };

export const TRADING_PERIODS = 252;
export const CRYPTO_PERIODS = 365;
/** A series made only of crypto trades every day; anything mixed with exchange-traded assets uses trading days. */
export const periodsPerYear = (cryptoOnly: boolean) => (cryptoOnly ? CRYPTO_PERIODS : TRADING_PERIODS);

export function returnsOf(values: number[]): number[] {
  return values.slice(1).map((v, i) => (values[i] > 0 ? v / values[i] - 1 : 0));
}

export function cagr(points: Point[]): number | null {
  if (points.length < 2) return null;
  const first = points[0], last = points[points.length - 1];
  const days = (Date.parse(last.day) - Date.parse(first.day)) / 86_400_000;
  if (!(days > 0) || !(first.value > 0) || !(last.value >= 0)) return null;
  return (last.value / first.value) ** (365.25 / days) - 1;
}

export function volatility(returns: number[], periods = TRADING_PERIODS): number | null {
  const sd = sampleStdev(returns);
  return sd === null ? null : sd * Math.sqrt(periods);
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/** rf is a yearly rate. */
export function sharpe(returns: number[], periods = TRADING_PERIODS, rf = 0): number | null {
  const excess = returns.map((r) => r - rf / periods), sd = sampleStdev(excess);
  return sd === null || sd < 1e-12 ? null : (Math.sqrt(periods) * mean(excess)) / sd;
}

export function sortino(returns: number[], periods = TRADING_PERIODS, rf = 0): number | null {
  if (returns.length < 2) return null;
  const excess = returns.map((r) => r - rf / periods);
  const downside = Math.sqrt(mean(excess.map((r) => Math.min(r, 0) ** 2)));
  return downside < 1e-12 ? null : (Math.sqrt(periods) * mean(excess)) / downside;
}

/** The worst fall from a running high, as a negative fraction (0 when it never fell). */
export function maxDrawdown(values: number[]): number | null {
  if (values.length < 2) return null;
  let peak = values[0], worst = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    if (peak > 0) worst = Math.min(worst, v / peak - 1);
  }
  return worst;
}

export function calmar(points: Point[]): number | null {
  const growth = cagr(points), fall = maxDrawdown(points.map((p) => p.value));
  return growth === null || fall === null || fall === 0 ? null : growth / Math.abs(fall);
}

/** `trips` are the returns of completed round trips, after fees. */
export function winRate(trips: number[]): number | null {
  return trips.length ? trips.filter((r) => r > 0).length / trips.length : null;
}

export function profitFactor(trips: number[]): number | null {
  const gains = trips.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const losses = -trips.filter((r) => r < 0).reduce((a, b) => a + b, 0);
  return losses > 0 ? gains / losses : null;
}

export type Summary = { cagr: number | null; volatility: number | null; sharpe: number | null; sortino: number | null; max_drawdown: number | null; calmar: number | null };

export function summarise(points: Point[], periods = TRADING_PERIODS, rf = 0): Summary {
  const values = points.map((p) => p.value), returns = returnsOf(values);
  return { cagr: cagr(points), volatility: volatility(returns, periods), sharpe: sharpe(returns, periods, rf), sortino: sortino(returns, periods, rf),
    max_drawdown: maxDrawdown(values), calmar: calmar(points) };
}
