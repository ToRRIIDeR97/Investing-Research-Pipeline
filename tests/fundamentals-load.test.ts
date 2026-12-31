import assert from "node:assert/strict";
import test from "node:test";
import { ALL_CODES, CONCEPTS } from "@/lib/fundamentals/concepts";
import { FundamentalsError, value, type Fundamentals } from "@/lib/fundamentals/contracts";
import { fillGaps, loadFundamentals, parserSucceeds } from "@/lib/fundamentals/load";
import { secStatements } from "@/lib/fundamentals/sec-extract";
import { parseSeries } from "@/lib/fundamentals/warehouse-series";
import { nextReportDue, withHistory, type FiledStore } from "@/lib/fundamentals/filed-store";
import type { Statements } from "@/lib/fundamentals/periods";
import type { SnapshotStore } from "@/lib/fundamentals/snapshots";
import { fakeFetch, memoryIdentityStore, NO_ENV, secTickers, WAREHOUSE_ENV, warehouseRoutes, yahooListing, type Route } from "./helpers/fundamentals";

const NOW = new Date("2026-12-27T00:00:00Z");

test("every canonical code is mapped for each source or explicitly not published", () => {
  for (const code of ALL_CODES) assert.ok(CONCEPTS[code], code);
  const none = (column: "gaap" | "ifrs" | "yahoo") => ALL_CODES.filter((c) => !CONCEPTS[c][column].length);
  assert.deepEqual(none("gaap"), ["free_cash_flow"]);
  assert.deepEqual(none("ifrs"), ["free_cash_flow", "net_interest_income", "provision_for_credit_losses"]);
  assert.deepEqual(none("yahoo"), ["free_cash_flow"]);
});

// companyfacts in the SEC's shape.
type F = [start: string | null, end: string, val: number, form: string, filed: string, accn?: string];
const tag = (unit: string, rows: F[]) => ({ units: { [unit]: rows.map(([start, end, val, form, filed, accn]) => ({ ...(start ? { start } : {}), end, val, form, filed, accn: accn ?? `${filed}-1` })) } });
const FY = (year: number, val: number, filed = `${year + 1}-02-01`): F => [`${year}-01-01`, `${year}-12-31`, val, "10-K", filed];
const AT = (year: number, val: number): F => [null, `${year}-12-31`, val, "10-K", `${year + 1}-02-01`];

const FACTS = {
  facts: {
    "us-gaap": {
      Revenues: tag("USD", [FY(2024, 800), FY(2025, 1000), FY(2024, 820, "2026-02-01"),
        ["2026-01-01", "2026-03-31", 260, "10-Q", "2026-05-01"], ["2025-01-01", "2025-03-31", 230, "10-Q", "2025-05-01"],
        ["2025-04-01", "2025-06-30", 240, "10-Q", "2025-08-01"], ["2025-07-01", "2025-09-30", 250, "10-Q", "2025-11-01"]]),
      NetIncomeLoss: tag("USD", [FY(2024, 80), FY(2025, 100)]),
      NetCashProvidedByUsedInOperatingActivities: tag("USD", [FY(2025, 150),
        ["2025-01-01", "2025-03-31", 30, "10-Q", "2025-05-01"], ["2025-01-01", "2025-06-30", 70, "10-Q", "2025-08-01"], ["2025-01-01", "2025-09-30", 105, "10-Q", "2025-11-01"]]),
      PaymentsToAcquirePropertyPlantAndEquipment: tag("USD", [FY(2025, 40)]),
      LongTermDebt: tag("USD", [AT(2025, 300)]),
      CommercialPaper: tag("USD", [AT(2025, 50)]),
      LongTermDebtNoncurrent: tag("USD", [AT(2025, 260), AT(2024, 200)]),
      Assets: tag("USD", [AT(2025, 2000), AT(2024, 1800)]),
      EarningsPerShareDiluted: tag("USD/shares", [FY(2025, 2)]),
    },
  },
};

test("SEC facts: restated years, year-to-date cash flows, the fourth quarter and debt", () => {
  const s = secStatements(FACTS, "sec_companyfacts");
  const [y25, y24] = s.annual;
  assert.equal(s.currency, "USD");
  assert.equal(value(y24, "revenue"), 820, "the later filing's restatement wins");
  assert.equal(value(y25, "free_cash_flow"), 110);
  assert.equal(value(y24, "free_cash_flow"), null, "no capex, so no free cash flow");
  assert.equal(value(y25, "total_debt"), 350, "long-term debt incl. current part 300 + commercial paper 50");
  assert.equal(value(y24, "total_debt"), null, "the non-current part alone is not the total");
  const quarter = Object.fromEntries(s.quarterly.map((p) => [p.period_end, p]));
  assert.deepEqual([value(quarter["2025-06-30"], "operating_cash_flow"), value(quarter["2025-09-30"], "operating_cash_flow"), value(quarter["2025-12-31"], "operating_cash_flow")], [40, 35, 45]);
  assert.equal(value(quarter["2025-12-31"], "revenue"), 280, "1000 - 230 - 240 - 250");
  assert.equal(quarter["2025-12-31"].values.diluted_eps, undefined);
  assert.equal(y25.values.revenue!.concept, "us-gaap:Revenues");
  assert.ok(y25.values.revenue!.accession);
});

// Rows as query/service.py metric_series returns them (Decimals arrive as strings).
const row = (metric: string, period_type: string, end: string, val: number, unit = "JPY", start: string | null = null) => ({
  metric, view: "latest", period_type, fiscal_year: Number(end.slice(0, 4)) - 1, fiscal_quarter: null, period_start: start, period_end: end,
  value: `${val}.000000000000000000`, unit, derivation: "reported", concept_qname: `ifrs-full:${metric}`, source_accessions: ["edinet-S100AAAA"],
  available_at: "2026-06-20T00:00:00Z", known_from: "2026-06-20T00:00:00Z",
});
const SERIES = [
  row("revenue", "annual", "2026-03-31", 5000, "iso4217:JPY", "2025-04-01"), row("net_income", "annual", "2026-03-31", 400),
  row("operating_cash_flow", "annual", "2026-03-31", 700), row("capital_expenditures", "annual", "2026-03-31", -200),
  row("diluted_eps", "annual", "2026-03-31", 40, "iso4217:JPY/xbrli:shares"), row("diluted_shares", "annual", "2026-03-31", 10, "xbrli:shares"),
  row("total_assets", "instant", "2026-03-31", 9000), row("current_debt", "instant", "2026-03-31", 100), row("long_term_debt", "instant", "2026-03-31", 500),
  row("goodwill", "instant", "2026-03-31", 7, "USD"),
  row("revenue", "annual", "2025-03-31", 4500, "JPY", "2024-04-01"), row("net_income", "annual", "2025-03-31", 300),
  row("revenue", "quarter", "2026-03-31", 1300), row("total_assets", "instant", "2025-12-31", 8800),
];

test("warehouse series: instants join flows, other currencies are dropped, capex is positive", () => {
  const s = parseSeries(SERIES);
  const [latest] = s.annual;
  assert.equal(s.currency, "JPY");
  assert.equal(latest.fiscal_year, 2025);
  assert.deepEqual([value(latest, "total_assets"), value(latest, "total_debt"), value(latest, "free_cash_flow"), value(latest, "diluted_eps"), value(latest, "goodwill")],
    [9000, 600, 500, 40, null]);
  assert.equal(latest.values.revenue!.accession, "edinet-S100AAAA");
  assert.equal(value(s.quarterly[0], "total_assets"), 9000);
});

test("the parser needs revenue or net interest income, net income, and a recent year", () => {
  const s = parseSeries(SERIES);
  assert.deepEqual(parserSucceeds(s, NOW), { ok: true });
  assert.match((parserSucceeds(s, new Date("2028-01-01T00:00:00Z")) as { reason: string }).reason, /newer than 2026-03-31/);
  assert.equal(parserSucceeds(parseSeries(SERIES.filter((r) => r.metric !== "net_income")), NOW).ok, false);
});

// Yahoo's fundamentals-timeseries shape.
type Y = Record<string, [string, number][]>;
const yahooBody = (series: Y, currency = "JPY") => ({ timeseries: { result: Object.entries(series).map(([name, points]) => ({
  meta: { type: [name] }, [name]: points.map(([asOfDate, raw]) => ({ asOfDate, currencyCode: currency, reportedValue: { raw } })),
})) } });
const yahooStatementsRoute = (annual: Y, currency = "JPY"): Route => (url) => url.pathname.includes("/fundamentals-timeseries/")
  ? yahooBody(url.searchParams.get("type")!.startsWith("annual") ? annual : {}, currency) : undefined;
const YAHOO: Y = {
  annualTotalRevenue: [["2026-03-31", 5050], ["2025-03-31", 6000]], annualNetIncome: [["2026-03-31", 401], ["2025-03-31", 300]],
  annualInventory: [["2026-03-31", 123], ["2025-03-31", 111]], annualTotalAssets: [["2026-03-31", 1]],
};
const TOYOTA = { cik: 10_000_000_001, name: "Toyota Motor Corporation", tickers: ["7203.T"], source: "edinet", entityId: "E02144" };
const listing = yahooListing({ "7203.T": { name: "Toyota Motor Corporation", sector: "Consumer Cyclical", industry: "Auto Manufacturers", currency: "JPY" } });

function snapshotMemory(): SnapshotStore & { rows: Map<string, Fundamentals> } {
  const rows = new Map<string, Fundamentals>();
  return { rows, get: async (s) => rows.get(s) ?? null, put: async (f) => { rows.set(f.symbol, f); }, drop: async (s) => { rows.delete(s); } };
}
const deps = (fetchImpl: typeof fetch, env = WAREHOUSE_ENV) => ({ fetchImpl, env, now: NOW, store: memoryIdentityStore(), snapshots: snapshotMemory() });

test("filings are used, and Yahoo only fills lines of matching periods", async () => {
  const { fetchImpl } = fakeFetch(secTickers({}), listing, warehouseRoutes([TOYOTA], { [TOYOTA.cik]: SERIES }), yahooStatementsRoute(YAHOO));
  const f = await loadFundamentals("7203.T", deps(fetchImpl));
  assert.equal(f.primary_origin, "xbrl_warehouse");
  assert.equal(f.identity.filing_source, "edinet");
  assert.deepEqual(f.attempts.map((a) => [a.origin, a.status]), [["xbrl_warehouse", "used"], ["yahoo", "filled_gaps"]]);
  const [latest, prior] = f.annual;
  assert.deepEqual([value(latest, "inventory"), latest.values.inventory!.origin], [123, "yahoo"]);
  assert.deepEqual([value(latest, "total_assets"), latest.values.total_assets!.origin], [9000, "xbrl_warehouse"], "a filed value is never overwritten");
  assert.equal(value(prior, "inventory"), null, "Yahoo's revenue for that year is 33% apart, so nothing is taken");
});

test("Yahoo gap filling is refused in another currency, and its outage does not sink the filings", async () => {
  const filed = parseSeries(SERIES);
  assert.equal(fillGaps(filed, { currency: "USD", annual: filed.annual, quarterly: [] }, "xbrl_warehouse"), 0);
  const { fetchImpl } = fakeFetch(secTickers({}), listing, warehouseRoutes([TOYOTA], { [TOYOTA.cik]: SERIES }),
    (url) => (url.pathname.includes("/fundamentals-timeseries/") ? new Response("no", { status: 500 }) : undefined));
  const f = await loadFundamentals("7203.T", deps(fetchImpl));
  assert.equal(f.primary_origin, "xbrl_warehouse");
  assert.equal(f.attempts.at(-1)!.status, "failed");
});

test("a stale filing falls back to Yahoo and says why", async () => {
  const old = SERIES.map((r) => ({ ...r, period_end: r.period_end.replace("2026", "2021").replace("2025", "2020") }));
  const { fetchImpl } = fakeFetch(secTickers({}), listing, warehouseRoutes([TOYOTA], { [TOYOTA.cik]: old }), yahooStatementsRoute(YAHOO));
  const d = deps(fetchImpl);
  const f = await loadFundamentals("7203.T", d);
  assert.equal(f.primary_origin, "yahoo");
  assert.match(f.attempts[0].reason!, /EDINET filings have no annual figures newer than 2021-03-31/);
  assert.equal(value(f.annual[0], "revenue"), 5050);
  assert.equal(f.industry, "Auto Manufacturers");
  assert.equal(d.snapshots.rows.size, 1);
});

test("a fallback caused by an outage is not stored", async () => {
  const { fetchImpl } = fakeFetch(secTickers({}), listing, (url) => (url.hostname === "127.0.0.1" ? new Response("x", { status: 500 }) : undefined), yahooStatementsRoute(YAHOO));
  const d = deps(fetchImpl);
  assert.equal((await loadFundamentals("7203.T", d)).primary_origin, "yahoo");
  assert.equal(d.snapshots.rows.size, 0);
});

test("when nothing has statements the attempts are reported", async () => {
  const { fetchImpl } = fakeFetch(secTickers({}), listing, yahooStatementsRoute({}));
  await assert.rejects(loadFundamentals("7203.T", deps(fetchImpl, NO_ENV)), (error: FundamentalsError) =>
    error.code === "no_statements" && error.attempts.map((a) => a.status).join() === "not_available,not_available");
});

test("SEC filers come from companyfacts and are cached for a day, five minutes on refresh", async () => {
  const sec: Route = (url) => url.pathname.startsWith("/submissions/") ? { name: "Example Inc.", sic: "7372", sicDescription: "Prepackaged Software" }
    : url.pathname.startsWith("/api/xbrl/companyfacts/") ? FACTS : undefined;
  const { fetchImpl, calls } = fakeFetch(secTickers({ EXMP: 99 }), yahooListing({ EXMP: { name: "Example Inc." } }), sec, yahooStatementsRoute({}, "USD"));
  const d = deps(fetchImpl, NO_ENV);
  const f = await loadFundamentals("EXMP", d);
  assert.deepEqual([f.primary_origin, f.sector, value(f.annual[0], "revenue")], ["sec_companyfacts", "Technology", 1000]);
  const count = () => calls.filter((c) => c.includes("companyfacts")).length;
  await loadFundamentals("EXMP", { ...d, now: new Date(NOW.getTime() + 23 * 3_600_000) });
  await loadFundamentals("EXMP", { ...d, now: new Date(NOW.getTime() + 60_000), refresh: true });
  assert.equal(count(), 1);
  await loadFundamentals("EXMP", { ...d, now: new Date(NOW.getTime() + 6 * 60_000), refresh: true });
  assert.equal(count(), 2);
});

const EXMP = () => {
  let down = false;
  const sec: Route = (url) => (url.hostname === "data.sec.gov" && down ? new Response("x", { status: 503 })
    : url.pathname.startsWith("/submissions/") ? { name: "Example Inc.", sic: "7372" } : url.pathname.startsWith("/api/xbrl/companyfacts/") ? FACTS : undefined);
  const { fetchImpl, calls } = fakeFetch(secTickers({ EXMP: 99 }), yahooListing({ EXMP: { name: "Example Inc." } }), sec, yahooStatementsRoute(YAHOO, "USD"));
  return { ...deps(fetchImpl, NO_ENV), calls, fail: () => { down = true; } };
};
const dueAfter = (f: Fundamentals) => new Date(nextReportDue(f)!.getTime() + 3_600_000);

test("filings aren't asked for again until a newer report could exist", async () => {
  const d = EXMP();
  const f = await loadFundamentals("EXMP", { ...d, now: new Date(`${"2026-01-01"}T00:00:00Z`) }), before = d.calls.length;
  const due = dueAfter(f);
  if (due.getTime() - 7_200_000 > Date.parse(f.retrieved_at)) {
    await loadFundamentals("EXMP", { ...d, now: new Date(due.getTime() - 7_200_000) });
    assert.equal(d.calls.length, before, "nothing is requested");
  }
  await loadFundamentals("EXMP", { ...d, now: new Date(Math.max(due.getTime(), Date.parse(f.retrieved_at) + 25 * 3_600_000)) });
  assert.ok(d.calls.length > before);
});

test("the next report is due after the coming quarter, or year for a yearly filer", () => {
  const p = (period_end: string) => ({ period_end, fiscal_year: null, values: {} });
  const day = (a: string[], q: string[]) => nextReportDue({ annual: a.map(p), quarterly: q.map(p) })?.toISOString().slice(0, 10);
  assert.equal(day(["2025-12-31"], ["2026-09-30"]), "2027-01-13");
  assert.equal(day(["2025-12-31"], []), "2027-01-30");
  assert.equal(day([], []), undefined);
});

test("figures saved from filings stand in for a source that is down, ahead of Yahoo", async () => {
  const d = EXMP(), saved = new Map<string, Statements>();
  const filed: FiledStore = {
    get: async (f) => (saved.has(f.entityId) ? { statements: structuredClone(saved.get(f.entityId)!), origin: "sec_companyfacts", savedAt: "2026-06-01T00:00:00Z" } : null),
    save: async (f, s) => { saved.set(f.entityId, structuredClone(s)); },
  };
  const first = await loadFundamentals("EXMP", { ...d, filed });
  d.fail(); d.snapshots.rows.clear();
  const again = await loadFundamentals("EXMP", { ...d, filed });
  assert.equal(again.primary_origin, "sec_companyfacts");
  assert.deepEqual(again.annual.map((p) => p.period_end), first.annual.map((p) => p.period_end));
  assert.ok(again.attempts.some((a) => a.reason === "Figures saved on 2026-06-01 are shown."));
  assert.equal(d.snapshots.rows.size, 0, "so the source is asked again next time");
});

test("older stored periods are kept, and quarters never jump a gap", () => {
  const p = (period_end: string, revenue = 1) => ({ period_end, fiscal_year: null, values: { revenue: { value: revenue, origin: "exchange_filing" as const, concept: "c", accession: null } } });
  const s = (annual: string[], quarterly: string[], revenue = 1) => ({ currency: "MXN", annual: annual.map((e) => p(e, revenue)), quarterly: quarterly.map((e) => p(e, revenue)) });
  const merged = withHistory(s(["2026-12-31"], ["2026-12-31"], 2), s(["2026-12-31", "2025-12-31"], ["2026-12-31", "2026-09-30", "2026-03-31"]));
  assert.deepEqual(merged.annual.map((x) => [x.period_end, value(x, "revenue")]), [["2026-12-31", 2], ["2025-12-31", 1]]);
  assert.deepEqual(merged.quarterly.map((x) => x.period_end), ["2026-12-31", "2026-09-30"]);
  assert.equal(withHistory(s(["2026-12-31"], []), { ...s(["2025-12-31"], []), currency: "USD" }).annual.length, 1);
});

test("a fund has no statements", async () => {
  const { fetchImpl } = fakeFetch(secTickers({}), yahooListing({ VOO: { name: "Vanguard S&P 500", type: "ETF" } }));
  await assert.rejects(loadFundamentals("VOO", deps(fetchImpl, NO_ENV)), (e: FundamentalsError) => e.code === "not_equity");
});
