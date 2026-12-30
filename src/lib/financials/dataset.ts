import { accountsCurrency, oneStandard, PROFIT, standardName } from "@/lib/research/history/accounting-standard";
import { BANK, COMPANY, type LineDef, type Template } from "./template";
import type { FinancialsData, SectionKey, Series, StatementRow } from "./types";

type Row = Record<string, any>;
type Fact = { start?: string; end: string; val: number; accn?: string; fy?: number | null; fp?: string | null; form?: string; filed: string };
export type Split = { day: string; ratio: number };
export type MonthClose = { day: string; close: number };

const DAY = 86_400_000;
const QUARTER = 91.3125;
const ANNUAL_FORM = /^(10-K|20-F|40-F)/;
const PERIODIC_FORM = /^(10-K|10-Q|20-F|40-F)/;
const TAXONOMIES = ["us-gaap", "ifrs-full", "dei"];
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const daysBetween = (a: string, b: string) => (at(b) - at(a)) / DAY;

export type Calendar = {
  place: (end: string) => { year: number; quarter: number } | null;
  yearEnds: { end: string; year: number }[];
};

export function reportingCalendar(facts: Row): Calendar | null {
  const labels = new Map<string, number>();
  const ends = new Set<string>();
  for (const tag of [...PROFIT, "NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"]) {
    const latest = new Map<string, Fact>();
    for (const fact of factsFor(facts, tag)) {
      if (!fact.start || !ANNUAL_FORM.test(String(fact.form))) continue;
      const span = daysBetween(fact.start, fact.end);
      if (span < 345 || span > 380) continue;
      ends.add(fact.end);
      const key = String(fact.accn ?? fact.filed);
      if (!latest.has(key) || latest.get(key)!.end < fact.end) latest.set(key, fact);
    }
    for (const fact of latest.values()) if (fact.fy && !labels.has(fact.end)) labels.set(fact.end, fact.fy);
  }
  const sorted = [...ends].sort();
  if (!sorted.length) return null;
  const last = sorted.at(-1)!;
  const kept = sorted.filter((end) => {
    const years = daysBetween(end, last) / 365.25;
    return Math.abs(years - Math.round(years)) < 0.06;
  });
  const offsets = [...labels].map(([end, fy]) => fy - Number(end.slice(0, 4))).filter((o) => o === 0 || o === -1);
  const recent = offsets.slice(-5);
  const offset = recent.filter((o) => o === -1).length > recent.length / 2 ? -1 : 0;
  const rolled = kept.some((e) => e.slice(5) <= "01-10") && kept.some((e) => e.slice(5) >= "12-20");
  const yearOf = (end: string) => rolled ? new Date(at(end) - 15 * DAY).getUTCFullYear() : Number(end.slice(0, 4)) + offset;
  const yearEnds = kept.map((end) => ({ end, year: yearOf(end) }));
  const place = (end: string) => {
    let anchor = yearEnds[0], gap = Infinity;
    for (const y of yearEnds) { const d = Math.abs(daysBetween(y.end, end)); if (d < gap) { gap = d; anchor = y; } }
    const steps = daysBetween(anchor.end, end) / QUARTER, whole = Math.round(steps);
    if (Math.abs(steps - whole) * QUARTER > 17) return null;
    const index = anchor.year * 4 + 3 + whole;
    return { year: Math.floor(index / 4), quarter: ((index % 4) + 4) % 4 + 1 };
  };
  return { place, yearEnds };
}

/** Every standard's facts under a tag. `oneStandard` has already left one standard for each year. */
function factsFor(facts: Row, tag: string, unit?: string): Fact[] {
  return TAXONOMIES.flatMap((taxonomy) => {
    const units = facts?.[taxonomy]?.[tag]?.units ?? {};
    return ((unit ? units[unit] : Object.values(units).flat()) ?? []) as Fact[];
  }).filter((f) => f.end && f.filed && Number.isFinite(f.val) && PERIODIC_FORM.test(String(f.form)));
}

export const reportingCurrency = (facts: Row): string => accountsCurrency(facts);

export function isBank(facts: Row, currency: string): boolean {
  const newest = (tag: string) => factsFor(facts, tag, currency).reduce((day, f) => (f.end > day ? f.end : day), "");
  const assets = newest("Assets"), deposits = newest("Deposits"), interest = newest("InterestIncomeExpenseNet");
  return !!assets && !!deposits && !!interest && daysBetween(deposits, assets) < 200 && daysBetween(interest, assets) < 400;
}

const splitFactor = (filed: string, splits: Split[]) => splits.reduce((f, s) => (filed < s.day ? f * s.ratio : f), 1);
type Slot = Map<string, number>;

function readLine(facts: Row, def: LineDef, calendar: Calendar, currency: string, splits: Split[]): { a: Slot; q: Slot } {
  const a: Slot = new Map(), q: Slot = new Map();
  const unit = def.unit === "perShare" ? `${currency}/shares` : def.unit === "shares" ? "shares" : currency;
  const instant = !def.weighted && (def.unit === "shares" || STOCK.has(def.key));
  for (const tag of def.tags ?? []) {
    const rows = [...factsFor(facts, tag, unit)].sort((x, y) => x.filed.localeCompare(y.filed) || x.end.localeCompare(y.end));
    const annual: Slot = new Map(), quarter: Slot = new Map(), running = new Map<string, { value: number; start: string }>();
    for (const fact of rows) {
      const slot = calendar.place(fact.end);
      if (!slot) continue;
      const k = splitFactor(fact.filed, splits);
      const value = def.unit === "perShare" ? fact.val / k : def.unit === "shares" ? fact.val * k : fact.val;
      const quarterKey = `${slot.year}-${slot.quarter}`;
      if (instant) {
        quarter.set(quarterKey, value);
        if (slot.quarter === 4) annual.set(String(slot.year), value);
        continue;
      }
      if (!fact.start) continue;
      const span = daysBetween(fact.start, fact.end);
      if (span >= 78 && span <= 100) quarter.set(quarterKey, value);
      if (span >= 345 && span <= 380 && slot.quarter === 4) annual.set(String(slot.year), value);
      if (Math.abs(span - slot.quarter * QUARTER) < 14) running.set(quarterKey, { value, start: fact.start });
    }
    if (!instant) for (const [key, total] of running) {
      if (quarter.has(key)) continue;
      const [year, n] = key.split("-").map(Number);
      if (n === 1) { quarter.set(key, total.value); continue; }
      const earlier = Array.from({ length: n - 1 }, (_, i) => quarter.get(`${year}-${i + 1}`));
      const known = earlier.every((v) => v !== undefined);
      if (def.weighted) { if (known) quarter.set(key, n * total.value - earlier.reduce<number>((s, v) => s + v!, 0)); continue; }
      const prior = running.get(`${year}-${n - 1}`);
      if (prior && Math.abs(daysBetween(prior.start, total.start)) < 5) quarter.set(key, total.value - prior.value);
      else if (known) quarter.set(key, total.value - earlier.reduce<number>((s, v) => s + v!, 0));
    }
    for (const [key, v] of annual) if (!a.has(key)) a.set(key, v);
    for (const [key, v] of quarter) if (!q.has(key)) q.set(key, v);
  }
  return { a, q };
}

const STOCK = new Set([...COMPANY.balance, ...BANK.balance].map((d) => d.key));

function fill(template: Template, raw: Map<string, Slot>, periods: string[]): Record<string, Series> {
  const defs = [...template.income, ...template.balance, ...template.cash];
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const out: Record<string, Series> = {};
  for (const d of defs) out[d.key] = [];
  for (const period of periods) {
    const memo = new Map<string, number | null>(), busy = new Set<string>();
    const get = (key: string): number | null => {
      if (memo.has(key)) return memo.get(key)!;
      if (busy.has(key)) return null;
      const def = byKey.get(key);
      const filed = raw.get(key)?.get(period);
      if (filed !== undefined) { const v = (def?.out ? -filed : filed) || 0; memo.set(key, v); return v; }
      if (!def?.derive) { memo.set(key, null); return null; }
      busy.add(key);
      const value = def.derive(get);
      busy.delete(key);
      const v = value === null || !Number.isFinite(value) ? null : value || 0;
      if (!busy.size) memo.set(key, v);
      return v;
    };
    for (const d of defs) out[d.key].push(get(d.key));
  }
  return out;
}

const present = (s: Series | undefined) => !!s?.some((v) => v !== null);
const meaningful = (s: Series | undefined) => !!s?.some((v) => v !== null && Math.abs(v) > 1);

function rowsOf(defs: LineDef[], section: Exclude<SectionKey, "segments" | "kpis">, a: Record<string, Series>, q: Record<string, Series>): StatementRow[] {
  let heading: string | undefined;
  const rows: StatementRow[] = [];
  const recent = (key: string) => present(a[key]?.slice(-3)) || present(q[key]?.slice(-4));
  for (const d of defs) {
    if (d.heading) heading = d.heading;
    const shown = d.tags ? present(a[d.key]) || present(q[d.key]) : meaningful(a[d.key]) || meaningful(q[d.key]);
    if (!shown || d.hidden || (d.hideWith && recent(d.hideWith))) continue;
    rows.push({ key: d.key, label: d.label, total: !!d.total, unit: d.unit ?? "money", flow: section !== "balance" && d.unit !== "shares", ...(heading ? { heading } : {}) });
    heading = undefined;
  }
  return rows;
}

export function closeAt(closes: MonthClose[], end: string): number | null {
  let found: MonthClose | null = null;
  for (const c of closes) { if (c.day > end) break; found = c; }
  return found && daysBetween(found.day, end) <= 40 ? found.close : null;
}

const sortKey = (key: string) => { const [y, n] = key.split("-").map(Number); return y * 4 + n; };

export function buildFinancials(input: {
  facts: Row; ticker: string; name: string; closes: MonthClose[]; splits: Split[];
  price: FinancialsData["price"]; priceCurrency: string | null; filingsUrl: string | null;
}): FinancialsData | null {
  const { closes, splits } = input, { facts, change } = oneStandard(input.facts);
  const calendar = reportingCalendar(facts);
  if (!calendar) return null;
  const currency = reportingCurrency(facts);
  const bank = isBank(facts, currency);
  const template = bank ? BANK : COMPANY;
  const defs = [...template.income, ...template.balance, ...template.cash].filter((d) => d.tags);
  const annualRaw = new Map<string, Slot>(), quarterRaw = new Map<string, Slot>();
  for (const d of defs) { const { a, q } = readLine(facts, d, calendar, currency, splits); annualRaw.set(d.key, a); quarterRaw.set(d.key, q); }

  const core = (raw: Map<string, Slot>) => {
    const profitKeys = new Set(raw.get("ni")!.keys()), assetKeys = new Set(raw.get("ta")!.keys());
    return [...profitKeys].filter((k) => assetKeys.has(k));
  };
  const continuous = (keys: string[]) => { const out = [...keys]; for (let i = out.length - 1; i > 0; i--) if (sortKey(out[i]) - sortKey(out[i - 1]) !== 1) return out.slice(i); return out; };
  // A yearly report can leave out net income or total assets under their usual tags. The year still counts when it gives
  // pre-tax profit and part of the balance sheet; the missing line is worked out or left blank.
  const full = core(annualRaw).sort(), any = (...keys: string[]) => new Set(keys.flatMap((k) => [...(annualRaw.get(k)?.keys() ?? [])]));
  const profits = any("ni", "pt"), balances = any("ta", "eq", "ca");
  const annual = [...new Set([...full, ...[...profits].filter((y) => balances.has(y) && (!full.length || y > full[0]))])].sort();
  const annualRun = annual.slice(Math.max(0, annual.findIndex((_, i) => annual.slice(i).every((y, j, s) => !j || Number(y) - Number(s[j - 1]) === 1))));
  const quarters = continuous(core(quarterRaw).sort((x, y) => sortKey(x) - sortKey(y)));
  if (!annualRun.length && !quarters.length) return null;
  const usable = quarters.length >= 4 ? quarters : [];

  const endOf = new Map<string, string>();
  for (const f of factsFor(facts, "Assets", currency)) { const p = calendar.place(f.end); if (p) endOf.set(`${p.year}-${p.quarter}`, f.end); }
  const annualEnds = annualRun.map((y) => calendar.yearEnds.find((e) => String(e.year) === y)?.end ?? endOf.get(`${y}-4`) ?? "");
  const quarterEnds = usable.map((k) => endOf.get(k) ?? "");

  // The first year on the new standard, when an earlier year on the old one is shown too.
  const first = change ? calendar.yearEnds.find((y) => Math.abs(daysBetween(y.end, change.firstYearEnd)) < 15)?.year : undefined;
  const changed = first !== undefined && annualRun.includes(String(first)) && annualRun[0] < String(first) ? first : null;
  const a = fill(template, annualRaw, annualRun), q = fill(template, quarterRaw, usable);
  const foreign = !factsFor(facts, "NetIncomeLoss").some((f) => String(f.form).startsWith("10-")) && !factsFor(facts, "ProfitLoss").some((f) => String(f.form).startsWith("10-"));
  const comparable = !foreign && (!input.priceCurrency || input.priceCurrency === currency);
  const priceNote = !closes.length ? "No share price history was found, so ratios that need a price are left out."
    : comparable ? null : "The shares trade in a different form or currency from the accounts, so ratios that need a price are left out.";
  dropUnlisted(a, annualEnds, closes); dropUnlisted(q, quarterEnds, closes);
  return {
    ticker: input.ticker, name: input.name, currency, template: bank ? "bank" : "company",
    annual: annualRun, quarters: usable, annualEnds, quarterEnds,
    sections: { income: rowsOf(template.income, "income", a, q), balance: rowsOf(template.balance, "balance", a, q), cash: rowsOf(template.cash, "cash", a, q), segments: [], kpis: [] },
    a, q,
    priceA: annualEnds.map((e) => (comparable && e ? closeAt(closes, e) : null)), priceQ: quarterEnds.map((e) => (comparable && e ? closeAt(closes, e) : null)),
    price: comparable ? input.price : null, priceNote,
    notes: [
      ...(usable.length ? [] : ["This company files once a year, so there are no quarterly figures."]),
      ...(changed ? [`The accounts follow ${standardName(change!.to)} from fiscal ${changed} and ${standardName(change!.from)} before that, so the two aren’t fully comparable.`] : []),
    ],
    filingsUrl: input.filingsUrl,
  };
}

const SHARE_KEYS = ["epsb", "eps", "shb", "shd", "so"];
function dropUnlisted(values: Record<string, Series>, ends: string[], closes: MonthClose[]) {
  const listed = closes[0]?.day;
  if (!listed || listed < "2010-01-01") return;
  for (const key of SHARE_KEYS) values[key] = (values[key] ?? []).map((v, i) => (daysBetween(ends[i] || listed, listed) > 45 ? null : v));
}
