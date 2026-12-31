// Operating figures a company gives only in the sentences of its earnings release. A sentence is used when it names a
// known measure of the whole company, the quarter being reported and one value; anything looser is left out.
import { dropComments, dropElements, scanTags } from "@/lib/html-scan";
import { clean } from "./press-release";
import { fiscalQuarterOf, reportedQuarter, type KpiContext, type KpiFact, type KpiUnit, type ReadDocument } from "./kpi-tables";

/** `state` measures are taken at a date, `flow` measures over the quarter, `growth` measures say how much sales rose or fell. */
type Measure = { label: string; group: string; unit: KpiUnit; kind: "state" | "flow" | "growth"; name: string; covers: RegExp };
/** Retention is always measured over the past year, so saying so doesn't make it another period's figure. */
const PAST_YEAR = /retention/;
const PLACE = "(?:store|restaurant|shop|club|center|clinic|cafe|bakery|location|dealership|property|community|facility|salon|casino|park)";
const MEASURES: Measure[] = [
  { label: "Backlog", group: "Production and capacity", unit: "money", kind: "state", name: "(?:order |contract(?:ed)? |project |sales |product |revenue )*backlog(?: and awarded orders)?", covers: /backlog/i },
  { label: "Remaining performance obligations", group: "Sales growth and pricing", unit: "money", kind: "state", name: "remaining performance obligations?|rpo", covers: /remaining performance|\brpo\b/i },
  { label: "Annual recurring revenue", group: "Sales growth and pricing", unit: "money", kind: "state", name: "annual(?:ized)? recurring revenue|arr", covers: /recurring revenue|\barr\b/i },
  { label: "Assets under management", group: "Banking and credit", unit: "money", kind: "state", name: "assets under management|aum", covers: /assets under|\baum\b/i },
  { label: "Bookings", group: "Production and capacity", unit: "money", kind: "flow", name: "(?:net |new |order |customer |contract )*bookings", covers: /bookings|orders/i },
  { label: "Gross bookings", group: "Sales growth and pricing", unit: "money", kind: "flow", name: "gross bookings", covers: /bookings/i },
  { label: "Orders", group: "Production and capacity", unit: "money", kind: "flow", name: "(?:net |new |customer |incoming |gross )*orders(?: received| booked)?|order intake|new awards", covers: /orders|bookings|awards/i },
  { label: "Gross merchandise volume", group: "Sales growth and pricing", unit: "money", kind: "flow", name: "gross merchandise (?:volume|value|sales)|gmv", covers: /merchandise|\bgm[vs]\b/i },
  { label: "Payment volume", group: "Volumes and activity", unit: "money", kind: "flow", name: "(?:total |gross )?payments? volume|tpv", covers: /payments? volume|\bt?pv\b/i },
  { label: "Loan originations", group: "Banking and credit", unit: "money", kind: "flow", name: "(?:loan |total |funded )*originations(?: volume)?|(?:funded )?loan volume", covers: /originat|loan volume/i },
  { label: "Average order value", group: "Sales growth and pricing", unit: "perUnit", kind: "flow", name: "average order value|aov", covers: /average order|\baov\b/i },
  { label: "Book-to-bill ratio", group: "Production and capacity", unit: "number", kind: "flow", name: "book[- ]to[- ]bill(?: ratio)?", covers: /book.to.bill/i },
  { label: "Net revenue retention", group: "Sales growth and pricing", unit: "percent", kind: "state", name: "(?:dollar[- ]based )?net (?:revenue |dollar |expansion )*retention(?: rate)?|nrr|dollar[- ]based (?:net expansion|retention) rate", covers: /net .*retention|\bnrr\b|expansion rate/i },
  { label: "Gross revenue retention", group: "Sales growth and pricing", unit: "percent", kind: "state", name: "gross (?:revenue |dollar )*retention(?: rate)?|grr", covers: /gross .*retention|\bgrr\b/i },
  { label: "Occupancy", group: "Property", unit: "percent", kind: "state", name: "(?:portfolio |average )?occupancy(?: rate| level)?", covers: /occupan|leased/i },
  { label: "Combined ratio", group: "Banking and credit", unit: "percent", kind: "flow", name: "(?:gaap )?combined ratio", covers: /combined ratio/i },
  { label: "Net interest margin", group: "Banking and credit", unit: "percent", kind: "flow", name: "net interest margin", covers: /net interest margin/i },
  { label: "Comparable sales growth", group: "Sales growth and pricing", unit: "percent", kind: "growth", name: `(?:comparable|same|comp)[- ]*${PLACE}? (?:sales|revenues?)|comparable sales`, covers: /comparable|same[- ]|\bcomps?\b/i },
  { label: "Organic revenue growth", group: "Sales growth and pricing", unit: "percent", kind: "growth", name: "organic (?:net )?(?:revenues?|sales)", covers: /organic/i },
];
const COUNTS: [string, string, string][] = [
  // label, group, the noun
  ["Stores", "Stores and locations", "(?:retail |company-owned |total )*stores"], ["Restaurants", "Stores and locations", "(?:total |system-?wide )*restaurants"],
  ["Clinics", "Stores and locations", "(?:total )?clinics"], ["Employees", "Volumes and activity", "(?:full-time |total )*employees"],
  ["Customers", "Customers and users", "(?:total |active |paying )*customers"], ["Members", "Customers and users", "(?:total |active |paying )*members"],
  ["Subscribers", "Customers and users", "(?:total |active |paying |paid )*subscribers"], ["Dealerships", "Stores and locations", "dealerships"],
];

const PERIOD_WORDS = "(?:the |our |this |its )?(?:(?:first|second|third|fourth|current|most recent|fiscal|same|entire|q[1-4]|[1-4]q|quarter(?:ly)?|three months?|ended?|ending|end|of|the|year|20\\d\\d|as|at|period|january|february|march|april|may|june|july|august|september|october|november|december|\\d{1,2}(?!\\d|[.,]\\d))[ ,]*)+";
const ABOUT = "(?:an? |another |approximately |about |the |new |company |all-time |quarterly |near-record |record |high |of |level |strong |healthy |solid )*";
const NUMBER = "(?<sign>[-−(])?(?<cur>(?:US)?\\$)? ?(?<num>\\d[\\d,]*(?:\\.\\d+)?)\\)?(?: ?(?<scale>thousand|million|billion|trillion|MM|M|B|K)\\b)?(?<pct> ?%| percent\\b)?(?<times> ?x\\b| times\\b| to 1\\b|:1)?";
const RISE = "(?:increased|grew|rose|improved|expanded|climbed|advanced|was up|were up|up)", FALL = "(?:decreased|declined|fell|dropped|was down|were down|down)";
const LINK = `(?:,? \\([^)]{0,90}\\))?(?:,? (?:as of|as at|at|for|in|during) ${PERIOD_WORDS})?,?(?: (?:was|were|is|of|totaled|totalled|reached|stood at|came in at|finished at|ended at|remained at|(?:${RISE}|${FALL})(?:[^.;]{0,70}?)? to)|:| ?[–—-])`;
const FUTURE = /\b(expect|guid|outlook|anticipat|forecast|project(s|ed|ing)\b|will\b|target|goal|could|may be|should|would|estimat|plans? to|assum|potential|long-term|opportunit|if |until|by the end of|on track)/i;
const OTHER_TIME = /\b(nine|six|twelve|9|6|12)[- ]months?\b|year[- ]to[- ]date|\bytd\b|(full|fiscal|entire|calendar)[- ]year(?! ?(20)?\d\d (first|second|third|fourth) quarter)|\bannual\b(?!(ized)? recurring)|first half|second half|trailing|\bltm\b|\bttm\b|subsequent|after (the )?(quarter|period)|to date|inception|cumulative|historically|since |over the (last|past)|prior[- ]quarter|sequential quarter/i;
const QUARTER_SAID = /\b(first|second|third|fourth|1st|2nd|3rd|4th)[- ](fiscal )?quarter|\bq[1-4]\b|\b[1-4]q\b|\bquarter\b|three[- ]months/i;
const ORDINALS = ["first", "second", "third", "fourth"];
/** Headings under which a sentence speaks for the whole company. */
const GENERAL = /highlight|results|quarter|overview|summary|business|operat|financial|backlog|metric|liquidity|update|balance|bookings|orders|key |portfolio|growth|performance|announces|reports/i;
const PART = /\b(segment|division|region|subsidiar|pro forma|joint venture|excluding|acquired|acquisition of|cohort)\b/i;
const SCALE: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, mm: 1e6, m: 1e6, billion: 1e9, b: 1e9, trillion: 1e12 };

type Line = { text: string; heading: string };
const MAX_HTML = 6_000_000, BLOCK = /^(p|div|li|ul|ol|tr|table|h[1-6]|br)$/;
/** The text of a document, a paragraph or list item at a time. Tables of figures are left to the table reader. */
export function paragraphs(html: string): string[] {
  const source = dropElements(dropComments(html.slice(0, MAX_HTML)), ["script", "style", "title", "ix:header"]);
  // Bullets are often laid out as tables of one line, so a table is kept when its rows hold sentences.
  type Part = { text: string[]; rows: number; length: number };
  const open: Part[] = [{ text: [], rows: 0, length: 0 }];
  let last = 0, line = "";
  const end = () => { const text = clean(line); line = ""; if (text) { open.at(-1)!.text.push(text); open.at(-1)!.length += text.length; } };
  const close = () => { const table = open.pop()!, into = open.at(-1)!; if (table.rows <= 14 && table.length / Math.max(1, table.rows) > 60) { for (const text of table.text) into.text.push(text); into.length += table.length; } };
  for (const tag of scanTags(source)) {
    line += source.slice(last, tag.start); last = tag.end;
    if (!BLOCK.test(tag.name)) { line += " "; continue; }
    end();
    if (tag.name === "tr" && !tag.closing) open.at(-1)!.rows++;
    if (tag.name === "table") { if (!tag.closing) open.push({ text: [], rows: 0, length: 0 }); else if (open.length > 1) close(); }
  }
  line += source.slice(last); end();
  while (open.length > 1) close();
  return open[0].text;
}

/** Each paragraph with the heading it stands under. */
function lines(document: string | ReadDocument, report: boolean): Line[] {
  const out: Line[] = [];
  let heading = "";
  for (const text of typeof document === "string" ? paragraphs(document) : document.text) {
    const line = text.replace(/^[•·▪■●◦\-–—*o]\s+/, "").replace(/ ([,.;:%)])/g, "$1").replace(/([$(]) /g, "$1");
    if (line.length < 4) continue;
    // A release ends with its legal notices; a report's discussion can open with them.
    if (!report && line.length < 120 && out.length > 8 && /forward[- ]looking statements|safe harbor|^about [A-Z]/i.test(line)) break;
    if (line.length < 130 && !/[.;]$/.test(line) && !/[$%]|\d{3}/.test(line.replace(/20\d\d/g, ""))) heading = line;
    out.push({ text: line, heading });
  }
  return out;
}

/** Whether the words speak about the quarter being reported, and not another period. */
function rightPeriod(sentence: string, heading: string, quarter: number, state: boolean): boolean {
  const said = QUARTER_SAID.test(sentence) ? sentence : QUARTER_SAID.test(heading) && !OTHER_TIME.test(heading) ? heading : "";
  const named = new RegExp(`\\b(${ORDINALS.join("|")})\\b[- ](?:fiscal )?quarter|\\bq([1-4])\\b|\\b([1-4])q\\b`, "i").exec(said);
  if (named && (named[1] ? ORDINALS.indexOf(named[1].toLowerCase()) + 1 : Number(named[2] ?? named[3])) !== quarter) return false;
  return !!said || (state && /\b(as of|at) (january|february|march|april|may|june|july|august|september|october|november|december) \d/i.test(sentence));
}
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** A date in the words before a value has to be the end of the quarter. */
function otherDate(words: string, end: string): boolean {
  const found = [...words.matchAll(new RegExp(`\\b(${MONTHS.join("|")}) (\\d{1,2})(?:, (20\\d\\d))?`, "gi"))].at(-1);
  if (!found) return false;
  const at = Date.UTC(Number(found[3] ?? end.slice(0, 4)), MONTHS.indexOf(found[1].toLowerCase()), Number(found[2]));
  return Math.abs(at - Date.parse(end)) > 12 * 86_400_000;
}

/** What may stand right before a measure's name for it to be the company's total. */
const WHOLE = /(^|[.,;:–—"“(]|\b(and|with|the|our|a|total|(near-)?record|company|company's|consolidated|quarterly|quarter-end|quarter|ending|period-end|firmwide|firm-wide|strong|while|as|global|worldwide|current|all-time|its|of|to|had|by|system-?wide|companywide|company-wide|reported|achieved|overall|20\d\d|q[1-4]))$/i;
const AFTER_PART = /^[^.;]{0,12}\b(in|for|at|from|of|within|across) (?:the |our |its )?(?!(?:first|second|third|fourth|fiscal|quarter|same|prior|three|q[1-4]|january|february|march|april|may|june|july|august|september|october|november|december|approximately|\$|\d))[A-Za-z]/i;

/** The value named first: "$742 million in backlog", "a 3.2% increase in comparable sales", "97.5% occupied". */
function reversed(m: Measure): string | null {
  if (m.kind === "growth") return `${NUMBER} (?:(?<up>increase|growth|rise|gain|improvement)|(?<down>decrease|decline|drop)) in (?:total |consolidated |company-wide |system-?wide )*(?:${m.name})(?! guidance)`;
  if (m.unit === "money") return `${NUMBER} (?:in|of) ${ABOUT}(?:total |quarterly |quarter-end |ending )*(?:${m.name})`;
  return m.label === "Occupancy" ? `\\b(?:portfolio|properties|company|we|it) (?:was|were|is|are) ${ABOUT}${NUMBER} (?:occupied|leased)` : null;
}
const NOT_THE_VALUE = /\b(from|versus|vs\.?|than|by|additional|and|compared (to|with)|includ\w+|of which|between|to)$/i;

function amount(m: RegExpExecArray, unit: KpiUnit): number | null {
  const g = m.groups!, n = Number(g.num.replace(/,/g, "")), scale = g.scale ? SCALE[g.scale.toLowerCase()] : 1, minus = g.sign ? -1 : 1;
  if (!Number.isFinite(n)) return null;
  if (unit === "percent") return g.pct && !g.cur && !g.scale && n <= 400 ? Number(((n * minus) / 100).toPrecision(12)) : null;
  if (g.pct) return null;
  if (unit === "money") return g.cur && !g.sign && (g.scale || n >= 1e6) && n * scale >= 1e5 ? Number((n * scale).toPrecision(12)) : null;
  if (unit === "perUnit") return g.cur && !g.scale ? n : null;
  if (unit === "number") return !g.cur && !g.scale && n > 0 && n < 20 && (g.times || /\./.test(g.num)) ? n : null;
  return !g.cur && !g.sign && !g.times && Number.isInteger(n * scale) && n * scale >= 10 && !/^(19|20)\d\d$/.test(g.num) ? n * scale : null;
}

/** Figures that only the sentences of a release give. `tables` holds what its tables gave, which always wins. */
export function kpiSentences(documents: (string | ReadDocument)[], context: KpiContext, tables: KpiFact[]): KpiFact[] {
  const end = reportedQuarter(context), quarter = fiscalQuarterOf(context, end), found = new Map<string, { fact: KpiFact; digits: number }[]>();
  if (!quarter) return [];
  const add = (label: string, group: string, unit: KpiUnit, months: 0 | 3, value: number, digits: number) => found.set(label, [...(found.get(label) ?? []), { fact: { label, group, unit, value, months, end, said: true }, digits }]);
  const inTables = (covers: RegExp, unit: KpiUnit) => tables.some((t) => covers.test(t.label) && (t.unit === unit || unit === "percent" || (unit === "count" && t.unit === "number")));
  const measures = MEASURES.filter((m) => !inTables(m.covers, m.unit)), counts = COUNTS.filter(([label]) => !inTables(new RegExp(label.replace(/s$/, ""), "i"), "count"));

  for (const { text, heading } of documents.flatMap((d) => lines(d, !!context.report))) {
    if (text.length > 3000 || (heading && (!GENERAL.test(heading) || PART.test(heading)))) continue;
    for (const sentence of text.split(/(?<=[.;!?])\s+(?=["“A-Z•])/)) {
      if (!/\d/.test(sentence) || sentence.length > 700 || FUTURE.test(sentence) || PART.test(sentence)) continue;
      for (const m of measures) {
        const growth = m.kind === "growth";
        const pattern = growth ? `(?:${m.name})(?: growth)?(?:,? (?:for|in|during) ${PERIOD_WORDS})?,? (?:(?<up>${RISE}|(?:were|was|of|growth of))|(?<down>${FALL}|(?:were|was) negative)|(?:increase|growth) of) (?:by )?${ABOUT}${NUMBER}` : `(?:${m.name})${LINK} ?${ABOUT}${NUMBER}`;
        const first = new RegExp(`(?<![\\w-])${pattern}`, "i").exec(sentence), other = first ? null : reversed(m), hit = first ?? (other ? new RegExp(`(?<![\\w.,$-])${other}(?![\\w-])`, "i").exec(sentence) : null);
        if (!hit) continue;
        const before = sentence.slice(0, hit.index).trimEnd(), after = sentence.slice(hit.index + hit[0].length), state = m.kind === "state", through = sentence.slice(0, hit.index + hit[0].length);
        if ((first ? !WHOLE.test(before) && !(m.label !== "Backlog" && /\bin$/i.test(before)) : NOT_THE_VALUE.test(before)) || AFTER_PART.test(after) || (OTHER_TIME.test(through) && !PAST_YEAR.test(m.label.toLowerCase())) || /^\s*(to|and|[-–—]) ?\$?\d/.test(after) || /^ (with|from) \$?\d/.test(after) && m.unit !== "money" || /\bU\.S\.$/.test(before) || otherDate(through, end) || otherDate(after.split(/compared|consistent with|versus|\bvs\b|\b(from|up|down|against|than|of which|includ\w+|an? (increase|decrease))\b|[;(]/i)[0].slice(0, 120), end) || (!first && otherDate(after.split(/compared|versus|from/i)[0], end)) || !rightPeriod(through + (state ? "" : after.slice(0, 60)), heading, quarter, state)) continue;
        // "Take 5 had a strong quarter, with same-store sales up 4.9%" is about whoever the sentence names first.
        if (growth && /\bwith$/i.test(before) && !/\b(sales|revenues?|company|we|our)\b/i.test(before)) continue;
        // "Comparable sales were 4.2%" says nothing about a fall unless a sign or word does.
        const value = amount(hit, m.unit);
        if (value === null) continue;
        add(m.label, m.group, m.unit, state ? 0 : 3, growth && (hit.groups!.down || /\b(decrease|decline|drop|reduction|fall) in( \w+)?$/i.test(before)) ? -Math.abs(value) : value, hit.groups!.num.replace(/\D/g, "").length);
      }
      for (const [label, group, noun] of counts) {
        const hit = new RegExp(`\\b(?:ended|closed|finished|concluded) (?:the |our )?(?:${PERIOD_WORDS})?(?:with|at) ${ABOUT}(?:total of )?${NUMBER} (?:${noun})\\b`, "i").exec(sentence);
        const after = hit ? sentence.slice(hit.index + hit[0].length) : "";
        if (!hit || /^ (with|that|who|spending|contributing|generating|on|using)\b/i.test(after) || AFTER_PART.test(after) && !/^[^.;]{0,12}\bin \d+ states/i.test(after) || !rightPeriod(hit[0], heading, quarter, true) || OTHER_TIME.test(hit[0])) continue;
        const value = amount(hit, "count");
        if (value !== null) add(label, group, "count", 0, value, hit.groups!.num.replace(/\D/g, "").length);
      }
    }
  }
  // Two different values under one name can't both be the company's total. A rounded one gives way to the fuller one.
  return [...found.values()].flatMap((all) => {
    const best = all.reduce((a, b) => (b.digits > a.digits ? b : a));
    return all.every((f) => Math.abs(f.fact.value - best.fact.value) <= Math.max(0.005 * Math.abs(best.fact.value), best.fact.unit === "percent" ? 0.0005 : 0)) ? [best.fact] : [];
  });
}
