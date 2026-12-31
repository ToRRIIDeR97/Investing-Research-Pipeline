// The operating figures in a Chinese periodic report's tables. A figure is kept only when its name, unit and period are
// all plain: the name is a known term, the unit is stated and the column heading gives one period.
import type { GridTable, KpiFact, ReadDocument } from "@/lib/research/history/kpi-tables";
import { DIMENSION_NAMES, MEASURES, PRODUCTS, VOLUMES, VOLUME_NAMES, unitOf, type Measure, type Unit, type Volume } from "./cninfo-terms";

type Cell = GridTable["rows"][number][number];
/** The report being read: the day its period ends, and how many months that period has (a third-quarter report: 3). */
export type Report = { end: string; span: 3 | 6 | 12 };
export type Business = "bank" | "insurer" | "insurance group" | null;
type Period = { months: 0 | 3 | 12; end: string };

const MAX_TABLES = 1_500, MAX_HEADING_ROWS = 8, MAX_LABEL = 60, MAX_CELLS = 40;

const squeezed = (text: string) => text.slice(0, 200).replace(/\s+/g, "").replace(/（/g, "(").replace(/）/g, ")");
const FIGURE = /^(?:\(-?\d[\d,]{0,20}(?:\.\d{1,8})?%?\)|-?\d[\d,]{0,20}(?:\.\d{1,8})?%?)$/, DASH = /^[-—–－\\/／╱]$/;
const YEAR = /^20\d\d$/;
const isFigure = (text: string) => FIGURE.test(text) && !YEAR.test(text);
const figure = (text: string) => (isFigure(text) ? Number(text.replace(/[,%()]/g, "")) * (text.startsWith("(") ? -1 : 1) : null);

/** A label without its numbering, footnote marks and bracketed unit. `unit` is the bracketed unit's text, when there was one. */
export function labelOf(text: string): { term: string; unit: string | null } | null {
  let t = squeezed(text);
  if (t.length > MAX_LABEL) return null;
  t = t.replace(/^(?:\([一二三四五六七八九十\d]{1,3}\)|\d{1,2}[、.]|[一二三四五六七八九十]{1,3}、|[-–—•·●○]+)/, "");
  let unit: string | null = null, unknown = false;
  t = t.replace(/\(([^()]{0,30})\)/g, (_, inside: string) => {
    const words = inside.replace(/^单位[:：]?/, "");
    if (/^(?:注?\d{0,2}|附注.{0,6}|高级法|含.{0,12}|[一二三四五六七八九十])$/.test(words)) return "";
    if (words === "%" || unitOf(words.split("/")[0])) unit = words;
    else unknown = true;
    return "";
  });
  if (unknown) return null;
  t = t.replace(/(?:注\d{0,2}|[*＊#¹²³⁴⁵]|\d{1,2})+$/, "").replace(/[:：,，]+$/, "");
  return t ? { term: t, unit } : null;
}

const quarterEnd = (year: number, month: number) => ({ 3: `${year}-03-31`, 6: `${year}-06-30`, 9: `${year}-09-30`, 12: `${year}-12-31` })[month] ?? null;
const CHANGE = /增减|增\/|变动|变化|变幅|增长|增幅|同比(?!期)|比上|环比|占比|比例|比重|百分点|计划|目标|预计|预测|调整数/;
const PART_OF_YEAR = /半年|上半|下半|中期|前三季|首三季|年初|累计|至(?:本)?报告期末/;

/** The one period a column's headings name, for a figure of this kind, or null. */
export function periodOfColumn(heading: string, report: Report, kind: Measure["kind"]): Period | null {
  const h = squeezed(heading);
  if (!h || CHANGE.test(h) || (/本公司|本行|母公司/.test(h) && !h.includes("本集团"))) return null;
  const reportYear = Number(report.end.slice(0, 4)), years = [...new Set([...h.matchAll(/(20\d\d)年/g)].map((m) => Number(m[1])))];
  if (years.length > 1) return null;
  const prior = /上年|上期|去年/.test(h), current = /本(?:报告)?[期年]|今年|报告期/.test(h.replace(/上年度?同?期?末?/g, ""));
  if (prior && current) return null;
  const year = years[0] ?? (prior ? reportYear - 1 : current ? reportYear : null);
  const within = (period: Period | null) => (period && period.end <= report.end && Number(period.end.slice(0, 4)) >= reportYear - 2 ? period : null);
  const on = (end: string | null) => within(end ? { months: 0, end } : null), over = (months: 3 | 12, end: string | null) => within(end ? { months, end } : null);
  if (year === null) return null;
  // Two days in one heading ("six months to 30 June / 31 December") don't say which one a figure stands on.
  if (new Set([...h.replace(/由(?:20\d\d年)?1月1日/g, "").matchAll(/\d{1,2}月\d{1,2}日/g)].map((m) => m[0])).size > 1) return null;
  const date = /(\d{1,2})月(\d{1,2})日/.exec(h), range = /(\d{1,2})月?(?:\d{1,2}日)?[-—–－~至](?:20\d\d年)?(\d{1,2})月/.exec(h), quarter = /第?([一二三四])季度/.exec(h);
  if (kind === "stock") {
    if (date) return on(quarterEnd(year, Number(date[1])) === `${year}-${date[1].padStart(2, "0")}-${date[2].padStart(2, "0")}` ? quarterEnd(year, Number(date[1])) : null);
    if (/年初|期初|上年(?:度)?末|上期末/.test(h)) return on(`${reportYear - 1}-12-31`);
    if (range || quarter) return null;
    if (/年末|年底/.test(h)) return on(`${year}-12-31`);
    if (/期末/.test(h)) return prior ? null : on(report.end);
    if (PART_OF_YEAR.test(h) || /\d月/.test(h)) return null;
    if (years.length) return report.span === 12 ? on(`${year}-12-31`) : null;
    if (current) return on(report.end);
    return report.span === 12 ? on(`${reportYear - 1}-12-31`) : null;
  }
  if (range) {
    const length = Number(range[2]) - Number(range[1]) + 1;
    return length === 3 || length === 12 ? over(length, quarterEnd(year, Number(range[2]))) : null;
  }
  if (PART_OF_YEAR.test(h)) return null;
  if (quarter) return over(3, quarterEnd(year, ("一二三四".indexOf(quarter[1]) + 1) * 3));
  if (/止年度/.test(h) || (date && /年度/.test(h))) return over(12, `${year}-12-31`);
  if (date || /\d月|末/.test(h)) return null;
  if (report.span === 12) return over(12, `${year}-12-31`);
  // In a quarterly report "本期" may mean the year so far; "本报告期" is the quarter.
  if (report.span === 3 && !years.length && (/本报告期/.test(h) || report.end.endsWith("03-31"))) return over(3, `${year}${report.end.slice(4)}`);
  return null;
}

/** The unit stated for a whole table, as in "单位：万元". */
function tableUnit(table: GridTable, headings: Cell[][]): string | null {
  const stated = (text: string) => /(?:单位[:：]|\(人民币)([^,，)；;:：币]{1,8})/.exec(squeezed(text))?.[1] ?? null;
  for (const row of headings) for (const cell of row) {
    const text = squeezed(cell.text), found = stated(text) ?? /^\((人民币[百千万亿]{0,2}元)/.exec(text)?.[1];
    if (found) return found.startsWith("百万元") || found.startsWith("千元") ? found : found.replace(/^人民币?/, "人民币");
  }
  return stated(table.before.slice(-60));
}
const moneyUnit = (word: string | null) => (word ? unitOf(word.replace(/^人民币/, "")) ?? unitOf(word) : null);

type Fact = KpiFact & { at: number };
function fact(out: Fact[], label: string, measure: Pick<Measure, "group" | "unit">, value: number, period: Period) {
  out.push({ label, group: measure.group, unit: measure.unit, value: Number(value.toPrecision(12)), months: period.months, end: period.end, at: out.length });
}

/** A figure in full units, or null when the unit isn't one this measure takes or the size can't be right. */
function valued(measure: Measure, raw: string, unitText: string | null, forTable: string | null): number | null {
  const n = figure(raw);
  if (n === null) return null;
  if (measure.unit === "percent") {
    if (unitText && unitText !== "%") return null;
    // Stored as a fraction, as the other readers store a percentage.
    return n >= 0 && n <= (measure.above100 ? 1500 : 100) ? n / 100 : null;
  }
  if (raw.includes("%")) return null;
  const word = unitText?.split("/")[0] ?? null;
  const unit = measure.takes!.includes("money") ? moneyUnit(word ?? forTable) : word ? unitOf(word) : null;
  if (!unit || !measure.takes!.includes(unit.dimension) || (n < 0 && !/added/.test(measure.en))) return null;
  // A price is stated per user, per month: a unit in millions there would be a total.
  if (measure.unit === "perUnit" && (unit.scale !== 1 || n > 100_000)) return null;
  return n * unit.scale;
}

const UNIT_CELL = (text: string) => unitOf(text) ?? (text === "%" ? { dimension: "scale", scale: 1 } as Unit : null);
/** Rows under these headings are a part of the company, not the whole. */
const SEGMENT = /^(?:其中|境内|境外|国内|国际|地区|港澳|中国内地|本公司|本行|母公司|分地区|分产品)|子公司|平安银行|新能源汽车|^新能源/;
const TOTAL = /^(?:合计|总计|合计\/加权(?:平均)?)$/;

type Row = { cells: Cell[]; figures: Cell[]; labels: string[] };
function rowOf(cells: Cell[]): Row {
  const clean = cells.slice(0, MAX_CELLS).map((c) => ({ ...c, text: squeezed(c.text) })).filter((c) => c.text);
  const figures = clean.filter((c) => c.from >= 1 && (isFigure(c.text) || DASH.test(c.text)));
  const before = figures.length ? clean.filter((c) => c.from < figures[0].from) : clean;
  return { cells: clean, figures, labels: before.map((c) => c.text).filter((t) => !/^\d{1,2}[a-z]?$/.test(t)) };
}

/** A table that names its measures above the columns: production, sales and stock by product, or a power table. */
type Columns = { names: string[]; total: number; units: (string | null)[]; /** The headings from the names down. */ heading: string };
function columnsOf(headings: Cell[][]): Columns | null {
  for (const row of [...headings].reverse()) {
    const named = row.map((c) => squeezed(c.text)).filter((t) => !/增减|变动|同比|比上|^(?:主要产品|产品名称|产品|单位|类别|项目|地区|经营地区.*|所在地区.*|发电类型|.{0,6}类型)\/?$/.test(t) && !/^\(/.test(t));
    const parsed = named.map((t) => labelOf(t) ?? { term: t.replace(/\(.*$/, ""), unit: /\(([^()]{1,10})\)?$/.exec(t)?.[1] ?? null });
    const known = parsed.filter((p) => VOLUMES[p.term] || MEASURES.has(p.term)).length;
    if (known < 2) continue;
    // Units on a row of their own, one for each measure.
    const below = headings[headings.indexOf(row) + 1]?.map((c) => /^\(([^()]{1,12})\)$/.exec(squeezed(c.text))?.[1] ?? "").filter((u) => unitOf(u)) ?? [];
    // Measures we don't know may follow the known ones; their columns are then left unread.
    let lead = 0;
    while (lead < parsed.length && (VOLUMES[parsed[lead].term] || MEASURES.has(parsed[lead].term))) lead++;
    if (lead < 2) continue;
    return { heading: headings.slice(headings.indexOf(row)).flat().map((c) => c.text).join("|"), names: parsed.slice(0, lead).map((p) => p.term), total: parsed.length, units: parsed.map((p, i) => p.unit ?? (below.length === parsed.length ? below[i] : null)) };
  }
  return null;
}

/** A title that limits its table to one part of the company. */
const PART = /境内(?!水电)|境外|海外|出口|子公司|母公司|分公司|[分按]地区/;

function columnFacts(out: Fact[], row: Row, columns: Columns, heading: string, table: string | null, report: Report, title: string) {
  if (PART.test(title)) return;
  // A table of new-energy vehicles repeats the model names of the table of all vehicles.
  const newEnergy = /新能源汽车|新能源车/.test(title);
  const name = row.labels.find((t) => !UNIT_CELL(t)), label = name ? labelOf(name) : null;
  if (!label) return;
  const total = TOTAL.test(label.term), product = PRODUCTS[label.term.replace(/行业$|产品$/, "")] ?? PRODUCTS[label.term];
  if (!total && !product) return;
  const unitCell = row.cells.find((c) => c.text !== name && unitOf(c.text))?.text ?? null;
  const n = columns.names.length, values = row.figures;
  // Either this year and last side by side under each measure, or one column for each measure and then the changes.
  const paired = /上年同期|上期|去年/.test(heading) || new Set([...heading.matchAll(/(20\d\d)年/g)].map((m) => m[1])).size > 1;
  if (paired ? values.length < 3 * n || values.length >= 3 * columns.total + 3 : values.length !== columns.total && values.length !== 2 * columns.total) return;
  const range = /(\d{1,2})[-—–~至](\d{1,2})月/.exec(heading), length = range ? Number(range[2]) - Number(range[1]) + 1 : null;
  if (length !== null && length !== 3 && length !== 12) return;
  if (!paired && report.span !== 12) return;
  if (paired && report.span !== 12 && length !== 3 && !(report.end.endsWith("03-31") || /本报告期/.test(heading))) return;
  const months: 3 | 12 = length === 3 || length === 12 ? length : report.span === 12 ? 12 : 3;
  const year = Number(report.end.slice(0, 4));
  columns.names.forEach((term, i) => {
    const unitText = columns.units[i] ?? unitCell ?? label.unit ?? table, volume: Volume | undefined = VOLUMES[term];
    const periods = [0, 1].slice(0, paired ? 2 : 1).map((back) => ({ back, cell: values[paired ? 3 * i + back : i] }));
    for (const { back, cell } of periods) {
      const end = `${year - back}${report.end.slice(4)}`;
      if (volume) {
        const unit = unitText ? unitOf(unitText) : null, dimension = unit && DIMENSION_NAMES[unit.dimension], n = figure(cell.text);
        if (!unit || !dimension || n === null || n < 0) continue;
        // A total in units of vehicles names its own product; other totals are just the company's total.
        const vehicles = unitText === "辆" || unitText === "万辆";
        const what = (product ?? (vehicles ? "Vehicles" : "total")) + (newEnergy && vehicles ? ", new energy" : "");
        fact(out, `${VOLUME_NAMES[volume]}: ${what} (${dimension})`, { group: volume === "sales" ? "Volumes and activity" : "Production and capacity", unit: unit.dimension === "units" || unit.dimension === "heads" ? "count" : "number" }, n * unit.scale, { months: volume === "inventory" ? 0 : months, end });
      } else {
        const measure = MEASURES.get(term);
        if (!measure || !total) continue;
        const value = valued(measure, cell.text, unitText, table);
        if (value !== null) fact(out, measure.en, measure, value, { months: measure.kind === "stock" ? 0 : months, end });
      }
    }
  });
}

const volumeOf = (row: Row): Volume | undefined => row.labels.map((t) => VOLUMES[labelOf(t)?.term ?? ""]).find(Boolean);

const statedUnit = (row: Row) => row.cells.find((c) => unitOf(c.text))?.text ?? "";

/**
 * "销售量", "生产量" and "库存量" name no product: the industry stands on one of their rows or between them. Only the rows
 * of this one set of three are looked at, since the next industry's name may be nearer than this one's.
 */
function productBeside(rows: Row[], at: number): string | null {
  const seen = new Set([volumeOf(rows[at])]);
  const reach = (step: 1 | -1) => {
    let end = at;
    for (let i = at + step; rows[i] && Math.abs(i - at) <= 4; i += step) {
      const volume = volumeOf(rows[i]);
      if (!volume) { if (rows[i].figures.length) break; continue; }
      // A measure met twice, or figures in another unit, belong to the next industry's set; so does an empty row above.
      if (seen.has(volume) || (rows[i].figures.length ? statedUnit(rows[i]) !== statedUnit(rows[at]) : step < 0)) break;
      seen.add(volume);
      end = i;
    }
    return end;
  };
  const first = reach(-1), last = reach(1), found = new Set<string>();
  for (const row of rows.slice(first, last + 1)) {
    const volumeAt = row.labels.findIndex((t) => VOLUMES[labelOf(t)?.term ?? ""]);
    for (const text of volumeAt >= 0 ? row.labels.slice(0, volumeAt) : row.labels) {
      const term = labelOf(text)?.term ?? "", product = PRODUCTS[term] ?? PRODUCTS[term.replace(/行业$|产品$|制造业$|业$/, "")];
      if (product) found.add(product);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

/** What a row's label measures: a known measure, or a product's production, sales or stock. */
function measureOf(rows: Row[], at: number, term: string, unitText: string | null): { label: string; measure: Measure } | null {
  const measure = MEASURES.get(term);
  if (measure) return { label: measure.en, measure };
  const suffix = Object.keys(VOLUMES).find((v) => term.endsWith(v));
  if (!suffix) return null;
  const rest = term.slice(0, -suffix.length), product = rest ? PRODUCTS[rest] : productBeside(rows, at);
  const unit = unitText ? unitOf(unitText) : null, dimension = unit && DIMENSION_NAMES[unit.dimension];
  if (!product || !unit || !dimension) return null;
  const volume = VOLUMES[suffix];
  return {
    label: `${VOLUME_NAMES[volume]}: ${product} (${dimension})`,
    measure: { en: "", group: volume === "sales" ? "Volumes and activity" : "Production and capacity", unit: unit.dimension === "units" || unit.dimension === "heads" ? "count" : "number", kind: volume === "inventory" ? "stock" : "flow", takes: [unit.dimension] },
  };
}

function inOrderHeadings(headings: Cell[][], figures: number): string[] | null {
  const rows = headings.map((h) => h.map((c) => c.text).filter((t) => !/^(?:行业分类|项目|单位|指标|分类)$/.test(t))).filter((h) => h.length);
  return rows.at(-1)?.length === figures ? rows.at(-1)! : null;
}

function tableFacts(out: Fact[], table: GridTable, business: Business, report: Report) {
  const rows = table.rows.map(rowOf);
  let headings: Cell[][] = [], inData = false, section = "", before = "";
  // The titles since the last figures: they may say the table covers only a part of the company.
  let titles: string[] = [table.before.slice(-30)];
  for (const [at, row] of rows.entries()) {
    // A tick box ("√适用 □不适用") stands before each new table.
    if (row.cells.some((c) => /□(?:不)?适用/.test(c.text))) { headings = []; section = ""; }
    if (!row.figures.some((c) => isFigure(c.text))) {
      const heading = row.cells.length > 1 || (row.cells[0]?.from ?? 0) >= 1;
      if (heading) {
        // A tick box ("√适用 □不适用") stands before each new table.
        if (inData) titles = [];
        if (inData || row.cells.some((c) => /□(?:不)?适用/.test(c.text))) { headings = []; inData = false; section = ""; }
        headings = [...headings.slice(1 - MAX_HEADING_ROWS), row.cells];
      } else if (row.cells[0]) section = row.cells[0].text;
      before = heading ? "" : row.cells[0]?.text ?? "";
      if (inData) titles = [];
      titles.push(...row.cells.map((c) => c.text).filter((t) => t.length <= 30));
      inData = false;
      continue;
    }
    inData = true;
    const above = before;
    before = "";
    const whole = headings.flat().map((c) => c.text);
    // A table of the parent company alone repeats the group's names with other figures.
    if (whole.some((t) => /^(?:本公司|本行|母公司)$/.test(t)) && !whole.includes("本集团")) continue;
    const forTable = tableUnit(table, headings), columns = columnsOf(headings);
    if (columns) { columnFacts(out, row, columns, columns.heading, forTable, report, titles.join("|")); continue; }
    if (SEGMENT.test(section)) continue;
    const names = row.labels.filter((t) => !UNIT_CELL(t));
    let text = names.at(-1) ?? "";
    // A label broken around its figures: "可用货运吨公里(百" above them and "万)" below.
    if (!text && /\([^)]*$/.test(above)) text = above + (rows[at + 1]?.figures.length ? "" : rows[at + 1]?.cells[0]?.text ?? "");
    else if (/[的和及与、(/]$/.test(above)) continue;
    const label = labelOf(text);
    if (!label) continue;
    const unitText = label.unit ?? row.cells.find((c) => c.text !== text && UNIT_CELL(c.text))?.text ?? null;
    const found = measureOf(rows, at, label.term, unitText);
    const own = business === "insurance group" ? "insurer" : business;
    if (!found || (found.measure.only && found.measure.only !== own) || (found.measure.notGroup && business !== "insurer")) continue;
    const overhead = row.figures.map((cell) => headings.flatMap((h) => h.filter((c) => c.from <= cell.from && cell.from < c.to).map((c) => c.text)).join(""));
    // When a figure has no heading above it, the columns have slipped: one row of headings as long as the figures is read in order.
    const inOrder = overhead.every(Boolean) ? null : inOrderHeadings(headings, row.figures.length);
    for (const [i, cell] of row.figures.entries()) {
      const heading = inOrder?.[i] ?? overhead[i];
      const period = periodOfColumn(heading, report, found.measure.kind);
      const value = period ? valued(found.measure, cell.text, unitText, forTable) : null;
      if (period && value !== null) fact(out, found.label, found.measure, value, period);
    }
  }
}

/** Ratios of banks and insurers are restated on other bases further on; the report's opening summary comes first. */
const SUMMARISED = /ratio|margin|spread|value/i;

export function cninfoFacts(document: ReadDocument, business: Business, report: Report): KpiFact[] {
  const out: Fact[] = [];
  for (const table of document.tables.slice(0, MAX_TABLES)) tableFacts(out, table, business, report);
  const same = new Map<string, Fact[]>();
  for (const f of out) {
    const id = `${f.label}|${f.months}|${f.end}`;
    same.set(id, [...(same.get(id) ?? []), f]);
  }
  const kept: KpiFact[] = [];
  for (const [, all] of same) {
    const [first] = all, agreed = all.every((f) => Math.abs(f.value - first.value) <= Math.abs(first.value) * 0.005);
    // Two different figures under one name: which one is the company's can't be told, except in a bank's or insurer's summary.
    if (!agreed && !(business && SUMMARISED.test(first.label))) continue;
    kept.push({ label: first.label, group: first.group, unit: first.unit, value: first.value, months: first.months, end: first.end });
  }
  return kept;
}
