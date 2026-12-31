// Filings of foreign companies (6-K and 20-F). Their layouts are too varied to take whatever looks like a figure, so
// nothing is read unless it is a listed measure with its unit and period written down (see kpi-foreign-table.ts).
import { paragraphs } from "@/lib/research/history/kpi-sentences";
import { scanGrid, type GridTable } from "@/lib/research/history/kpi-tables";
import { tableFacts, type ForeignFact } from "./kpi-foreign-table";
import type { Year } from "./kpi-foreign-periods";

/** The notes to the statements break down their lines, which would pass for operating figures. */
function notesAt(html: string): number {
  const heading = new RegExp(`notes${GAP}to${GAP}(the${GAP})?([a-z-]{3,20},?${GAP}){0,6}financial${GAP}statements`, "gi");
  // A contents page names them near the front, where nothing may be cut.
  heading.lastIndex = Math.floor(html.length * 0.1);
  const found = heading.exec(html);
  return found ? found.index : html.length;
}

/** Where an interim report goes on from its statements to discuss the period, which is read again. */
function discussionAt(html: string, notes: number): number {
  const heading = new RegExp(`management(&#8217;|&rsquo;|&#x2019;|’|')?s${GAP}discussion${GAP}and${GAP}analysis|operating${GAP}and${GAP}financial${GAP}review`, "gi");
  // The notes themselves may point to it, so only a mention well past their start counts.
  heading.lastIndex = notes + Math.floor(html.length * 0.05);
  return heading.exec(html)?.index ?? html.length;
}

const SUPPLEMENT = /supplement(al|ary) (material|data|information)|operating (data|statistics|highlights)/i;

const names = (t: GridTable) => new Set(t.rows.flatMap((r) => r.slice(0, 2).map((c) => c.text.toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z]/g, "")).filter((n) => n.length > 3)));
/** A table followed by the market shares of the same lines counts the whole market. */
function wholeMarket(table: GridTable, at: number, all: GridTable[]): boolean {
  const own = names(table);
  return all.slice(at + 1, at + 7).some((next) => /market share/i.test(next.before.slice(-200)) && [...names(next)].filter((n) => own.has(n)).length >= 3);
}

/** The tables outside the notes to the statements. */
export function foreignTables(html: string) {
  const notes = notesAt(html), resumed = notes < html.length ? discussionAt(html, notes) : html.length;
  // A supplement of operating data may be set among the notes' pages, and says so over its table.
  const between = scanGrid(html.slice(notes, resumed)).filter((t) => SUPPLEMENT.test(t.before.slice(-200)));
  return [...scanGrid(html.slice(0, notes)), ...between, ...scanGrid(html.slice(resumed))].filter((t, i, all) => !wholeMarket(t, i, all));
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.005;

/**
 * The figures of one filing's documents. A name with two different values for one period stands for two things, such as
 * a group and its bank under headings the tables don't carry, so none of it is used.
 */
export function foreignFacts(documents: string[], year: Year): ForeignFact[] {
  const held = new Map<string, ForeignFact>(), torn = new Set<string>();
  for (const fact of documents.flatMap((d) => foreignTables(d).flatMap((table) => tableFacts(table, year)))) {
    const name = fact.label.toLowerCase(), id = `${name}|${fact.months === 12 ? "y" : "q"}${fact.end}`, first = held.get(id);
    if (!first) held.set(id, fact);
    else if (!near(first.value, fact.value)) torn.add(name);
  }
  return [...held.values()].filter((f) => !torn.has(f.label.toLowerCase()));
}

const RESULTS = /(quarter|half[- ]?year|semi-?annual|annual|interim|full[- ]year|year ended|months ended|[1-4]q\s?'?\d\d|q[1-4]\b|fy\s?'?\d\d).{0,200}(results|report|earnings|review|performance|production|sales|traffic|volumes|financial|operating|highlights)|(results|report|earnings|production|sales|traffic|operating (data|statistics|highlights)).{0,200}(quarter|half[- ]?year|annual|interim|full[- ]year|year ended|months ended|[1-4]q\s?'?\d\d|q[1-4]\b|fy\s?'?\d\d)|quarterly business report|monthly (traffic|sales|production)|key (operating )?(figures|indicators|metrics)/i;
const NOTICE = /notice of (the )?[\w ]{0,40}(meeting|egm|agm)|convocation|transaction in own shares|director\/?\s?pdmr|pdmr share|total voting rights|holding\(s\) in company|proxy statement|reference form|minutes of the|call notice|manual for (the )?(annual|extraordinary|general)/i;
/** Whether a 6-K document reports on a period, and isn't a meeting notice or a filing about shares. */
export function foreignReport(html: string): boolean {
  const text = paragraphs(html.slice(0, 600_000)).join(" ");
  // The cover page of a 6-K comes first and says nothing about what is inside.
  return !NOTICE.test(text.slice(0, 2500)) && RESULTS.test(text.slice(0, 40_000));
}

const GAP = "(\\s|&nbsp;|&#160;|<[^<>]{0,200}>){1,6}";
/** The part of a 20-F that describes the business and discusses the year: items 4 and 5. */
export function annualDiscussion(html: string): string {
  const text = html.slice(0, 30_000_000), heading = (words: string) => [...text.matchAll(new RegExp(words.replace(/ /g, GAP), "gi"))].map((m) => m.index);
  const starts = heading("Information on the Company"), ends = heading("Directors,? Senior Management|Directors and Senior Management|Major Shareholders and Related").sort((a, b) => a - b);
  // The contents page names the same headings close together, so the longest stretch is the text itself.
  let best = "";
  for (const at of starts) { const end = ends.find((e) => e > at); if (end && end - at > best.length) best = text.slice(at, end); }
  if (best.length > 30_000) return best;
  // A report laid out in its own way: everything before the auditor's report on the statements.
  const audit = heading("Report of Independent Registered Public Accounting Firm").find((at) => at > text.length * 0.3);
  return audit ? text.slice(0, audit) : "";
}
