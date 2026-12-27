import { fetchCapped } from "@/lib/net";

export type Frequency = "daily" | "weekly" | "monthly" | "quarterly";
export interface EconomicSeries { id: string; name: string; unit: string; frequency: Frequency }

const series = (frequency: Frequency, unit: string, entries: Record<string, string>): EconomicSeries[] =>
  Object.entries(entries).map(([id, name]) => ({ id, name, unit, frequency }));

export const ECONOMIC_SERIES: readonly EconomicSeries[] = [
  ...series("daily", "percent", { DFEDTARU: "Federal funds target rate, upper limit", SOFR: "Secured overnight financing rate", DGS2: "2-year Treasury yield", DGS10: "10-year Treasury yield",
    T10Y2Y: "10-year minus 2-year Treasury yield" }),
  ...series("daily", "index", { DTWEXBGS: "US dollar against major trading partners" }),
  ...series("daily", "USD", { DCOILWTICO: "Crude oil, WTI, per barrel", DHHNGSP: "Natural gas, Henry Hub, per million BTU" }),
  ...series("weekly", "percent", { MORTGAGE30US: "30-year fixed mortgage rate" }),
  ...series("weekly", "count", { ICSA: "New unemployment claims" }),
  ...series("monthly", "percent", { FEDFUNDS: "Federal funds effective rate", UNRATE: "Unemployment rate", PSAVERT: "Personal saving rate", TCU: "Factory and utility capacity in use" }),
  ...series("monthly", "index", { CPIAUCSL: "Consumer prices", UMCSENT: "Consumer sentiment, University of Michigan", INDPRO: "Industrial production", CSUSHPINSA: "US house prices, Case-Shiller",
    IPG2211S: "Electric power output" }),
  ...series("monthly", "thousands", { PAYEMS: "Payroll employment", HOUST: "Housing starts", PERMIT: "Building permits" }),
  ...series("monthly", "USD millions", { RSAFS: "Retail and food sales", REVOLSL: "Credit card and other revolving consumer debt", TOTALSL: "Total consumer debt", NEWORDER: "Business equipment orders",
    TTLCONS: "Construction spending", TLMFGCONS: "Factory construction spending" }),
  ...series("monthly", "USD billions", { DSPIC96: "Household income after tax and inflation", BUSLOANS: "Business loans at banks", CONSUMER: "Consumer loans at banks" }),
  ...series("monthly", "USD", { PCOPPUSDM: "Copper, per tonne" }),
  ...series("quarterly", "percent", { DRCCLACBS: "Credit card loans past due at banks", DRCLACBS: "Consumer loans past due at banks", CORCCACBS: "Credit card loans written off at banks",
    DRSFRMACBS: "Mortgages past due at banks", DRCRELEXFACBS: "Commercial property loans past due at banks", DRTSCILM: "Net share of banks tightening business loans",
    STDSOTHCONS: "Net share of banks tightening other consumer loans" }),
  ...series("quarterly", "USD millions", { ECOMSA: "Online retail sales" }),
  ...series("quarterly", "USD billions", { GDPC1: "US economic output after inflation", A679RC1Q027SBEA: "Business spending on information processing equipment and software" }),
];
export const ECONOMIC_SERIES_BY_ID: ReadonlyMap<string, EconomicSeries> = new Map(ECONOMIC_SERIES.map((item) => [item.id, item]));

export const PUBLICATION_LAG_DAYS: Record<Frequency, number> = { daily: 1, weekly: 7, monthly: 50, quarterly: 145 };

export interface DatedValue { public_on: string; value: number }
const DAY = 86_400_000;
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export function parseEconomicCsv(csv: string, frequency: Frequency): DatedValue[] {
  return csv.trim().split(/\r?\n/).slice(1).flatMap((line) => {
    const [date, raw] = line.split(",");
    const value = raw?.trim() ? Number(raw) : NaN;
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(value) ? [{ public_on: addDays(date, PUBLICATION_LAG_DAYS[frequency]), value }] : [];
  }).sort((a, b) => a.public_on.localeCompare(b.public_on));
}

export function syntheticEconomicSeries(id: string, start: string, end: string): DatedValue[] {
  const phase = [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 12;
  const out: DatedValue[] = [];
  for (let day = start, i = 0; day <= end; day = addDays(day, 30), i += 1) out.push({ public_on: day, value: Number((4 + 2 * Math.sin((i + phase) / 4)).toFixed(3)) });
  return out;
}

export async function loadEconomicSeries(id: string, window: { start: string; end: string }, options: { synthetic?: boolean; fetchImpl?: typeof fetchCapped } = {}): Promise<DatedValue[]> {
  const entry = ECONOMIC_SERIES_BY_ID.get(id);
  if (!entry) throw new Error(`Unknown economic series: ${id}`);
  if (options.synthetic) return syntheticEconomicSeries(id, window.start, window.end);
  const response = await (options.fetchImpl ?? fetchCapped)(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}`,
    { headers: { "User-Agent": "ResearchOS/0.1 research-pipeline@example.com" } }, { timeoutMs: 30_000, maxBytes: 4_000_000 });
  if (!response.ok) throw new Error(`FRED ${id} returned HTTP ${response.status}`);
  const csv = await response.text();
  if (!csv.includes("observation_date")) throw new Error(`FRED ${id} returned no data`);
  return parseEconomicCsv(csv, entry.frequency).filter((row) => row.public_on <= window.end);
}
