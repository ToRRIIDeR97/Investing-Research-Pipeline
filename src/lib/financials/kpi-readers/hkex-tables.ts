// Reads the operating lines of a laid-out results document: the period from the column headings, the unit from the
// label or the table's own note. A figure whose period or unit isn't plain is left out.
import { kpiKey, type GridTable, type KpiFact, type KpiUnit } from "@/lib/research/history/kpi-tables";
import { CHANGE, datesIn, iso, readHeading } from "./hkex-periods";
import { ACCOUNTING, DERIVED, termFor, type Term, type Want } from "./hkex-terms";

export type HkexContext = { filed: string; form: string; /** The day the period the filing reports ends. */ reported: string | null; yearEndMonth: number; /** What the report's amounts are in. */ currency?: string | null };
type Cell = GridTable["rows"][number][number];
type Column = { at: boolean; flow: number | null; end: string } | null;

const FIGURE = /^\(?[-−–+]?\s*(?:RMB|HK\$|US\$|\$)?\s*[-−–]?(\d{1,3}(?:,\d{3}){0,5}(?:\.\d{1,6})?|\d{1,12}(?:\.\d{1,6})?)\)?\s*(%?)\)?$/;
const NOTHING = /^([—–-]+|n\/?a|n\.?m\.?|nil)$/i;
const isFigure = (text: string) => FIGURE.test(text) && !/^(19|20)\d\d$/.test(text);
const HEADINGS = /\b(20\d\d|months?|quarter|years?|ended|as at|as of|unaudited|audited|restated|million|billion|thousand|[$]m|[$]bn|[$]|rmb|change|notes?)\b|\b[1-4][qh] ?\d\d\b/i;

/** The row is part of a table's headings: no figures, and words a heading uses. */
const headingRow = (row: Cell[]) => !row.some((c) => c.from > 0 && isFigure(c.text)) && row.some((c) => HEADINGS.test(c.text.replace(/\(\s*notes?\b[^)]*\)/gi, "")) || datesIn(c.text).length > 0);

/** A heading the layout ran together ("30 September 30 September") is shared out over its columns. */
function shareOut(cell: Cell): Cell[] {
  const width = cell.to - cell.from, dates = [...cell.text.matchAll(/\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December|Sept?|Jun|Mar|Dec)\b(?: 20\d\d)?/g)].map((m) => m[0]);
  const years = /^(\s*20\d\d){2,}\s*$/.test(cell.text) ? cell.text.trim().split(/\s+/) : [];
  // "July to January to" and "September September" likewise.
  const starts = /^(\s*(January|April|July|October) to)+\s*$/.test(cell.text) ? cell.text.match(/(January|April|July|October) to/g)! : [];
  const ends = /^(\s*(March|June|September|December)\b)+\s*$/.test(cell.text) ? cell.text.trim().split(/\s+/) : [];
  const parts = width < 2 ? null : [dates, years, starts, ends].find((p) => p.length === width) ?? null;
  return parts ? parts.map((text, i) => ({ text, from: cell.from + i, to: cell.from + i + 1 })) : [cell];
}

/** Which of several period phrases a column stands under, from where the dates start to run again. */
function flowsByGroup(phrases: number[], ends: (string | null)[]): (number | null)[] | null {
  let group = 0, before: string | null = null;
  const groups = ends.map((end) => { if (end && before && end > before) group++; if (end) before = end; return end ? group : -1; });
  return group + 1 === phrases.length ? groups.map((g) => (g < 0 ? null : phrases[g])) : null;
}

/** A note on the table's units, which may stand over several columns. */
const UNIT_NOTE = /\b(in (millions|thousands|billions)|except|unless|expressed|per square)\b|^\(.*(million|billion|thousand).*\)$|^((RMB|HK\$|US\$)\W?)?(million|billion|thousand)s?$|^(RMB|HK\$|US\$|\$)\W?(m|bn|000|million|billion|thousand)?$/i;
const PERIOD_WORDS = /\b(and|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|months?|quarters?|years?|ended|ending|end|as|at|of|the|for|from|to|in|on|period|first|second|third|fourth|half|full|three|six|nine|twelve|unaudited|audited|restated|reviewed|reported|actual|rmb|hkd|usd|mop|hk|us|million|millions|billion|thousand|bn|mn|interim|annual|balance|fiscal|fy|st|nd|rd|th|renminbi|dollars|yuan|[1-4][qh](\d\d)?|[qh][1-4]|9m(\d\d)?|\d+)\b/gi;
const NAMES = /[a-z]{2}/i;

/** The period of every value column, or null for columns that have none. */
export function columnsOf(header: Cell[][], width: number, context: HkexContext, title = ""): Column[] {
  // Introductions, and notes on units that run over two lines, say nothing about a column.
  let open = false;
  const rows = header.map((row) => {
    const kept = row.filter((c) => !open && !/following|\btable\b|set (out|forth)|summari[sz]e|incorporated|stock code|announcement/i.test(c.text));
    open = row.some((c) => UNIT_NOTE.test(c.text) && /(\band|,|\bexcept( for)?)$/i.test(c.text.trim()));
    return kept.flatMap(shareOut);
  });
  const corner = rows.flatMap((r) => r.filter((c) => c.from === 0)).map((c) => c.text).join(" ");
  const own0 = readHeading(corner, context.yearEndMonth);
  // The title just above the table may name the day or the length the columns share.
  const above = readHeading(title, context.yearEndMonth);
  const shared = { ...own0, day: own0.day ?? above.day, flows: own0.flows.length ? own0.flows : above.flows, at: own0.at || (!own0.flows.length && above.at) };
  const phrases = rows.flatMap((r) => r.filter((c) => c.from > 0 && readHeading(c.text, context.yearEndMonth).flows.length)).sort((a, b) => a.from - b.from);
  const own = Array.from({ length: width }, (_, i) => {
    const k = i + 1;
    const text = rows.flatMap((r) => r.filter((c) => c.from > 0 && c.from <= k && c.to > k && !UNIT_NOTE.test(c.text))).map((c) => c.text).join(" ");
    const lowest = rows.flatMap((r) => r.filter((c) => c.from > 0 && c.from <= k && c.to > k)).at(-1)?.text.trim() ?? "";
    return { text, heading: readHeading(text, context.yearEndMonth), bare: /^20\d\d$/.test(lowest) ? Number(lowest) : null };
  });
  // A column headed with anything but a period (a segment, a product, a measure) isn't the company's figure for that period.
  const change = own.map((c) => CHANGE.test(c.text) || NAMES.test(c.text.replace(PERIOD_WORDS, " ")));
  const dated = own.map(({ heading, bare }, i): string | null => {
    if (change[i]) return null;
    // A year of its own at the foot of the column beats the year in a phrase that runs over several columns.
    if (heading.end && bare && Number(heading.end.slice(0, 4)) !== bare) return iso(bare, Number(heading.end.slice(5, 7)), Number(heading.end.slice(8)));
    if (heading.end) return heading.end;
    // The year stands in the column, the day in the corner or in the filing's own period.
    if (!heading.year) return null;
    const day = heading.day ?? shared.day;
    // A year on its own doesn't say which day the figure is for.
    return day ? iso(heading.year, day[0], day[1]) : null;
  });
  const kinds = [...new Set(phrases.flatMap((c) => readHeading(c.text, context.yearEndMonth).flows))];
  const grouped = kinds.length > 1 ? flowsByGroup(phrases.flatMap((c) => readHeading(c.text, context.yearEndMonth).flows), dated) : null;
  return own.map(({ heading }, i): Column => {
    const end = dated[i];
    if (!end) return null;
    let flow: number | null = null;
    if (grouped) flow = grouped[i];
    else if (kinds.length === 1) flow = kinds[0];
    else if (heading.flows.length === 1) flow = heading.flows[0];
    else if (shared.flows.length === 1) flow = shared.flows[0];
    // With several phrases over the table and no clear owner, the length is not known.
    const unsure = !grouped && kinds.length > 1 && heading.flows.length !== 1;
    const at = heading.at || shared.at || (!flow && !kinds.length);
    return { at, flow: unsure ? null : flow, end };
  });
}

const SCALES: Record<string, number> = { thousand: 1e3, "'000": 1e3, "000": 1e3, k: 1e3, million: 1e6, mn: 1e6, m: 1e6, mm: 1e6, billion: 1e9, bn: 1e9, trillion: 1e12 };
const SCALE_WORD = /(?<![a-z])(trillion|billion|million|thousand|bn|mn)s?(?![a-z])|('000)s?(?![a-z])|[$]\s?(m|bn|k)\b|\bin (000)s?\b|\((000)\)/i;
// "HK$’M", "RMBbn" and "$m" name the scale in the same word as the currency.
const spelled = (text: string) => text.replace(/[‘’]/g, "'").replace(/\bin ?' ?000\b/gi, "in 000").replace(/(RMB|HK\$|US\$) ?in ?(?=thousands|millions|billions)/gi, "$1 in ").replace(/(RMB|HK\$|US\$|\$)\s?[’']?(bn|m)\b/gi, (_, unit: string, size: string) => `${unit} ${size.toLowerCase() === "bn" ? "billion" : "million"}`);
const scaleOf = (text: string) => { const m = SCALE_WORD.exec(spelled(text)); return m ? SCALES[(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]).toLowerCase()] : null; };
const CURRENCY = /\b(Korean Won|KRW|rupiah|baht|ringgit|rupees?|pesos?|reais|MNT|tugriks?|NT\$|TWD)\b|RMB|HKD|USD|HK\$|US\$|MOP|\$|renminbi|dollars|yuan|¥|cents\b|€|£|\b(EUR|GBP|SGD|JPY|AUD|THB|MYR|INR|CAD|CHF)\b|\b(euros?|yen|pounds sterling)\b/i;
/** What a column of units may say. */
const UNIT_CELL = /€|£|EUR|GBP|RMB|HKD|USD|HK\$|US\$|\$|cents\b|barrel|boe\b|cubic|tonne|\btons?\b|kwh|gramme|'000|thousand|million|billion|^%$/i;
const PHYSICAL = /\b(tonne|tonnes|tons?|boe|bbls?|barrels?|kwh|mwh|gwh|twh|mw|gw|square (feet|metres|meters)|sq\.? ?(ft|m)\b|ounces?|cubic ?(feet|foot|metres?|meters?)|cubic|kilometres?|km\b|teus?|vehicles|units|lots|contracts)\b/i;

const lastSentence = (text: string) => text.slice(-200).split(/(?<=[.;])\s+/).at(-1) ?? "";

/** What the table states about its own figures: "(RMB in millions, unless specified)", "HK$ million", "$m". */
export function tableNote(table: GridTable, header: Cell[][]): { scale: number | null; money: boolean } {
  // Only the sentence just before the table speaks of it, and one holding a figure is prose about something else.
  const above = lastSentence(table.before);
  const lines = [...header.flat().map((c) => c.text), HOLDS_FIGURE.test(above) ? "" : above];
  const note = lines.map(spelled).find((t) => SCALE_WORD.test(t) && (/\b(in|unit|expressed)\b|^\(|[$]\s?(m|bn)\b|^(RMB|HK\$|US\$)/i.test(t)));
  // A column headed by a currency alone holds money, whatever the lines are called.
  const priced = header.flat().some((c) => c.from > 0 && /^(RMB|HK\$|US\$|HKD|USD)$/.test(c.text.trim()));
  if (!note) return { scale: null, money: priced };
  return { scale: scaleOf(note), money: priced || CURRENCY.test(note) };
}

/** The unit a label states, and the label without it. */
export function labelUnit(text: string) {
  const raw = text.replace(/ ((?:(?:ten )?thousand|million|billion) (?:tonnes?(?:[ -](?:km|kilometres))?|tons?|kwh|barrels|boe))(?![\w)])/i, " ($1)");
  let scale = null as number | null, physical = null as string | null, money = false, percent = false, per = false;
  const label = raw.replace(/\(([^()]{1,60})\)|,\s*((?:in )?(?:RMB|HK\$|US\$)\s?(?:million|billion|thousand)?s?)$/gi, (whole, inside?: string, tail?: string) => {
    const words = (inside ?? tail ?? "").trim();
    const found = /^ten[- ]thousand/i.test(words) || /\b10,000\b/.test(words) ? 1e4 : scaleOf(words) ?? (/^(m|mm)$/i.test(words) ? 1e6 : null);
    const cash = CURRENCY.test(words), cents = /cents\b/i.test(words), share = /%|per ?cent|percentage/i.test(words), thing = PHYSICAL.exec(words)?.[0] ?? null;
    if (!found && !cash && !share && !thing && !/^mm(boe|bbl)/i.test(words)) return whole;
    scale ??= /^mm(boe|bbls?)/i.test(words) ? 1e6 : found;
    // Cents stay in the name: the figure is not an amount in whole currency.
    if (cents) return ` (${words})`;
    money ||= cash; percent ||= share; per ||= cash && /\/|\bper\b/i.test(words);
    physical ??= thing ?? (/^mm(boe|bbl)/i.test(words) ? words.slice(2) : null);
    // The unit that stays says what is counted; the scale goes into the value.
    return physical && !cash ? ` (${physical})` : per ? ` (${words.replace(/\s*\/\s*/g, "/")})` : " ";
  });
  // "Sales of oil (tonnes) products": the unit a wrapped row left in the middle goes to the end.
  const tidy = label.replace(/\s+/g, " ").replace(/ (?=[:,)])/g, "").trim().replace(/^(.+?) (\((?:tonnes?|tons?|barrels|bbls?|boe|kWh|MWh|GWh|cubic feet|units)\)) ([a-z].*)$/i, "$1 $3 $2");
  return { label: tidy, scale, money, percent, per, physical };
}

/** The company's wording without footnote marks. */
export function cleanLabel(raw: string): string {
  let s = raw.replace(/[“”"]/g, "").replace(/\s*\(\s*[#*]?\s*\)/g, "").replace(/\s+:/g, ":").replace(/\s+/g, " ").trim().slice(0, 160);
  s = s.replace(/\s+\d{1,2}(?:,\s?\d{1,2})+(?=$|\s*\()/g, "");
  for (let i = 0; i < 3; i++) s = s.replace(/\s*(\(\s*(\d{1,2}|[a-h]|i{1,3}|iv|v|note\s?\d*)\s*\)|[*#†‡^§]+|\[\d{1,2}\])\s*(?=\(|$)/gi, "").replace(/(?<!\b(?:CET|AT))(?<=[a-z)]{2})\d{1,2}(?:,\d{1,2})*(?=\s|$|[,(:])/gi, "").replace(/[\s:,;.–—-]+$/, "").trim();
  s = s.replace(/\s*\(?\bnotes?\s?\d{1,2}\)?(?=$|\s*\()|(?<=[a-z])note\s?\d{1,2}(?=$|\s*\()/gi, "");
  s = s.replace(/(?<=[A-Za-z]{2})\(\d{1,2}\)(?= )/g, "");
  s = s.replace(/\b([A-Z]{3}) [1-9](?= of\b)/, "$1").replace(/([a-z]{3})(?<!\b(?:tier|phase|level|line|terminal|stage|zone|class)) [1-9]$/i, "$1");
  return s.replace(/^\d{1,2} (?=[A-Z])/, "").replace(/^(\d{1,2}[.)]|[IVX]{1,4}[.)]|\([a-zA-Z0-9]{1,4}\)) +(?=[A-Z])/, "").replace(/^[-–—•·▪]\s*/, "").replace(/^of which:?\s*/i, "").replace(/[#*†‡]/g, "").trim();
}

const PROSE = /follows|\btable\b|set (out|forth)|below|[.!?]$/i;
const CURRENCY_ONLY = /^\W*(RMB|HKD?|USD?|HK\$|US\$)\W*(million|billion|thousand|'000)?\W*$/i;
const RUNS_ON = /(\bunder the [A-Z][a-z]+$|\b(of|and|to|the|in|from|at|for|per|on|with|attributable|by|a|or|&)|[-–,(/])$/i;

/** Tables about a subset: the stores open long enough to compare, or a business bought and still counted apart. */
const SUBSET = /same[- ](store|hotel|restaurant|shop)|like[- ]for[- ]like|\bmature[ds]?\b|comparable (store|hotel|restaurant|shop)|\bLegacy[- ]/i;
const NUMBERED = /^(\(([ivxIVX]{1,4}|\d{1,2}|[a-zA-Z])\)|\d{1,2}\.|[IVX]{1,4}\.) /;
type Line = { label: string; section: string | null; /** A part of the line above, or with names the label doesn't hold. */ part: boolean; cells: Cell[]; header: Cell[][]; /** It comes after a line saying what follows is a subset. */ subset: boolean };
/** The table's figure lines, with wrapped labels joined, each with the headings and the section above it. */
export function linesOf(table: GridTable): Line[] {
  const out: Line[] = [];
  let header: Cell[][] = [], inHeader = true, section: string | null = null, pending: string | null = null, last: Line | null = null, subset = false;
  const settle = () => { if (pending !== null) { const name = cleanLabel(pending); section = /[a-z]{3}/i.test(name) && !PROSE.test(pending) && !CURRENCY_ONLY.test(name) && !UNIT_NOTE.test(name) ? name : null; } pending = null; };
  // In a numbered table only a numbered line heads a section; other lone lines run on from the line above.
  const numbered = table.rows.filter((r) => r.every((c) => c.from === 0) && NUMBERED.test(r.map((c) => c.text).join(" ")) && r.map((c) => c.text).join(" ").length <= 40).length > 1;
  for (const cells of table.rows) {
    // A number or letter set apart from its label ("(III) | Power") is one label.
    const names = cells.filter((c) => c.from === 0);
    const row = names.length > 1 && /^(\(?[a-z0-9]{1,4}\)|\d{1,2}[.)]?|[IVX]{1,4}\.|[•·])$/i.test(names[0].text) ? [{ text: names.map((c) => c.text).join(" "), from: 0, to: 1 }, ...cells.filter((c) => c.from > 0)] : cells;
    const figures = row.filter((c) => c.from > 0 && (isFigure(c.text) || NOTHING.test(c.text)));
    const first = row[0]?.from === 0 ? row[0].text : "";
    if (!figures.some((c) => isFigure(c.text))) {
      subset ||= row.some((c) => c.text.length < 90 && SUBSET.test(c.text));
      if (headingRow(row)) { if (!inHeader) { header = []; inHeader = true; section = null; } settle(); header.push(row); last = null; continue; }
      if (row.length === 1 && first) {
        // A line ending a sentence is the end of a note, not the rest of a label.
        if (last && !pending && !NUMBERED.test(first) && !/[.!?]$/.test(first) && (numbered || /^([a-z]|\()/.test(first))) { last.label = `${last.label} ${first}`; continue; }
        if (pending && (RUNS_ON.test(pending) || /^[a-z(]/.test(first))) pending = `${pending} ${first}`;
        else { settle(); pending = first; }
      } else if (inHeader) header.push(row);
      continue;
    }
    inHeader = false;
    let label = first;
    // A column of units beside the labels belongs to the name.
    const unit = row[1] && row[1].from <= 1 && !isFigure(row[1].text) && row[1].text.length <= 30 && UNIT_CELL.test(spelled(row[1].text)) ? row[1].text : null;
    if (pending && label && (/^[-–—]/.test(pending) || RUNS_ON.test(pending.trim()) || /^([a-z]|and |\()/.test(label) || (pending.split("(").length > pending.split(")").length))) { label = `${pending} ${label}`; pending = null; }
    else settle();
    // A second column of names (a country beside a product) splits what the first names.
    const split = row[1]?.from === 0 && row[1].text !== unit && !isFigure(row[1].text) && !/^(units?|number|nos?\.?|persons?|households?|vehicles|stations?)$/i.test(row[1].text);
    if (!label || split) { last = null; continue; }
    last = { label: unit ? `${label} (${unit})` : label, section, part: /^\s*[-–—•·]/.test(label), cells: row.filter((c) => c.from > 0 && c.text !== unit), header, subset };
    out.push(last);
  }
  return out;
}

/** Headings that sort measures without naming a part of the company, compared without spaces or marks. */
const SORTING = "key|selected|main|major|other|summaryof|summary|consolidated|group|operating|operational|business|financial|performance|regulatory|market|and";
const SORTED = "data|indicators?|information|statistics|metrics|ratios?|highlights|performance|results|drivers|summary";
const NEUTRAL = new RegExp(`^((${SORTING})*(${SORTED})|(capitaladequacy|capital|key|liquidity|regulatory|financial)(ratios?|indicators?)|(riskbased)?capitaladequacyratios?.{0,20}|riskbasedcapitalratios.{0,30}|assetquality(indicators)?|loanquality(indicators)?|liquiditycoverageratio|netstablefundingratio|leverageratio|solvency(margin)?(ratios?)?|profitability(indicators)?|capitalleverageandliquidity|reportedresults|embeddedvalue|newbusiness(performance)?|ifrsearnings|results|group|total|ratios)$`);
const squeezed = (name: string) => name.toLowerCase().replace(/\((note|unaudited)[^)]*\)/g, "").replace(/[^a-z]/g, "");
/** Words the layout ran together, or a name cut off. */
const GLUED = /(?<![A-Za-z])(?!(WeChat|RevPAR|RevPar|MoviePlus|McDonald)\b)[A-Z]?[a-z]{2,}[A-Z][a-z]{2,}|[A-Za-z]{19,}|\b(of|and)(the|of|and)\b|[a-z]\((in|as)(?=[A-Za-z])|(period|year|end)of|oflast/;
/** A figure inside the label: the line is a sentence, not a row name. */
const HOLDS_FIGURE = /\d[\d,.]* ?(million|billion|thousand)\b|\d{1,3},\d{3}|\d\.\d+%/i;
const whole = (label: string) => !HOLDS_FIGURE.test(label) && !/^[a-z](?![A-Z])/.test(label) && !GLUED.test(label) && label.split("(").length === label.split(")").length && !RUNS_ON.test(label);

const titled = (name: string) => (name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s(-])[a-z]/g, (c) => c.toUpperCase()) : name);
/** Rows that name a capital ratio only by its tier, under a heading that says they are capital ratios. */
const TIER = /^(common equity tier[- ]?(1|one|i)|cet[- ]?1|core tier[- ]?(1|one|i)|tier[- ]?(1|one|i)|total)( capital)?( adequacy)?( ratio)?$/i;

/** The row's own name, finished from its heading where the row only names a tier. */
function ownName(line: Line): string {
  const raw = cleanLabel(line.label.replace(/^(of which|including):?\s*/i, ""));
  if (line.section && /capital(adequacy)?ratios?/.test(squeezed(line.section)) && TIER.test(raw)) return /ratio$/i.test(raw) ? raw : `${raw}${/capital/i.test(raw) ? "" : " capital"} ratio`;
  return raw;
}

const stem = (label: string) => kpiKey(labelUnit(label).label.replace(/^(total )?(number of )?/i, ""));

/** Names that stand under two or more headings of one table: the headings then separate parts of the company. */
function repeated(lines: Line[]): Set<string> {
  const under = new Map<string, Set<string>>();
  for (const line of lines) if (line.section && !NEUTRAL.test(squeezed(line.section))) under.set(stem(ownName(line)), (under.get(stem(ownName(line))) ?? new Set()).add(squeezed(line.section)));
  return new Set([...under].filter(([, sections]) => sections.size > 1).map(([name]) => name));
}

/** A heading that says outright it is one business of the company. */
const PART_NAMED = /^[A-Z][A-Za-z-]+( [A-Za-z-]+){0,2} (business|segment)$/i;

/** The whole label, or null when the part of the company it stands for can't be named for certain. */
function wholeLabel(line: Line, parts: Set<string>): string | null {
  const raw = ownName(line);
  if (line.part || raw.length < 3 || raw.length > 120 || !/[a-z]{2}/i.test(raw) || !whole(raw)) return null;
  if (!line.section) return raw;
  const section = line.section.replace(/[\s:]+$/, ""), words = section.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  if (NEUTRAL.test(squeezed(section))) return raw;
  // Under "Average daily room rate" a row "Leased hotels" is a rate, not a number of hotels.
  if (termFor(section)?.want.some((w) => w === "per" || w === "percent")) return null;
  // "Mobile Customers" under "Mobile Communications" says its part itself.
  if (words.length > 0 && words.length <= 3 && new RegExp(`\\b${words[0]}\\b`, "i").test(raw)) return raw;
  // "Banking business" and "Banking" are one part, and have to read the same in every filing.
  return (parts.has(stem(raw)) || PART_NAMED.test(section)) && section.length <= 80 && whole(section) ? `${titled(section).replace(/ business$/i, "")}: ${raw}` : null;
}

const fits = (want: Want[], unit: KpiUnit) => want.some((w) => (w === "per" ? unit === "perUnit" || unit === "number" : w === "number" ? unit === "number" || unit === "count" : w === "money" ? unit === "money" || unit === "perUnit" : w === unit));

const MOVEMENT = /\b(openings?|opened|closures?|closed|additions?|newly|disposals?|net (increase|decrease)|new (\w+ ){0,3}(customers?|subscribers?|users?|members?|accounts?|stores?|shops?|outlets?|restaurants?|hotels?)|who (had |have )?(made|placed|purchased|visited|used|spent))\b/i;
/** Figures that only use a measure as their base, or measure something else about it. */
const RATE_OF = /emission|consumption|intensity|\bper (employee|million|head|capita)\b/i;
/** Counts of people who aren't customers, and figures for each share. */
const NOT_CUSTOMERS = /\b(directors?|board|committees?|family|supervisors?|shareholders?|holders?|senior management|meetings?|union)\b|per share/i;
/** Volumes that count things name their unit themselves; any other volume needs one written. */
const THINGS = /\b(passengers?|boardings|patronage|ridership|orders|transactions|trips|visits|nights|vehicles|cars|aircraft|teus?)\b/i;
const SEAT_KM = /\b(rpk|ask|rtk|atk|rftk|aftk)s?\b|(passenger|seat|tonne)[- ]kilomet/i;

// The others come first so that "S$" or "A$" is never read as a bare dollar.
const CURRENCIES: [RegExp, string][] = [[/EUR\b|€|\beuros?\b/i, "EUR"], [/GBP\b|£/, "GBP"], [/(?<![A-Z])S\$|\bSGD\b/, "S$"], [/(?<![A-Z])A\$|\bAUD\b/, "A$"], [/\bJPY\b|Japanese yen/i, "JPY"], [/RMB|renminbi|¥|yuan/i, "RMB"], [/HK\$|HKD|HK dollar/i, "HK$"], [/US\$|USD|US dollar/i, "US$"], [/MOP/, "MOP"]];
const currencyOf = (text: string) => CURRENCIES.find(([re]) => re.test(text))?.[1] ?? null;

/** The currency most of the document's amounts are headed with, or null when none clearly leads. */
export function reportingCurrency(tables: GridTable[]): string | null {
  const counts = new Map<string, number>();
  const amount = /(RMB|HK\$|US\$|HKD|USD|MOP)\s?[’']?\s?(?=millions?|billions?|thousands?|000\b|m\b|bn\b)|(millions?|thousands?) of (renminbi|HK dollars|US dollars)|\b(in|expressed in) (RMB|HK\$|US\$|renminbi|Hong Kong dollars|US dollars)\b/gi;
  for (const table of tables) for (const text of [table.before, ...table.rows.slice(0, 8).flat().map((c) => c.text)]) for (const hit of text.slice(0, 400).matchAll(amount)) {
    const code = currencyOf(hit[0].replace(/Hong Kong/i, "HK"));
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  // A report that heads its amounts "$m" still writes out which dollar it means.
  if (!counts.size) for (const table of tables) for (const text of [table.before, ...table.rows.slice(0, 40).flat().map((c) => c.text)]) for (const hit of text.slice(0, 400).matchAll(/HK\$|US\$|RMB/g)) counts.set(hit[0], (counts.get(hit[0]) ?? 0) + 1);
  const [best] = [...counts].sort((a, b) => b[1] - a[1]), all = [...counts.values()].reduce((a, b) => a + b, 0);
  return best && best[1] >= all * 0.7 ? best[0] : null;
}

/** A note whose exceptions may take in counts: "except for store numbers". "Unless specified" does not. */
const COUNTS_EXCEPTED = /\bexcept\b(?! (per[- ]share|percentages?|ratios?|earnings per)).{0,60}/i;
type Note = { scale: number | null; money: boolean; except: boolean; currency: string | null; report: string | null };

/** The name, unit and scale of a line, or null when it isn't an operating figure or any of them isn't plain. */
function measureOf(line: Line, parts: Set<string>, figures: Cell[], note: Note): { label: string; term: Term; unit: KpiUnit; scale: number } | null {
  const named = wholeLabel(line, parts), raw = named === null ? "" : ownName(line);
  let term = named === null ? null : termFor(raw);
  if (!term || RATE_OF.test(raw) || NOT_CUSTOMERS.test(raw)) return null;
  // Under "Revenues" or "Trade receivables" a row is money, whatever it is called.
  if (!term.own && /revenue|receivable|payable|inventor|expense|^sales to/i.test(line.section ?? "")) return null;
  // What a count was at the start of the period would be dated at its end.
  if (/\b(at (the )?beginning|brought forward|at 1 january|at 1 april)\b/i.test(raw)) return null;
  // An average over a period isn't the count on its last day; a year's users are such an average too.
  if (term.kind === "stock" && (/\baverage\b/i.test(raw) || (term.group === "Customers and users" && /\bannual\b/i.test(raw)))) term = { ...term, kind: "flow" };
  // Openings and closures are counted over a period, not on a day.
  if (term.kind === "stock" && MOVEMENT.test(raw)) term = { ...term, kind: "flow" };
  const stated = labelUnit(named!), bare = labelUnit(raw).label;
  stated.label = cleanLabel(stated.label);
  // A thousand left in the name is a scale that wasn't understood.
  if (/\b000\b|['’] ?000/.test(stated.label)) return null;
  // One month's count is none of the periods kept.
  if (/\bduring the month\b/i.test(raw)) return null;
  if ((!term.own && ACCOUNTING.test(bare)) || DERIVED.test(bare.replace(/same[- ]store sales (growth|increase)|comparable .{0,20}growth/i, "")) && !term.match.test("same-store")) return null;
  // "Profitability indicators (%)" gives the unit of the rows under it.
  const headed = /\(%\)/.test(line.section ?? "") && term.want.includes("percent");
  const signed = headed || figures.some((c) => /%/.test(c.text)), cash = figures.some((c) => /[$]|RMB/.test(c.text));
  if (signed || stated.percent) return fits(term.want, "percent") ? { label: stated.label, term, unit: "percent", scale: 1 } : null;
  if (term.want.every((w) => w === "percent")) return null;
  const rate = term.want.includes("per") || stated.per;
  // A count "per" something is a ratio, not the count.
  if (!rate && /\bper\b|\/day\b/i.test(bare) && !term.want.every((w) => w === "number")) return null;
  if (/cents\b/i.test(stated.label)) return null;
  const money = stated.money || cash || (term.want.includes("money") && note.money && !stated.physical);
  let scale = stated.scale;
  if (money) {
    const written = currencyOf(named!) ?? figures.map((c) => currencyOf(c.text)).find((c) => c) ?? note.currency;
    // A bare "$" is the report's own money where that is a dollar.
    const dollar = !written && note.report?.endsWith("$") && /(?<![A-Z])\$/.test(`${named} ${figures[0]?.text ?? ""} ${note.money ? "$" : ""}`);
    const currency = written ?? (dollar ? note.report : null);
    if (!currency || currency !== note.report) return null;
    const label = currencyOf(stated.label) ? stated.label : `${stated.label} (${currency})`;
    // A price or revenue per user is in whole currency unless the label scales it.
    if (rate) return fits(term.want, "perUnit") && (stated.money || cash) ? { label, term, unit: "perUnit", scale: scale ?? 1 } : null;
    scale ??= note.money ? note.scale : null;
    return scale && fits(term.want, "money") ? { label, term, unit: "money", scale } : null;
  }
  if (rate && !term.want.includes("count") && !term.want.includes("number")) return null;
  if (scale === null) {
    // "In thousands, except as stated" doesn't say whether this line is one of the exceptions.
    if (note.scale && !note.money && note.except) return null;
    if (note.scale && !note.money) scale = note.scale;
    // In a table of money in millions, a line that doesn't scale itself may or may not be in millions.
    else if (note.money && !/\bnumber of\b/i.test(raw)) return null;
    else scale = 1;
    // A count with a fraction and no scale is in a unit the line doesn't show.
    if (scale === 1 && !term.want.includes("number") && !stated.physical && figures.some((c) => /\.\d/.test(c.text))) return null;
  }
  // A volume without its unit can't be read off the page.
  const volume = term.group === "Volumes and activity" || term.group === "Production and capacity";
  if (volume && !stated.physical && !THINGS.test(bare) && !/employees|headcount/i.test(bare) && !(SEAT_KM.test(bare) && scale > 1)) return null;
  if (term.group === "Property" && !stated.physical) return null;
  const unit: KpiUnit = figures.some((c) => /\./.test(c.text)) && scale === 1 ? "number" : "count";
  return fits(term.want, unit) || (unit === "number" && term.want.includes("count") && stated.physical) ? { label: stated.label, term, unit, scale } : null;
}

/** The months to store for a figure of this kind under this column, or null when it isn't one we keep. */
function monthsFor(term: Term, column: NonNullable<Column>): 0 | 3 | 12 | null {
  const flow = column.flow === 3 || column.flow === 12 ? column.flow : null;
  if (term.kind === "stock") return 0;
  if (term.kind === "flow") return column.at && !column.flow ? null : flow;
  return column.flow === null && column.at ? 0 : flow;
}

export type TableFact = KpiFact & { table: number };

/** Titles of tables that are about one company of the group only. */
const ONE_ENTITY = /parent company|\bsubsidiar(y|ies)['’]|bank[- ]only|company[- ]level|stand[- ]?alone/i;
/** A kind of property the words above a table may confine its areas to. */
const PROPERTY_TYPE = /office building|shopping (mall|cent)|residential|commercial propert|industrial park/i;
/** Words above a table saying what its rows count: "the number of distributors in each type of channel". */
const COUNTED = /\bnumber of (?:our |the )?(distributor|dealer|supplier|franchisee|employee|customer|member|agent|merchant|student)/i;
/** A mainland broker's risk table is the parent company's, whether or not the page says so. */
const BROKER = /\brisk coverage ratio\b|\bnet capital\b.*\brisk\b/i;
const BROKER_RATIOS = /liquidity coverage|net stable funding|capital leverage/i;

export function tableFacts(tables: GridTable[], context: HkexContext): TableFact[] {
  const out = new Map<string, TableFact>(), seen = new Map<string, number>(), unclear = new Set<string>(), from = Date.parse(context.filed);
  const report = reportingCurrency(tables);
  const broker = tables.some((t) => BROKER.test(`${t.before} ${t.rows.slice(0, 60).flat().map((c) => c.text).join(" ")}`.slice(0, 6000)));
  for (const [index, table] of tables.entries()) {
    const title = table.before.slice(-200);
    if (ONE_ENTITY.test(title)) continue;
    const above = lastSentence(table.before.slice(-320));
    // A joint venture's or an associate's figures aren't the company's.
    if (/joint venture|\bassociates?\b/i.test(above)) continue;
    const kind = PROPERTY_TYPE.exec(above)?.[0].toLowerCase();
    const lines = linesOf(table), parts = repeated(lines);
    const width = Math.min(12, Math.max(0, ...table.rows.flatMap((r) => r.map((c) => c.to - 1))));
    const columns = new Map<Cell[][], Column[]>();
    for (const line of lines) {
      const headings = `${title} ${line.header.flat().map((c) => c.text).join(" ")}`;
      if (ONE_ENTITY.test(headings)) continue;
      const subset = line.subset || SUBSET.test(headings);
      if (!columns.has(line.header)) columns.set(line.header, columnsOf(line.header, width, context, lastSentence(table.before)));
      const periods = columns.get(line.header)!;
      const ids = periods.flatMap((p) => (p ? [`${p.end}|${p.flow}|${p.at}`] : []));
      // Two columns for one period: they stand for parts of the company, or the headings weren't understood.
      if (new Set(ids).size !== ids.length) continue;
      const noted = tableNote(table, line.header);
      const note = { ...noted, except: COUNTS_EXCEPTED.test([...line.header.flat().map((c) => c.text), table.before.slice(-120)].join(" ")), currency: currencyOf([...line.header.flat().map((c) => c.text), table.before.slice(-120)].join(" ")), report };
      // Only the columns that are periods say what the figures are; a change column has signs of its own.
      const measure = measureOf(line, parts, line.cells.filter((c) => isFigure(c.text) && c.to - c.from === 1 && periods[c.from - 1]), note);
      // A row of a subset's table is only kept when its own name says which subset.
      if (measure && kind && measure.term.group === "Property" && !measure.label.toLowerCase().includes(kind)) continue;
      // There a row "Featured stores" counts distributors, not stores.
      const counted = COUNTED.exec(above)?.[1].toLowerCase();
      if (measure?.unit === "count" && counted && measure.term.group === "Stores and locations" && !measure.label.toLowerCase().includes(counted)) continue;
      if (!measure || (subset && !SUBSET.test(measure.label)) || (broker && BROKER_RATIOS.test(measure.label))) continue;
      for (const cell of line.cells) {
        const period = cell.to - cell.from === 1 ? periods[cell.from - 1] : null, m = FIGURE.exec(cell.text);
        if (!period || !m || !isFigure(cell.text)) continue;
        const months = monthsFor(measure.term, period), end = Date.parse(period.end);
        // A whole year can't end where a half-year report does.
        if (months === 12 && context.form === "interim" && period.end === context.reported) continue;
        if (months === null || !(end <= from + 7 * 86_400_000 && end > from - 6 * 366 * 86_400_000)) continue;
        const negative = /^[(−–-]|^\D{0,4}[−–-]/.test(cell.text);
        // Closures are bracketed to show they come off the total; how many closed is not below nought.
        const n = Number(m[1].replace(/,/g, "")) * (negative && !/\b(closures?|closed|disposals?)\b/i.test(measure.label) ? -1 : 1);
        const value = measure.unit === "percent" ? Number((n / 100).toPrecision(12)) : Number((n * measure.scale).toPrecision(12));
        const name = stem(measure.label), at = `${name}|${months}|${period.end}`, before = seen.get(at);
        // One name over two different figures anywhere in the document: it stands for parts the name doesn't say.
        if (before !== undefined && Math.abs(before - value) > Math.max(Math.abs(before), Math.abs(value)) * 0.01) unclear.add(name);
        seen.set(at, before ?? value);
        const id = `${kpiKey(measure.label)}|${months}|${period.end}`;
        if (!out.has(id)) out.set(id, { label: measure.label, group: measure.term.group, unit: measure.unit, value, months, end: period.end, table: index });
      }
    }
  }
  return [...out.values()].filter((f) => !unclear.has(stem(f.label)));
}

