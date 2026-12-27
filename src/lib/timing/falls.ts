// Falls of 10% or more from a running high, each ending on a 5% rebound.
// One pass, left to right: nothing about day i reads a later day.

export const FALL_START = 0.1;
export const FALL_END_REBOUND = 0.05;
const MIN_PAST_FALLS = 3;

export type Fall = { peak_day: string; trough_day: string; end_day: string; depth: number };
export type FallDay = {
  day: string;
  /** Distance below the running high of the current episode, as a positive fraction. */
  current: number;
  /** Mean depth of the falls that had already ended before this day. */
  usual: number | null;
  past_falls: number;
  /** 0-100; null with fewer than 3 past falls or a fall under 10%. */
  score: number | null;
};

export function fallHistory(bars: { day: string; close: number }[]): { falls: Fall[]; days: FallDay[] } {
  const falls: Fall[] = [], days: FallDay[] = [];
  let peak = 0, peakDay = "", trough = 0, troughDay = "", falling = false, sum = 0;
  for (const { day, close } of bars) {
    const usual = falls.length ? sum / falls.length : null, past = falls.length;
    if (!falling && close > peak) { peak = close; peakDay = day; }
    if (!falling && close <= peak * (1 - FALL_START)) { falling = true; trough = close; troughDay = day; }
    let ended = false;
    if (falling) {
      if (close < trough) { trough = close; troughDay = day; }
      else if (close >= trough * (1 + FALL_END_REBOUND)) ended = true;
    }
    const current = peak > 0 ? Math.max(0, 1 - close / peak) : 0;
    const score = past >= MIN_PAST_FALLS && usual && current >= FALL_START - 1e-12 ? Math.min(100, (current / usual) * 100) : null;
    days.push({ day, current, usual, past_falls: past, score });
    if (ended) {
      const depth = 1 - trough / peak;
      falls.push({ peak_day: peakDay, trough_day: troughDay, end_day: day, depth });
      sum += depth;
      falling = false;
      peak = close; peakDay = day;
    }
  }
  return { falls, days };
}
