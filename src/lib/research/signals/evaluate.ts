import type { PriceBar } from "@/lib/market-data/provider";
import type { CompanyMetric, QuarterEnd } from "./company-metrics";
import type { CompanySignal, SignalCondition, SignalResult, SignalTest, SignalVerdict } from "./contracts";
import { ECONOMIC_SERIES_BY_ID, addDays, type DatedValue } from "./economic-series";

export const MIN_OCCURRENCES = 5;
export const SMALL_SAMPLE = 10;
const HIT_RATE = 0.6;
const EDGE = 0.1;
const QUARTER_DAYS = 91;
const STALE_DAYS = 200;

export interface SignalMarket { asset: PriceBar[]; sector: PriceBar[] | null; market: PriceBar[]; sectorSymbol: string | null; marketSymbol: string }
export interface SignalData { quarters: QuarterEnd[]; metrics: ReadonlyMap<string, CompanyMetric>; economic: ReadonlyMap<string, DatedValue[]>; market: SignalMarket | null; cutoff: string }
type State = "on" | "off" | "unknown";

const knownOn = (values: DatedValue[], day: string) => values.findLast((row) => row.public_on <= day)?.value ?? null;
const shift = (period: string, quarters: number) => {
  const [year, quarter] = period.split("Q").map(Number);
  const index = year * 4 + quarter - 1 - quarters;
  return `${Math.floor(index / 4)}Q${index % 4 + 1}`;
};

function measured(condition: SignalCondition, day: string, data: SignalData): number | null {
  let now: number | null, before: number | null;
  if (condition.source === "economic") {
    const values = data.economic.get(condition.input);
    if (!values) return null;
    now = knownOn(values, day);
    before = condition.measure === "level" ? null : knownOn(values, addDays(day, -QUARTER_DAYS * condition.over_quarters));
  } else {
    const points = data.metrics.get(condition.input)?.points;
    const latest = points?.findLast((point) => point.public_on <= day && point.period_end >= addDays(day, -STALE_DAYS));
    if (!points || !latest) return null;
    now = latest.value;
    before = points.find((point) => point.period === shift(latest.period, condition.over_quarters))?.value ?? null;
  }
  if (condition.measure === "level" || now === null) return now;
  if (before === null) return null;
  if (condition.measure === "change") return now - before;
  return before > 0 ? now / before - 1 : null;
}

export function conditionState(condition: SignalCondition, signal: Pick<CompanySignal, "events">, day: string, previousDay: string, data: SignalData): State {
  if (condition.source === "event") return signal.events.some((event) => event.start <= day && (event.end === null || event.end > previousDay)) ? "on" : "off";
  const value = measured(condition, day, data);
  if (value === null) return "unknown";
  const threshold = condition.threshold ?? 0;
  return (condition.trigger === "above" ? value > threshold : value < threshold) ? "on" : "off";
}

export function signalState(signal: CompanySignal, day: string, previousDay: string, data: SignalData): State {
  const states = signal.conditions.map((condition) => conditionState(condition, signal, day, previousDay, data));
  return states.includes("off") ? "off" : states.includes("unknown") ? "unknown" : "on";
}

function ownOutcome(metric: CompanyMetric | undefined, period: string, lead: number): number | null {
  if (!metric) return null;
  const at = (p: string) => metric.points.find((point) => point.period === p)?.value ?? null;
  const reading = (p: string) => {
    const value = at(p);
    if (metric.kind !== "amount") return value;
    const yearAgo = at(shift(p, 4));
    return value === null || yearAgo === null || yearAgo <= 0 ? null : value / yearAgo - 1;
  };
  const start = reading(period), end = reading(shift(period, -lead));
  return start === null || end === null ? null : end - start;
}

const dayOf = (bar: PriceBar) => bar.trading_date.toISOString().slice(0, 10);
const closeOf = (bar: PriceBar) => Number(bar.adjusted_close ?? bar.close);
export function returnBetween(bars: PriceBar[], after: string, until: string): number | null {
  if (!bars.length || dayOf(bars.at(-1)!) < until || dayOf(bars[0]) > addDays(after, 7)) return null;
  const entry = bars.find((bar) => dayOf(bar) > after), exit = bars.findLast((bar) => dayOf(bar) <= until);
  if (!entry || !exit || dayOf(exit) <= dayOf(entry) || !(closeOf(entry) > 0)) return null;
  return closeOf(exit) / closeOf(entry) - 1;
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const round = (value: number | null, digits = 4) => value === null ? null : Number(value.toFixed(digits));

export function judge(outcomes: number[], others: number[], wanted: 1 | -1): SignalTest {
  const hit = (value: number) => value * wanted > 0;
  const hits = outcomes.filter(hit).length;
  const rate = outcomes.length ? hits / outcomes.length : null;
  const otherRate = others.length ? others.filter(hit).length / others.length : null;
  const verdict = ((): SignalVerdict => {
    if (!outcomes.length) return "not_tested";
    if (outcomes.length < MIN_OCCURRENCES || otherRate === null) return "too_few_to_judge";
    if (rate! >= HIT_RATE && rate! - otherRate >= EDGE) return "supported";
    if (rate! <= 1 - HIT_RATE && otherRate - rate! >= EDGE) return "contradicted";
    return "no_clear_link";
  })();
  return { verdict, hits, tested: outcomes.length, hit_rate: round(rate), other_quarters: others.length, other_rate: round(otherRate), average: round(mean(outcomes)), other_average: round(mean(others)) };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
export function conditionText(condition: SignalCondition, signal: Pick<CompanySignal, "events">, metrics: ReadonlyMap<string, CompanyMetric>): string {
  if (condition.source === "event") return signal.events.map((event) => `${event.label} (${event.start} to ${event.end ?? "now"})`).join("; ");
  const economic = condition.source === "economic" ? ECONOMIC_SERIES_BY_ID.get(condition.input) : undefined;
  const metric = metrics.get(condition.input);
  const label = economic?.name ?? metric?.label ?? condition.input;
  const threshold = condition.threshold ?? 0;
  const over = `over ${plural(condition.over_quarters, "quarter")}`;
  if (condition.measure !== "level" && threshold === 0) return `${label} ${condition.trigger === "above" ? "rose" : "fell"} ${over}`;
  const percent = (value: number) => `${Number((value * 100).toFixed(2))}%`;
  const amount = condition.measure === "growth" ? percent(threshold)
    : metric?.kind === "ratio" ? condition.measure === "change" ? `${Number((threshold * 100).toFixed(2))} percentage points` : percent(threshold)
    : economic?.unit === "percent" ? condition.measure === "change" ? `${threshold} percentage points` : `${threshold}%`
    : `${threshold.toLocaleString("en-US")}${economic && economic.unit !== "index" && economic.unit !== "count" ? ` ${economic.unit}` : ""}`;
  if (condition.measure === "level") return `${label} is ${condition.trigger} ${amount}`;
  return `${label} ${condition.measure === "growth" ? "grew" : "changed"} by ${condition.trigger === "above" ? "more" : "less"} than ${amount} ${over}`;
}

export function evaluateSignal(signal: CompanySignal, data: SignalData): SignalResult {
  const { quarters, market } = data;
  const lead = signal.own_result.lead_quarters;
  const states = quarters.map((quarter, i) => signalState(signal, quarter.end, quarters[i - 1]?.end ?? addDays(quarter.end, -QUARTER_DAYS), data));
  const starts = quarters.flatMap((_, i) => i > 0 && states[i] === "on" && states[i - 1] === "off" ? [i] : []);
  const off = quarters.flatMap((_, i) => states[i] === "off" ? [i] : []);
  const metric = data.metrics.get(signal.own_result.metric);
  const own = (indexes: number[]) => indexes.flatMap((i) => ownOutcome(metric, quarters[i].period, lead) ?? []);
  const benchmark = market ? market.sector ?? market.market : null;
  const window = (i: number) => [quarters[i].end, addDays(quarters[i].end, QUARTER_DAYS * lead)] as const;
  const excess = (indexes: number[]) => market && benchmark ? indexes.flatMap((i) => {
    const company = returnBetween(market.asset, ...window(i)), other = returnBetween(benchmark, ...window(i));
    return company === null || other === null ? [] : [company - other];
  }) : [];
  const sectorMinusMarket = market?.sector ? starts.flatMap((i) => {
    const sector = returnBetween(market.sector!, ...window(i)), broad = returnBetween(market.market, ...window(i));
    return sector === null || broad === null ? [] : [sector - broad];
  }) : [];
  const ownTest = judge(own(starts), own(off), signal.own_result.direction === "up" ? 1 : -1);
  const shareTest = judge(excess(starts), excess(off), signal.shares.direction === "beat" ? 1 : -1);
  const latest = signalState(signal, data.cutoff, quarters.at(-1)?.end ?? data.cutoff, data);
  const small = [ownTest, shareTest].some((test) => test.tested >= MIN_OCCURRENCES && test.tested < SMALL_SAMPLE);
  return {
    key: signal.key, name: signal.name, reason: signal.reason,
    rule: signal.conditions.map((condition) => conditionText(condition, signal, data.metrics)).join(" and "),
    state: latest, as_of: data.cutoff, occurrences: starts.length, started: starts.map((i) => quarters[i].period),
    own_results: { ...ownTest, metric: signal.own_result.metric, label: metric?.label ?? signal.own_result.metric,
      expected: metric?.kind === "amount" ? signal.own_result.direction === "up" ? "growth speeds up" : "growth slows" : signal.own_result.direction === "up" ? "rises" : "falls",
      unit: metric?.kind === "level" ? "level" : "percentage_points", lead_quarters: lead },
    shares: { ...shareTest, expected: signal.shares.direction === "beat" ? "beat the sector" : "lag the sector",
      benchmark: market ? market.sectorSymbol ?? market.marketSymbol : null, sector_minus_market: round(mean(sectorMinusMarket)) },
    note: small ? "Fewer than ten occurrences: treat the result as a hint, not proof." : null,
  };
}
