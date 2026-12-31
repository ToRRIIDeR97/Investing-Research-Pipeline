import { repairShareUnits } from "@/lib/research/history/share-units";
import { pipelineSql } from "@/db/pipeline-sql";
import { currentCompanyFacts, heldFilings, readOnce, sqlLedger, type FilingLedger } from "@/lib/research/history/filing-ledger";
import { fetchCapped } from "@/lib/net";
import { resolveSecCik } from "@/lib/research/sources/sec-cik";
import { findCrossListing } from "@/lib/fundamentals/readers/sec-cross-listing";
import { holdFacts } from "./held-facts";
import { buildFinancials, reportingCalendar, type MonthClose, type Split } from "./dataset";
import { readSegments, segmentFacts, type SegmentFacts, type XbrlDocument } from "./segments";
import { calendarOf, financialsFromSpine } from "./spine";
import { kpiReaderFor, readKpis, type KpiReader } from "./kpi-readers";
import { hasOwnKpis, isForeignFiler, kpisData, kpiSourceOf, periodicReports, readKpiFiling, resultsReleases, yearEndOf, type KpiFiling, type KpiReading } from "./kpis";
import { hasCheckedKpis } from "./kpi-foreign-checked";
import { CHECKED_LIMITS, companyLimits, failedLimit, marketLimits, UNCHECKED_LIMITS, US_LIMITS } from "./kpi-limits";
import type { FinancialsData, SegmentsData } from "./types";
import type { Fundamentals } from "@/lib/fundamentals/contracts";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
type Facts = Record<string, any>;
type CompanyFacts = { cik: string; facts: () => Promise<Facts> };

const SEC_AGENT = "ResearchOS/0.1 research-pipeline-test@example.com";
const HOUR = 3_600_000;
const FRESH_MS = 6 * HOUR;
const KEEP = 24;
const INLINE_SINCE = "2019-07-01";
const PARALLEL = 4;
const PREDECESSORS: Record<string, string> = { "0002115436": "0000034088", "0001652044": "0001288776", "0001744489": "0001001039" };

export class FinancialsUnavailable extends Error {
  constructor(readonly code: "not_filer" | "no_statements" | "upstream", message: string) { super(message); }
}

function remembered<T>(load: (key: string, name: string, fetchImpl: FetchLike) => Promise<T>) {
  const entries = new Map<string, { at: number; value: Promise<T> }>();
  return (key: string, name: string, fetchImpl: FetchLike): Promise<T> => {
    if (fetchImpl !== fetchCapped) return load(key, name, fetchImpl);
    const hit = entries.get(key);
    if (hit && Date.now() - hit.at < FRESH_MS) return hit.value;
    const value = load(key, name, fetchImpl);
    for (const [other, entry] of entries) if (Date.now() - entry.at >= FRESH_MS) entries.delete(other);
    entries.delete(key);
    entries.set(key, { at: Date.now(), value });
    value.catch(() => { if (entries.get(key)?.value === value) entries.delete(key); });
    while (entries.size > KEEP) entries.delete(entries.keys().next().value!);
    return value;
  };
}

/** Tests inject a fetch and get no ledger unless they put one here for it. */
export const testLedgers = new WeakMap<FetchLike, FilingLedger>();
const ledgerFor = (fetchImpl: FetchLike): FilingLedger | null => (fetchImpl !== fetchCapped ? testLedgers.get(fetchImpl) ?? null : process.env.DATABASE_URL ? sqlLedger(pipelineSql()) : null);

async function secFetch(fetchImpl: FetchLike, url: string): Promise<Response> {
  const response = await fetchImpl(url, { headers: { "User-Agent": SEC_AGENT } });
  if (!response.ok) throw new Error(`SEC request failed: ${response.status}`);
  return response;
}

async function companyFacts(ticker: string, fetchImpl: FetchLike): Promise<CompanyFacts> {
  let cik: string;
  try { cik = await resolveSecCik(ticker, fetchImpl); }
  catch (error) {
    if (error instanceof Error && /CIK not found/i.test(error.message)) throw new FinancialsUnavailable("not_filer", `${ticker} doesn't file with the SEC, so its statements can't be read here.`);
    throw new FinancialsUnavailable("upstream", "The SEC couldn't be reached. Try again shortly.");
  }
  return factsByCik(cik, ticker, fetchImpl);
}

/** Kept by CIK, so every symbol of one company shares it. */
const factsByCik = remembered(async (cik, ticker, fetchImpl): Promise<CompanyFacts> => {
  const earlier = PREDECESSORS[cik];
  const [facts, before] = await Promise.all([factsOf(cik, fetchImpl), earlier ? factsOf(earlier, fetchImpl) : null]);
  if (!facts && !before) throw new FinancialsUnavailable("no_statements", `${ticker} has no statements on file with the SEC.`);
  return { cik, facts: holdFacts(joinFacts(facts ?? {}, before ?? {}, earlier)) };
});

async function factsOf(cik: string, fetchImpl: FetchLike): Promise<Facts | null> {
  try { return repairShareUnits((await currentCompanyFacts({ cik, userAgent: SEC_AGENT, fetchImpl, ledger: ledgerFor(fetchImpl) })) as Facts).facts ?? {}; }
  catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw new FinancialsUnavailable("upstream", "The SEC couldn't be reached. Try again shortly.");
  }
}

export function joinFacts(current: Facts, earlier: Facts, earlierCik?: string): Facts {
  for (const [taxonomy, tags] of Object.entries(earlier)) for (const [tag, entry] of Object.entries(tags as Facts)) for (const [unit, rows] of Object.entries((entry as Facts).units ?? {})) {
    const units = (((current[taxonomy] ??= {})[tag] ??= { units: {} }).units ??= {});
    const known = new Set((units[unit] ?? []).map((f: Facts) => f.accn));
    units[unit] = [...(units[unit] ?? []), ...(rows as Facts[]).filter((f) => !known.has(f.accn)).map((f) => ({ ...f, cik: earlierCik }))];
  }
  return current;
}

export async function monthlyPrices(ticker: string, fetchImpl: FetchLike) {
  const none = { closes: [] as MonthClose[], splits: [] as Split[], price: null as FinancialsData["price"], currency: null as string | null };
  try {
    const response = await fetchImpl(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=1mo&events=split`, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!response.ok) return none;
    const result = ((await response.json()) as Facts)?.chart?.result?.[0];
    const stamps: number[] = result?.timestamp ?? [], values: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];
    const closes = stamps.flatMap((stamp, i) => {
      const close = values[i], month = new Date(stamp * 1000);
      if (typeof close !== "number" || close <= 0) return [];
      return [{ day: new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 22)).toISOString().slice(0, 10), close }];
    });
    const splits = Object.values(result?.events?.splits ?? {}).flatMap((s: any) => (s.numerator > 0 && s.denominator > 0 ? [{ day: new Date(s.date * 1000).toISOString().slice(0, 10), ratio: s.numerator / s.denominator }] : []));
    const value = result?.meta?.regularMarketPrice, at = result?.meta?.regularMarketTime;
    return {
      closes, splits, currency: typeof result?.meta?.currency === "string" ? result.meta.currency as string : null,
      price: typeof value === "number" ? { value, day: new Date((at ?? Date.now() / 1000) * 1000).toISOString().slice(0, 10) } : null,
    };
  } catch { return none; }
}

const factsFor = remembered((ticker, _name, fetchImpl) => companyFacts(ticker, fetchImpl));

async function secFinancials(ticker: string, name: string, fetchImpl: FetchLike): Promise<FinancialsData> {
  const [held, prices] = await Promise.all([factsFor(ticker, name, fetchImpl), monthlyPrices(ticker, fetchImpl)]);
  const { cik } = held;
  const data = buildFinancials({
    facts: await held.facts(), ticker, name, closes: prices.closes, splits: prices.splits, price: prices.price, priceCurrency: prices.currency,
    filingsUrl: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=10-&dateb=&owner=include&count=40`,
  });
  if (!data) throw new FinancialsUnavailable("no_statements", `${ticker} has no full-year statements on file with the SEC yet.`);
  const late = overdueNote(data.annualEnds.at(-1), Date.now());
  if (late) data.notes.push(late);
  data.source = { origin: "sec_companyfacts", filingSource: "sec", asOf: data.annualEnds.at(-1) || null, attempts: [] };
  return data;
}

/** A year's report is due within about four months of its end. Past that, the page says why its figures stop. */
export function overdueNote(newest: string | undefined, now: number): string | null {
  if (!newest || now - Date.parse(`${newest}T00:00:00Z`) < (365 + 150) * 86_400_000) return null;
  return `These figures stop at the year to ${newest}. A later yearly report hasn’t been filed with the SEC, has no figures that can be read here, or covers more or less than 12 months.`;
}

const financialsFor = remembered(secFinancials);

/** The spine covers companies the SEC has no statements for: other countries' filings, then Yahoo Finance. */
async function spineFinancials(ticker: string, fetchImpl: FetchLike, statements: Statements, first: FinancialsUnavailable): Promise<FinancialsData> {
  let loaded: Fundamentals;
  try { loaded = await statements(ticker); }
  catch { throw first; }
  const data = financialsFromSpine(loaded, await monthlyPrices(ticker, fetchImpl));
  if (!data) throw first;
  return data;
}

export type PeriodicFiling = { accession: string; form: string; filed: string; end: string; cik?: string };

export function filingsWithSegments(facts: Facts): PeriodicFiling[] {
  const found = new Map<string, PeriodicFiling>();
  for (const taxonomy of ["us-gaap", "ifrs-full"]) for (const tag of ["Assets", "NetIncomeLoss", "ProfitLoss"]) {
    for (const f of Object.values(facts?.[taxonomy]?.[tag]?.units ?? {}).flat() as Facts[]) {
      if (!/^(10-K|10-Q|20-F|40-F)$/.test(String(f.form)) || !f.accn || f.filed < INLINE_SINCE) continue;
      const seen = found.get(f.accn);
      if (!seen || seen.end < f.end) found.set(f.accn, { accession: f.accn, form: f.form, filed: f.filed, end: f.end, cik: f.cik });
    }
  }
  const newest = [...found.values()].sort((a, b) => b.filed.localeCompare(a.filed));
  const yearly = newest.filter((f) => f.form !== "10-Q"), quarterly = newest.filter((f) => f.form === "10-Q");
  return [...yearly.filter((_, i) => i === 0 || i === 2 || i === 4 || i === 6), ...quarterly.filter((_, i) => i < 3 || (i >= 6 && i < 9))];
}

async function filingDocument(cik: string, filing: PeriodicFiling, fetchImpl: FetchLike): Promise<XbrlDocument | null> {
  const folder = `https://www.sec.gov/Archives/edgar/data/${Number(filing.cik ?? cik)}/${filing.accession.replace(/-/g, "")}`;
  const text = async (name: string, whole = true) => {
    const body = await (await secFetch(fetchImpl, `${folder}/${name}`)).text();
    if (whole && !/<\/(\w+:)?xbrl>\s*$/.test(body)) throw new Error("The SEC sent an incomplete file.");
    return body;
  };
  try {
    const listing = (await (await secFetch(fetchImpl, `${folder}/index.json`)).json()) as Facts;
    const names: string[] = (listing?.directory?.item ?? []).map((item: Facts) => String(item.name));
    const instance = names.find((n) => /^[\w.-]+_htm\.xml$/.test(n)), labels = names.find((n) => /^[\w.-]+_lab\.xml$/.test(n));
    if (!instance) return null;
    const [body, words] = await Promise.all([
      text(instance),
      labels ? text(labels, false) : null,
    ]);
    return { instance: body, labels: words, filed: filing.filed, form: filing.form };
  } catch { return null; }
}

const segmentsFor = remembered(async (ticker, name, fetchImpl): Promise<SegmentsData> => {
  const company = await factsFor(ticker, name, fetchImpl), { cik } = company, facts = await company.facts();
  const calendar = reportingCalendar(facts);
  if (!calendar) throw new FinancialsUnavailable("no_statements", `${ticker} has no full-year statements on file with the SEC yet.`);
  const queue = filingsWithSegments(facts), documents: SegmentFacts[] = [], wanted = queue.length;
  const ledger = ledgerFor(fetchImpl), held = await heldFilings(ledger, "sec-segments", cik);
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) { 
      const filing = next;
      const doc = await readOnce(ledger, held, { source: "sec-segments", entityId: cik, key: filing.accession, form: filing.form, filed: filing.filed }, async () => {
        const file = await filingDocument(cik, filing, fetchImpl);
        if (!file) throw new Error("The filing couldn't be read.");
        return segmentFacts(file);
      }).catch(() => null);
      if (doc) documents.push(doc);
    }
  }));
  if (wanted && !documents.length) throw new FinancialsUnavailable("upstream", "The filings couldn't be read just now. Try again shortly.");
  return readSegments(documents, calendar);
});

/** For a company whose statements the SEC has only as text: the fiscal years its registration gives. */
function plainCalendar(yearEnd: string) {
  const last = new Date().getUTCFullYear(), end = (year: number) => `${year}-${yearEnd.slice(0, 2)}-${yearEnd.slice(2)}`;
  const years = [5, 4, 3, 2, 1].map((back) => last - back).map((year) => ({ start: new Date(Date.parse(end(year - 1)) + 86_400_000).toISOString().slice(0, 10), end: end(year), val: 1, fy: year, fp: "FY", form: "20-F", filed: end(year) }));
  return reportingCalendar({ "ifrs-full": { ProfitLoss: { units: { USD: years } } } });
}

const kpisByCik = remembered(async (cik, ticker, fetchImpl): Promise<SegmentsData> => {
  const facts = await factsByCik(cik, ticker, fetchImpl).then((found) => found.facts(), (error) => {
    if (error instanceof FinancialsUnavailable && error.code === "no_statements") return null;
    throw error;
  });
  const submissions = await secFetch(fetchImpl, `https://data.sec.gov/submissions/CIK${cik}.json`).then((r) => r.json()).catch(() => { throw new FinancialsUnavailable("upstream", "The SEC couldn't be reached. Try again shortly."); });
  const calendar = (facts && reportingCalendar(facts)) ?? (hasCheckedKpis(cik) ? plainCalendar(yearEndOf(submissions)) : null);
  if (!calendar) throw new FinancialsUnavailable("no_statements", `${ticker} has no full-year statements on file with the SEC yet.`);
  const ledger = ledgerFor(fetchImpl), source = kpiSourceOf(submissions), held = await heldFilings(ledger, source, cik), yearEnd = yearEndOf(submissions);
  let failed = 0;
  const limited = (data: SegmentsData, limits: string[]): SegmentsData => ({ ...data, limits: [...companyLimits(cik), ...failedLimit(failed), ...limits] });
  const readAll = async (filings: KpiFiling[]) => {
    const queue = [...filings], readings: KpiReading[] = [];
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const filing = next;
        const reading = await readOnce(ledger, held, { source, entityId: cik, key: filing.accession, form: filing.form, filed: filing.filed }, () => readKpiFiling(cik, filing, yearEnd, fetchImpl, SEC_AGENT)).catch(() => null);
        if (reading) readings.push(reading);
      }
    }));
    if (filings.length && !readings.length) throw new FinancialsUnavailable("upstream", "The filings couldn't be read just now. Try again shortly.");
    failed += filings.length - readings.length;
    return readings;
  };
  // A foreign company's checked figures can be in either kind of filing, so both are read.
  if (isForeignFiler(submissions)) {
    const readings = await readAll([...resultsReleases(submissions), ...periodicReports(submissions)]);
    return limited(kpisData(readings, calendar, "foreign"), hasCheckedKpis(cik) ? CHECKED_LIMITS : UNCHECKED_LIMITS);
  }
  const releases = await readAll(resultsReleases(submissions));
  if (hasOwnKpis(releases)) return limited(kpisData(releases, calendar, "releases"), US_LIMITS);
  const reports = await readAll(periodicReports(submissions));
  return limited(kpisData([...releases, ...reports], calendar, !releases.some((r) => r.facts.length) ? "reports" : hasOwnKpis(reports) ? "both" : "releases"), US_LIMITS);
});

const kpisFor = async (ticker: string, name: string, fetchImpl: FetchLike) => kpisByCik((await factsFor(ticker, name, fetchImpl)).cik, ticker, fetchImpl);

type Statements = (ticker: string) => Promise<Fundamentals>;

export async function loadFinancials(ticker: string, name: string, fetchImpl: FetchLike = fetchCapped, statements?: Statements): Promise<FinancialsData> {
  const symbol = ticker.toUpperCase();
  try { return await financialsFor(symbol, name, fetchImpl); }
  catch (error) {
    if (!statements || !(error instanceof FinancialsUnavailable) || error.code === "upstream") throw error;
    return spineFinancials(symbol, fetchImpl, statements, error);
  }
}
export const loadSegments = (ticker: string, name: string, fetchImpl: FetchLike = fetchCapped) => segmentsFor(ticker.toUpperCase(), name, fetchImpl);
/** The market's own filings, placed on the calendar of the company's statements. */
async function kpisFromMarket(symbol: string, reader: KpiReader, fetchImpl: FetchLike, statements: Statements): Promise<SegmentsData> {
  const calendar = await statements(symbol).then(calendarOf).catch(() => null);
  if (!calendar) throw new FinancialsUnavailable("no_statements", `${symbol} has no full-year statements to place its KPIs beside.`);
  const yearEnd = calendar.yearEnds.at(-1)!.end.slice(5).replace("-", "");
  try {
    const readings = await readKpis(reader, symbol, yearEnd, { ...(fetchImpl === fetchCapped ? {} : { fetchImpl }), ledger: ledgerFor(fetchImpl) });
    return { ...kpisData(readings, calendar, "releases", reader.from), limits: marketLimits(symbol, readings.some((r) => r.unchecked)) };
  } catch { throw new FinancialsUnavailable("upstream", `${reader.from} couldn't be read just now. Try again shortly.`); }
}

/** A symbol the SEC doesn't list: the market's own KPI reader first, then the same company's SEC filings.
 * `complete` is false when the second couldn't be asked, so the answer isn't remembered. */
async function kpisElsewhere(symbol: string, name: string, fetchImpl: FetchLike, first: FinancialsUnavailable, statements?: Statements): Promise<{ data: SegmentsData; complete: boolean }> {
  const reader = statements ? kpiReaderFor(symbol) : null;
  let own: SegmentsData | null = null, failed: unknown = null;
  if (reader) {
    try { own = await kpisFromMarket(symbol, reader, fetchImpl, statements!); }
    catch (error) { failed = error; }
    if (own?.rows.length) return { data: own, complete: true };
  }
  try {
    const found = await findCrossListing(symbol, name, { tickers: fetchImpl, submissions: fetchImpl })
      .catch(() => { throw new FinancialsUnavailable("upstream", "The SEC couldn't be reached. Try again shortly."); });
    if (found) {
      const data = await kpisByCik(found.cik, symbol, fetchImpl);
      // With nothing from either, what the market's reader said stands; a reader that failed is tried again.
      if (!data.rows.length && own) return { data: own, complete: true };
      if (!data.rows.length && failed) throw failed;
      const from = `the company’s filings with the SEC, where it files as ${found.name.replace(/\.$/, "")}`;
      return { data: { ...data, note: data.rows.length ? `These figures come from ${from}. ${data.note}` : `${data.note} These were looked for in ${from}.` }, complete: !failed };
    }
  } catch (error) {
    if (own) return { data: own, complete: false };
    throw failed ?? error;
  }
  if (own) return { data: own, complete: true };
  throw failed ?? first;
}
const elsewhere = new Map<string, { at: number; value: Promise<{ data: SegmentsData; complete: boolean }> }>();

export async function loadKpis(ticker: string, name: string, fetchImpl: FetchLike = fetchCapped, statements?: Statements): Promise<SegmentsData> {
  const symbol = ticker.toUpperCase();
  try { return await kpisFor(symbol, name, fetchImpl); }
  catch (error) {
    if (!(error instanceof FinancialsUnavailable) || error.code !== "not_filer") throw error;
    if (fetchImpl !== fetchCapped) return (await kpisElsewhere(symbol, name, fetchImpl, error, statements)).data;
    const key = `${symbol}|${name}`, hit = elsewhere.get(key);
    if (hit && Date.now() - hit.at < FRESH_MS) return (await hit.value).data;
    const value = kpisElsewhere(symbol, name, fetchImpl, error, statements);
    elsewhere.delete(key);
    elsewhere.set(key, { at: Date.now(), value });
    const forget = () => { if (elsewhere.get(key)?.value === value) elsewhere.delete(key); };
    value.then((answer) => { if (!answer.complete) forget(); }, forget);
    while (elsewhere.size > KEEP) elsewhere.delete(elsewhere.keys().next().value!);
    return (await value).data;
  }
}
