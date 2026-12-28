// A company's own operating figures over time, joined from the releases and reports it filed.
import { discussionOf, kpiFacts, kpiKey, type KpiContext, type KpiFact, type KpiUnit, type ReadDocument } from "@/lib/research/history/kpi-tables";
import { kpiSentences, paragraphs } from "@/lib/research/history/kpi-sentences";
import { KPI_GROUPS } from "@/lib/research/history/kpi-terms";
import { checkedKpis, hasCheckedKpis } from "./kpi-foreign-checked";
import { annualDiscussion, foreignFacts, foreignReport } from "./kpi-foreign";
import type { ForeignFact } from "./kpi-foreign-table";
import type { Calendar } from "./dataset";
import type { RowUnit, SegmentsData } from "./types";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type KpiFiling = { accession: string; form: string; filed: string; document: string; report: string; 
  /** Not filed under "results of operations", so its text has to show that it reports results. */
  unsure?: boolean };
/** What the ledger keeps for one filing. */
export type KpiReading = { filed: string; facts: KpiFact[]; 
  /** A foreign filing of a company whose figures haven't been checked: none of them are read. */
  unchecked?: boolean };
export type KpiSeriesRow = { key: string; label: string; group: string; unit: KpiUnit; points: Map<string, { months: 0 | 3 | 12; end: string; value: number; filed: string }> };

/** Raise the number when the reader takes different figures, so filings are read again. Foreign filers have their own, for changes to their checked list. */
export const KPI_SOURCE = "sec-kpis-2", FOREIGN_KPI_SOURCE = "sec-foreign-kpis-1";
const RELEASES = 9, FOREIGN = 3, REPORTS = 5, ANNUALS = 2, EXHIBITS = 4, WINDOW_MS = 800 * 86_400_000;

type Listed = KpiFiling & { items: string; size: number };
export function filedList(submissions: unknown): Listed[] {
  const recent = (submissions as { filings?: { recent?: Record<string, unknown[]> } } | null)?.filings?.recent;
  const at = (key: string, i: number) => String(recent?.[key]?.[i] ?? "");
  return (recent?.form ?? []).map((form, i) => ({ form: String(form), filed: at("filingDate", i).slice(0, 10), report: at("reportDate", i).slice(0, 10), accession: at("accessionNumber", i), document: at("primaryDocument", i), items: at("items", i), size: Number(at("size", i)) || 0 }))
    .filter((f) => /^\d{10}-\d{2}-\d{6}$/.test(f.accession) && /^\d{4}-\d{2}-\d{2}$/.test(f.filed));
}
const DAY_MS = 86_400_000, days = (a: Listed, b: Listed) => (Date.parse(a.filed) - Date.parse(b.filed)) / DAY_MS;
/** Counted from the company's newest filing, so that a release from years ago isn't taken for its latest. */
const recent = (all: Listed[], wanted: (f: Listed) => boolean) => { const newest = Math.max(...all.map((f) => Date.parse(f.filed))); return all.filter((f) => newest - Date.parse(f.filed) < WINDOW_MS && wanted(f)); };
const isReport = (f: Listed) => f.form === "10-Q" || f.form === "10-K";
/**
 * Earnings releases. Most are 8-K filings under item 2.02. Some companies file them under another item, close to their
 * quarterly report, and foreign companies use 6-K; those are checked for what they say when they are read.
 */
export function resultsReleases(submissions: unknown): KpiFiling[] {
  const all = filedList(submissions), reports = recent(all, isReport);
  const tagged = recent(all, (f) => f.form === "8-K" && /(^|,)2\.02(,|$)/.test(f.items));
  if (tagged.length && (!reports.length || days(reports[0], tagged[0]) < 60)) return tagged.slice(0, RELEASES);
  const beside = recent(all, (f) => f.form === "8-K" && /(^|,)9\.01(,|$)/.test(f.items) && !tagged.includes(f) && reports.some((r) => days(r, f) <= 21 && days(r, f) >= -5));
  if (tagged.length || beside.length) return [...tagged, ...beside.map((f) => ({ ...f, unsure: true }))].sort((a, b) => b.filed.localeCompare(a.filed)).slice(0, RELEASES);
  return reports.length ? [] : foreignReleases(all);
}
/**
 * A foreign company's 6-K can be anything, and some file hundreds of notices a year. A results filing is a long one, so
 * the longest of each calendar quarter are taken, not the newest.
 */
function foreignReleases(all: Listed[]): KpiFiling[] {
  const quarters = Map.groupBy(recent(all, (f) => f.form === "6-K" && f.size > 40_000), (f) => `${f.filed.slice(0, 4)}${Math.ceil(Number(f.filed.slice(5, 7)) / 3)}`);
  return [...quarters.values()].flatMap((filings) => [...filings].sort((a, b) => b.size - a.size).slice(0, FOREIGN)).sort((a, b) => b.filed.localeCompare(a.filed)).map((f) => ({ ...f, unsure: true }));
}
/** The 10-Q and 10-K reports, or a foreign company's 20-F. */
export function periodicReports(submissions: unknown): KpiFiling[] {
  const all = filedList(submissions).filter((f) => /^[\w.-]+\.html?$/i.test(f.document)), own = recent(all, isReport).slice(0, REPORTS);
  return own.length ? own : recent(all, (f) => f.form === "20-F").slice(0, ANNUALS);
}

/** A company that reports on forms 6-K and 20-F instead of 10-Q and 10-K. */
export const isForeignFiler = (submissions: unknown) => [...resultsReleases(submissions), ...periodicReports(submissions)].every((f) => f.form === "6-K" || f.form === "20-F");
export const kpiSourceOf = (submissions: unknown) => (isForeignFiler(submissions) ? FOREIGN_KPI_SOURCE : KPI_SOURCE);

/** The day the year ends: from the last annual report, as SEC's own field can be out of date. */
export function yearEndOf(submissions: unknown): string {
  const annual = filedList(submissions).find((f) => f.form === "10-K" && /^\d{4}-\d{2}-\d{2}$/.test(f.report));
  const listed = String((submissions as { fiscalYearEnd?: string } | null)?.fiscalYearEnd ?? "");
  return annual ? annual.report.slice(5).replace("-", "") : /^\d{4}$/.test(listed) ? listed : "1231";
}

const folder = (cik: string, f: KpiFiling) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.accession.replace(/-/g, "")}/`;
async function page(fetchImpl: FetchLike, agent: string, url: string): Promise<string> {
  const response = await fetchImpl(url, { headers: { "User-Agent": agent } });
  if (!response.ok) throw new Error(`SEC request failed: ${response.status}`);
  return response.text();
}
/** The names of the release and its supplements, from the filing's own index. */
export function exhibitNames(index: string, foreign?: boolean): string[] {
  const named = (type: RegExp) => [...new Set(index.split(/<tr\b/i).filter((row) => type.test(row)).flatMap((row) => /href="[^"]*\/([\w.-]+\.html?)"/i.exec(row)?.[1] ?? []))].slice(0, EXHIBITS);
  // A few releases are filed under the wrong exhibit number, or as the filing's own text.
  // Foreign filers number and name their exhibits more freely.
  const [release, other] = foreign ? [/>\s*EX-99[^<]*</i, />\s*EX-(?!101|104)\d[^<]*</i] : [/>\s*EX-99[.\w]*\s*</i, />\s*EX-(?!101|104)\d[.\w]*\s*</i];
  return [release, other, />\s*(8|6)-K\s*</i].map(named).find((names) => names.length) ?? [];
}

const PERIOD = "(quarter|half[- ]year|six months|nine months|full[- ]year|fiscal|year[- ]end|q[1-4]\\b|[1-4]q|(three|six|nine|twelve) months)", RESULT = "(results|earnings|revenues?|net income|operating update)";
/** Whether a document opens like a report of results. */
export const reportsResults = (html: string) => new RegExp(`${PERIOD}.{0,160}${RESULT}|${RESULT}.{0,160}${PERIOD}`, "i").test(paragraphs(html.slice(0, 2_000_000)).join(" ").slice(0, 5000));

/** The figures of a release, or of a report's discussion: its tables first, then what only its sentences give. */
export function releaseFacts(documents: (string | ReadDocument)[], context: KpiContext): KpiFact[] {
  const facts = kpiFacts(documents, context);
  return [...facts, ...kpiSentences(documents, context, facts)];
}

export async function readKpiFiling(cik: string, filing: KpiFiling, fiscalYearEnd: string, fetchImpl: FetchLike, agent: string): Promise<KpiReading> {
  const base = folder(cik, filing), foreign = filing.form === "6-K" || filing.form === "20-F", context: KpiContext = { filed: filing.filed, fiscalYearEnd };
  if (foreign && !hasCheckedKpis(cik)) return { filed: filing.filed, facts: [], unchecked: true };
  // Only what was checked is kept, so nothing else is stored or shown.
  const year = { filed: filing.filed, fiscalYearEnd }, ofForeign = (documents: string[]) => ({ filed: filing.filed, facts: checkedKpis(cik, foreignFacts(documents, year)) });
  if (filing.form === "20-F") return ofForeign([annualDiscussion(await page(fetchImpl, agent, base + filing.document))]);
  if (filing.form !== "8-K" && !foreign) return { filed: filing.filed, facts: releaseFacts([discussionOf(await page(fetchImpl, agent, base + filing.document))], { ...context, reported: filing.report || null, report: true }) };
  const documents: string[] = [];
  for (const name of exhibitNames(await page(fetchImpl, agent, `${base}${filing.accession}-index.html`), foreign)) documents.push(await page(fetchImpl, agent, base + name));
  const read = filing.unsure ? documents.filter(foreign ? foreignReport : reportsResults) : documents;
  return foreign ? ofForeign(read) : { filed: filing.filed, facts: releaseFacts(read, context) };
}

/** Whether the tables of a release give more than adjusted versions of the statements. When none does, the reports are read too. */
export const hasOwnKpis = (readings: KpiReading[]) => readings.some((r) => r.facts.some((f) => !f.said && f.group !== "Adjusted results"));

const long = (value: number) => String(Math.abs(value)).replace(/\D|0+$/g, "").replace(/^0+/, "").length >= 4;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.002;

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
/** Drops values about a thousand or a million times off the rest of their series: a filing whose scale was misread. */
function dropMisscaled(series: KpiSeriesRow): void {
  if (series.unit === "percent" || series.points.size < 4) return;
  const usual = middle([...series.points.values()].filter((p) => p.value).map((p) => Math.abs(p.value)));
  const off = [...series.points].filter(([, p]) => p.value && [1e3, 1e6, 1e9].some((n) => [Math.abs(p.value) / usual, usual / Math.abs(p.value)].some((r) => r > n / 2.5 && r < n * 2.5)));
  if (off.length * 3 <= series.points.size) for (const [id] of off) series.points.delete(id);
}

/**
 * One series per figure, newest filing first, so a restated value replaces the one it corrects. Companies reword their
 * tables: a name that stops is joined to a newer one when both give the same values for the same periods.
 */
export function joinKpis(readings: KpiReading[]): KpiSeriesRow[] {
  const all: KpiSeriesRow[] = [], torn = new Set<KpiSeriesRow>(), restated = new Set<string>();
  for (const reading of [...readings].sort((a, b) => b.filed.localeCompare(a.filed))) {
    const rows = new Map<string, KpiFact[]>();
    for (const fact of reading.facts) rows.set(kpiKey(fact.label), [...(rows.get(kpiKey(fact.label)) ?? []), fact]);
    for (const [key, facts] of rows) {
      const id = (f: KpiFact) => `${f.months === 12 ? "y" : "q"}${f.end}`;
      let series = all.find((s) => s.key === key && s.unit === facts[0].unit);
      if (!series) {
        const same = all.filter((s) => {
          if (s.unit !== facts[0].unit || rows.has(s.key)) return false;
          const shared = facts.filter((f) => f.value !== 0 && s.points.has(id(f)));
          const exact = shared.filter((f) => f.value === s.points.get(id(f))!.value);
          // One shared period is enough only for a figure long enough not to match by chance.
          return shared.length > 0 && shared.every((f) => near(f.value, s.points.get(id(f))!.value)) && (exact.length > 1 || exact.some((f) => long(f.value)));
        });
        if (same.length === 1) series = same[0];
      }
      if (!series) all.push(series = { key: all.some((s) => s.key === key) ? `${key}_${facts[0].unit.toLowerCase()}` : key, label: facts[0].label, group: facts[0].group, unit: facts[0].unit, points: new Map() });
      for (const f of facts) {
        const held = series.points.get(id(f)), mark = f as Partial<ForeignFact>, point = `${series.key}|${id(f)}`;
        if (!held) {
          series.points.set(id(f), { months: f.months, end: f.end, value: f.value, filed: reading.filed });
          if (mark.restated) restated.add(point);
        }
        // Foreign filings that disagree without saying a figure was restated leave no way to know which is right.
        else if (mark.foreign && !restated.has(point) && Math.abs(held.value - f.value) > Math.abs(held.value) * 0.05) torn.add(series);
      }
    }
  }
  for (const series of torn) series.points.clear();
  all.forEach(dropMisscaled);
  // The same figure under two names: the fuller name stays. Sales and production can be equal, and are still two measures.
  const kindOf = (label: string) => (/\b(sales|sold|deliver\w*)\b/i.test(label) ? "sold" : /\b(production|produced|generated)\b/i.test(label) ? "made" : "");
  const repeats = (a: KpiSeriesRow, b: KpiSeriesRow) => a !== b && !(kindOf(a.label) && kindOf(b.label) && kindOf(a.label) !== kindOf(b.label)) && a.unit === b.unit && a.points.size > 1 && [...a.points].every(([id, p]) => long(p.value) && b.points.get(id)?.value === p.value);
  return all.filter((a) => a.points.size && !all.some((b) => repeats(a, b) && (!repeats(b, a) || b.label.length > a.label.length || (b.label.length === a.label.length && all.indexOf(b) < all.indexOf(a)))));
}

const UNITS: Record<KpiUnit, RowUnit> = { count: "count", number: "number", money: "money", perUnit: "perShare", percent: "pct" };

export function kpisData(readings: KpiReading[], calendar: Calendar, from: "releases" | "reports" | "both" | "foreign", source?: string): SegmentsData {
  const out: SegmentsData = { rows: [], a: {}, q: {}, note: null };
  const series = joinKpis(readings).sort((x, y) => KPI_GROUPS.indexOf(x.group) - KPI_GROUPS.indexOf(y.group));
  let group = "";
  for (const s of series) {
    const a: Record<string, number> = {}, q: Record<string, number> = {};
    for (const p of s.points.values()) {
      const at = calendar.place(p.end);
      if (!at) continue;
      if (p.months !== 12) q[`${at.year}-${at.quarter}`] ??= p.value;
      if ((p.months === 12 || p.months === 0) && at.quarter === 4) { if (p.months === 12) a[at.year] = p.value; else a[at.year] ??= p.value; }
    }
    if (!Object.keys(a).length && !Object.keys(q).length) continue;
    const key = `kpi:${s.key}`;
    out.rows.push({ key, label: s.label, total: false, unit: UNITS[s.unit], flow: false, ...(group === s.group ? {} : { heading: s.group }) });
    group = s.group; out.a[key] = a; out.q[key] = q;
  }
  if (!out.rows.length && readings.some((r) => r.unchecked)) out.note = "This company’s KPIs haven’t been checked yet.";
  else if (source) out.note = out.rows.length ? `Read from the company’s results documents on ${source}.` : `The company’s recent results documents on ${source} give no operating figures that could be read.`;
  else out.note = out.rows.length ? ({ releases: "Read from the company’s earnings releases: their tables first, then their text.", reports: "The earnings releases held no operating tables that could be read, so these come from the 10-Q and 10-K.", foreign: "Read from the company’s results releases and annual reports (forms 6-K and 20-F). Only figures that were checked against the filings are shown.", both: "Read from the company’s earnings releases, 10-Q and 10-K." })[from]
    : "The company’s recent earnings releases and reports give no operating figures that could be read. Some companies give these only in slides, images or loosely worded text.";
  return out;
}
