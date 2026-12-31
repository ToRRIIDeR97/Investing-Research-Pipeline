import { pipelineSql } from "@/db/pipeline-sql";
import { currentCompanyFacts, sqlLedger } from "@/lib/research/history/filing-ledger";
import { fetchCapped } from "@/lib/net";

type Row = Record<string, any>;
const SEC_USER_AGENT = "ResearchOS/0.1 research-pipeline@example.com";
export const MAX_PEERS = 8;
const NOT_FOUND = "Not an SEC registrant found in company_tickers.json (private, foreign-listed or ambiguous name).";
export interface TickerEntry { cik_str?: number; ticker?: string; title?: string }
export interface PeerRequest { name: string; ticker?: string }
export interface ResolvedPeer { name: string; ticker: string; cik: string; title: string }

const normalizeName = (value: string) => value.toLowerCase().replace(/[.,&']/g, " ")
  .replace(/\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|the|class [a-z])\b/g, " ")
  .replace(/\s+/g, " ").trim();

const nameVariants = (name: string) => {
  const outside = name.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim(), inside = name.match(/\(([^)]+)\)/)?.[1]?.trim();
  return [...new Set([outside || name, ...(inside ? [inside] : [])])];
};

export function resolvePeers(requests: PeerRequest[], tickers: Record<string, TickerEntry>): { resolved: ResolvedPeer[]; gaps: { name: string; reason: string }[] } {
  const entries = Object.values(tickers).filter((e) => e.cik_str && e.ticker && e.title);
  const resolved: ResolvedPeer[] = [], gaps: { name: string; reason: string }[] = [];
  for (const request of requests.slice(MAX_PEERS)) gaps.push({ name: request.name, reason: `Not fetched: the benchmark covers the first ${MAX_PEERS} named peers.` });
  for (const request of requests.slice(0, MAX_PEERS)) {
    const ticker = request.ticker?.trim().toUpperCase();
    let match = ticker ? entries.find((e) => e.ticker!.toUpperCase() === ticker) : undefined;
    if (!match) {
      const byTitle = entries.filter((e) => nameVariants(request.name).some((name) => normalizeName(e.title!) === normalizeName(name)));
      const ciks = new Set(byTitle.map((e) => e.cik_str));
      if (ciks.size === 1) match = byTitle[0];
    }
    if (!match) { gaps.push({ name: request.name, reason: NOT_FOUND }); continue; }
    const cik = String(match.cik_str).padStart(10, "0");
    if (resolved.some((p) => p.cik === cik)) continue;
    resolved.push({ name: request.name, ticker: match.ticker!.toUpperCase(), cik, title: match.title! });
  }
  return { resolved, gaps };
}

const REVENUE = ["Revenues", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet", "Revenue", "RevenueFromContractsWithCustomers"];
const BANK_REVENUE = [["InterestIncomeExpenseNet", "InterestRevenueExpense"], ["NoninterestIncome", "FeeAndCommissionIncome"]];
const OPERATING_INCOME = ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"];
const NET_INCOME = ["NetIncomeLoss", "ProfitLoss", "ProfitLossAttributableToOwnersOfParent"];
const OCF = ["NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"];
const CAPEX = ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets"];
const DAY = 86_400_000;
const STALE_DAYS = 200;

interface Span { label: string; start: number; end: number; value: number }
interface Series { quarters: Span[]; years: Span[]; latest: number }
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

function spanOf(fact: Row): Omit<Span, "value"> | null {
  const frame = String(fact.frame ?? "").match(/^CY(\d{4})(?:Q([1-4]))?$/);
  let start = Date.parse(String(fact.start ?? "")), end = Date.parse(String(fact.end ?? ""));
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    if (!frame) return null;
    const [year, quarter] = [Number(frame[1]), Number(frame[2] ?? 0)];
    start = Date.UTC(year, quarter ? quarter * 3 - 3 : 0, 1);
    end = Date.UTC(year, quarter ? quarter * 3 : 12, 0);
  }
  const middle = new Date((start + end) / 2), days = (end - start) / DAY;
  if (days >= 80 && days <= 100) return { start, end, label: `CY${middle.getUTCFullYear()}Q${Math.floor(middle.getUTCMonth() / 3) + 1}` };
  return days >= 350 && days <= 380 ? { start, end, label: `CY${middle.getUTCFullYear()}` } : null;
}

function series(facts: Row[], cutoff: string): Series {
  const newest = new Map<string, Span & { filed: string }>();
  for (const fact of facts) {
    const value = Number(fact.val), filed = String(fact.filed ?? ""), span = spanOf(fact);
    if (!span || !Number.isFinite(value) || filed > cutoff) continue;
    const kept = newest.get(span.label);
    if (!kept || filed >= kept.filed) newest.set(span.label, { ...span, value: value / 1e6, filed });
  }
  const spans = [...newest.values()].sort((a, b) => a.end - b.end);
  const years = spans.filter((span) => !span.label.includes("Q"));
  const quarters = spans.filter((span) => span.label.includes("Q"));
  for (const year of years) {
    const inside = quarters.filter((quarter) => quarter.start >= year.start - 7 * DAY && quarter.end <= year.end + 7 * DAY);
    const last = inside.at(-1);
    if (inside.length !== 3 || !last || year.end - last.end < 80 * DAY) continue;
    const start = last.end + DAY, middle = new Date((start + year.end) / 2);
    quarters.push({ start, end: year.end, label: `CY${middle.getUTCFullYear()}Q${Math.floor(middle.getUTCMonth() / 3) + 1}`, value: year.value - inside.reduce((sum, item) => sum + item.value, 0), filed: "" });
  }
  quarters.sort((a, b) => a.end - b.end);
  return { quarters, years, latest: Math.max(quarters.at(-1)?.end ?? 0, years.at(-1)?.end ?? 0) };
}

const REPORTED = ["us-gaap", "ifrs-full"];
function conceptSeries(companyFacts: Row, concepts: string[], currency: string, cutoff: string): Series[] {
  return REPORTED.flatMap((taxonomy) => concepts.map((concept) => companyFacts?.facts?.[taxonomy]?.[concept]?.units?.[currency] as Row[] | undefined))
    .filter((facts): facts is Row[] => Array.isArray(facts)).map((facts) => series(facts, cutoff)).filter((item) => item.latest > 0);
}
const size = (item: Series) => Math.abs(item.years.at(-1)?.value ?? 0) || Math.abs(item.quarters.at(-1)?.value ?? 0) * 4;
const fresh = (items: Series[]) => { const latest = Math.max(0, ...items.map((item) => item.latest)); return items.filter((item) => latest - item.latest <= 100 * DAY); };
const empty: Series = { quarters: [], years: [], latest: 0 };

function added(a: Series, b: Series): Series {
  const join = (left: Span[], right: Span[]) => left.flatMap((span) => { const other = right.find((item) => item.label === span.label); return other ? [{ ...span, value: span.value + other.value }] : []; });
  const quarters = join(a.quarters, b.quarters), years = join(a.years, b.years);
  return { quarters, years, latest: Math.max(quarters.at(-1)?.end ?? 0, years.at(-1)?.end ?? 0) };
}

function reportedCurrency(companyFacts: Row, cutoff: string) {
  const units = new Map<string, number>();
  for (const taxonomy of REPORTED) for (const concept of [...REVENUE, ...NET_INCOME]) for (const [unit, facts] of Object.entries(companyFacts?.facts?.[taxonomy]?.[concept]?.units ?? {})) {
    if (/^[A-Z]{3}$/.test(unit)) units.set(unit, Math.max(units.get(unit) ?? 0, series(facts as Row[], cutoff).latest));
  }
  const latest = Math.max(0, ...units.values());
  const current = [...units].filter(([, at]) => at === latest && at > 0).map(([unit]) => unit);
  return current.includes("USD") ? "USD" : current[0] ?? "USD";
}

const r4 = (v: number | null) => v === null || !Number.isFinite(v) ? null : Number(v.toFixed(4));
const r1 = (v: number | undefined) => v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(1));
const consecutive = (spans: Span[]) => spans.every((span, i) => i === 0 || span.start - spans[i - 1].end <= 10 * DAY);

export function peerBenchmarkRow(peer: ResolvedPeer, companyFacts: Row, cutoff: string) {
  const currency = reportedCurrency(companyFacts, cutoff);
  const pick = (concepts: string[], near?: number) => {
    const found = fresh(conceptSeries(companyFacts, concepts, currency, cutoff));
    const best = concepts === REVENUE ? [...found].sort((a, b) => size(b) - size(a))[0] : found[0];
    return best && (near === undefined || near - best.latest <= 100 * DAY) ? best : empty;
  };
  const [interest, other] = BANK_REVENUE.map((concepts) => pick(concepts));
  const total = pick(REVENUE), bank = added(interest, other);
  const revenue = total.latest && bank.latest - total.latest <= 100 * DAY ? total : bank.latest ? bank : total;
  const operating = pick(OPERATING_INCOME, revenue.latest), net = pick(NET_INCOME, revenue.latest);
  const cashFlow = pick(OCF), capital = pick(CAPEX);
  const value = (spans: Span[], label: string) => spans.find((span) => span.label === label)?.value;
  const quarters = revenue.quarters.slice(-8);
  const last4 = quarters.slice(-4), prior4 = quarters.slice(-8, -4);
  const lastYear = revenue.years.at(-1), priorYear = revenue.years.at(-2);
  const complete = (spans: Span[]) => spans.length === 4 && consecutive(spans);
  const sum = (of: Span[], over: Span[]) => over.every((span) => value(of, span.label) !== undefined) ? over.reduce((n, span) => n + value(of, span.label)!, 0) : null;
  const byQuarter = complete(last4) && (last4.at(-1)?.end ?? 0) >= (lastYear?.end ?? 0);
  const over = (of: Series) => byQuarter ? sum(of.quarters, last4) : lastYear ? value(of.years, lastYear.label) ?? null : null;
  const revenueTtm = over(revenue), operatingTtm = over(operating), netTtm = over(net);
  const revenuePrior = byQuarter ? complete(prior4) && consecutive(quarters) ? sum(revenue.quarters, prior4) : null
    : lastYear && priorYear && lastYear.start - priorYear.end <= 10 * DAY ? priorYear.value : null;
  const margin = (part: number | null) => r4(revenueTtm && part !== null ? part / revenueTtm : null);
  const age = revenue.latest ? Math.floor((Date.parse(cutoff) - revenue.latest) / DAY) : null;
  return { name: peer.name, ticker: peer.ticker, cik: peer.cik, registrant: String(companyFacts?.entityName ?? peer.title), currency,
    accounting: conceptSeries({ facts: { "ifrs-full": companyFacts?.facts?.["ifrs-full"] } }, [...REVENUE, ...NET_INCOME], currency, cutoff).some((item) => item.latest === revenue.latest) ? "IFRS" : "US GAAP",
    source_url: `https://data.sec.gov/api/xbrl/companyfacts/CIK${peer.cik}.json`,
    latest_period_end: revenue.latest ? iso(revenue.latest) : null, stale: age !== null && age > STALE_DAYS,
    ttm: { period: (byQuarter ? last4.at(-1)?.label : lastYear?.label) ?? null, basis: byQuarter ? "last four quarters" : "latest fiscal year", revenue: r1(revenueTtm ?? undefined), operating_income: r1(operatingTtm ?? undefined),
      net_income: r1(netTtm ?? undefined), operating_margin: margin(operatingTtm), net_margin: margin(netTtm),
      revenue_growth_yoy: r4(revenueTtm && revenuePrior ? revenueTtm / revenuePrior - 1 : null) },
    quarters: quarters.map((span) => ({ period: span.label, revenue: r1(span.value), operating_income: r1(value(operating.quarters, span.label)), net_income: r1(value(net.quarters, span.label)) })),
    annual: revenue.years.slice(-2).map((span) => {
      const ocf = value(cashFlow.years, span.label), capex = value(capital.years, span.label);
      return { fiscal_year: span.label, revenue: r1(span.value), net_income: r1(value(net.years, span.label)), operating_cash_flow: r1(ocf), capex: r1(capex),
        capex_to_revenue: r4(capex !== undefined ? capex / span.value : null),
        fcf_margin: r4(ocf !== undefined && capex !== undefined ? (ocf - capex) / span.value : null) };
    }) };
}

const MAX_FORMER_NAME_CANDIDATES = 3;
async function renamedPeer(name: string, fetchImpl: typeof fetchCapped): Promise<ResolvedPeer | null> {
  const headers = { "User-Agent": SEC_USER_AGENT };
  for (const form of ["10-K", "20-F", "40-F"]) {
    const response = await fetchImpl(`https://www.sec.gov/cgi-bin/browse-edgar?company=${encodeURIComponent(nameVariants(name)[0].slice(0, 80))}&type=${form}&output=atom&count=10`, { headers });
    if (!response.ok) continue;
    const ciks = [...new Set([...(await response.text()).matchAll(/<cik>(\d{1,10})<\/cik>/gi)].map((m) => m[1].padStart(10, "0")))];
    for (const cik of ciks.slice(0, MAX_FORMER_NAME_CANDIDATES)) {
      const filed = await fetchImpl(`https://data.sec.gov/submissions/CIK${cik}.json`, { headers });
      if (!filed.ok) continue;
      const company = await filed.json() as Row;
      const names = [company.name, ...(company.formerNames ?? []).map((item: Row) => item?.name)].map((item) => normalizeName(String(item ?? "")));
      if (company.tickers?.[0] && nameVariants(name).some((variant) => names.includes(normalizeName(variant))))
        return { name, ticker: String(company.tickers[0]).toUpperCase(), cik, title: String(company.name) };
    }
  }
  return null;
}

const TICKER_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_ROWS = 200;
let tickerCache: { at: number; map: Record<string, TickerEntry> } | null = null;
const rowCache = new Map<string, ReturnType<typeof peerBenchmarkRow>>();

export async function buildPeerBenchmark(requests: PeerRequest[], cutoff: string, fetchImpl: typeof fetchCapped = fetchCapped, now = Date.now()) {
  const note = "Consolidated SEC companyfacts in millions of each peer's own reporting currency; companyfacts has no segment detail, so peers compare on group growth, margin and capex only. A stale peer's newest SEC data is more than 200 days older than the cutoff; gaps names every peer without usable data.";
  if (!requests.length) return { artifact_type: "peer_benchmark", note, peers: [], gaps: [], status: "no_named_peers" };
  if (!tickerCache || now - tickerCache.at > TICKER_TTL_MS) {
    const response = await fetchImpl("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": SEC_USER_AGENT } });
    if (!response.ok) throw new Error(`SEC ticker map failed: ${response.status}`);
    tickerCache = { at: now, map: await response.json() };
  }
  const { resolved, gaps } = resolvePeers(requests, tickerCache.map);
  for (const gap of gaps.filter((item) => item.reason === NOT_FOUND)) {
    const renamed = await renamedPeer(gap.name, fetchImpl).catch(() => null);
    if (!renamed || resolved.some((peer) => peer.cik === renamed.cik)) continue;
    resolved.push(renamed);
    gaps.splice(gaps.indexOf(gap), 1);
  }
  const peers = [];
  for (const peer of resolved) {
    try {
      const key = `${peer.cik}:${cutoff}`;
      if (!rowCache.has(key)) {
        const ledger = fetchImpl === fetchCapped && process.env.DATABASE_URL ? sqlLedger(pipelineSql()) : null;
        rowCache.set(key, peerBenchmarkRow(peer, await currentCompanyFacts({ cik: peer.cik, userAgent: SEC_USER_AGENT, fetchImpl, ledger }), cutoff));
        if (rowCache.size > MAX_CACHED_ROWS) rowCache.delete(rowCache.keys().next().value!);
      }
      const row = rowCache.get(key)!;
      if (row.ttm.revenue === null && row.ttm.net_income === null) { gaps.push({ name: peer.name, reason: `${row.registrant} files with the SEC, but its structured data holds no revenue or net income by the cutoff.` }); continue; }
      peers.push({ ...row, name: peer.name });
      if (row.stale) gaps.push({ name: peer.name, reason: `Only older data: the newest period in SEC structured data ends ${row.latest_period_end}, so it isn't comparable with current results.` });
    } catch (error) {
      gaps.push({ name: peer.name, reason: `SEC companyfacts unavailable: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200) });
    }
  }
  return { artifact_type: "peer_benchmark", note, cutoff, peers, gaps, coverage: { named: requests.length, current: peers.filter((peer) => !peer.stale).length, stale: peers.filter((peer) => peer.stale).length, missing: requests.length - peers.length }, status: peers.length ? "complete" : "unavailable" };
}
