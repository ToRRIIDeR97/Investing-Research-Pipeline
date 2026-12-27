// The operating figures in a Mexican results document's tables. A line counts only when the map knows its wording, its
// column names one quarter, year or day, and its scale is stated; anything less plain is left out.
import { kpiKey, type GridTable, type KpiContext, type KpiFact, type ReadDocument } from "@/lib/research/history/kpi-tables";
import { aboutUnknown, ownNames, plainNote, unknownName } from "./biva-proof";
import { LINES, TITLES, divisionIn, measureNamed, placeIn, segmentOf, type Measure } from "./biva-terms";

type Cell = GridTable["rows"][number][number];
type Period = { months: 0 | 3 | 12; end: string };
type Found = KpiFact & { table: number; row?: string; head?: string };

/** Lower case, no accents, single spaces. */
export const folded = (text: string) => text.slice(0, 400).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’‘´`]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
/** A line's wording without unit notes, footnote marks and bullets; the notes are kept apart. */
export function plainLine(raw: string): { words: string; notes: string; sub: boolean; narrowed: boolean } {
  const notes: string[] = [];
  const text = folded(raw).replace(/\(([^()]{0,60})\)/g, (_, inside: string) => { if (!/^\s*\d{1,2}\s*$|^[a-z]$/.test(inside)) notes.push(inside); return " "; });
  const sub = /^[-•·▪◦]/.test(text);
  const words = text.replace(/[*†‡¹²³⁴]+/g, "").replace(/^[-•·▪◦]\s*/, "").replace(/([a-z])\d$/, "$1").replace(/\s+/g, " ").replace(/[ :.,;]+$/, "").trim();
  return { words, notes: notes.join(" "), sub, narrowed: !notes.every(plainNote) };
}
const lineMeasure = (words: string) => LINES.find(([test]) => test.test(words))?.[1] ?? null;
const titleMeasure = (words: string) => { const found = TITLES.find(([test]) => test.test(words)); return found ? measureNamed(found[1]) : null; };

const FIGURE = /^\(?-?\$? ?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)? ?%?\)?x?$/;
// A lone "(7)" is a footnote mark, not a figure.
const isFigure = (text: string) => text.length <= 24 && FIGURE.test(text) && !/^(20[0-4]\d|\(\d\))$/.test(text);

const MONTHS: [RegExp, number][] = [[/^(ene|jan)/, 1], [/^feb/, 2], [/^mar/, 3], [/^(abr|apr)/, 4], [/^may/, 5], [/^jun/, 6], [/^jul/, 7], [/^(ago|aug)/, 8], [/^(sep|set)/, 9], [/^oct/, 10], [/^nov/, 11], [/^(dic|dec)/, 12]];
const MONTH = "(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|apr|aug|dec)[a-z]{0,7}";
const DAY = new RegExp(`\\b\\d{1,2}(?: de |[- ])${MONTH}(?: del? |[- ,']+)(\\d{4}|\\d{2})\\b`);
const MONTH_YEAR = new RegExp(`\\b${MONTH} ?(?:del? )?[-']? ?(20\\d\\d|\\d\\d)\\b`);
const QUARTER_CODE = /\b([1-4]) ?[tq] ?'? ?(?:20)?(\d\d)\b|\b[tq]([1-4]) ?'? ?(?:20)?(\d\d)\b/;
const ORDINALS = ["(?:primer|1er\\.?|first)", "(?:segundo|2do\\.?|second)", "(?:tercer|3er\\.?|third)", "(?:cuarto|4to\\.?|fourth)"];
const NAMED_QUARTER = ORDINALS.map((o) => new RegExp(`\\b${o} (?:trimestre|quarter)\\b|\\bquarter ${o}\\b`));
const SPAN = [/enero ?(-|a) ?marzo/, /abril ?(-|a) ?junio/, /julio ?(-|a) ?septiembre/, /octubre ?(-|a) ?diciembre/];
/** Columns that hold changes, plans or a stretch of year we don't store. */
const NOT_PERIOD = /var\b|variacion|adiciones|desconexiones|net add|netas|crec|cambio|change|[δ∆%]|\bvs\b|guia|guidance|acumulad|\b[2-9] ?m ?\d|\b(6|9) ?m\b|u12m|udm|ltm|ttm|nueve|seis|nine|six|semestre|first half|ytd|enero ?(-|a) ?(junio|septiembre)|ene ?- ?(jun|sep)|pro ?forma|presupuesto/;
const GROUPING = /trimestre|quarter|meses|months|acumulad|semestre|\bano\b|full[- ]year|ene ?- ?|julio|[2-9] ?m ?\d\d/;

const quarterEnd = (year: number, quarter: number) => `${year}-${["03-31", "06-30", "09-30", "12-31"][quarter - 1]}`;
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
/** The quarter that ends with this month, or null for a month inside a quarter. */
const monthQuarter = (word: string, year: string) => { const month = MONTHS.find(([test]) => test.test(word))![1]; return month % 3 ? null : quarterEnd(fullYear(year), month / 3); };

/** Which stretch the words around a bare year speak of. The last words win. */
function stretch(context: string): { months: 0 | 3 | 12; quarter: number } | null {
  let best: { at: number; months: 0 | 3 | 12; quarter: number } | null = null;
  const note = (pattern: RegExp, months: 0 | 3 | 12, quarter: number) => {
    const found = pattern.exec(context);
    if (found && (!best || found.index >= best.at)) best = { at: found.index, months, quarter };
  };
  NAMED_QUARTER.forEach((pattern, i) => { note(pattern, 3, i + 1); note(SPAN[i], 3, i + 1); });
  const ended = /(?:tres meses|three months|trimestres?)[^.]{0,30}?(?:terminados?|ended|al)[^.]{0,20}?(marzo|junio|septiembre|diciembre|march|june|september|december)/.exec(context);
  if (ended) best = { at: ended.index, months: 3, quarter: MONTHS.find(([test]) => test.test(ended[1]))![1] / 3 };
  if (!best) {
    const day = new RegExp(`\\bal \\d{1,2} de ${MONTH}`).exec(context);
    if (day) return { months: 0, quarter: MONTHS.find(([test]) => test.test(day[1]))![1] / 3 };
    if (/ano completo|doce meses|twelve months|full[- ]year|\b12 ?m\b/.test(context)) return { months: 12, quarter: 4 };
  }
  return best;
}

/** The period a column's heading names; `around` is the other wording of the table. */
export function periodOf(column: string, around: string): Period | null {
  const t = folded(column);
  if (NOT_PERIOD.test(t)) return null;
  const code = QUARTER_CODE.exec(t);
  if (code) return { months: 3, end: quarterEnd(fullYear(code[2] ?? code[4]), Number(code[1] ?? code[3])) };
  const year = /\b(20\d\d)\b/.exec(t)?.[1];
  const named = NAMED_QUARTER.findIndex((pattern) => pattern.test(t));
  if (named >= 0 && year) return { months: 3, end: quarterEnd(Number(year), named + 1) };
  const day = DAY.exec(t) ?? MONTH_YEAR.exec(t);
  if (day) {
    const end = monthQuarter(day[1], day[2]);
    return end ? { months: /trimestre|tres meses|quarter|three months/.test(t) ? 3 : 0, end } : null;
  }
  if (!year) return null;
  const of = stretch(`${folded(around)} ${t}`);
  if (!of || !Number.isInteger(of.quarter)) return null;
  return { months: of.months, end: quarterEnd(Number(year), of.quarter) };
}

const overlaps = (a: Cell, b: Cell) => a.from < b.to && a.to > b.from;
const middle = (c: Cell) => (c.from + c.to) / 2;
// On a tie the later heading wins: headings are centred, so a column halfway between belongs to the one it leads to.
const nearest = (cells: Cell[], column: Cell) => [...cells].sort((a, b) => Math.abs(middle(a) - middle(column)) - Math.abs(middle(b) - middle(column)) || b.from - a.from)[0];

type Head = { rows: Cell[][] };
/** What stands above one column, top down: its own headings, and the nearest "third quarter" or "nine months" of each row. */
function columnHeadings(head: Head, column: Cell): string[] {
  return head.rows.map((row) => {
    // A heading over several columns names the stretch and leaves the year to the row below.
    const groups = row.filter((c) => c.from > 0 && GROUPING.test(folded(c.text)) && !/var|cambio|%/.test(folded(c.text)) && !/['’] ?\d\d|20\d\d|\d[tqm] ?'?\d\d/.test(folded(c.text)));
    const own = row.filter((c) => c.from > 0 && overlaps(c, column) && !groups.includes(c));
    return [...(groups.length ? [nearest(groups, column)] : []), ...own].map((c) => c.text).join(" ");
  }).filter(Boolean);
}
const PART_YEAR = /nueve meses|seis meses|[69] meses|nine months|six months|acumulad|\b[69] ?m ?\d/;
/** The lowest heading that names a period decides; a title above it may name another. */
function columnPeriod(head: Head, column: Cell, around: string): Period | null {
  const headings = columnHeadings(head, column).map(folded);
  if (headings.some((h) => PART_YEAR.test(h))) return null;
  for (let from = headings.length - 1; from >= 0; from--) {
    if (NOT_PERIOD.test(headings[from])) return null;
    const period = periodOf(headings.slice(from).join(" "), "");
    if (period) return period;
  }
  // A year alone takes its quarter from the rest of the table's wording.
  return periodOf(headings.join(" "), around);
}

/** What a column measures when the headings above name several measures, such as units beside floor space. */
function columnMeasure(head: Head, column: Cell): Measure | null {
  for (const row of head.rows) {
    const naming = row.filter((c) => c.from > 0 && (titleMeasure(plainLine(c.text).words) || lineMeasure(plainLine(c.text).words) || /^unidades$/.test(plainLine(c.text).words)));
    if (naming.length < 2) continue;
    const words = plainLine(nearest(naming, column).text).words;
    return words === "unidades" ? measureNamed("Stores") : (lineMeasure(words) ?? titleMeasure(words));
  }
  return null;
}

/** The place a table is about, from its headings or a heading just above it. */
function tablePlace(head: Head, before: string): string | null {
  for (const cell of head.rows.flat()) {
    // "Tráfico de pasajeros en Brasil y Otros" says whose traffic it is.
    const inside = /\b(?:pasajeros|cifras|datos|ingresos) (?:en|de|para) ([a-z ]{4,40}?)(?: \d)?:?$/.exec(folded(cell.text))?.[1];
    if (inside && placeIn(inside)) return placeIn(inside);
    const found = /\b(datos operativos|division|resultados|estado de resultados)\b/.test(folded(cell.text)) && placeIn(plainLine(cell.text).words);
    if (found) return found;
  }
  const division = divisionIn(folded(before.slice(-120)));
  if (division) return division;
  const unit = /(?:segmento de|servicio de) (cable|sky)\b/.exec(folded(before.slice(-160)))?.[1];
  if (unit) return unit === "sky" ? "Sky" : "Cable";
  const tail = before.slice(-90).trim();
  const services = /servicios (residenciales|satelitales)/.exec(folded(tail))?.[1];
  if (services) return segmentOf(services);
  // A heading in capitals after ordinary words. A run of capitals is a side menu.
  const heading = /(?:^|\p{Ll}[\p{L}]*[.:]? )((?:\p{Lu}{3,} ?){1,3}):?$/u.exec(tail)?.[1] ?? /(?:datos|cifras|resultados)[^.]{0,40} en ([\p{L} ]{4,30}) son:$/u.exec(tail)?.[1];
  return heading ? segmentOf(folded(heading)) ?? null : null;
}

const SCALES: [RegExp, number][] = [[/^(miles de millones|billions)/, 1e9], [/^(millones|milliones|millions|mdp|mm\b)/, 1e6], [/^(miles|thousands|000)/, 1e3]];
const scaleWord = (word: string) => SCALES.find(([test]) => test.test(word))?.[1] ?? null;
const SCALE_OF = /(miles de millones|millones|milliones|miles|thousands|millions|billions)(?: (?:de|of) ([a-z0-9]+))?/g;

/** The scale the document states for this measure: on the line itself, else in the headings. */
export function scaleFor(measure: Measure, notes: string, headings: string[]): number {
  const own = scaleWord(notes.replace(/^(en |['’´])/, ""));
  if (own) return own;
  // Bottlers give volumes in "MCU", millions of unit cases.
  if (measure.label === "Sales volume" && headings.some((h) => /\(mcu\)/i.test(h))) return 1e6;
  for (const heading of [...headings].reverse()) {
    const text = folded(heading);
    for (const found of text.matchAll(SCALE_OF)) {
      // "5.7 millones de cajas" in a heading is an amount reported there, not the table's unit.
      if (found[2] && measure.noun?.test(found[2]) && !/\d\s*$/.test(text.slice(0, found.index))) return scaleWord(found[1])!;
    }
    // "(Miles)" or "(en miles)" alone speaks for every column.
    const bare = /\((?:cifras )?(?:en |in )?(miles de millones|millones|miles|thousands|millions)\)/.exec(text);
    if (bare) return scaleWord(bare[1])!;
  }
  return 1;
}

const VOLUME = /volume|seat miles|passenger miles|^Transactions$/;
const FOREIGN_MONEY = /dolar|dollar|us\$|\busd\b|reales|euro|€|soles|pesos (colombianos|argentinos|chilenos|uruguayos)|quetzal|bolivar/;
function figure(measure: Measure, cell: Cell, next: string, notes: string, headings: string[]): number | null {
  const text = cell.text, digits = /\d[\d,]*(\.\d+)?/.exec(text)![0];
  const value = Number(digits.replace(/,/g, "")) * (/^\(|^-/.test(text.replace("$", "").trim()) ? -1 : 1);
  if (measure.unit === "percent") {
    if (!/%/.test(text + next) && !/%/.test(notes)) return null;
    if (measure.share ? value < 0 || value > 100 : Math.abs(value) > (measure.label === "Allowance coverage ratio" ? 2000 : 150)) return null;
    return Number((value / 100).toPrecision(12));
  }
  if (/%|x\)?$/.test(text) || value < 0) return null;
  if (measure.unit === "perUnit") return scaleWord(notes) || value === 0 ? null : value;
  const scale = scaleFor(measure, notes, headings);
  // A count that isn't a whole number has a scale we didn't find.
  const full = Number((value * scale).toPrecision(12));
  // Tonnes, cases and seat miles are never given without a scale, and nobody counts passengers only in hundreds.
  if (scale === 1 && (VOLUME.test(measure.label) || (/passengers/i.test(measure.label) && value < 1000))) return null;
  return (scale === 1 && !Number.isInteger(value)) || full > 5e10 || full === 0 ? null : full;
}

/** Names that a table of money also uses for amounts, such as the rent from stores and restaurants. */
const ALSO_AN_AMOUNT = /^(Stores|Restaurants|Branches|ATMs|Clients|Employees|Properties)$/;
const IN_MONEY = /\$|\bps\b|pesos|dolares|ingresos|revenues?\b/;
/** Counts no company reaches: above them the column held something else. */
const MOST: Record<string, number> = { Stores: 60_000, Restaurants: 60_000, Branches: 30_000 };

/** Lines that are about money can't be what a title says the rows are. */
const MONEY_WORDS = /\$|pesos|dolar|ingreso|revenue|ventas netas|millones de \$/;

const DATED = /\b[1-4] ?[tq] ?['’]? ?\d\d\b|\b20\d\d\b|trimestre|quarter/;
/** Words a heading's corner uses for what it lists, as opposed to a name. */
const GENERIC = /region|segmento|sector|unidad de|negocio|economic|category|pasajero|operacion|indicador|resumen|dato|cifra|informaci|formato|pais|millon|miles|pesos|resultado|concepto|aeropuerto|rgu|trafico|volumen|operat|financier|trimestre|quarter|unidades|tabla|infraestructura|suscriptor|acceso|consolidad|principales|total|portafolio|contenido|cartera|detalle|variaci|al \d|^\d|metric|highlight|key /;

/** Counts large enough to be quoted in thousands, which a table of money may do without saying. */
const BIG_COUNT = /passengers|units|subscribers|Sales volume|Transactions|Clients|RGUs|generating|Homes passed/i;
const MONEY_STATED = /(miles|millones) de (pesos|dolares)|(thousands|millions) of (pesos|dollars)|\bpesos\b|\$/;
const PESOS = /\bpesos\b|\bps\.|\bmxn\b|\bmxp\b|mx\$|mxp\$/;
/** Ratios of a period's earnings: a date alone doesn't say which stretch they cover. */
const EARNINGS_RATIO = /^(Net interest margin|Efficiency ratio|Return on equity|Return on assets|Cost of risk)$/;
const BARE_UNITS = /^(?:unidades|units)$/, SHOPS = /tiendas?\b|stores?\b|restaurant|sucursal|formato|piso de venta/;
const FINANCIAL = /morosidad|imor\b|icap\b|margen de interes|npl|net interest|capital adequacy/;

function tableFacts(table: GridTable, index: number, context: KpiContext, names: Set<string>, lender: boolean): Found[] {
  const out: Found[] = [];
  // Only a bracketed unit just above the table is its heading; other words there are running text.
  const titled = /\((?:cifras )?(?:en |in )?(?:miles de millones|millones|miles|thousands|millions|mcu)\)[^()]{0,40}$/i.exec(table.before.slice(-90))?.[0]
    ?? /(?:miles de millones|millones|miles) de pesos(?: mexicanos)?(?: ?\(\d\))?\s*$/i.exec(table.before.slice(-60))?.[0];
  const newest = Date.parse(context.filed), headings = titled ? [titled] : [];
  let head: Head = { rows: [] }, inHead = true, place: string | null = null, title: Measure | null = null;
  // The run of lines below a measure or a "Total Mexico" belongs to it.
  let parent: Measure | null = null, within: string | null = null, thousands = 0;
  // The corner of the heading may name the part of the company the table is about, such as a subsidiary.
  let unnamedPart = false;
  // A heading about passenger traffic, with no "total" in it, doesn't say what a bare airport's line counts.
  let loose = false;
  // Set by a sub-heading that isn't understood: what follows can't be named.
  let lost = false;
  const startHead = () => {
    // Capitals there are a side menu, and so is all but the cell nearest the figures.
    const corner = head.rows.find((row) => row.length > 1 && row[0].from === 0 && row.slice(1).some((c) => c.text.length <= 20 && DATED.test(folded(c.text))))?.filter((c) => c.from === 0).at(-1);
    // A name is short and starts with a capital; anything else is running text laid out beside the table.
    const about = corner && corner.text.length <= 30 && /^\p{Lu}/u.test(corner.text) && corner.text !== corner.text.toUpperCase() && !GENERIC.test(folded(corner.text)) && /\p{L}{3}/u.test(corner.text) ? plainLine(corner.text).words : null;
    unnamedPart = !!about && !placeIn(about) && !segmentOf(about) && !lineMeasure(about) && !titleMeasure(about)
      || aboutUnknown(head.rows, names)
      || /guidance|\bguia\b/.test(folded(head.rows.flat().map((c) => c.text).join(" ")));
    lost = false;
    place = (about && placeIn(about)) || tablePlace(head, table.before);
    const cells = head.rows.flat().map((c) => folded(c.text));
    title = cells.map((w) => titleMeasure(w) ?? (w === "rgus" ? measureNamed("Revenue generating units") : null)).find(Boolean) ?? title;
    if (title && cells.some((w) => MONEY_WORDS.test(w) && !titleMeasure(w))) title = null;
    loose = title?.label === "Passengers" && !cells.some((w) => /total|pasajeros terminales/.test(w));
  };
  const shops = SHOPS.test(folded(`${table.before} ${table.rows.flat().map((c) => c.text).join(" ")}`));
  for (const row of table.rows) {
    const at = row.findIndex((c, i) => i > 0 && isFigure(c.text));
    if (at < 0) {
      // A row with no figures is a heading of the columns or the name of the lines that follow.
      const only = row.length === 1 ? row[0].text : null, words = only ? plainLine(only).words : "";
      if (only && !inHead) {
        // Page furniture, set in capitals or out to the right like a side menu, says nothing about the table.
        if (row[0].from >= 2) continue;
        // A sub-heading that is understood ends the stretch an unknown one began.
        if (/\p{L}{4}/u.test(only) && !unknownName(only, names)) lost = false;
        if (only === only.toUpperCase()) continue;
        parent = lineMeasure(words) ?? titleMeasure(words);
        within = segmentOf(words);
        if (parent || within) { lost = false; continue; }
        if (!periodOf(only, "")) { lost ||= unknownName(only, names); continue; }
      }
      if (!inHead) { head = { rows: [] }; inHead = true; }
      head.rows.push(row);
      headings.push(row.map((c) => c.text).join(" "));
        if (only && only !== only.toUpperCase() && row[0].from < 2) { parent = lineMeasure(words) ?? parent; within = segmentOf(words) ?? within; }
      continue;
    }
    if (inHead) { startHead(); inHead = false; }
    // A part of the company the heading names but the dictionary doesn't can't be labelled, so it isn't read.
    if (unnamedPart) continue;
    if (!place && head.rows.flat().some((c) => /datos operativos \p{L}{3}/u.test(folded(c.text)))) continue;
    // The wording is the last cell before the figures, after any side menu.
    let label = at - 1;
    while (label >= 0 && !/\p{L}{2}/u.test(row[label].text)) label--;
    if (label < 0) continue;
    const { words, notes, narrowed } = plainLine(row[label].text);
    let measure = lineMeasure(words), segment: string | null = null;
    const stated = measure?.noun && scaleWord(notes.replace(/^en /, ""));
    if (stated && measure!.label === "Subscribers") thousands = stated;
    const total = /^total (?:de )?(?:trafico en )?(.+)$/.exec(words)?.[1], named = segmentOf(words);
    if (measure) { parent = measure; }
    else if (total && segmentOf(total)) { within = segmentOf(total); measure = title; parent = title; }
    else if (/^(total|total trafico|consolidado|total autopistas( a consolidar)?)$/.test(words)) { within = null; measure = title ?? parent; }
    // A dashed line belongs to the line above it: if that one wasn't understood, neither is this.
    else if (named) { segment = named; measure = parent ?? (loose || /^\s*[-–]/.test(row[label].text) ? null : title); }
    else { parent = null; within = null; continue; }
    if (!measure && !head.rows.flat().length) continue;
    if (/^(total|total trafico|consolidado)$/.test(words) || total) lost = false;
    // A narrower scope in brackets, an unknown name beside the label, or a label that began on the line above.
    const above = table.rows[table.rows.indexOf(row) - 1];
    // The line above may hold the start of this label: "Centroamérica y" over "el Caribe", "Ingresos por" over "pasajero".
    const start = above?.length === 1 && above[0].text !== above[0].text.toUpperCase() && /( y| and| de| del| por|,)$/.test(folded(above[0].text)) ? plainLine(above[0].text).words : "";
    if (start && (lineMeasure(words) || segmentOf(`${start} ${words}`))) continue;
    if (lost || narrowed || row.slice(0, label).some((c) => unknownName(c.text, names))) continue;
    const money = head.rows.flat().some((c) => IN_MONEY.test(folded(c.text))) || row.some((c) => c.text.includes("$"));
    // A caption sentence that ends right at the table, "al 31 de diciembre de 2025 y 2024", dates its year columns.
    const caption = /\bal \d{1,2} de [a-z]+ (?:de )?20\d\d y 20\d\d\.?\s*$/.exec(folded(table.before.slice(-90)))?.[0] ?? "";
    const around = `${caption} ${head.rows.flat().map((c) => c.text.replace(/\b20\d\d\b/g, "")).join(" ")}`;
    const said = folded(`${titled ?? ""} ${head.rows.flat().map((c) => c.text).join(" ")} ${row.map((c) => c.text).join(" ")}`);
    const seen = new Map<string, number>(), clashing = new Set<string>(), found: Found[] = [];
    for (let i = at; i < row.length; i++) {
      const cell = row[i];
      if (!isFigure(cell.text)) continue;
      const of = columnMeasure(head, cell) ?? measure;
      if (!of || (of.unit === "perUnit" && (FOREIGN_MONEY.test(said) || !PESOS.test(said)))) continue;
      const period = columnPeriod(head, cell, around);
      if (!period || Date.parse(period.end) > newest || newest - Date.parse(period.end) > 800 * 86_400_000) continue;
      // A month's column is not a quarter of a count, and a day is not a stretch of one.
      if (of.basis === "flow" && period.months === 0) continue;
      const months = of.basis === "point" ? 0 : period.months;
      if (months === 0 && EARNINGS_RATIO.test(of.label)) continue;
      // Once a line states a scale, the other counts of customers in the table are unclear, except its two parts.
      let lineNotes = notes;
      if (thousands && of.group === "Customers and users" && of.unit === "count" && !scaleWord(notes) && scaleFor(of, "", headings) === 1) {
        if (!/^(Postpaid|Prepaid) /.test(of.label)) continue;
        lineNotes = thousands === 1e3 ? "miles" : "millones";
      }
      const value = figure(of, cell, row[i + 1]?.text === "%" ? "%" : "", lineNotes, headings);
      if (value === null || value > (MOST[of.label] ?? Infinity)) continue;
      // A table of money may count passengers or customers in thousands and say so only of the money.
      if (of.unit === "count" && BIG_COUNT.test(of.label) && MONEY_STATED.test(said) && scaleFor(of, lineNotes, headings) === 1) continue;
      // A starred bank ratio is often a subsidiary's; returns of a company that lends nothing are trailing figures, unsaid.
      if (of.group === "Banking and credit" && /\*/.test(row[label].text)) continue;
      // Beside money lines, a volume with no unit of its own would borrow the money's "millones".
      if ((money || table.rows.some((r) => /^(ventas|ingresos|net sales|revenue)/i.test(r[0]?.text ?? ""))) && VOLUME.test(of.label) && !headings.some((h) => /\(mcu\)/i.test(h)) && !scaleWord(lineNotes.replace(/^(en |['’´])/, "")) && !headings.some((h) => [...folded(h).matchAll(SCALE_OF)].some((m) => m[2] && of.noun?.test(m[2]) && !/\d\s*$/.test(folded(h).slice(0, m.index))))) continue;
      // "Clientes" on a balance sheet is money owed by customers, and "Empleados" in a money table is their cost.
      // "Unidades" alone is also homes sold or vehicles made: stores need their own word somewhere in the table.
      if (of.label === "Stores" && BARE_UNITS.test(words) && !title && !shops) continue;
      if (/^(Clients|Employees)$/.test(of.label) && (money || /posicion financiera|balance|(miles|millones) de pesos/.test(folded(table.before)) || table.rows.some((r) => /^(activo|circulante)/i.test(r[0]?.text ?? "")))) continue;
      if (money && ALSO_AN_AMOUNT.test(of.label) && !/^(numero|number|total de)\b/.test(words)) continue;
      // A named airport needs no country before it, and "Other airports" does.
      const country = within === "Mexico" && segment && segment !== "Other airports" ? null : within;
      const about = [...new Set([place === "Mexico" && segment && segment !== "Other airports" ? null : place, country, segment].filter(Boolean))].join(", ");
      const trailing = of.unit === "percent" && /\b(u12m|udm|ltm|12m|ultimos doce meses)\b/.test(folded(row[label].text)) ? " (trailing 12 months)" : "";
      if (/^Return on/.test(of.label) && !lender && !trailing) continue;
      const fact: Found = { row: row.map((c) => c.text).join(" | "), head: `${table.before.slice(-90)} ## ${head.rows.map((r) => r.map((c) => c.text).join(" | ")).join(" // ")}`, label: `${of.label}${trailing}${about ? `: ${about}` : ""}`, group: of.group, unit: of.unit, value, months, end: period.end, table: index };
      const key = `${fact.label}|${months === 12}|${period.end}`, before = seen.get(key);
      if (before !== undefined) { if (before !== value) clashing.add(key); continue; }
      seen.set(key, value);
      found.push(fact);
    }
    // Two columns for one period with different figures, such as two accounting bases, can't be told apart.
    out.push(...found.filter((f) => !clashing.has(`${f.label}|${f.months === 12}|${f.end}`)));
  }
  return out;
}

/**
 * A table with no period columns: one column for each place, dated by the title above, such as floor space "(as of
 * 30 September 2026)". Only its totals are read.
 */
function placeFacts(table: GridTable, index: number): Found[] {
  const title = folded(table.before.slice(-140));
  const measure = titleMeasure(title), day = DAY.exec(title.slice(title.lastIndexOf("al ")));
  const end = day && monthQuarter(day[1], day[2]);
  const places = table.rows[0]?.slice(1).map((c) => ({ cell: c, place: segmentOf(folded(c.text)) })) ?? [];
  const total = table.rows.find((row) => folded(row[0]?.text ?? "") === "total");
  if (measure?.basis !== "point" || !end || !total || !places.length || places.some((p) => !p.place)) return [];
  return places.flatMap(({ cell, place }) => {
    const found = total.find((c) => overlaps(c, cell) && isFigure(c.text));
    const value = found ? figure(measure, found, "", "", [title]) : null;
    return value === null ? [] : [{ label: `${measure.label}: ${place}`, group: measure.group, unit: measure.unit, value, months: 0 as const, end, table: index }];
  });
}

/** The one sentence read: how many stores there were at a month's end, which no table of the release totals. */
const STORE_COUNT = new RegExp(`\\bal cierre de ${MONTH} (?:de )?(20\\d\\d),? (?:la compania )?operaba (\\d{1,3}(?:,\\d{3})?) (?:unidades|tiendas)\\b`);
function storeCount(table: GridTable, index: number): Found[] {
  const said = STORE_COUNT.exec(folded(table.before)), end = said && monthQuarter(said[1], said[2]);
  if (!said || !end) return [];
  const measure = measureNamed("Stores");
  return [{ label: measure.label, group: measure.group, unit: measure.unit, value: Number(said[3].replace(",", "")), months: 0, end, table: index }];
}

/** A title laid out at the foot of the table above belongs to the one that follows. */
function trailingTitle(table: GridTable | undefined): Cell[][] {
  const rows = table?.rows ?? [];
  for (let i = rows.length - 1; i >= Math.max(0, rows.length - 4); i--) {
    if (rows[i].some((c, at) => at > 0 && isFigure(c.text))) return [];
    if (rows[i].some((c) => /\b(datos operativos|estado de resultados|pasajeros terminales)\b/.test(folded(c.text)))) return [rows[i]];
  }
  return [];
}

const agree = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.006 + 1e-9;

/**
 * A financial group prints the same indicators for each subsidiary. When two tables give a return on equity or assets with
 * no figure in common, the group's own can't be told from a subsidiary's, whichever of the tables could be read.
 */
function severalReturns(tables: GridTable[]): boolean {
  const rows = tables.flatMap((table) => table.rows.filter((r) => /^(roe|roa)\b/.test(folded(r[0]?.text ?? ""))))
    .map((r) => ({ name: folded(r[0].text).slice(0, 3), values: r.slice(1, 4).map((c) => c.text).filter(isFigure) })).filter((r) => r.values.length);
  return rows.some((a, i) => rows.slice(i + 1, i + 40).some((b) => a.name === b.name && !a.values.some((v) => b.values.includes(v))));
}

const periodKey = (f: KpiFact) => `${kpiKey(f.label)}|${f.months === 12}|${f.end}`;
/**
 * Figures that can't be given a name. When tables repeat each other's lines with other figures without saying which part
 * of the company they are about, the company has parts the headings don't name (Mexican holdings print each subsidiary
 * alike), so none of those tables, nor any other unnamed figure of the same kind, can be trusted to be the whole.
 */
function unnamed(found: Found[]): Set<Found> {
  const whole = found.filter((f) => !f.label.includes(":")), byPeriod = new Map<string, Found[]>(), against = new Map<string, Set<string>>();
  for (const fact of whole) byPeriod.set(periodKey(fact), [...(byPeriod.get(periodKey(fact)) ?? []), fact]);
  for (const [first, ...rest] of byPeriod.values()) {
    for (const fact of rest) {
      if (fact.table === first.table || agree(first.value, fact.value)) continue;
      const pair = `${first.table} ${fact.table}`;
      against.set(pair, (against.get(pair) ?? new Set()).add(kpiKey(fact.label)));
    }
  }
  const tables = new Set([...against].filter(([, names]) => names.size >= 2).flatMap(([pair]) => pair.split(" ").map(Number)));
  const groups = new Set(whole.filter((f) => tables.has(f.table)).map((f) => f.group));
  return new Set(whole.filter((f) => tables.has(f.table) || groups.has(f.group)));
}

const digits = (value: number) => String(Math.abs(value)).replace(/\D|0+$/g, "").length;

/** The figures of one document. A name that stands for two different figures belongs to something unnamed: left out. */
export function documentFacts(documents: ReadDocument[], context: KpiContext, code = "", trace?: (found: Found[]) => void): KpiFact[] {
  const tables = documents.flatMap((d) => d.tables).slice(0, 600).map((t) => ({ before: t.before, rows: t.rows.slice(0, 400) }));
  const names = ownNames(documents, code), lender = tables.some((t) => t.rows.some((r) => FINANCIAL.test(folded(r[0]?.text ?? ""))));
  const found = tables.flatMap((table, i) => [...tableFacts({ ...table, rows: [...trailingTitle(tables[i - 1]), ...table.rows] }, i, context, names, lender), ...placeFacts(table, i), ...storeCount(table, i)])
    .filter((f) => Date.parse(f.end) <= Date.parse(context.filed));
  const parts = unnamed(found);
  if (severalReturns(tables)) for (const fact of found) if (!fact.label.includes(":") && (/^(Banking and credit|Customers and users)$/.test(fact.group) || fact.label === "Employees")) parts.add(fact);
  const byName = new Map<string, Found[]>();
  for (const fact of found.filter((f) => !parts.has(f))) byName.set(kpiKey(fact.label), [...(byName.get(kpiKey(fact.label)) ?? []), fact]);
  return [...byName.values()].flatMap((same) => {
    const periods = new Map<string, Found>();
    for (const fact of same) {
      const key = `${fact.months === 12}|${fact.end}`, first = periods.get(key);
      if (!first || (agree(first.value, fact.value) && digits(fact.value) > digits(first.value) && first.unit === fact.unit)) periods.set(key, fact);
      else if (!agree(first.value, fact.value) || first.unit !== fact.unit) return [];
    }
    trace?.([...periods.values()]);
    return [...periods.values()].map(({ label, group, unit, value, months, end }) => ({ label, group, unit, value, months, end }));
  });
}
