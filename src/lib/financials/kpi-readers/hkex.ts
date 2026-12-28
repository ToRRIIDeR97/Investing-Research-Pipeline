// Hong Kong: company KPIs from the results documents on HKEXnews.
import { politeBytes } from "@/lib/fundamentals/readers/polite";
import { kpiKey, type KpiFact, type ReadDocument } from "@/lib/research/history/kpi-tables";
import { layOutPdf } from "../kpi-pdf";
import { checkedKpis, hasCheckedKpis } from "./hkex-checked";
import { datesIn, iso } from "./hkex-periods";
import { sentenceFacts } from "./hkex-sentences";
import { reportingCurrency, tableFacts, type HkexContext } from "./hkex-tables";
import { hkexCode, listResults } from "./hkex-list";
import type { KpiReader, ListedFiling } from "./index";

const URL_OK = /^https:\/\/www1\.hkexnews\.hk\/listedco\/listconews\/[\w/.-]+\.pdf$/i;

/** The day the reported period ends, from the title, else the newest date the document's opening names. */
export function reportedDay(filing: ListedFiling, document: ReadDocument): string | null {
  if (filing.reported) return filing.reported;
  const opening = [...document.text.slice(0, 40), ...document.tables.slice(0, 4).flatMap((t) => [t.before, ...t.rows.slice(0, 5).flat().map((c) => c.text)])].join(" ").slice(0, 30_000);
  const days = datesIn(opening).flatMap((d) => (d.year ? [iso(d.year, d.month, d.day)] : [])).filter((d) => d < filing.filed);
  // Results are filed within four months of the period they report.
  return days.filter((d) => Date.parse(filing.filed) - Date.parse(d) < 125 * 86_400_000).sort().at(-1) ?? null;
}

const INSURER = /solvency margin|value of new business|\bvonb\b|\bnbv\b/i;
const BANK_ONLY = /net interest (margin|spread)|non[- ]performing|\bnpl\b|provision coverage|tier[- ](1|one)\b|capital adequacy|\bcet[- ]?1\b|loan[- ]to[- ]deposit/i;

export function factsOf(filing: ListedFiling, document: ReadDocument, fiscalYearEnd: string) {
  const reported = reportedDay(filing, document);
  // A final announcement names the year's end itself; the caller's may be out of date.
  const yearEndMonth = Number(filing.form === "final" && reported ? reported.slice(5, 7) : fiscalYearEnd.slice(0, 2)) || 12;
  const context: HkexContext = { filed: filing.filed, form: filing.form, reported, yearEndMonth };
  const facts: KpiFact[] = tableFacts(document.tables, context).map((f) => ({ label: f.label, group: f.group, unit: f.unit, value: f.value, months: f.months, end: f.end }));
  // A table always wins over a sentence giving the same measure.
  const held = new Set(facts.map((f) => `${kpiKey(f.label)}|${f.end}`));
  const currency = reportingCurrency(document.tables);
  const all = [...facts, ...sentenceFacts(document.text, { ...context, currency }).filter((f) => !held.has(`${kpiKey(f.label)}|${f.end}`))];
  // Named from the whole document, so a filing whose insurance figures aren't kept still labels its bank the same way.
  const insurer = document.tables.some((t) => t.rows.some((r) => INSURER.test(r[0]?.text ?? "")));
  // An insurer's bank ratios are those of its banking business, and the label has to say so.
  return insurer ? all.map((f) => (BANK_ONLY.test(f.label) && !/bank|group/i.test(f.label) ? { ...f, label: `Banking: ${f.label}` } : f)) : all;
}

export const hkexKpis: KpiReader = {
  source: "hkex-kpis-3",
  from: "HKEXnews",
  codeOf: hkexCode,
  list: listResults,
  async read(filing, { code, fiscalYearEnd }, deps) {
    // Nobody has checked this company's rows, so none are shown and its documents aren't fetched.
    if (!hasCheckedKpis(code)) return { filed: filing.filed, facts: [], unchecked: true };
    if (!URL_OK.test(filing.url) || filing.url.includes("..")) throw new Error("Not a document on HKEXnews.");
    const bytes = await politeBytes(filing.url, { fetchImpl: deps.fetchImpl }, { timeoutMs: 180_000 });
    return { filed: filing.filed, facts: checkedKpis(code, factsOf(filing, await layOutPdf(bytes), fiscalYearEnd)) };
  },
};
