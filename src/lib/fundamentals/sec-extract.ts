// Canonical periods from SEC companyfacts (or the warehouse's facts in the same shape).
import { reportingCurrency } from "@/lib/financials/dataset";
import { oneStandard } from "@/lib/research/history/accounting-standard";
import { ALL_CODES, CONCEPTS, NON_ADDITIVE, POSITIVE_CODES, type ConceptEntry } from "./concepts";
import type { CanonicalCode, FundamentalsOrigin, FundamentalValue } from "./contracts";
import { ANCHORS, ANNUAL_LIMIT, daysApart, isDay, periodsFrom, QUARTER_LIMIT, type Statements } from "./periods";

type Fact = { start?: string; end: string; val: number; accn?: string; form?: string; filed: string };
type Facts = Record<string, any>;
type Series = Map<string, FundamentalValue>;

const ANNUAL_FORM = /^(10-K|10-KT|20-F|40-F)(\/A)?$/;
const PERIODIC_FORM = /^(10-K|10-KT|10-Q|20-F|40-F|6-K)(\/A)?$/;
const isYear = (days: number) => days >= 350 && days <= 380;
const isQuarter = (days: number) => days >= 80 && days <= 100;

export function secStatements(companyFacts: unknown, origin: FundamentalsOrigin): Statements {
  const facts: Facts = oneStandard((companyFacts as Facts)?.facts ?? {}).facts;
  const currency = reportingCurrency(facts);
  const unitOf = (unit: ConceptEntry["unit"]) => unit === "perShare" ? `${currency}/shares` : unit === "shares" ? "shares" : currency;

  const rows = (taxonomy: string, tag: string, unit: string): Fact[] =>
    ((facts[taxonomy]?.[tag]?.units?.[unit] ?? []) as Fact[])
      .filter((f) => Number.isFinite(f.val) && isDay(f.end) && isDay(f.filed) && PERIODIC_FORM.test(String(f.form)))
      // The latest filing wins, so amended and restated figures replace earlier ones.
      .sort((a, b) => a.filed.localeCompare(b.filed));

  const annual = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>();
  const quarterly = new Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>();
  const annualEnds = new Set<string>(), quarterEnds = new Set<string>();

  const put = (into: typeof annual, code: CanonicalCode, series: Series) => {
    for (const [end, item] of series) {
      let values = into.get(end);
      if (!values) into.set(end, (values = {}));
      values[code] ??= item;
    }
  };
  const read = (taxonomy: string, tag: string, entry: ConceptEntry, code: CanonicalCode) => {
    const list = rows(taxonomy, tag, unitOf(entry.unit));
    const concept = `${taxonomy}:${tag}`;
    const make = (val: number, accn: string | undefined, label = concept): FundamentalValue =>
      ({ value: POSITIVE_CODES.has(code) ? Math.abs(val) : val, origin, concept: label, accession: accn ?? null });
    const years: Series = new Map(), quarters: Series = new Map(), instants: Series = new Map(), allInstants: Series = new Map();
    const spans = new Map<string, Fact>();
    for (const f of list) {
      if (entry.kind === "instant") {
        if (f.start) continue;
        allInstants.set(f.end, make(f.val, f.accn));
        if (ANNUAL_FORM.test(String(f.form))) instants.set(f.end, make(f.val, f.accn));
        continue;
      }
      if (!isDay(f.start)) continue;
      const days = daysApart(f.start, f.end);
      spans.set(`${f.start}|${f.end}`, f);
      if (isYear(days) && ANNUAL_FORM.test(String(f.form))) years.set(f.end, make(f.val, f.accn));
      if (isQuarter(days)) quarters.set(f.end, make(f.val, f.accn));
    }
    if (entry.kind === "duration" && !NON_ADDITIVE.has(code)) {
      // Cash flows are filed year-to-date, and the fourth quarter only inside the year's total.
      const byStart = new Map<string, Fact[]>();
      for (const f of spans.values()) byStart.set(f.start!, [...(byStart.get(f.start!) ?? []), f]);
      for (const chain of byStart.values()) {
        chain.sort((a, b) => a.end.localeCompare(b.end));
        for (let i = 1; i < chain.length; i++) {
          const before = chain[i - 1], now = chain[i];
          if (!quarters.has(now.end) && isQuarter(daysApart(before.end, now.end))) quarters.set(now.end, make(now.val - before.val, now.accn, `derived:${concept} year to date`));
        }
      }
      for (const [end, total] of years) {
        if (quarters.has(end)) continue;
        const inside = [...quarters.keys()].filter((q) => q < end && daysApart(q, end) <= 300);
        if (inside.length === 3) quarters.set(end, make(total.value - inside.reduce((s, q) => s + quarters.get(q)!.value, 0), total.accession ?? undefined, `derived:${concept} year less three quarters`));
      }
    }
    return { years, quarters, instants, allInstants };
  };

  const instantValues: { code: CanonicalCode; annual: Series; all: Series }[] = [];
  for (const code of ALL_CODES) {
    const entry = CONCEPTS[code];
    for (const [taxonomy, tags] of [["us-gaap", entry.gaap], ["ifrs-full", entry.ifrs]] as const) {
      for (const tag of tags) {
        const got = read(taxonomy, tag, entry, code);
        if (entry.kind === "instant") { instantValues.push({ code, annual: got.instants, all: got.allInstants }); continue; }
        put(annual, code, got.years);
        put(quarterly, code, got.quarters);
        if (ANCHORS.includes(code)) { for (const end of got.years.keys()) annualEnds.add(end); for (const end of got.quarters.keys()) quarterEnds.add(end); }
      }
    }
  }
  for (const item of instantValues) { put(annual, item.code, item.annual); put(quarterly, item.code, item.all); }

  debtAndShares(annual, annualEnds, read, facts);
  debtAndShares(quarterly, quarterEnds, read, facts);

  return {
    currency,
    annual: periodsFrom(annual, annualEnds, ANNUAL_LIMIT, origin),
    quarterly: periodsFrom(quarterly, quarterEnds, QUARTER_LIMIT, origin),
  };
}

type Read = (taxonomy: string, tag: string, entry: ConceptEntry, code: CanonicalCode) => { allInstants: Series };

/** Debt the filer splits into parts, and share counts it only states on the cover page. */
function debtAndShares(periods: Map<string, Partial<Record<CanonicalCode, FundamentalValue>>>, ends: Set<string>, read: Read, facts: Facts) {
  const series = (taxonomy: string, tag: string) => read(taxonomy, tag, CONCEPTS.current_debt, "current_debt").allInstants;
  const currentParts = [["us-gaap", "LongTermDebtCurrent"], ["us-gaap", "ShortTermBorrowings"], ["us-gaap", "CommercialPaper"],
    ["ifrs-full", "ShorttermBorrowings"], ["ifrs-full", "CurrentPortionOfLongtermBorrowings"]].map(([t, tag]) => ({ tag: `${t}:${tag}`, values: series(t, tag) }));
  const longTotal = series("us-gaap", "LongTermDebt");
  const cover: Fact[] = Object.values(facts.dei?.EntityCommonStockSharesOutstanding?.units?.shares ?? []) as Fact[];
  const sum = (parts: typeof currentParts, end: string): FundamentalValue | null => {
    const hit = parts.filter((p) => p.values.has(end));
    if (!hit.length) return null;
    const first = hit[0].values.get(end)!;
    return { ...first, value: hit.reduce((s, p) => s + p.values.get(end)!.value, 0), concept: hit.length > 1 ? `derived:${hit.map((p) => p.tag).join(" + ")}` : hit[0].tag };
  };
  for (const end of ends) {
    const values = periods.get(end);
    if (!values) continue;
    // us-gaap:LongTermDebt includes the part due this year, so only the short-term borrowings are added to it.
    const total = longTotal.get(end);
    if (!values.total_debt && total) {
      const short = sum(currentParts.filter((p) => /ShortTermBorrowings|CommercialPaper/.test(p.tag)), end);
      values.total_debt = short ? { ...total, value: total.value + short.value, concept: `derived:us-gaap:LongTermDebt + ${short.concept.replace("derived:", "")}` } : total;
    }
    const current = sum(currentParts, end);
    if (!values.current_debt && current) values.current_debt = current;
    const accession = (values.net_income ?? values.revenue)?.accession;
    if (!values.shares_outstanding && accession) {
      // Share classes are filed as separate facts for the same day.
      const own = cover.filter((f) => f.accn === accession && Number.isFinite(f.val) && isDay(f.end) && daysApart(end, f.end) <= 150);
      const latest = own.map((f) => f.end).sort().at(-1);
      const onDay = own.filter((f) => f.end === latest);
      if (onDay.length) values.shares_outstanding = { value: onDay.reduce((s, f) => s + f.val, 0), origin: (values.net_income ?? values.revenue)!.origin, concept: "dei:EntityCommonStockSharesOutstanding", accession };
    }
  }
}
