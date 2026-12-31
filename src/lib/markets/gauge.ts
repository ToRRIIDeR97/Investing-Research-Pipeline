// The low-point gauge. Only readings with a real source count; with fewer than two there is no score.
export type ReadingKey = "vix" | "put_call" | "cape" | "pb";
export type Level = "green" | "yellow" | "red";
export type Reading = { key: ReadingKey; label: string; value: number | null; level: Level | null; note: string };

const RULES: Record<ReadingKey, { label: string; weight: number; green: number; yellow: number; highIsGreen: boolean }> = {
  vix: { label: "VIX (fear index)", weight: 0.35, green: 40, yellow: 25, highIsGreen: true },
  put_call: { label: "Put/call ratio", weight: 0.25, green: 1.2, yellow: 1.0, highIsGreen: true },
  cape: { label: "Cyclically adjusted P/E", weight: 0.25, green: 20, yellow: 25, highIsGreen: false },
  pb: { label: "Price to book", weight: 0.15, green: 2.5, yellow: 3.0, highIsGreen: false },
};
const POINTS: Record<Level, number> = { green: 100, yellow: 70, red: 30 };

export function lowPointGauge(values: Partial<Record<ReadingKey, number | null>>): { score: number | null; used: number; readings: Reading[] } {
  let total = 0, weight = 0, used = 0;
  const readings = (Object.keys(RULES) as ReadingKey[]).map((key): Reading => {
    const rule = RULES[key], value = values[key] ?? null;
    if (value === null || !Number.isFinite(value) || value <= 0) return { key, label: rule.label, value: null, level: null, note: "Not available: no dependable free source" };
    const passes = (bar: number) => (rule.highIsGreen ? value >= bar : value <= bar);
    const level: Level = passes(rule.green) ? "green" : passes(rule.yellow) ? "yellow" : "red";
    total += POINTS[level] * rule.weight; weight += rule.weight; used++;
    const side = rule.highIsGreen ? "at or above" : "at or below";
    return { key, label: rule.label, value, level, note: `Near past lows ${side} ${rule.green}; partway ${side} ${rule.yellow}` };
  });
  return { score: used >= 2 ? total / weight : null, used, readings };
}
