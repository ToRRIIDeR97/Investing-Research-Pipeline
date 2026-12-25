type Fact = { start?: string; end?: string; val?: unknown; accn?: string; filed_val?: number };
type Facts = Record<string, Record<string, { units?: Record<string, Fact[]> }> | undefined>;

const SHARE_COUNTS = [["us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding"], ["us-gaap", "WeightedAverageNumberOfSharesOutstandingBasic"],
  ["us-gaap", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"], ["us-gaap", "CommonStockSharesOutstanding"], ["dei", "EntityCommonStockSharesOutstanding"]] as const;
const SCALES = [1e3, 1e6], TOLERANCE = 2.5, MAX_SUSPECT = 1e7, NEAR_MS = 400 * 86_400_000;

const close = (a: number, b: number) => a / b < TOLERANCE && b / a < TOLERANCE;
const periodKey = (fact: Fact) => `${fact.accn}|${fact.start}|${fact.end}`;

export function repairShareUnits<T>(companyFacts: T): T {
  const facts = (companyFacts as { facts?: Facts } | null)?.facts;
  if (!facts) return companyFacts;
  const rows = (taxonomy: string, concept: string, unit: string): Fact[] => {
    const found = facts[taxonomy]?.[concept]?.units?.[unit];
    return Array.isArray(found) ? found : [];
  };
  const counts = SHARE_COUNTS.flatMap(([taxonomy, concept]) => rows(taxonomy, concept, "shares"))
    .flatMap((fact) => typeof fact.val === "number" && fact.val > 0 && fact.end ? [{ value: fact.val, at: Date.parse(fact.end), accn: fact.accn }] : []);
  if (!counts.some(({ value }) => value < MAX_SUSPECT)) return companyFacts;
  const profits = new Map(rows("us-gaap", "NetIncomeLoss", "USD").map((fact) => [periodKey(fact), Number(fact.val)]));
  const perShare = new Map(rows("us-gaap", "EarningsPerShareDiluted", "USD/shares").map((fact) => [periodKey(fact), Number(fact.val)]));

  const repair = (fact: Fact): Fact => {
    if (typeof fact.val !== "number" || !(fact.val > 0) || fact.val >= MAX_SUSPECT || !fact.end) return fact;
    const value = fact.val, at = Date.parse(fact.end), implied = profits.get(periodKey(fact))! / perShare.get(periodKey(fact))!;
    if (Number.isFinite(implied) && implied > 0 && close(implied, value)) return fact;
    const scale = SCALES.find((by) => new Set(counts.filter((other) => Math.abs(other.at - at) <= NEAR_MS && close(other.value, value * by)).map((other) => other.accn)).size >= 2);
    return scale ? { ...fact, val: Math.round(value * scale), filed_val: value } : fact;
  };
  const repaired: Facts = { ...facts };
  for (const [taxonomy, concept] of SHARE_COUNTS) {
    const entry = repaired[taxonomy]?.[concept];
    if (Array.isArray(entry?.units?.shares)) repaired[taxonomy] = { ...repaired[taxonomy], [concept]: { ...entry, units: { ...entry.units, shares: entry.units.shares.map(repair) } } };
  }
  return { ...companyFacts, facts: repaired };
}
