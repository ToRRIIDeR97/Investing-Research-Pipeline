// Which accounting standard and currency a company's SEC figures are in, for each year. A company that moved from US GAAP to
// IFRS (or back) has both sets on file, with the old one frozen at the change. Every reader of these figures goes through here.
type Fact = { start?: string; end?: string; filed?: string; form?: string; val?: unknown; accn?: string };
type Facts = Record<string, Record<string, { units?: Record<string, Fact[]> }>>;
export type Standard = "us-gaap" | "ifrs-full";
export type StandardChange = { from: Standard; to: Standard; /** End of the first year on the new standard. */ firstYearEnd: string };

const STANDARDS: Standard[] = ["us-gaap", "ifrs-full"];
const ANNUAL = /^(10-K|20-F|40-F)/, REPORTS = /^(10-K|10-Q|20-F|40-F)/, CURRENCY = /^[A-Z]{3}$/;
/** Tags whose full-year figure marks a fiscal year. A few companies tag only the last two. */
export const PROFIT = ["NetIncomeLoss", "ProfitLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLossFromContinuingOperations", "ProfitLossBeforeTax"];
const ANCHORS = ["Assets", ...PROFIT, "StockholdersEquity", "Equity"];
const DAY = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const shifted = (day: string, days: number) => new Date(at(day) + days * DAY).toISOString().slice(0, 10);

const known = (f: Fact, cutoff?: string | null) => !!f.end && !!f.filed && Number.isFinite(f.val) && (!cutoff || (f.filed <= cutoff && f.end <= cutoff));
const rowsOf = (facts: Facts, standard: Standard, tag?: string) => (tag ? [facts?.[standard]?.[tag]] : Object.values(facts?.[standard] ?? {})).flatMap((entry) => Object.entries(entry?.units ?? {}));

/**
 * The standard each report follows. Some companies tag a few lines, or half of them, with the other standard's names in the
 * same report; those lines are part of the same accounts, so a report counts under the standard most of it uses.
 */
function standardOf(facts: Facts): (fact: Fact, tagged: Standard) => Standard {
  if (!facts?.["us-gaap"] || !facts["ifrs-full"]) return (_, tagged) => tagged;
  const count = new Map<string, Record<Standard, number>>();
  for (const standard of STANDARDS) for (const [, rows] of rowsOf(facts, standard)) for (const { accn } of rows) {
    if (!accn) continue;
    let held = count.get(accn);
    if (!held) count.set(accn, held = { "us-gaap": 0, "ifrs-full": 0 });
    held[standard]++;
  }
  return ({ accn }, tagged) => { const held = accn ? count.get(accn) : undefined; return !held ? tagged : held["ifrs-full"] > held["us-gaap"] ? "ifrs-full" : "us-gaap"; };
}

/** The year ends for which the reports of each standard give a full year's profit. */
function yearEnds(facts: Facts, cutoff?: string | null): Record<Standard, string[]> {
  const ends = { "us-gaap": new Set<string>(), "ifrs-full": new Set<string>() }, of = standardOf(facts);
  for (const standard of STANDARDS) for (const tag of PROFIT) for (const [unit, rows] of rowsOf(facts, standard, tag)) for (const f of rows) {
    if (!CURRENCY.test(unit) || !known(f, cutoff) || !f.start || !ANNUAL.test(String(f.form))) continue;
    const days = (at(f.end!) - at(f.start)) / DAY;
    if (days >= 345 && days <= 380) ends[of(f, standard)].add(f.end!);
  }
  return { "us-gaap": [...ends["us-gaap"]].sort(), "ifrs-full": [...ends["ifrs-full"]].sort() };
}

const pickStandard = (facts: Facts, ends: Record<Standard, string[]>): Standard => STANDARDS
  .map((standard) => ({ standard, end: ends[standard].at(-1) ?? "", tags: Object.keys(facts?.[standard] ?? {}).length }))
  .sort((a, b) => b.end.localeCompare(a.end) || b.tags - a.tags)[0].standard;

export const currentStandard = (facts: Facts, cutoff?: string | null): Standard => pickStandard(facts, yearEnds(facts, cutoff));

/**
 * The same facts with one standard for each year: the current one for every year it covers, the earlier one before that.
 * Stray reports under the other standard are dropped, so they can't hide the company's own.
 */
export function oneStandard<T>(all: T, cutoff?: string | null): { facts: T; standard: Standard; change: StandardChange | null } {
  const facts = all as Facts, ends = yearEnds(facts, cutoff), to = pickStandard(facts, ends), from: Standard = to === "us-gaap" ? "ifrs-full" : "us-gaap";
  // With no full year under the current standard there is nothing to choose by.
  if (!facts?.[from] || !facts[to] || !ends[to].length) return { facts: all, standard: to, change: null };
  // The new standard restates a year or more before its first report, so its years can start before the old one's end.
  const of = standardOf(facts), lines = (standard: Standard, end: string) => STANDARDS.reduce((n, tagged) => n + Object.values(facts[tagged] ?? {})
    .filter((entry) => Object.values(entry.units ?? {}).some((rows) => rows.some((f) => f.end === end && of(f, tagged) === standard))).length, 0);
  // The oldest year can be there with only a few lines, for example in a note; the full accounts under the old standard are better.
  const [oldest, next] = ends[to], first = next && lines(to, oldest) < lines(from, oldest) / 2 ? next : oldest, opening = shifted(first, -355);
  const earlier = ends[from].some((end) => end < opening || Math.abs(at(end) - at(opening)) < 15 * DAY);
  const keep = (tagged: Standard) => Object.fromEntries(Object.entries(facts[tagged]).flatMap(([tag, entry]) => {
    const units = Object.entries(entry.units ?? {}).map(([unit, rows]) => [unit, rows.filter((f) => (of(f, tagged) === to ? !earlier || !f.end || f.end > opening : earlier && !!f.end && f.end <= opening))] as const).filter(([, rows]) => rows.length);
    return units.length ? [[tag, { ...entry, units: Object.fromEntries(units) }]] : [];
  }));
  return { facts: { ...facts, [to]: keep(to), [from]: keep(from) } as T, standard: to, change: earlier ? { from, to, firstYearEnd: first } : null };
}

function mostUsed(facts: Facts): string {
  const count = new Map<string, number>();
  for (const standard of STANDARDS) for (const entry of Object.values(facts?.[standard] ?? {})) for (const [unit, rows] of Object.entries(entry?.units ?? {})) {
    if (CURRENCY.test(unit) && Array.isArray(rows)) count.set(unit, (count.get(unit) ?? 0) + rows.length);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD";
}

/** Companyfacts with only the current standard's reports, for readers that take the latest figure of one tag: a frozen one must not pass for it. */
export function currentAccounts<T extends { facts?: unknown }>(companyFacts: T, cutoff?: string | null): T {
  const facts = (companyFacts?.facts ?? {}) as Facts;
  if (!facts["us-gaap"] || !facts["ifrs-full"]) return companyFacts;
  const to = currentStandard(facts, cutoff), of = standardOf(facts), out: Facts = { ...facts };
  for (const tagged of STANDARDS) {
    out[tagged] = Object.fromEntries(Object.entries(facts[tagged]).flatMap(([tag, entry]) => {
      const units = Object.entries(entry.units ?? {}).map(([unit, rows]) => [unit, rows.filter((f) => of(f, tagged) === to)] as const).filter(([, rows]) => rows.length);
      return units.length ? [[tag, { ...entry, units: Object.fromEntries(units) }]] : [];
    }));
    if (!Object.keys(out[tagged]).length) delete out[tagged];
  }
  return { ...companyFacts, facts: out };
}

/**
 * The currency of the newest accounts. A report that also gives a translation has fewer figures in it than in its own
 * currency, as only the last year is translated, so among currencies used in those reports the most used one wins.
 */
export function accountsCurrency(facts: Facts, cutoff?: string | null): string {
  const seen = STANDARDS.flatMap((standard) => ANCHORS.flatMap((tag) => rowsOf(facts, standard, tag).flatMap(([unit, rows]) =>
    CURRENCY.test(unit) ? rows.filter((f) => known(f, cutoff) && REPORTS.test(String(f.form))).map((f) => ({ unit, end: f.end!, accn: f.accn })) : [])));
  const newest = seen.reduce((day, s) => (s.end > day ? s.end : day), "");
  if (!newest) return mostUsed(facts);
  const last = seen.filter((s) => at(newest) - at(s.end) < 45 * DAY), reports = new Set(last.map((s) => s.accn)), count = new Map(last.map((s) => [s.unit, 1]));
  for (const standard of STANDARDS) for (const [unit, rows] of rowsOf(facts, standard)) if (count.has(unit)) {
    for (const f of rows) if (f.accn && reports.has(f.accn)) count.set(unit, count.get(unit)! + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0][0];
}

export const standardName = (standard: Standard) => (standard === "us-gaap" ? "US GAAP" : "IFRS");
