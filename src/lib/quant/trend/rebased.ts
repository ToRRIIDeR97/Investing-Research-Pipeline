export function rebased(bars: { day: string; close: number }[], days = 252): { day: string; value: number }[] {
  const window = bars.slice(-days);
  const base = window[0]?.close;
  if (!base) return [];
  return window.map((b) => ({ day: b.day, value: (b.close / base) * 100 }));
}
