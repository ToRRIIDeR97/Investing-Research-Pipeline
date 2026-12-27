// Operating figures companies publish in their own tables: earnings releases, and the discussion part of 10-Q and 10-K reports.
// Code only. Lines the financial statements already give are left out, and a figure whose period or unit isn't plain is not used.
import { dropComments, dropElements, scanTags, tagAttribute } from "@/lib/html-scan";
import { clean } from "./press-release";
import { groupOf, isDerived, isStandardLine, KPI_TABLE, wanted } from "./kpi-terms";

export type KpiUnit = "count" | "number" | "money" | "perUnit" | "percent";
/** One figure for one period. `months` is 0 for a figure on a day, 3 for a quarter and 12 for a fiscal year. */
export type KpiFact = { label: string; group: string; unit: KpiUnit; value: number; months: 0 | 3 | 12; end: string; /** Given in a sentence, not a table. */ said?: true };
export type KpiContext = {
  /** The day the filing was made. */
  filed: string;
  /** MMDD, as SEC records it. */
  fiscalYearEnd: string;
  /** The period the filing reports, when it is known. */
  reported?: string | null;
  /** A 10-Q or 10-K: its notes are full of tables, so only management's discussion is read, and more strictly. */
  report?: boolean;
  /** A 6-K: often a full interim report, whose statements name the currency in a heading and carry no sign on their lines. */
  foreign?: boolean;
};

type Cell = { text: string; from: number; to: number };
export type GridTable = { before: string; rows: Cell[][] };
/** A document already laid out, such as a PDF: its tables, and its text a paragraph at a time. */
export type ReadDocument = { tables: GridTable[]; text: string[] };

const MAX_HTML = 16_000_000, MAX_TABLES = 400, MAX_ROWS = 400;

/** Every table with the columns its cells cover, so a figure can be matched to the headings above it. */
export function scanGrid(html: string): GridTable[] {
  const source = dropElements(dropComments(html.slice(0, MAX_HTML)), ["script", "style"]);
  const done: GridTable[] = [];
  type Open = { table: GridTable; row: Cell[] | null; col: number; cell: { text: string; span: number; rows: number } | null; held: { from: number; to: number; rows: number }[]; next: { from: number; to: number; rows: number }[] };
  const open: Open[] = [];
  let last = 0, before = "";
  // Cells that reach down from the rows above take up their columns.
  const skipHeld = (o: Open) => { for (let h = o.held.find((x) => o.col >= x.from && o.col < x.to); h; h = o.held.find((x) => o.col >= x.from && o.col < x.to)) o.col = h.to; };
  const endCell = (o: Open) => {
    if (o.cell && o.row) { const text = clean(o.cell.text).replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim(); if (text) o.row.push({ text, from: o.col, to: o.col + o.cell.span }); if (o.cell.rows > 1) o.next.push({ from: o.col, to: o.col + o.cell.span, rows: o.cell.rows }); o.col += o.cell.span; }
    o.cell = null;
  };
  const endRow = (o: Open) => { endCell(o); if (o.row?.length && o.table.rows.length < MAX_ROWS) o.table.rows.push(o.row); if (o.row) { o.held = [...o.held, ...o.next].map((h) => ({ ...h, rows: h.rows - 1 })).filter((h) => h.rows > 0); o.next = []; } o.row = null; };
  let raised = false;
  for (const tag of scanTags(source)) {
    // Raised footnote marks would otherwise run into the label or the figure.
    const between = source.slice(last, tag.start), text = raised && /^[\s(\[]*[\da-z*†‡,\s]{1,9}[)\]\s]*$/i.test(between) ? " " : between, at = open.at(-1);
    last = tag.end;
    raised = !tag.closing && (tag.name === "sup" || /vertical-align:\s*super|position:\s*relative;\s*top:\s*-/i.test(tag.raw)) && !/^(td|tr|table|th|div|p)$/.test(tag.name);
    if (at) { if (at.cell) at.cell.text += text; } else before = (before + text).slice(-3000);
    if (tag.name === "table") {
      if (!tag.closing) { open.push({ table: { before: clean(before).replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim().slice(-400), rows: [] }, row: null, col: 0, cell: null, held: [], next: [] }); }
      else if (at) { endRow(at); open.pop(); if (at.table.rows.length && done.length < MAX_TABLES) done.push(at.table); if (!open.length) before = ""; }
    } else if (!at) { if (/^(p|div|br|tr|h\d)$/.test(tag.name)) before += " "; }
    else if (tag.name === "tr") { endRow(at); if (!tag.closing) { at.row = []; at.col = 0; } }
    else if (tag.name === "td" || tag.name === "th") {
      endCell(at);
      if (!tag.closing && at.row) { skipHeld(at); const size = (name: string, most: number) => Math.min(most, Math.max(1, Number(tagAttribute(tag, name)) || 1)); at.cell = { text: "", span: size("colspan", 60), rows: size("rowspan", 8) }; }
    } else if (at.cell && /^(br|p|div)$/.test(tag.name)) at.cell.text += " ";
  }
  return done;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const DAY = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const monthEnd = (year: number, month: number) => iso(Date.UTC(year, month + 1, 0));
const addMonths = (day: string, n: number) => monthEnd(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + n);

/** Fiscal quarter ends around a day, from the month the year ends in. */
function quarterEnds(fiscalYearEnd: string, around: string): string[] {
  let month = Number(fiscalYearEnd.slice(0, 2)) - 1;
  // A year that ends in the first days of a month belongs to the month before.
  if (Number(fiscalYearEnd.slice(2)) <= 7) month = (month + 11) % 12;
  if (!(month >= 0 && month < 12)) month = 11;
  const year = Number(around.slice(0, 4));
  return [-1, 0, 1].flatMap((y) => [0, 3, 6, 9].map((m) => monthEnd(year + y, month - 9 + m))).sort();
}

/** The newest quarter a filing made on this day can report. */
export function reportedQuarter(context: KpiContext): string {
  if (context.reported) return context.reported;
  return quarterEnds(context.fiscalYearEnd, context.filed).filter((end) => utc(end) <= utc(context.filed) + 7 * DAY).at(-1)!;
}

/** Which quarter of the fiscal year ends about this day, from 1 to 4, or 0. */
export function fiscalQuarterOf(context: KpiContext, day: string): number {
  const all = quarterEnds(context.fiscalYearEnd, day), at = all.findIndex((e) => Math.abs(utc(e) - utc(day)) <= 24 * DAY);
  return at < 0 ? 0 : (at % 4) + 1;
}

type Period = { months: 0 | 3 | 12; end: string };
const SKIP_COLUMN = /o\/\(u\)|over\/\(?under|change|chg|varian|growth|increase|decrease|\bvs\b|versus|%|percent|basis points|\bbps\b|guidance|outlook|forecast|target|estimate|constant|pro forma|excluding|adjustment|impact|\blow\b|\bhigh\b|y\/y|q\/q|yoy|qoq|rank/i;
const YEAR_TO_DATE = /(six|nine|6|9)[- ]months?\b|(twenty|thirty|forty)[- ]|\b(24|25|26|27|28|36|37|38|39|40|42) weeks|year[- ]to[- ]date|\bytd\b|(two|three|2|3) quarters/i;
const FULL_YEAR = /(twelve|12)[- ]months?\b|years? ended|(full|fiscal)[- ]year(?! \d{4} q)|\b(52|53) weeks|fifty/i;
const QUARTER = /(three|3)[- ]months?\b|quarters?\b|\bqtrs?\b|quarterly|(twelve|thirteen|fourteen|sixteen|seventeen|12|13|14|16|17)[- ]weeks/i;
const WORDS = ["first", "second", "third", "fourth"];

type Heading = { months: 3 | 12 | null; date: string | null; quarter: { year: number; quarter: number } | null; year: number | null };

/** What a column's headings say about its period, or null when it isn't a period we use. */
export function readHeading(text: string): Heading | null {
  const t = text.toLowerCase().replace(/\((?=[^)]*(in thousands|in millions|in billions|dollars|except|unaudited|\$))[^)]*(\)|$)/g, " ").replace(/\bin (thousands|millions|billions)\b.*$/, " ").replace(/[‘’`´]/g, "'").replace(/\s+/g, " ");
  if (SKIP_COLUMN.test(t) || YEAR_TO_DATE.test(t)) return null;
  const full = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
  const year = [...t.matchAll(/\b((?:19|20)\d\d)\b/g)].at(-1)?.[1] ?? null;
  const months = QUARTER.test(t) ? 3 : FULL_YEAR.test(t) ? 12 : null;
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/.exec(t);
  if (slash && Number(slash[1]) <= 12) return { months, date: iso(Date.UTC(full(slash[3]), Number(slash[1]) - 1, Number(slash[2]))), quarter: null, year: null };
  const ordinal = /\b(1st|2nd|3rd|4th) (?:qtr|quarter)\b/.exec(t);
  const label = /\bq([1-4])\s*,?\s*(?:fy|fiscal|cy)?\s*'?\s*(\d{4}|\d{2})\b/.exec(t) ?? /\b([1-4])q\s*,?\s*(?:fy|fiscal)?\s*'?\s*(\d{4}|\d{2})\b/.exec(t);
  const named = /\b(first|second|third|fourth) (?:fiscal )?quarter\b/.exec(t), bare = /\bq([1-4])\b|\b([1-4])q\b/.exec(t);
  if (label) return { months: 3, date: null, quarter: { quarter: Number(label[1]), year: full(label[2]) }, year: null };
  const day = [...t.matchAll(new RegExp(`\\b${MONTH}\\s*(\\d{1,2})\\b(?!\\d)`, "g"))].at(-1);
  if (day && year) return { months, date: iso(Date.UTC(Number(year), MONTHS.indexOf(day[1]), Number(day[2]))), quarter: null, year: null };
  if (year && ordinal) return { months: 3, date: null, quarter: { quarter: Number(ordinal[1][0]), year: Number(year) }, year: null };
  if (year && (named || bare)) return { months: 3, date: null, quarter: { quarter: named ? WORDS.indexOf(named[1]) + 1 : Number(bare![1] ?? bare![2]), year: Number(year) }, year: null };
  const short = new RegExp(`\\b${MONTH}[ ,'-]*(\\d{4}|\\d{2})\\b`).exec(t);
  if (short && months === 3) return { months, date: monthEnd(full(short[2]), MONTHS.indexOf(short[1])), quarter: null, year: null };
  if (new RegExp(`\\b${MONTH}(?![a-z])`).test(t) && !day && months === null) return null;
  const fiscal = /\bfy\s*'?(\d{4}|\d{2})\b/.exec(t);
  if (fiscal) return { months: 12, date: null, quarter: null, year: full(fiscal[1]) };
  return year ? { months, date: null, quarter: null, year: Number(year) } : null;
}

const quarterIndex = (q: { year: number; quarter: number }) => q.year * 4 + q.quarter;
const closeTo = (context: KpiContext, day: string) => quarterEnds(context.fiscalYearEnd, day).find((e) => Math.abs(utc(e) - utc(day)) <= 24 * DAY);

/**
 * What the filing calls the quarter it reports: by the year its fiscal year ends in, by the calendar, or by the year it
 * began in. The first of these that any table uses is the one, so a table of last year's quarters isn't taken for this year's.
 */
function reportedName(context: KpiContext, used: Set<number>): number | null {
  const reported = reportedQuarter(context), end = closeTo(context, reported) ?? reported;
  const all = quarterEnds(context.fiscalYearEnd, reported), at = all.indexOf(end), quarter = at < 0 ? 0 : (at % 4) + 1;
  const calendar = Number(end.slice(0, 4)) * 4 + Math.ceil(Number(end.slice(5, 7)) / 3), endYear = quarter ? Number(all[at + 4 - quarter]?.slice(0, 4) ?? 0) : 0;
  return (quarter ? [endYear * 4 + quarter, calendar, (endYear - 1) * 4 + quarter] : [calendar]).find((name) => used.has(name) && Math.max(...used) - name <= 3) ?? null;
}

/** Turns headings into dates. */
function datePeriods(headings: (Heading | null)[], context: KpiContext, tableMonths: 3 | 12 | null, anchor: number | null): (Period | null)[] {
  const reported = reportedQuarter(context), near = (day: string) => closeTo(context, day);
  const isYearEnd = (day: string) => { const e = near(day); return !!e && quarterEnds(context.fiscalYearEnd, day).filter((_, i) => i % 4 === 3).some((y) => y.slice(5, 7) === e.slice(5, 7)); };
  const newestYear = Math.max(...headings.map((h) => h?.year ?? -Infinity));
  return headings.map((h) => {
    if (!h) return null;
    const months = h.months ?? tableMonths ?? 0;
    let end: string;
    if (h.quarter) { if (anchor === null || quarterIndex(h.quarter) > anchor) return null; end = addMonths(reported, (quarterIndex(h.quarter) - anchor) * 3); }
    else if (h.date) end = h.date;
    else if (h.year && (h.months ?? tableMonths)) {
      // A year alone, under "three months" or "year ended": the newest is this filing's.
      if (Math.abs(newestYear - Number(reported.slice(0, 4))) > 1 || (months === 12 && !isYearEnd(reported))) return null;
      end = addMonths(reported, (h.year - newestYear) * 12);
    } else return null;
    if (Number.isNaN(utc(end)) || utc(end) > utc(context.filed) + 7 * DAY || utc(end) < utc(context.filed) - 6 * 366 * DAY || !near(end)) return null;
    return months === 12 && !isYearEnd(end) ? null : { months, end };
  });
}

const NUMBER = /^\(?-?−?[$€£]?\s*\(?-?(\d[\d,]*(?:\.\d+)?|\.\d+)\s*\)?\s*(%\d?|x|¢|thousand|million|billion|(?<=[$€£]\s*\(?[\d.,]+\)?\s*)(?:k|mm?|bn?))?\s*\)?$/i;
const YEARLIKE = /^(19|20)\d\d$/;
const isNumber = (text: string) => NUMBER.test(text) || /^\(?-?[\d,.]+$/.test(text);

const FOOTNOTE = /\s*(\(\s*\d{1,2}\s*\)|\(\s*[a-h]\s*\)|\[\d{1,2}\]|[*†‡^]+)+$/i;
/** The company's own wording, without footnote marks, defined terms and unit notes. */
export function plainLabel(raw: string): string {
  let s = raw.replace(/[“”"]/g, '"').replace(/\s+/g, " ").trim();
  for (let i = 0; i < 4; i++) s = s.replace(FOOTNOTE, "").replace(/\s*\((?:in |\$ in |dollars in )?(?:thousands|millions|billions|000'?s|%|\$|mm|percent|usd|percentage|unaudited|at period end|end of period)[^)]*\)\s*$/i, "").replace(/\s*\(\s*(?:the |or )*"[^"]*"\s*\)\s*$/, "").replace(/\s*\("?[A-Z][A-Za-z&]{1,7}s?"?\)\s*$/, "").replace(/([a-z)])\d{1,2}(?:,\s?\d{1,2})*$/, "$1").replace(/[\s:,;.–—-]+$/, "").trim();
  return s.replace(/^[•·▪–—-]\s*/, "");
}
export const kpiKey = (label: string) => label.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 80);

/** The scale a text states. "$4.2 million" in a sentence is an amount, not the unit of the table after it. */
const scaleIn = (words: string) => statedScale(words.replace(/\d[\d.,]*[ -]*(thousand|million|billion|mm)s?\b/gi, " "));
const statedScale = (text: string) => (/\b(thousands|000'?s|000s|mbbls?|mboe)\b|\$\s?(000|k)\b|\(000\)|['‘’]000\b/i.test(text) ? 1e3 : /\$\s?mm?\b|\bin mil\b|\b(millions?|mm|mmbbls?|mmboe|mmcfe?|mmbtus?)\b/i.test(text) ? 1e6 : /\bbillions?\b/i.test(text) ? 1e9 : /\btrillions?\b/i.test(text) ? 1e12 : 1);
const PER = /\bper\b|\beps\b|(average|\bavg\b)(?!.*\b(loans?|leases|deposits|assets|balances?|equity|borrowings|receivables|funds)\b)|\brate\b|\bratios?\b|\bprice\b|yield|\b(arpu|arpa|arppu|asp|aov|adr|auv|aisc)\b|revpar|\/(boe|bbl|mcf|ton|oz|geo|aueo|lb|unit|share|day)\b|\bdays\b(?! (or more|past|and|to))|\bage\b|times|multiple|employees|headcount/i;
/** Numbers of people, places or things: never in the billions for one company. */
const LIMITED = /members|customers|subscribers|users|stores|restaurants|locations|employees|accounts|clinics|patients|branches|vehicles|homes|units|clients|advisors|products/i;
/** Measures that are always amounts of money, for tables that show the dollar sign only on their first line. */
const MONEY = /client-held funds|bookings|billings|client (cash )?(in|out)?flows|net flows|\b(tcv|acv)\b|\b(gmv|gov|tpv|gtv|noi|aum|aua|arr|rpo|crpo|affo|ffo)\b|gross merchandise|net operating income|originat|deposits$|under (management|administration|custody)|recurring revenue|premiums|assets$|allowance for|credit losses$|nonperforming|ebitdar?x?$|ebitdar?\b|funds from operations|free cash flow|distributable|contract value|performance obligation|originations|loans?$|charge-?offs$|(sales|income|profit|credits)$|\b(revenues?|fees|service charges|expenses?|backlog|rent)\b/i;
const MONEY_PER = /(book value|revenue|sales|price|costs?|income|profit|expense|ffo|operations|yield) (in |paid )?.*\bper\b|price per|\b(arpu|arpa|arppu|asp|aov|adr|auv|aisc|revpar)\b/i;
const COUNTED = /\b(units|homes|number|count|members|customers|orders|shares)\b|#/i;
/** Measures that are always percentages, for tables that show the sign only on their first line. */
const PERCENT = /return on|(efficiency|combined|loss|expense|leverage|capital|tier 1|charge-?off) ratio|ratio.*(tier|capital)|(net interest|ebitdar?|profit|cash flow|contribution) margin|occupan|churn|load factor|retention|penetration|utili[sz]ation|comparable|same[- ](store|property|restaurant)|\bcomps?\b|cost of (total |interest-bearing )?(funds|deposits)|\byields?\b|\bspread\b|\bto (total |average |tangible |risk)[a-z -]*(assets|loans|deposits|equity|capital)|\bnpls?\b.* to |\bacl\b.* to |(loans?|assets|charge-?offs?|allowance|losses|equity|deposits)\b.* to (total |average |period-end |non|loans|tangible|gross|deposits)|(loans?|assets|charge-?offs?|losses|recoveries\)?.*)\s?\/\s?(total|average|non|loans)/i;
/** Amounts of money that are measures of the business, never lines of a statement. */
const BUSINESS = /gross (booking|merchandise|payment|order|transaction)|\b(gmv|gbv|tpv|gtv|gov|arr|aum|arpu)\b|payment volume|backlog|recurring revenue|under (management|administration|custody)/i;
/** Counted things whose number is never given in thousands or millions. */
const PLACES = /\b(stores?|restaurants?|shops?|clubs?|locations?|branches|clinics|centers|communities|hotels|rooms|properties|states|facilities|hospitals|schools|campuses|employees|headcount|games|events|advisors|vessels|rigs|wells|dealerships|franchisees)\b/i;
/** Volumes that do reach the billions. */
const VAST = /transactions|miles|pounds|gallons|trips|orders|cubic|kwh|mwh|shares|tons|barrels|ounces|\bbtu|mcf|boe|impressions|messages|requests|hours|payments|minutes|streams/i;

const STATEMENT = /statements? of (consolidated |condensed )*(operations|income|earnings|cash flows?|comprehensive|loss|stockholders|shareholders|changes|equity|financial)|(balance sheets?|income statements?|(?<!free )cash flows?(?! per)|financial condition)(?! data| highlights| metrics)/i;
const NOT_KPI = /reconcil|guidance|outlook|forward[- ]looking|contacts?:|table of contents|purchase price|lease (cost|maturit)|stock option|restricted stock|fair value|amortized cost|effective tax/i;
/** Parts of a statement: money lines under them are statement lines, whatever they are called. */
const STATEMENT_PART = /^(net )?(revenues?|expenses?|(operating |current |total )?(assets|liabilities|expenses|costs)|costs?|equity|interest-(bearing|earning).*|cash flows.*|.*adjustments?( to.*)?|adjusted for|add.*|less.*|plus.*|deduct.*)$|earnings per share|share data/i;

type Row = { base: string; label: string; section: string | null; heading: string | null; table: number; group: string; unit: KpiUnit; facts: Map<string, { value: number; months: 0 | 3 | 12; end: string }> };

const tidy = (text: string) => { const s = plainLabel(text).replace(/^(the )?following (is|are|table|chart).*?\bfor (the |our )?/i, "").replace(/^(table|exhibit|schedule) [\dA-Z]+[.:]?\s+|^\d+\s+(?=[A-Z])/i, "").replace(/\s*\(cont[^)]*\)/i, "").trim(); return s && s[0].toUpperCase() + s.slice(1); };
/** The title printed just above a table, when there is a short one. */
function headingOf(before: string): string | null {
  const text = tidy((before.replace(/\s*\bpage \d+\s*$/i, "").split(/(?<=[a-z)][.!?:])\s+(?=[A-Z])|\s{3,}/).at(-1) ?? "").replace(/\((unaudited|[^)]*(thousands|millions)[^)]*)\)?/gi, ""));
  return text.length >= 4 && text.length <= 80 && /[a-z]{3}/i.test(text) ? text : null;
}

/** Things a company can own, sell or hold the money of, so that a figure beside them may be their value. */
const OWNED = /vehicles|accounts|homes|stores|products|locations/i;
/** Measures given both in full and for one share. */
const A_SHARE = /book value|\b(af|f)fo\b|funds from operations/i;
/** Shares that can pass 300%. */
const COVERAGE = /allowance|\bacll?\b|\balll\b|reserves?|non-?performing|non-?accru|coverage|concentration|capital|liquidity|retention/i;
/** Words for things that are counted. In a table of money a line without one is an amount, or can't be told. */
const COUNTABLE = /passengers|connections|additions|passings|subscriptions|starts|surgeries|departures|buyers|square foot|nights|tonnage|tons\b|invoices|\/ ?(client|day|customer)|volume|production|throughput|capacity|sold|shipped|shipments|deliver|visits|admissions|encounters|cases|procedures|enroll|employers?|headcount|employees|\b(mau|dau|map|arpu)s?\b|consumers|clients|players|guests|rooms|trucks|tractors|trailers|railcars|aircraft|vessels|loads|days|sites|centers|communities|lots|acres|feet|weeks|contracts|policies|leases|loans|cards|wells|rigs|places|openings?|opened|closed|devices|systems (sold|placed|installed)|installed|users|lives|memberships?|borrowers|students|sides|agents|theat(re|er)s|screens|games|properties|megawatt|\b[mg]wh?\b|boe|bbl|oil|gas\b|ngl|gold|silver|copper|coal|uranium/i;

/** Things measured in their own units, which no statement of money lists. */
const PHYSICAL = /\b(number of|average number|days|ounces|tonnes|barrels|boe|bbls?|mwh|gwh|mw|teu|headcount|at (the )?(end|beginning) of (the )?period)\b/i;
const LANDMARK = /^(total (current |non-?current )?(assets|liabilities|equity|operating expenses|expenses|revenues?)|(net )?cash (flows? )?(provided|used|from|generated|and cash equivalents)|(general and )?administrative expenses|depreciation|income taxes?|interest expense|finance (costs?|expense)|(profit|loss|income) before|property, plant|cost of (sales|revenue)|at (january|december|march|june|september) \d+|additions|disposals|amortis?z?ation|impairment|carrying (amount|value)|balance)/i;
/** Whether a table is a financial statement or one of its notes. */
const isStatement = (table: GridTable, near: string) => table.rows.filter((row) => LANDMARK.test(plainLabel(row[0]?.text ?? ""))).length >= 2 || /statements? of (financial|operations?|income|profit|cash|changes|comprehensive)|balance sheets?|notes to the/i.test(near.slice(-400));
/** Whether a line adds up, with the lines beside it, to a total marked "$": then it is money, whatever its name says. */
function addsToMoney(rows: Cell[][], at: number, from: number, to: number): boolean {
  const read = (row: Cell[] | undefined) => {
    const i = row?.findIndex((c) => c.from >= from - 1 && c.from < to && isNumber(c.text) && !/%/.test(c.text)) ?? -1, m = i < 0 ? null : /([\d,]*\.?\d+)/.exec(row![i].text);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ""));
    return { value: /^[-−(]/.test(row![i].text.replace(/[$\s]/g, "")) ? -n : n, money: /\$/.test(row![i].text) || row![i - 1]?.text === "$" };
  };
  for (let end = at + 1; end <= at + 8 && end < rows.length; end++) {
    const total = read(rows[end]);
    if (!total?.money || !total.value) continue;
    for (let start = end - 1, sum = 0; start >= Math.max(0, end - 9); start--) {
      sum += read(rows[start])?.value ?? 0;
      if (start <= at && end - start > 1 && Math.abs(sum - total.value) <= Math.abs(total.value) * 1e-4) return true;
    }
  }
  return false;
}

/** The lines a table's "in thousands, except units" note leaves out of its scale. */
function outsideScale(note: string, label: string): boolean {
  const except = [...note.matchAll(/except(?:ing)?(?: for)?([^)]*)/gi)].map((m) => m[1]).join(" ").replace(/average [a-z ]{3,30}? (value|price|size)/gi, " ").replace(/([a-z]+ )?\bper[- ]((active|paid|paying|average|new|gross|diluted|net|occupied|customer|combined) )?[a-z]+/gi, " ").toLowerCase();
  if (/otherwise (noted|stated|indicated|specified)/.test(except) && /\((oz|ounces|tons?|tonnes|lbs?|pounds|gallons|units|bbls?)\)/i.test(label)) return true;
  if (/operating (data|metrics|statistics)|key metrics|\bcounts?\b|\bunits?\b/.test(except) && !VAST.test(label)) return true;
  return (except.match(/[a-z]{5,}/g) ?? []).some((w) => !/^(share|amount|percent|ratio|where|noted|otherwise|indicated|number|average|price|data)/.test(w) && label.toLowerCase().includes(w.replace(/s$/, "")));
}

/** A heading that gives the day and leaves the year to the row above. */
const DAY_ALONE = new RegExp(`^${MONTH}\\s*\\d{1,2},?$`, "i");

type Shared = { scale: number; anchor: number | null; used: Set<number> };

function rowsOf(table: GridTable, index: number, context: KpiContext, shared: Shared): Row[] {
  const out: Row[] = [];
  const top = table.rows.slice(0, 6).filter((r) => r.length === 1).map((r) => r[0].text).join(" "), near = `${table.before.slice(-90)} ${top}`;
  if (STATEMENT.test(near)) return [];
  const statement = !!context.foreign && isStatement(table, near), operating = !statement && KPI_TABLE.test(`${table.before.slice(-220)} ${top}`), reconciliation = NOT_KPI.test(near) && !KPI_TABLE.test(near);
  const everything = table.rows.flat().map((c) => c.text).join(" "), dollars = everything.includes("$"), percents = everything.includes("%");
  let header: Cell[][] = [], inHeader = true, periods: { period: Period | null; from: number; to: number }[] = [], units = "", assumed = 1, lines = 0, crowded = 0;
  let section: string | null = null, sectionScale = 1, sectionPer = false, sectionRate = false, corner: string | null = null, measure: string | null = null;
  const measured = (text: string) => /(?:thousands|millions|billions|000s?) of ([a-z][a-z ]{2,30})/i.exec(text)?.[1]?.trim() ?? null;
  // Rows set out under "Revenue" stay revenue when a smaller heading, such as a kind of customer, follows.
  let ofRevenue = false;
  const startSection = (text: string) => { const name = plainLabel(text); ofRevenue = /^(total |net )*(revenues?|sales)$/i.test(name) || (ofRevenue && !/metric|number|count|unit|volume|operating|data|statistic/i.test(name)); section = /^\(/.test(text) ? section : plainLabel(text) || null; sectionScale = scaleIn(text); sectionPer = /\bper (pound|ton|tonne|boe|barrel|bbl|mcfe?|ounce|unit|gallon|day|mile|square|customer|member|home|room|bushel|mwh)/i.test(text); sectionRate = percents && /\brates?$|\bratios?$|\(%\)|percentage/i.test(plainLabel(text)); measure = measured(text); };
  const prepare = () => {
    const all = header.flat().map((c) => c.text).join(" ");
    units = `${table.before.slice(-160)} ${all}`;
    if (scaleIn(units) === 1 && dollars) assumed = shared.scale;
    const months: 3 | 12 | null = QUARTER.test(all) ? 3 : FULL_YEAR.test(all) ? 12 : null;
    // The lowest row naming periods sets the columns; the rows above add to it.
    const dayAlone = (r: Cell[]) => r.filter((c) => DAY_ALONE.test(c.text)).length > 1;
    const base = [...header].reverse().find((r) => dayAlone(r) || r.some((c) => /(19|20)\d\d|\bq[1-4]\b|\b[1-4]q|\d\/\d/i.test(c.text)));
    if (!base) { periods = []; return; }
    const cols = base.map((c) => ({ from: c.from, to: c.to, text: header.flatMap((r) => r.filter((o) => o === c || (r !== base && o.from < c.to && o.to > c.from))).map((x) => x.text).join(" ") }));
    const headings = cols.map((c) => readHeading(c.text));
    for (const h of headings) if (h?.quarter) shared.used.add(quarterIndex(h.quarter));
    const dated = datePeriods(headings, context, months, shared.anchor);
    const twice = dated.some((p, i) => p && dated.some((o, j) => j > i && o && o.end === p.end && o.months === p.months));
    periods = twice ? [] : cols.map((c, i) => ({ from: c.from, to: c.to, period: dated[i] }));
    // A name in the corner, such as a division, covers the whole table.
    const name = base[0];
    if (name.from === 0 && !dated[0] && name.text.length <= 60 && /[a-z]{3}/i.test(name.text) && scaleIn(name.text) === 1 && !/\d|ended|month|quarter|year|unaudited|except|amounts|metric|dollars/i.test(name.text)) corner = plainLabel(name.text);
  };
  for (const [place, row] of table.rows.entries()) {
    const figures = row.filter((c) => isNumber(c.text) && !YEARLIKE.test(c.text)).length;
    const naming = row.some((c) => YEARLIKE.test(c.text) || /\b(months|weeks|quarters?|years?) ended\b|\b(three|six|nine|twelve)[- ]months?\b|\bq[1-4]\b.*\d\d|\b[1-4]q\d\d/i.test(c.text) || new RegExp(`^${MONTH}\\s*\\d{1,2},?(\\s*\\d{4})?$`, "i").test(c.text));
    if (!figures) {
      if (naming || (inHeader && row.length > 1)) { if (!inHeader) { header = []; inHeader = true; } header.push(row.length === 1 && naming && row[0].from <= 1 ? [{ ...row[0], from: 0, to: 999 }] : row); }
      else if (row.length === 1 && row[0].text.length <= 120) { if (inHeader) header.push([row[0].from > 0 ? row[0] : { ...row[0], from: -1, to: -1 }]); startSection(row[0].text); }
      continue;
    }
    if (inHeader) { prepare(); inHeader = false; }
    if (!periods.some((p) => p.period)) continue;
    lines++;
    if (periods.some((p) => p.period && row.filter((c, i) => isNumber(c.text) && !/%/.test(c.text + (row[i + 1]?.text ?? "").slice(0, 2)) && c.from < p.to && c.to > p.from).length > 1)) crowded++;
    const at = row.findIndex((c) => /[a-z]{2}/i.test(c.text));
    if (at < 0 || row.slice(0, at).some((c) => isNumber(c.text))) continue;
    const raw = row[at].text, label = plainLabel(raw);
    if (label.length < 3 || label.length > 110 || isStandardLine(label) || isDerived(label) || YEAR_TO_DATE.test(raw.toLowerCase())) continue;
    const homePrice = /average|median/i.test(label) && /price/i.test(label) && !/\bper\b/i.test(label) && /homes?|backlog|deliver|closing|orders/i.test(`${label} ${section ?? ""}`);

    const values = row.flatMap((cell, i) => (i > at && (isNumber(cell.text) || /^[—–-]+$|^n\/?[amp]$/i.test(cell.text)) ? [{ cell, i }] : []));
    const found: { period: Period; i: number }[] = [], used = new Set<number>();
    for (const v of values) {
      const k = periods.findIndex((p, j) => !used.has(j) && v.cell.from < p.to && v.cell.to > p.from);
      if (k < 0) continue;
      used.add(k);
      if (periods[k].period) found.push({ period: periods[k].period!, i: v.i });
    }
    if (!found.length && values.length === periods.length) values.forEach((v, k) => { if (periods[k].period) found.push({ period: periods[k].period!, i: v.i }); });
    const nums = found.flatMap(({ period, i }) => {
      const text = row[i].text, m = NUMBER.exec(text) ?? /^\(?-?([\d,.]+)$/.exec(text), after = row[i + 1]?.text ?? "", prior = row[i - 1]?.text ?? "";
      const n = m ? Number(m[1].replace(/,/g, "")) : NaN;
      if (!m || !Number.isFinite(n) || /^(pts?|bps|pp|basis)/i.test(after)) return [];
      const negative = /^[-−(]/.test(text.replace(/[$€£\s]/g, "")) || prior === "(";
      const word = /^[^a-z]*(thousand|million|billion|k|mm?|bn?)\b/i.exec(`${text.slice(text.indexOf(m[1]) + m[1].length)} ${after}`)?.[1];
      return [{ period, value: negative ? -n : n, word: word ? { t: 1e3, k: 1e3, m: 1e6, b: 1e9 }[word[0].toLowerCase()]! : 0, raw: m[1], money: /[$€£]/.test(text) || /[$€£]$/.test(prior), percent: /%/.test(text) || /^\)?\s*%/.test(after), times: /x$/i.test(text) || /^x$/i.test(after) }];
    });
    if (!nums.length) continue;
    const unitNote = units.replace(/except[^)]*/gi, ""), moneyOnly = /\$\s*(amounts\s*)?in\s|(thousands|millions|billions) of (u\.?s\.? )?dollars|dollars\s*(amounts\s*)?in\s|\(\$/i.test(unitNote), wide = scaleIn(unitNote);
    const hint = raw.toLowerCase(), signed = nums.some((n) => n.money), times = nums.some((n) => n.times), kind = groupOf(label);
    // A region or product says little without the measure it sits under.
    const named = kind === "Other measures" && section !== null && !STATEMENT_PART.test(section) && groupOf(section) !== "Other measures", group = named ? groupOf(section!) : kind;
    const rate = PERCENT.test(label) && (!/\b(expenses?|revenues?|income|noi|ebitdar?)\b/i.test(label) || / to |%|margin|percent|ratio/i.test(raw)) && !COUNTED.test(raw) && !PLACES.test(label.replace(/(comparable|same)[- ](store|restaurant|property|club|shop|hotel|location|center|community)s?/i, ""));
    const percent = nums.some((n) => n.percent) || (sectionRate && !signed && !PER.test(label) && !times && !COUNTED.test(label) && nums.some((n) => n.raw.includes(".")) && nums.every((n) => Math.abs(n.value) <= 1000 && !n.raw.includes(","))) || (!signed && !times && (/\(%\)|percent(age)?\b|% of/.test(hint) || (percents && rate && !/cents|days/.test(hint) && nums.every((n) => Math.abs(n.value) <= 2000))));
    const per = PER.test(label) || (sectionPer && !percent && group !== "Adjusted results");
    const inSum = !percent && !times && !signed && dollars && !per && !!found.length && addsToMoney(table.rows, place, row[found[0].i].from, row[found[0].i].to), ofMoney = (!percent && !times && !per && /\b(payments? volume|merchandise (volume|value))$/i.test(label)) || (inSum && (group === "Banking and credit" || (section !== null && MONEY.test(section))));
    if ((inSum && !ofMoney && !MONEY.test(label)) || (!signed && !percent && !per && /\b(costs?|expenses?)$/i.test(label) && !MONEY.test(label))) continue;
    const money = !percent && !times && (signed || ofMoney || (dollars && per && MONEY_PER.test(label) && !/cents/.test(hint)) || /\(\$|\$ ?(in|per)|dollars/.test(hint) || (dollars && !per && !rate && ((MONEY.test(label) && !VAST.test(label)) || (named && MONEY.test(section!)) || group === "Banking and credit") && !COUNTED.test(raw)) || (moneyOnly && !per && !rate && !COUNTED.test(raw) && !LIMITED.test(label) && !PLACES.test(label) && !/^(Volumes|Customers|Stores|Production)/.test(group)) || (group === "Adjusted results" && !per));
    if (money && section && STATEMENT_PART.test(section) && group !== "Adjusted results" && !per) continue;
    if (!wanted(label, { money, percent, operating, reconciliation, section })) continue;
    if (context.report && !operating && ((money && !BUSINESS.test(label)) || (dollars && !money && !percent && !per && !COUNTED.test(raw)) || group === "Other measures" || (group === "Banking and credit" && !percent))) continue;
    if (!percent && /(capital|leverage)( ratio)?$/i.test(label)) continue;
    if (context.foreign && !money && !percent && !per && (statement || group === "Banking and credit" || kind === "Other measures" || nums.some((n) => n.value < 0) || /\b(net|costs?|expenses?|gain|loss|income|revenues?|fees?|assets?|advances|liabilit\w+|payable|receivable|deposits?|charge|depreciation|prepaid)\b/i.test(raw)) && !PHYSICAL.test(raw)) continue;
    if (context.foreign && !money && !percent && /\baccounts$/i.test(label) && /deposits/i.test(everything)) continue;
    if (context.foreign && statement && money && !BUSINESS.test(label)) continue;
    const own = scaleIn(raw);
    let scale = percent || times || rate ? 1 : own !== 1 ? own : homePrice && nums.every((n) => Math.abs(n.value) < 10_000) ? wide : per || (!money && PLACES.test(label) && !VAST.test(label)) || (!money && section !== null && /\bratios?$/i.test(section)) ? 1 : sectionScale !== 1 ? sectionScale : money ? (wide === 1 && nums.some((n) => /\./.test(n.raw) || Math.abs(n.value) < 1e6) ? assumed : wide) : !moneyOnly ? wide : 1;
    // "$2.7 billion" says its own scale, whatever the table's is.
    const worded = !percent && !times && nums.every((n) => n.word);
    if (worded) { for (const n of nums) n.value *= n.word; scale = 1; }
    if (!money && own === 1 && scale > 1 && LIMITED.test(label) && nums.some((n) => Math.abs(n.value) * scale > (scale === 1e3 ? 1e9 : 5e9))) scale = 1;
    if (!money && own === 1 && scale >= 1e6 && nums.some((n) => Math.abs(n.value) >= (VAST.test(label) || /volume/i.test(label) ? 1e5 : 1000) && !n.raw.includes("."))) scale = 1;
    if (!money && own === 1 && sectionScale === 1 && scale > 1 && outsideScale(units, raw)) scale = 1;
    // A count of this many thousands is already in full; in a table of millions a "number of" line usually is too.
    if (!money && !percent && own === 1 && scale > 1 && !VAST.test(label) && /\bnumber of\b|\bvisits\b|encounters|homes (delivered|closed|sold)/i.test(raw) && nums.some((n) => Math.abs(n.value) >= (scale === 1e3 && !/homes/i.test(raw) ? 1e5 : 100) && !n.raw.includes("."))) scale = 1;
    // Vehicles or accounts in the tens of thousands of thousands, in a table of money, are their value.
    if (!money && !percent && !per && (dollars || /\bdollars\b/i.test(units)) && own === 1 && scale >= 1e3 && OWNED.test(label) && !VAST.test(label) && !/number|count/i.test(raw) && nums.some((n) => Math.abs(n.value) >= (/accounts|products/i.test(label) ? 2e4 : 1000))) continue;
    // Thousands are never given to the cent: these are figures a share.
    if (money && !per && !worded && own === 1 && scale === 1e3 && nums.every((n) => /\.\d\d$/.test(n.raw) && Math.abs(n.value) < 1000)) { if (A_SHARE.test(label)) scale = 1; else continue; }
    // Power is given in its own unit, which the name keeps.
    const power = /\((?:in )?([mgtk]wh?)\)/i.exec(raw)?.[1];
    if (power && /^g/i.test(power) && !money) scale = 1;
    // An amount of money with decimals and no stated scale can't be read safely.
    const share = money && !per && scale === 1 && !worded && A_SHARE.test(label) && nums.every((n) => /\.\d\d$/.test(n.raw) && Math.abs(n.value) < 1000);
    if (money && !per && !share && scale === 1 && nums.every((n) => Math.abs(n.value) < 1e7)) continue;
    // The sign belongs to a column of changes when the figures are too large to be shares of anything.
    if (percent && nums.some((n) => Math.abs(n.value) > 5000 || n.raw.includes(",") || (Math.abs(n.value) > 300 && !COVERAGE.test(raw)))) continue;
    if (!percent && ((rate && nums.some((n) => Math.abs(n.value) > 1000)) || /^occupancy$/i.test(label))) continue;
    // A percentage beside a balance is a rate or a share, and only its section says which.
    const unsaid = percent && !rate && group === "Banking and credit" && !/ratio|rate|margin|yield|percent|%|return|cost|growth| to |\//i.test(raw);
    if (unsaid && (!section || STATEMENT_PART.test(section))) continue;
    // Divisions listed under a statement line, such as operating income, are its parts.
    if (section && !percent && !per && group !== "Adjusted results" && (isStandardLine(section) || (!money && dollars && (kind === "Customers and users" ? ofRevenue : /^(total |net )*(revenues?|sales)$/i.test(section)) && !COUNTED.test(raw.replace(/customers?/gi, ""))))) continue;
    // Orders in a table of dollars may be their value or their number.
    if (!money && !percent && !per && dollars && scale >= 1e6 && /\borders$/i.test(label)) continue;
    // A line we don't recognise, without a unit, in a table of money: it could be either.
    if (kind === "Other measures" && !money && !percent && !per && dollars && !LIMITED.test(label) && !(named && (!/^(Customers|Sales)/.test(group) || LIMITED.test(section!) || VAST.test(section!) || /encounters|visits|patient|contracts/i.test(section!))) && !/\b(rooms|trucks|tractors|trailers|railcars|aircraft)\b/i.test(label)) continue;
    if (!money && !percent && !per && !times && !rate && dollars && !/^(Production|Stores)/.test(group) && ![LIMITED, VAST, COUNTED, COUNTABLE].some((r) => r.test(label) || (named && r.test(section!)))) continue;
    // A rate under a heading such as "charge-offs to average loans", given in basis points or without a unit.
    if (section && !percent && / to (average|total) /i.test(section) && !/ to /.test(raw)) continue;
    if (context.report && !money && !percent && !per && nums.some((n) => n.value < 0) && group !== "Adjusted results" && !/change|net (new|add)|growth|adds|additions/i.test(raw)) continue;
    const unit: KpiUnit = percent ? "percent" : money ? (share || (per && (scale === 1 || homePrice)) ? "perUnit" : "money") : per || times || rate || (scale === 1 && nums.some((n) => /\./.test(n.raw))) ? "number" : "count";
    if (group === "Banking and credit" && unit === "number" && !per && !times && !rate) continue;
    const of = measure && unit === "count" ? measure : measured(raw);
    const facts: Row["facts"] = new Map();
    for (const n of nums) { const id = `${n.period.months || 3}|${n.period.end}`; if (!facts.has(id)) facts.set(id, { value: percent ? Number((n.value / 100).toPrecision(12)) : Number((n.value * scale).toPrecision(12)), months: n.period.months, end: n.period.end }); }
    const bySection = !nums.some((n) => n.percent) && percent && sectionRate && !rate;
    const said = power && !money && !percent ? `${label} (${power})` : label;
    const full = (named || ((bySection || unsaid) && section)) && !label.toLowerCase().includes(section!.toLowerCase()) ? `${section}: ${said}` : said;
    out.push({ base: kpiKey(full), label: of && !full.toLowerCase().includes(of.toLowerCase()) ? `${full} (${of})` : full, section, heading: corner ?? headingOf(table.before), table: index, group, unit, facts });
  }
  // Several figures under one period belong to parts of the company that the headings name, not to the company.
  return crowded > lines * 0.3 ? [] : out;
}

const agree = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.006 + 1e-9;
const clash = (a: Row, b: Row) => a.unit !== b.unit || [...a.facts].some(([id, f]) => { const other = b.facts.get(id); return !!other && !agree(f.value, other.value); });
const alike = (rows: Row[]) => rows.every((r, i) => rows.slice(i + 1).every((o) => !clash(r, o)));
const groupBy = (rows: Row[], name: (r: Row) => string) => { const map = new Map<string, Row[]>(); for (const r of rows) map.set(name(r), [...(map.get(name(r)) ?? []), r]); return [...map.values()]; };
const byName = (rows: Row[]) => groupBy(rows, (r) => kpiKey(r.label));

const under = (r: Row, name: string | null): Row[] => (name && kpiKey(name) !== kpiKey(r.label) ? [{ ...r, label: `${name}: ${r.label}` }] : []);

/** Lines sharing a name but not their figures are told apart by the section or title they sit under, or left out. */
function settle(rows: Row[]): Row[] {
  // Twice in one table: each belongs to the section above it.
  const sections = groupBy(rows, (r) => r.base).flatMap((same) => {
    const split = same.some((r, i) => same.slice(i + 1).some((o) => o.table === r.table && (r.label !== o.label || clash(r, o))));
    return split ? same.flatMap((r) => (r.section && !STATEMENT_PART.test(r.section) ? under(r, r.section) : [r])) : same;
  });
  // In several tables: the first keeps its name, the others take their table's title.
  return byName(sections).flatMap((same) => {
    if (alike(same)) return same;
    const first = same.filter((r) => r.table === same[0].table), rest = same.filter((r) => r.table !== same[0].table && first.some((f) => clash(f, r)));
    const titled = new Set(same.map((r) => r.heading)).size > 1;
    return byName([...(alike(first) ? (first[0].heading && rest.length && isDivision(first[0].heading) ? first.flatMap((r) => under(r, r.heading)) : first) : []), ...rest.flatMap((r) => under(r, titled ? r.heading : r.section))]).flatMap((group) => (alike(group) ? group : []));
  });
}
const isDivision = (heading: string) => !KPI_TABLE.test(heading) && !/consolidated|summary|highlights|results|total company/i.test(heading) && heading.length <= 40;

/** The scale every table that states one shares, for tables that run on to a new page without repeating it. */
function usualScale(tables: GridTable[]): number {
  const stated = tables.map((t) => scaleIn(`${t.before.slice(-160)} ${t.rows.slice(0, 5).flat().filter((c) => /\bin (u\.?s\.? )?(dollars|\$|thousands|millions|billions)|\$0?00/i.test(c.text)).map((c) => c.text).join(" ")}`)).filter((n) => n !== 1);
  return stated.length >= 2 && stated.every((n) => n === stated[0]) ? stated[0] : 1;
}

/** Management's discussion in a 10-Q or 10-K, from its heading to the next item. */
export function discussionOf(html: string): string {
  const ends = [...html.matchAll(/Quantitative\s+and\s+Qualitative\s+Disclosures?/gi)].map((m) => m.index);
  const starts = [...html.matchAll(/Discussion\s+and\s+Analysis\s+of\s+Financial/gi)].map((m) => ({ at: m.index, end: ends.find((e) => e > m.index) ?? html.length, titled: /item\s*[27]\s*\.?/i.test(clean(html.slice(Math.max(0, m.index - 1500), m.index).replace(/^[^<]*>/, "")).slice(-60)) }));
  const long = starts.filter((s) => s.end - s.at > 30_000);
  // Starting from the table of contents would take in the statements and their notes.
  const after = long.filter((s) => !/integral\s+part\s+of\s+the/i.test(html.slice(s.at, s.end))), from = after.length ? after : long, start = from.find((s) => s.titled) ?? from.at(-1);
  return start ? html.slice(start.at, start.end) : "";
}

/** The figures of one filing, read from its documents together so that names stay distinct across them. */
export function kpiFacts(documents: string | ReadDocument | (string | ReadDocument)[], context: KpiContext): KpiFact[] {
  const tables = [documents].flat().flatMap((d) => (typeof d === "string" ? scanGrid(d) : d.tables)), shared: Shared = { scale: usualScale(tables), anchor: null, used: new Set() }, read = () => tables.flatMap((table, i) => rowsOf(table, i, context, shared));
  read();
  shared.anchor = reportedName(context, shared.used);
  const rows = settle(read());
  return byName(rows).flatMap((same) => {
    const facts = new Map(same.flatMap((r) => [...r.facts]).reverse());
    return [...facts.values()].map((f) => ({ label: same[0].label, group: same[0].group, unit: same[0].unit, ...f }));
  });
}
