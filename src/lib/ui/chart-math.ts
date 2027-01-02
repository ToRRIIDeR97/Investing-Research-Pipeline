export type CaseValues = { bear: number | null; base: number | null; bull: number | null };

const MINUS = "−";

export function formatGap(r: number | null | undefined): string {
  if (r === null || r === undefined || !Number.isFinite(r)) return "—";
  const pct = Math.abs(r) * 100;
  const text = Math.abs(r) < 0.1 ? pct.toFixed(1) : String(Math.round(pct));
  if (Number(text) === 0) return "0%";
  return `${r < 0 ? MINUS : "+"}${text}%`;
}

export function gapPct(value: number | null | undefined, price: number | null | undefined): number | null {
  if (value === null || value === undefined || price === null || price === undefined) return null;
  if (!Number.isFinite(value) || !Number.isFinite(price) || price <= 0) return null;
  return value / price - 1;
}

export function blendValue(values: CaseValues, t: number): number | null {
  const { bear, base, bull } = values;
  if (bear === null || base === null || bull === null) return null;
  const w = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0.5));
  return 0.5 * base + 0.5 * (1 - w) * bear + 0.5 * w * bull;
}

export function nearestIndex(x: number, n: number, left: number, right: number): number {
  if (n <= 0) return -1;
  if (n === 1 || right === left) return 0;
  const i = Math.round(((x - left) / (right - left)) * (n - 1));
  return Math.min(n - 1, Math.max(0, i));
}

export function cursorStep(i: number, key: string, n: number): number {
  if (n <= 0) return i;
  const clamp = (v: number) => Math.min(n - 1, Math.max(0, v));
  switch (key) {
    case "ArrowLeft": return clamp(i - 1);
    case "ArrowRight": return clamp(i + 1);
    case "Home": return 0;
    case "End": return n - 1;
    case "PageUp": return clamp(i - 10);
    case "PageDown": return clamp(i + 10);
    default: return i;
  }
}

export function donutSegments(counts: readonly number[], gap: number): { start: number; length: number }[] {
  const total = counts.reduce((sum, c) => sum + Math.max(0, c), 0);
  if (!counts.length || total <= 0) return [];
  let start = 0;
  return counts.map((count) => {
    const share = Math.max(0, count) / total;
    const segment = { start, length: Math.max(0, share - gap) };
    start += share;
    return segment;
  });
}

/** Round axis values (1, 2, 2.5 or 5 times a power of ten) covering lo to hi. */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return [];
  if (lo === hi) { const d = Math.abs(lo) || 1; lo -= d / 2; hi += d / 2; }
  const raw = (hi - lo) / Math.max(1, count), power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power >= raw * 0.999) ?? 10) * power;
  const first = Math.floor(lo / step + 1e-9), last = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/** An axis date: "Sep 2017" across years, "31 Dec 2025" within one. */
export function axisDay(day: string, withDay = true): string {
  const t = Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { ...(withDay ? { day: "numeric" as const } : {}), month: "short", year: "numeric", timeZone: "UTC" }) : day;
}
