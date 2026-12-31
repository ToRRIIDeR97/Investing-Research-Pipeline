// What a foreign filing may give, and in what units. Nothing outside this list is read: a row that merely looks like a
// figure is more often a line of the accounts, a part of the company or the whole market.
import type { KpiUnit } from "@/lib/research/history/kpi-tables";

export type Kind = "people" | "places" | "vehicles" | "volume" | "energy" | "reserves" | "nights" | "traffic" | "outage" | "ratio" | "rate" | "money" | "arpu";
export type Measure = { kind: Kind; group: string; /** Happens over a period, so a bare date isn't enough. */ flow: boolean };

const CUSTOMERS = "Customers and users", PLACES = "Stores and locations", VOLUMES = "Volumes and activity", PRODUCTION = "Production and capacity", BANKING = "Banking and credit", PRICING = "Sales growth and pricing";
const list: [RegExp, Measure][] = [
  // A margin or an efficiency ratio is earned over a period.
  [/\b(net interest margin|nim)\b|\bcost[- ]?(to[- ])?income ratio|\bcost efficiency ratio/i, { kind: "ratio", group: BANKING, flow: true }],
  // Ratios come first: "loan-to-deposit" and "cost-to-income" hold words that rule other measures out.
  [/\b(cet ?1|common equity tier ?(1|i|one)|tier ?(1|i|one)|total capital|capital adequacy)\b.*\bratio\b|\b(cet ?1|capital adequacy) \(|\b(npls?|npas?|non[- ]performing)\b.*\b(ratio|to (total|gross|net))|\b(ratio|percentage) of (gross |net )?(npls?|npas?|non[- ]performing)|\b(gross|net) (npls?|npas?|non[- ]performing[a-z ]*) as a percentage|\b(gross|net) (npl|npa) ratio|\b(provision|npl|npa) coverage|\bloan[- ]to[- ]deposits? ratio|\bliquidity coverage ratio\b|\bleverage ratio\b/i, { kind: "ratio", group: BANKING, flow: false }],
  [/\b(churn( rate)?|attrition|occupancy|load factor)\b/i, { kind: "rate", group: VOLUMES, flow: true }],
  [/\b(arpu|average (monthly )?revenue per (user|subscriber|unit))\b/i, { kind: "arpu", group: PRICING, flow: true }],
  [/\b(tpv|total payment volume)\b/i, { kind: "money", group: PRICING, flow: true }],
  [/\b(aum|assets under (management|custody|administration)|order backlog|backlog of orders)\b/i, { kind: "money", group: VOLUMES, flow: false }],
  [/\b(dec|fec|saidi|saifi)\b/i, { kind: "outage", group: VOLUMES, flow: true }],
  [/\broom[- ]nights\b/i, { kind: "nights", group: VOLUMES, flow: true }],
  [/\b(rpk|ask|rtk|atk)s?\b|\b(revenue passenger|available seat)[- ]kilomet/i, { kind: "traffic", group: VOLUMES, flow: true }],
  [/\bpassengers\b/i, { kind: "people", group: VOLUMES, flow: true }],
  [/\b(vehicles?|units?) (sales|sold|production|produced|deliveries|delivered)\b|\b(sales|production|deliveries) of (new )?vehicles\b|\bvehicle (sales|production|deliveries)\b|\bunit sales\b/i, { kind: "vehicles", group: PRODUCTION, flow: true }],
  [/\b(energy|electricity|power) (sold|sales|generated|generation|billed|distributed|consumption)\b|\b(sold|billed|distributed) energy\b|\bpower generation\b/i, { kind: "energy", group: PRODUCTION, flow: true }],
  [/\bcrude steel\b|\bproduction\b|\bsales volumes?\b|\bvolume sold\b|\bshipments\b|\bhectoli|\b(refinery )?throughputs?\b|^volumes?\b/i, { kind: "volume", group: PRODUCTION, flow: true }],
  [/\breserves\b/i, { kind: "reserves", group: PRODUCTION, flow: false }],
  [/\b(stores|outlets|branches|showrooms)\b/i, { kind: "places", group: PLACES, flow: false }],
  [/\b(subscribers|subscriber base|lines in service|accesses|customers|clients|users|maus?|daus?|advisors|employees|headcount)\b/i, { kind: "people", group: CUSTOMERS, flow: false }],
];

/** Words that turn a name into an amount, a change or an average, or into somebody else's figure. */
const NOT_A_MEASURE = /\b(revenues?|incomes?|profits?|loss(es)?|costs?|expenses?|ebitd?a?|adjusted|receivables?|payables?|advances?|loans?|deposits|provisions?|liabilit\w*|assets|investments?|shares?|stocks?|options?|dividends?|amounts?|values?|prices?|fees?|tax\w*|interest|balances?|impairment|depreciation|growth|change|increase|decrease|per|ratio|average|percentage|rate|capacity|target|guidance|forecast|plan|benefits?|remuneration|compensation)\b/i;
const NOT_OWN = /\b(industry|market|sector|nationwide|population|penetration|national|brazilian|mexican|indian|japanese|korean|chinese|argentine|chilean|canadian|taiwanese|israeli|dutch|british|global demand|apparent consumption|competitors?)\b/i;

/** Customers "in" a whole country are everybody's, not the company's. */
const WHOLE_COUNTRY = /\bin (brazil|korea|japan|india|mexico|taiwan|china|chile|argentina|canada|israel|the netherlands|the united kingdom)\b/i;

/** The measure a name says it is, or null. */
export function measureOf(name: string): Measure | null {
  if (name.length > 120 || NOT_OWN.test(name)) return null;
  const found = list.find(([test]) => test.test(name))?.[1];
  if (!found || (found.kind === "people" && WHOLE_COUNTRY.test(name))) return null;
  if (found.kind === "ratio" || found.kind === "rate") return /\b(exposure|tlac|loss[- ]absorbing|change|growth|target|guidance|forecast|minimum|required|requirement|buffer)\b/i.test(name) ? null : found;
  const rest = found.kind === "money" ? name.replace(/assets under \w+|payment volume/i, "") : found.kind === "arpu" ? name.replace(/average (monthly )?revenue per \w+/i, "") : name;
  return NOT_A_MEASURE.test(rest) ? null : found;
}

export type Unit = { family: "count" | "vehicle" | "weight" | "litres" | "oil" | "gas" | "energy" | "volume" | "traffic" | "time" | "ounce"; scale: number; name: string };
const SCALES: [RegExp, number][] = [[/\b(trillions?|tn)\b/i, 1e12], [/\b(billions?|bn|bln)\b/i, 1e9], [/\bcrores?\b/i, 1e7], [/\b(millions?|mn|mln|mm)\b/i, 1e6], [/\blakhs?\b/i, 1e5], [/\bthousands?\b|['’]000\b|\b000s?\b|\(k\)/i, 1e3]];
export const scaleOf = (text: string) => SCALES.find(([test]) => test.test(text))?.[1] ?? 1;
const UNITS: [RegExp, Unit["family"], string, number?][] = [
  [/\b(mboe\/d|kboe\/d|mboed|kbpd|kb\/d|mbbl\/d)\b/i, "oil", "boe/d", 1e3], [/\b(boe\/d|boed|bpd|b\/d)\b/i, "oil", "boe/d"], [/\b(mmboe)\b/i, "oil", "boe", 1e6], [/\b(boe|barrels|bbls?)\b/i, "oil", "boe"],
  [/\b(mmscf\/d|bcf|mmcf\/d|scf\/d|bcm|mmcm\/d)\b/i, "gas", ""], [/\b(rpk|ask|rtk|atk)s?\b|seat[- ]kilomet|passenger[- ]kilomet/i, "traffic", "km"],
  [/\bktons?\b|\bkt\b|\bk tonn?es?\b|\bk ?t\b/, "weight", "t", 1e3], [/\bMt\b|\bMTPA\b/, "weight", "t", 1e6], [/\b(metric )?(tons?|tonnes?)\b|\bdmt\b/i, "weight", "t"], [/\b(ounces|oz)\b/i, "ounce", "oz"],
  [/\b(khl|mhl)\b/i, "litres", "hl", 1e3], [/\b(hl|hectolit\w+)\b/i, "litres", "hl"], [/\bTWh\b/i, "energy", "MWh", 1e6], [/\bGWh\b/i, "energy", "MWh", 1e3], [/\bMWh\b/i, "energy", "MWh"],
  [/m³|\bcubic met(er|re)s?\b|\bm3\b/i, "volume", "m³"], [/\b(vehicles)\b/i, "vehicle", "vehicles"], [/\b(units)\b/i, "vehicle", "units"], [/\b(hours|minutes|times)\b/i, "time", ""],
];
/** The physical unit a heading or a label states, with its scale. */
export function unitOf(text: string): Unit | null {
  const hit = UNITS.find(([test]) => test.test(text));
  return hit ? { family: hit[1], name: hit[2], scale: (hit[3] ?? 1) * scaleOf(text) } : null;
}
export const UNITS_OF: Partial<Record<Kind, Unit["family"][]>> = { volume: ["weight", "litres", "oil", "gas", "energy", "volume", "ounce", "vehicle"], energy: ["energy"], reserves: ["oil", "weight", "ounce", "gas"], vehicles: ["vehicle"], traffic: ["traffic"], outage: ["time"] };
export const kpiUnit: Record<Kind, KpiUnit> = { people: "count", places: "count", vehicles: "count", volume: "count", energy: "count", reserves: "count", nights: "count", traffic: "count", outage: "number", ratio: "percent", rate: "percent", money: "count", arpu: "number" };

const CURRENCIES: [string, RegExp][] = [
  ["R$", /R\$|\bBRL\b|\breais\b/i], ["NT$", /NT\$|\bNTD\b|New Taiwan dollars?/i], ["US$", /US\$|U\.S\.\$|\bUSD\b|U\.?S\.? dollars?/i], ["MXN", /MX\$|Ps\.|\bMXN\b|Mexican pesos?/i], ["ARS", /\bARS\b|AR\$|Argentine pesos?/i], ["CLP", /\bCh\$|\bCLP\b|Chilean pesos?/i],
  ["C$", /C\$|\bCAD\b|Canadian dollars?/], ["INR", /₹|\bRs\.?(?=\s?[\d(]|\s+(in|crore|million|bn|mn))|\bINR\b|\brupees?\b|\bcrores?\b/i], ["JPY", /¥|\bJPY\b|\byen\b/i], ["KRW", /₩|\bKRW\b|\(\s?(Korean )?won\s?\)|\b(billions?|millions?|trillions?) of (Korean )?won\b|\b(Korean )?won\b(?= in)|\bin (Korean )?won\b/i],
  ["GBP", /£|\bGBP\b/], ["EUR", /€|\bEUR\b|\beuros?\b/i], ["NIS", /\bNIS\b|₪/],
];
/** The one currency a heading names, "?" when it shows money without saying whose, or null when it shows none. */
export function currencyOf(text: string): string | null {
  const found = CURRENCIES.filter(([, test]) => test.test(text)).map(([name]) => name);
  if (found.length === 1) return found[0];
  return found.length || /\$|&yen;|&pound;|&euro;/.test(text) ? "?" : null;
}
