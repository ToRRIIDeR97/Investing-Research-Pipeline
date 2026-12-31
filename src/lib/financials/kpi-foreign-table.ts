// One table of a foreign filing. A figure is taken only when its name is a listed measure, its unit is written down, its
// period comes from the heading of its own column, and the line's values match the columns one for one.
import type { GridTable, KpiFact } from "@/lib/research/history/kpi-tables";
import { currencyOf, kpiUnit, measureOf, scaleOf, unitOf, UNITS_OF, type Measure } from "./kpi-foreign-measures";
import { columnPeriod, type Period, type Year } from "./kpi-foreign-periods";

type Cell = GridTable["rows"][number][number];
export type ForeignFact = KpiFact & { foreign: true; restated?: true };

const FIGURE = /^\(?[-−]?\s?\d[\d,]*(\.\d+)?\s?%?\)?\s?%?$/;
const EMPTY = /^([—–-]+|n\/?[amp]\.?|nil|\.\.)$/i;
const YEAR = /^(19|20)\d\d$/;
const CHANGE = /^\(?[+\-−]?[\d,.]+\s?(p\.?p\.?|bps|pts?|x)\)?$/i;
const isValue = (text: string) => (FIGURE.test(text) && !YEAR.test(text)) || EMPTY.test(text) || CHANGE.test(text);
const BEFORE_FIGURE = /^(\$|US\$|R\$|¥|€|£|₩|₹|\(|&yen;|&pound;|&euro;)+$/, AFTER_FIGURE = /^(%|\)|\)%|%\))$/;

type Line = { cells: Cell[]; percent: boolean[] };
/** Currency signs, brackets and "%" set in cells of their own go back to their figure, which keeps its own columns. */
function joined(row: Cell[]): Line {
  const cells: Cell[] = [], percent: boolean[] = [];
  let opened = false;
  for (const cell of row) {
    const text = cell.text.trim(), last = cells.at(-1);
    if (BEFORE_FIGURE.test(text)) { opened ||= text.includes("("); continue; }
    if (AFTER_FIGURE.test(text) && last && isValue(last.text)) { if (text.includes("%")) percent[cells.length - 1] = true; continue; }
    percent.push(/%/.test(text));
    cells.push({ ...cell, text: opened && FIGURE.test(text) ? `(${text})` : text });
    opened = false;
  }
  return { cells, percent };
}

/** The words of a period heading: a line of them after the figures start means the table has moved to other periods. */
const PERIOD_WORDS = /\b(19|20)\d\d\b|\b[1-4]q\s?'?\d\d|\bq[1-4]\b|\bmonths\b|\bquarter\b|\byear ended\b|\bas (of|at)\b|\bfull[- ]year\b|\bhalf[- ]year\b/i;

type Column = { from: number; to: number; period: Period | null };
/** The columns under the heading: the lowest cell over each place, read together with the cells above it. */
function columns(header: Cell[][], first: number, year: Year): Column[] {
  // A heading with narrower ones inside it stands over several columns.
  const cells = header.flat().filter((c) => c.to > first), leaves: Cell[] = [];
  for (const cell of cells) if (!cells.some((o) => o.from >= cell.from && o.to <= cell.to && o.to - o.from < cell.to - cell.from) && !leaves.some((l) => cell.from < l.to && cell.to > l.from)) leaves.push(cell);
  return leaves.sort((a, b) => a.from - b.from).map((leaf) => {
    const words = header.flatMap((row) => row.filter((c) => c.from < leaf.to && c.to > leaf.from).map((c) => c.text)).join(" ");
    return { from: leaf.from, to: leaf.to, period: columnPeriod(words, year) };
  });
}

/** Each value under one column and each column with one value, or the line isn't understood. */
function lined(values: Cell[], cols: Column[]): (Column | undefined)[] | null {
  const under = values.map((v) => cols.filter((c) => v.from < c.to && v.to > c.from));
  // A column that gives no period, such as a forecast not yet made, may be left empty. Any other must have its value.
  if (under.some((u) => u.length !== 1) || new Set(under.map((u) => u[0])).size !== values.length || cols.some((c) => c.period && !under.some((u) => u[0] === c))) return null;
  return under.map((u) => u[0]);
}

/** Lines of the statements and their notes. A table mostly of them is one, whatever else it holds. */
const STATEMENT = /\b(revenues?|income|profit|loss|expenses?|costs?|assets?|liabilit\w+|equity|cash|receivables?|payables?|borrowings?|debt|depreciation|amorti[sz]ation|tax\w*|provisions?|dividends?|goodwill|inventor\w+|property, plant)\b/i;
const MARKET = /\b(industry|market (data|size|share|overview)|total market|nationwide|population|penetration|source:|in (brazil|korea|japan|india|mexico|taiwan|china|chile|argentina|canada|israel|the netherlands|the united kingdom)\b)/i;
const RESTATED = /\b(restated|recast|revised|re-?presented)\b/i;
/** A part of the company named over a table but not in it can't be put on its lines. */
const PART = /\b(non-?consolidated|unconsolidated|bank only|standalone|stand-alone|subsidiar(y|ies)|segment)\b/i;
const OWN_BASIS = /^(non-?consolidated|unconsolidated|bank only|standalone|stand-alone)$/i;
const UNIT_ONLY = /^\(?(in )?(R\$|US\$|\$|¥|₩|€|£)?\s?(in )?(thousands?|millions?|billions?)\)?$/i;
/** A name holding a figure or a range has taken in the value or guidance beside it. */
const HOLDS_FIGURE = /\b(million|billion|guidance)\b|\d[\d,]*\.\d|\d{1,3},\d{3}|\d\s?(to|[-–])\s?\d+\s?(%|thousand)|\+\/-|±/i;
const NOUNS = /\b(subscribers|lines|customers|clients|users|employees|stores|vehicles)\b/i;
const COUNT_UNIT = /\((?:in )?(?:#\s?)?(thousands?|millions?|billions?)( of)?( units| persons| people| lines| subscribers| customers)?\)|\(#[^)]*\)|\((?:thousands?|millions?)? ?(units|vehicles|persons|people)\)/i;
/** Customers and lines of a listed company run to many thousands. A smaller bare figure is in a unit nobody wrote down. */
const NEEDS_MANY = /\b(subscribers|subscriber base|lines|accesses|customers|clients|users|maus?|daus?|passengers)\b/i;

const clean = (text: string) => text.replace(/&amp;/g, "&").replace(/\s*\([A-Z\d]\)\s*[/÷×x]\s*(\([A-Z\d]\)|\d+%)/g, "").replace(/&(sup)?[a-z0-9#]+;/gi, "").replace(/^(\(?([ivxl]{1,5}|[a-h]|\d{1,2})\)|\d{1,2}\.|[•·▪■●◦*–—-])\s+/i, "")
  .replace(/\s*\((\d{1,2}|[a-z*]{1,2}|[ivx]{1,4})\)/g, "").replace(/(?<=[a-z%)])\s?[*†‡¹²³⁴⁵#^]+\d?\b|(?<=[a-z)])[*†‡¹²³⁴⁵#^]+/gi, "").replace(/(?<=[a-z)])\d(,\s?\d)+\b/gi, "").replace(/\s+/g, " ").replace(/\s*[:;,]\s*$/, "").trim();
/** The name without the units written in it: the values are given in full. */
const bare = (name: string) => name.replace(/\s*\(([^)]*\b(thousands?|millions?|billions?|trillions?|crores?|lakhs?|tons?|tonnes?|hl|MWh|GWh|TWh|units|won|boe\/d|mboe\/d|b\/d|mb\/d|kbd|kboe\/d|kbpd|kboepd|mboed|#|000)\b[^)]*|m³|[%#]|['’]?000[^)]*)\)/gi, "")
  .replace(/\s*\((US\$|R\$|¥|₩|€|£)[^)]*\)/gi, "").replace(/\s*[-–,]\s*(in )?(thousands?|millions?|%)$/i, "").replace(/\s+(for|in) the (year|quarter|period)\b.*$/i, "").replace(/\s+%$/, "").trim();

/** The unit a table's own title gives: a bracket, or "in …" and "Unit: …", at the end of the words before it. */
const titleUnit = (before: string) => /(\(([^()]{0,60})\)|\b(in|unit:|units:)\s[^.:;]{0,40})\s*[:*]?$/i.exec(before.slice(-120))?.[0] ?? "";

type Entry = { line: Line; name: string; section: string | null; money: boolean; /** Taken from the total above. */ unit?: string };
type Table = { cols: Column[]; heading: string; statement: boolean; money: string | null; scaled: boolean; restated: boolean; before: string; body: Entry[]; year: Year };

const amountOf = (entry: Entry) => Number(entry.line.cells[0]?.text.replace(/[^\d.]/g, ""));
/** "PSTN lines in service" under "PSTN and VoIP lines in service (thousands)", and no larger, is in thousands too. */
function inheritUnits(body: Entry[]): void {
  const totals = new Map<string, Entry>();
  for (const entry of body) {
    const noun = /\b(lines in service|subscribers)\b/i.exec(entry.name)?.[0].toLowerCase(), total = noun ? totals.get(noun) : undefined;
    if (noun && /\(thousands?\)/i.test(entry.name)) totals.set(noun, entry);
    else if (total && !COUNT_UNIT.test(entry.name) && !unitOf(entry.name) && amountOf(entry) <= amountOf(total)) entry.unit = "(thousands)";
  }
}

/** Splits a table into its heading and its lines, each with the section it stands under. */
function laid(table: GridTable, year: Year): Table | null {
  const lines = table.rows.map(joined);
  const start = lines.findIndex((l) => l.cells.length > 1 && l.cells.slice(1).some((c) => isValue(c.text)));
  if (start < 1) return null;
  const header = lines.slice(0, start).map((l) => l.cells), body: Table["body"] = [];
  let section: string | null = null, first: number | null = null, money = false;
  for (const line of lines.slice(start)) {
    const at = line.cells.findIndex((c) => isValue(c.text));
    if (at < 0) {
      // A new heading of periods: what follows belongs to other columns.
      if (line.cells.some((c) => PERIOD_WORDS.test(c.text))) break;
      section = line.cells.length === 1 ? clean(line.cells[0].text) : null;
      if (section) money = currencyOf(section) !== null;
      continue;
    }
    const between = !at && header.some((row) => row.some((c) => /^reference\W*$/i.test(c.text)));
    const cells = between ? line.cells.filter((c) => isValue(c.text)) : line.cells.slice(at);
    const names = (between ? line.cells.filter((c) => !isValue(c.text)) : line.cells.slice(0, at)).map((c) => clean(c.text)).filter((t) => /[a-z]{2}/i.test(t));
    if ((!at && !between) || !names.length) continue;
    first = first === null ? line.cells[at].from : Math.min(first, line.cells[at].from);
    money ||= currencyOf(names.join(" ")) !== null;
    body.push({ line: { cells, percent: cells.map((c) => line.percent[line.cells.indexOf(c)]) }, name: names.join(": "), section, money });
  }
  if (first === null) return null;
  inheritUnits(body);
  const words = header.flat().map((c) => c.text).join(" "), heading = `${titleUnit(table.before)} ${words}`;
  // A unit or a part of the company may also head the last line above the figures, as a section of its own.
  const sections = header.filter((row) => row.length === 1).map((row) => clean(row[0].text));
  const last = header.length > 1 && header.at(-1)!.length === 1 ? sections.at(-1)! : null;
  for (const b of body) if (b.section === null && last && !PERIOD_WORDS.test(last) && !UNIT_ONLY.test(last)) b.section = last;
  const heads = currencyOf(heading), statements = body.filter((b) => STATEMENT.test(b.name)).length;
  return { cols: columns(header, first, year), heading, money: heads, statement: statements * 2 > body.length, scaled: statements > 0, restated: RESTATED.test(`${table.before.slice(-200)} ${words}`), before: table.before, body, year };
}

type Stated = { scale: number; unit: string; currency?: string };
/** The unit of a line and whether the measure can have it, from the line, its section or the table's heading. */
function stated(measure: Measure, name: string, section: string | null, t: Table): Stated | null {
  const own = `${name} ${section ?? ""}`;
  if (measure.kind === "ratio" || measure.kind === "rate") return { scale: 1, unit: "" };
  if (measure.kind === "money" || measure.kind === "arpu") return amount(measure, name, own, t);
  if (measure.kind === "people" || measure.kind === "places" || measure.kind === "nights") return counted(name, section, t);
  const unit = unitOf(name) ?? (section ? unitOf(section) : null) ?? unitOf(t.heading);
  if (measure.kind === "outage") return unit?.family === "time" ? { scale: 1, unit: "" } : null;
  if (!unit || !UNITS_OF[measure.kind]?.includes(unit.family)) return null;
  // A heading in money is over an amount unless the line says otherwise.
  if (t.money && !unitOf(name) && !(section && unitOf(section))) return null;
  return { scale: unit.scale, unit: unit.name };
}

/** A count of people or places. Under a heading in money it needs a unit of its own. */
function counted(name: string, section: string | null, t: Table): Stated | null {
  const own = COUNT_UNIT.exec(name)?.[0] ?? (/\b(thousand|million)s?\b/i.test(name) ? name : null);
  if (own) return { scale: scaleOf(own), unit: "" };
  if (t.money) return /^(total )?number of\b/i.test(name) ? { scale: 1, unit: "" } : null;
  if (unitOf(name)) return null;
  // Among revenue figures a bare number beside "stores" is more likely what they took in.
  if (/\brevenues?\b/i.test(t.before.slice(-300)) && !/number of/i.test(name) && scaleOf(`${section ?? ""} ${t.heading}`) === 1) return null;
  // Lines in other units around it show that this one may not be a plain count either.
  if (t.body.some((b) => /\b(thousands?|millions?)\b|\b(MWh|GWh)\b/i.test(b.name)) || (section && unitOf(section)?.family === "energy")) return null;
  const scale = scaleOf(`${section ?? ""} ${t.heading}`);
  // "In thousands" over a table with amounts in it may be meant for those only.
  return scale > 1 && t.scaled ? null : { scale, unit: "" };
}

function amount(measure: Measure, name: string, own: string, t: Table): Stated | null {
  const currency = currencyOf(own) ?? t.money;
  if (!currency || currency === "?") return null;
  const scale = scaleOf(own) > 1 ? scaleOf(own) : measure.kind === "arpu" && !currencyOf(own) && scaleOf(t.heading) > 1 ? 0 : measure.kind === "arpu" ? 1 : scaleOf(t.heading);
  // An amount of business done or held is never given in single units.
  return scale === 0 || (measure.kind === "money" && scale === 1) ? null : { scale, unit: "", currency };
}

/** The name a line is filed under: its own, or with the heading that says what it is a part of. */
function named(name: string, section: string | null): { label: string; measure: Measure } | null {
  const measure = measureOf(name);
  if (measure) {
    // Whatever heading a line stands under goes into its name: it may be the only sign that the line is one part.
    const part = section && !PERIOD_WORDS.test(section) && !UNIT_ONLY.test(section) && /[a-z]{3}/i.test(bare(section)) && !name.toLowerCase().includes(bare(section).toLowerCase()) ? section : null;
    // A long one could be anything, and one counting the same things may have ended above this line.
    if (part && (part.length > 60 || NOUNS.exec(part)?.[0].toLowerCase() === (NOUNS.exec(name)?.[0].toLowerCase() ?? ""))) return null;
    return { label: part && bare(part) ? `${bare(part)}: ${bare(name)}` : bare(name), measure };
  }
  // "Domestic market" under "Sales volume (thousand tons)": the heading says what is counted, the line which part.
  const above = section && unitOf(section) ? measureOf(section) : null;
  return above?.kind === "volume" && name.length <= 40 && !STATEMENT.test(name) && !/%|\b(total revenue|price|share)\b/i.test(name) ? { label: `${bare(section!)}: ${bare(name)}`, measure: above } : null;
}

/** The facts of one line. */
function read(entry: Table["body"][number], t: Table): ForeignFact[] {
  const { line, name, section } = entry, hit = named(name, section);
  const cells = line.cells.filter((c) => !/^\(?notes? ?\d*\)?$/i.test(c.text)), under = lined(cells, t.cols);
  if (!hit || !under || HOLDS_FIGURE.test(hit.label)) return [];
  const { measure, label } = hit, percentOnly = measure.kind === "ratio" || measure.kind === "rate";
  // No line of the accounts is measured in barrels or tonnes, so one that says it is can be read beside them.
  if (t.statement && !percentOnly && !unitOf(name)) return [];
  const unit = entry.unit ? { scale: scaleOf(entry.unit), unit: "" } : stated(measure, name, section, entry.money && !t.money ? { ...t, money: "?" } : t);
  if (!unit) return [];
  const full = unit.currency ? `${label} (${unit.currency})` : unit.unit ? `${label} (${unit.unit})` : label;
  // A column of percentage changes says nothing about the line, so the heading must give "%" as its unit.
  const marked = percentOnly && (/%|per ?cent/i.test(`${name} ${section ?? ""} ${titleUnit(t.before)}`) || /\(\s?(in )?(%|per ?cent)\s?\)|percentages/i.test(t.heading));
  return cells.flatMap((cell, i) => {
    const period = under[i]!.period;
    if (!period || !FIGURE.test(cell.text) || (measure.flow && period.months === 0)) return [];
    if (percentOnly && !marked && !line.percent[i]) return [];
    if (!percentOnly && line.percent[i]) return [];
    const n = Number(cell.text.replace(/[^\d.]/g, "")) * (/^\(|^[-−]/.test(cell.text) ? -1 : 1);
    const value = percentOnly ? Number((n / 100).toPrecision(12)) : Number((n * unit.scale).toPrecision(12));
    if (!plausible(value, measure, name, unit)) return [];
    const months = measure.flow ? period.months : 0;
    return [{ label: full, group: measure.group, unit: kpiUnit[measure.kind], value, months, end: period.end, foreign: true as const, ...(t.restated ? { restated: true as const } : {}) }];
  });
}

function plausible(value: number, measure: Measure, name: string, unit: Stated): boolean {
  if (!Number.isFinite(value) || value < 0) return false;
  if (measure.kind === "ratio" || measure.kind === "rate") return value <= (/coverage|deposit/i.test(name) ? 20 : 1);
  if (measure.kind === "money") return value >= 1e8;
  // A company's output of bulk goods in single units, but only a few thousand of them, is in thousands nobody wrote.
  if ((measure.kind === "volume" || measure.kind === "energy") && unit.scale === 1 && value < 100_000) return false;
  if (measure.kind === "people" || measure.kind === "places") return Number.isInteger(value) && (unit.scale > 1 || !NEEDS_MANY.test(name) || value >= 100_000);
  return true;
}

/** Words of a title that say what kind of table it is, not which part of the company it is about. */
const GENERIC = /\b(consolidated|selected|summary|key|financial|operating|operational|main|other|highlights|results|data|kpis?|metrics|statistics|indicators|information|total|group|company|solvency|capital|performance|business|table|ratios?|our|the|in|millions?|thousands?|billions?)\b|[%$¥€£₩₹]/i;
const TITLE_BEFORE = /\b([A-Z][A-Za-z]{1,20}(?:(?: and)? [A-Z][A-Za-z]{1,20}){0,4}) Operating (Data|Results)\s*$/;
/** "Banco Example's capital": a bank the filer owns, when the table itself doesn't say whose figures these are. */
const OWNED_BANK = /\b(Banco \p{Lu}\p{L}{1,20}|(?:\p{Lu}\p{L}{1,20} ){1,2}Bank|(?:\p{Lu}\p{L}{1,20} ){0,3}\p{Lu}\p{L}{1,20}(?=[´'’]s (?:regulatory )?capital))[´'’]s\b/u;
const ITSELF = /^(the )?(bank|company|group)$/i;

/** The part of the company a table's title names, such as a country's "Operating Data". */
function partTitled(table: GridTable): string | null {
  const top = (table.rows[0] ?? []).filter((c) => !/^\(?unaudited\)?$/i.test(c.text));
  const cell = top.length === 1 && top[0].from === 0 && top[0].text.length <= 60 && !PERIOD_WORDS.test(top[0].text) ? clean(top[0].text) : "";
  const titles = [cell.replace(/\s+Operating (Data|Results)$/i, ""), TITLE_BEFORE.exec(table.before.slice(-80))?.[1] ?? ""];
  return titles.find((title) => /[a-z]{3}/i.test(title) && !GENERIC.test(title)) ?? [OWNED_BANK.exec(table.before.slice(-300))?.[1] ?? ""].find((name) => name && !ITSELF.test(name)) ?? null;
}

/** "BK Consolidated | (in billions of yen)": a line that starts the figures of another part, with headings of its own. */
const startsPart = (row: Cell[]) => row.length === 2 && /^(BK|TB) (Non-)?consolidated$/i.test(row[0].text.trim()) && /^\(in /i.test(row[1].text.trim());
function split(table: GridTable): { table: GridTable; owner: string | null }[] {
  const at = [0, ...table.rows.flatMap((row, i) => (i && startsPart(row) ? [i] : []))];
  return at.map((from, n) => ({ table: { before: table.before, rows: table.rows.slice(from, at[n + 1]) }, owner: n ? table.rows[from][0].text.trim() : null }));
}

/** The figures of one table, or none: figures about the market, or about a part the table doesn't name, are left out. */
export function tableFacts(table: GridTable, year: Year): ForeignFact[] {
  return split(table).flatMap((p) => partFacts(p.table, year).map((f) => (p.owner ? { ...f, label: `${p.owner}: ${f.label}` } : f)));
}

function partFacts(table: GridTable, year: Year): ForeignFact[] {
  const title = table.before.slice(-140);
  if (MARKET.test(title)) return [];
  const t = laid(table, year);
  if (!t || MARKET.test(t.heading)) return [];
  // The company on its own, apart from its group, is named on each line. A segment or subsidiary it can't name is left out.
  const part = /\bsubsidiar(y|ies)\b/i.exec(table.before.slice(-400))?.[0] ?? PART.exec(title)?.[0], own = part && OWN_BASIS.test(part) ? part[0].toUpperCase() + part.slice(1).toLowerCase() : null;
  const facts = t.body.flatMap((entry) => (part && !own && !`${entry.name} ${entry.section ?? ""} ${t.heading}`.toLowerCase().includes(part.toLowerCase()) ? [] : read(entry, t)));
  const owner = own ?? partTitled(table);
  return owner ? facts.map((f) => (f.label.toLowerCase().includes(owner.toLowerCase()) ? f : { ...f, label: `${owner}: ${f.label}` })) : facts;
}
