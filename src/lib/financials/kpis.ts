// A company's own operating figures over time, joined from the releases and reports it filed.
import { kpiFacts, kpiKey, type KpiContext, type KpiFact, type KpiUnit } from "@/lib/research/history/kpi-tables";
import { KPI_GROUPS } from "@/lib/research/history/kpi-terms";
import type { Calendar } from "./dataset";
import type { RowUnit, SegmentsData } from "./types";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type KpiFiling = { accession: string; form: string; filed: string; document: string; report: string };
/** What the ledger keeps for one filing. */
export type KpiReading = { filed: string; facts: KpiFact[] };
export type KpiSeriesRow = { key: string; label: string; group: string; unit: KpiUnit; points: Map<string, { months: 0 | 3 | 12; end: string; value: number; filed: string }> };

/** Raise the number when the reader takes different figures, so filings are read again. */
export const KPI_SOURCE = "sec-kpis-1";
const RELEASES = 9, REPORTS = 5, EXHIBITS = 4, WINDOW_MS = 800 * 86_400_000;

export function filedList(submissions: unknown): (KpiFiling & { items: string })[] {
  const recent = (submissions as { filings?: { recent?: Record<string, unknown[]> } } | null)?.filings?.recent;
  const at = (key: string, i: number) => String(recent?.[key]?.[i] ?? "");
  return (recent?.form ?? []).map((form, i) => ({ form: String(form), filed: at("filingDate", i).slice(0, 10), report: at("reportDate", i).slice(0, 10), accession: at("accessionNumber", i), document: at("primaryDocument", i), items: at("items", i) }))
    .filter((f) => /^\d{10}-\d{2}-\d{6}$/.test(f.accession) && /^\d{4}-\d{2}-\d{2}$/.test(f.filed));
}
const within = <T extends { filed: string }>(filings: T[]) => { const newest = Math.max(...filings.map((f) => Date.parse(f.filed))); return filings.filter((f) => newest - Date.parse(f.filed) < WINDOW_MS); };
/** Earnings releases: 8-K filings that report results. */
export const resultsReleases = (submissions: unknown) => within(filedList(submissions).filter((f) => f.form === "8-K" && /(^|,)2\.02(,|$)/.test(f.items))).slice(0, RELEASES);
export const periodicReports = (submissions: unknown) => within(filedList(submissions).filter((f) => (f.form === "10-Q" || f.form === "10-K") && /^[\w.-]+\.html?$/i.test(f.document))).slice(0, REPORTS);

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
export const exhibitNames = (index: string): string[] => [...new Set(index.split(/<tr\b/i).filter((row) => />\s*EX-99[.\d]*\s*</i.test(row)).flatMap((row) => /href="[^"]*\/([\w.-]+\.html?)"/i.exec(row)?.[1] ?? []))].slice(0, EXHIBITS);

export async function readKpiFiling(cik: string, filing: KpiFiling, fiscalYearEnd: string, fetchImpl: FetchLike, agent: string): Promise<KpiReading> {
  const base = folder(cik, filing), context: KpiContext = { filed: filing.filed, fiscalYearEnd };
  if (filing.form !== "8-K") return { filed: filing.filed, facts: kpiFacts(await page(fetchImpl, agent, base + filing.document), { ...context, reported: filing.report || null, report: true }) };
  const documents: string[] = [];
  for (const name of exhibitNames(await page(fetchImpl, agent, `${base}${filing.accession}-index.html`))) documents.push(await page(fetchImpl, agent, base + name));
  return { filed: filing.filed, facts: kpiFacts(documents, context) };
}

/** Whether a release gives more than adjusted versions of the statements. When none does, the reports are read too. */
export const hasOwnKpis = (readings: KpiReading[]) => readings.some((r) => r.facts.some((f) => f.group !== "Adjusted results"));

const long = (value: number) => String(Math.abs(value)).replace(/\D|0+$/g, "").replace(/^0+/, "").length >= 4;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.002;

/**
 * One series per figure, newest filing first, so a restated value replaces the one it corrects. Companies reword their
 * tables: a name that stops is joined to a newer one when both give the same values for the same periods.
 */
export function joinKpis(readings: KpiReading[]): KpiSeriesRow[] {
  const all: KpiSeriesRow[] = [];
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
      for (const f of facts) if (!series.points.has(id(f))) series.points.set(id(f), { months: f.months, end: f.end, value: f.value, filed: reading.filed });
    }
  }
  // The same figure under two names: the fuller name stays.
  const repeats = (a: KpiSeriesRow, b: KpiSeriesRow) => a !== b && a.unit === b.unit && a.points.size > 1 && [...a.points].every(([id, p]) => long(p.value) && b.points.get(id)?.value === p.value);
  return all.filter((a) => !all.some((b) => repeats(a, b) && (!repeats(b, a) || b.label.length > a.label.length || (b.label.length === a.label.length && all.indexOf(b) < all.indexOf(a)))));
}

const UNITS: Record<KpiUnit, RowUnit> = { count: "count", number: "number", money: "money", perUnit: "perShare", percent: "pct" };

export function kpisData(readings: KpiReading[], calendar: Calendar, from: "releases" | "reports" | "both"): SegmentsData {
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
  out.note = out.rows.length ? ({ releases: "Read from the tables in the company’s earnings releases.", reports: "The earnings releases held no operating tables that could be read, so these come from the 10-Q and 10-K.", both: "Read from the tables in the company’s earnings releases, 10-Q and 10-K." })[from]
    : "The company’s recent earnings releases and reports hold no table of operating figures that could be read. Some companies give these only in slides, images or sentences.";
  return out;
}
