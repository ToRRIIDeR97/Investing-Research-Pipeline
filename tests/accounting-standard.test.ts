// A company that changed its accounting standard or currency: the newest accounts are read, and each year has one standard.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFinancials } from "@/lib/financials/dataset";
import { overdueNote } from "@/lib/financials/load";
import { secStatements } from "@/lib/fundamentals/sec-extract";
import { annualFundamentals } from "@/lib/quant/fundamentals";
import { accountsCurrency, currentAccounts, currentStandard, oneStandard } from "@/lib/research/history/accounting-standard";
import { companyFactsJson, listedReports, type FilingLedger, type LedgerEntry } from "@/lib/research/history/filing-ledger";
import { figuresOf } from "@/lib/research/history/filing-facts";

const flow = (year: number, val: number, filedYear = year) => ({ start: `${year - 1}-04-01`, end: `${year}-03-31`, val, accn: `r${filedYear}`, fy: year - 1, fp: "FY", form: "20-F", filed: `${filedYear}-06-20` });
const stock = (year: number, val: number, filedYear = year) => ({ end: `${year}-03-31`, val, accn: `r${filedYear}`, fy: year - 1, fp: "FY", form: "20-F", filed: `${filedYear}-06-20` });
const jpy = (rows: object[]) => ({ units: { JPY: rows } });
/** US GAAP to March 2021; IFRS since, with March 2021 given again. */
const switched = () => ({
  "us-gaap": { Revenues: jpy([2019, 2020, 2021].map((y) => flow(y, 100 + y - 2019))), OperatingIncomeLoss: jpy([2019, 2020, 2021].map((y) => flow(y, 9))), NetIncomeLoss: jpy([2019, 2020, 2021].map((y) => flow(y, 10))), ProfitLoss: jpy([2019, 2020, 2021].map((y) => flow(y, 11))), Assets: jpy([2019, 2020, 2021].map((y) => stock(y, 1000))) },
  "ifrs-full": { Revenue: jpy([flow(2021, 190, 2022), ...[2022, 2023, 2024].map((y) => flow(y, 200 + y - 2022))]), ProfitLossFromOperatingActivities: jpy([2022, 2023, 2024].map((y) => flow(y, 19))),
    ProfitLoss: jpy([flow(2021, 19, 2022), ...[2022, 2023, 2024].map((y) => flow(y, 20))]), Assets: jpy([{ ...stock(2020, 1, 2022), end: "2020-04-01" }, stock(2021, 1900, 2022), ...[2022, 2023, 2024].map((y) => stock(y, 2000))]) },
});
const built = (facts: object) => buildFinancials({ facts: facts as never, ticker: "X", name: "X", closes: [], splits: [], price: null, priceCurrency: null, filingsUrl: null })!;

test("statements go on after a change from US GAAP to IFRS, and say where it changed", () => {
  const data = built(switched()), rev = data.a.rev;
  assert.deepEqual(data.annualEnds, [2019, 2020, 2021, 2022, 2023, 2024].map((y) => `${y}-03-31`));
  assert.deepEqual(rev, [100, 101, 190, 200, 201, 202], "March 2021 is the new standard's figure");
  assert.match(data.notes.join(" "), /follow IFRS from fiscal 2020 and US GAAP before/);
});

test("the quant and statement readers use the newest standard too", () => {
  const quant = annualFundamentals({ facts: switched() });
  assert.deepEqual([quant.taxonomy, quant.years[0].period_end, quant.years[0].values.revenue], ["ifrs-full", "2024-03-31", 202]);
  // On a day before the change was filed, the old standard is still the company's.
  assert.equal(annualFundamentals({ facts: switched() }, { cutoff: "2021-12-31" }).years[0].values.revenue, 102);
  const filed = secStatements({ facts: switched() }, "sec_companyfacts" as never);
  assert.equal(filed.annual.find((p) => p.period_end === "2021-03-31")?.values.revenue?.value, 190);
});

test("stray facts under the other standard can't hide the company's own", () => {
  const facts = { ...switched(), "us-gaap": { Assets: jpy([stock(2020, 5)]), ProfitLoss: jpy([]) } };
  const only = oneStandard(facts);
  assert.deepEqual([only.standard, only.change, only.facts["us-gaap"]], ["ifrs-full", null, {}]);
  assert.equal(currentStandard({ "us-gaap": switched()["us-gaap"] } as never), "us-gaap");
});

test("a report tagged with both standards' names stays whole", () => {
  const mixed = { "us-gaap": { NetIncomeLoss: jpy([2023, 2024].map((y) => flow(y, 7))) }, "ifrs-full": { Assets: jpy([2023, 2024].map((y) => stock(y, 50))), Revenue: jpy([2023, 2024].map((y) => flow(y, 40))), Equity: jpy([2023, 2024].map((y) => stock(y, 5))) } };
  const data = built(mixed);
  assert.deepEqual([data.annualEnds, data.a.ni, data.a.ta], [["2023-03-31", "2024-03-31"], [7, 7], [50, 50]]);
  assert.equal(oneStandard(mixed).change, null);
  assert.deepEqual(Object.keys(currentAccounts({ facts: mixed }).facts).sort(), ["ifrs-full", "us-gaap"]);
});

test("a research run gets only the current standard, as of its cutoff", () => {
  assert.deepEqual(Object.keys(currentAccounts({ facts: switched() }).facts), ["ifrs-full"]);
  assert.deepEqual(Object.keys(currentAccounts({ facts: switched() }, "2021-12-31").facts), ["us-gaap"]);
});

test("the newest accounts decide the currency, and a translation of one year doesn't", () => {
  const usd = [2015, 2016, 2017, 2018, 2019].map((y) => stock(y, 1)), eur = [2020, 2021].map((y) => stock(y, 1));
  assert.equal(accountsCurrency({ "ifrs-full": { Assets: { units: { USD: usd, EUR: eur } } } }), "EUR");
  assert.equal(accountsCurrency({ "us-gaap": { Assets: { units: { CNY: eur, USD: [stock(2021, 1)] } } } }), "CNY");
});

test("a translation given beside the accounts isn't taken for their currency", () => {
  // Total assets are tagged twice in dollars and once in yuan, but the report as a whole is in yuan.
  const facts = { "ifrs-full": { Assets: { units: { CNY: [stock(2024, 70)], USD: [stock(2024, 10), stock(2023, 9, 2024)] } }, Revenue: { units: { CNY: [flow(2024, 7), flow(2023, 6, 2024), flow(2022, 5, 2024)], USD: [flow(2024, 1)] } } } };
  assert.equal(accountsCurrency({ "ifrs-full": { ...facts["ifrs-full"], Equity: { units: { CNY: [stock(2024, 3), stock(2023, 2, 2024)], USD: [stock(2024, 1)] } } } }), "CNY");
});

test("the page says when its figures stop early", () => {
  assert.equal(overdueNote("2025-12-31", Date.parse("2026-12-30")), null);
  assert.match(overdueNote("2024-12-31", Date.parse("2026-12-30"))!, /stop at the year to 2024-12-31/);
});

test("a year counts when net income or total assets are tagged another way", () => {
  const years = [2023, 2024], gbp = (rows: object[]) => ({ units: { GBP: rows } });
  const wpp = built({ "ifrs-full": { Revenue: gbp(years.map((y) => flow(y, 100))), ProfitLoss: gbp(years.map((y) => flow(y, 8))), CurrentAssets: gbp(years.map((y) => stock(y, 30))), NoncurrentAssets: gbp(years.map((y) => stock(y, 70))) } });
  assert.deepEqual([wpp.annualEnds, wpp.a.ta], [["2023-03-31", "2024-03-31"], [100, 100]]);
  assert.ok(!wpp.sections.balance.some((r) => r.key === "nca"));
  const bank = built({ "ifrs-full": { ProfitLossBeforeTax: gbp(years.map((y) => flow(y, 9))), IncomeTaxExpenseContinuingOperations: gbp([flow(2023, 2)]), Assets: gbp(years.map((y) => stock(y, 50))) } });
  assert.deepEqual([bank.annualEnds.length, bank.a.pt, bank.a.ni], [2, [9, 9], [7, null]]);
});

test("the change of standard waits for the new one's first full year", () => {
  const facts = switched(), more = (tag: string) => [tag, jpy([flow(2021, 5)])];
  Object.assign(facts["us-gaap"], Object.fromEntries(["GrossProfit", "InterestExpense", "IncomeTaxExpenseBenefit", "CostOfRevenue", "ResearchAndDevelopmentExpense"].map(more)));
  const data = built(facts);
  assert.deepEqual([data.a.rev[2], data.a.gp[2], data.a.rev[3]], [102, 5, 200]);
});

test("an amendment is read for its figures only when the report it amends has none", () => {
  const recent = { form: ["20-F/A", "20-F", "10-K/A", "10-K"], accessionNumber: ["a", "b", "c", "d"], filingDate: ["2026-08-06", "2026-07-16", "2026-03-02", "2026-02-01"], reportDate: ["2026-03-31", "2026-03-31", "2025-12-31", "2025-12-31"], isXBRL: [1, 0, 1, 1] };
  assert.deepEqual(listedReports({ filings: { recent } }).map((r) => r.tagged), [true, false, false, true]);
});

const instance = `<?xml version="1.0"?><xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:dei="http://xbrl.sec.gov/dei/2025" xmlns:ifrs-full="https://xbrl.ifrs.org/taxonomy/2025-03-27/ifrs-full" xmlns:sony="http://sony.com/2026" xmlns:iso4217="http://www.xbrl.org/2003/iso4217">
<context id="y"><entity><identifier scheme="x">1</identifier></entity><period><startDate>2025-04-01</startDate><endDate>2026-03-31</endDate></period></context>
<context id="i"><entity><identifier scheme="x">1</identifier></entity><period><instant>2026-03-31</instant></period></context>
<context id="s"><entity><identifier scheme="x">1</identifier><segment><xbrldi:explicitMember dimension="ifrs-full:SegmentsAxis">sony:MusicMember</xbrldi:explicitMember></segment></entity><period><startDate>2025-04-01</startDate><endDate>2026-03-31</endDate></period></context>
<unit id="JPY"><measure>iso4217:JPY</measure></unit><unit id="ps"><divide><unitNumerator><measure>iso4217:JPY</measure></unitNumerator><unitDenominator><measure>shares</measure></unitDenominator></divide></unit>
<dei:DocumentFiscalYearFocus contextRef="y">2025</dei:DocumentFiscalYearFocus><dei:DocumentFiscalPeriodFocus contextRef="y">FY</dei:DocumentFiscalPeriodFocus><dei:EntityRegistrantName contextRef="y">Example &amp; Co</dei:EntityRegistrantName>
<ifrs-full:Revenue contextRef="y" decimals="-9" id="a" unitRef="JPY">12000000000</ifrs-full:Revenue><ifrs-full:Revenue contextRef="y" decimals="-6" id="b" unitRef="JPY">12034000000</ifrs-full:Revenue>
<ifrs-full:Revenue contextRef="s" decimals="-6" unitRef="JPY">5</ifrs-full:Revenue><sony:Own contextRef="y" decimals="0" unitRef="JPY">7</sony:Own>
<ifrs-full:Assets contextRef="i" decimals="-6" unitRef="JPY">-3</ifrs-full:Assets><ifrs-full:BasicEarningsLossPerShare contextRef="y" decimals="2" unitRef="ps">1.5</ifrs-full:BasicEarningsLossPerShare></xbrl>`;

test("a filing's own XBRL gives the company's figures, without segments, own tags or rounded repeats", () => {
  const { entityName, facts } = figuresOf(instance, { form: "20-F", filed: "2026-06-18" });
  assert.equal(entityName, "Example & Co");
  assert.deepEqual(facts, { "ifrs-full": {
    Revenue: { units: { JPY: [{ start: "2025-04-01", end: "2026-03-31", val: 12034000000, fy: 2025, fp: "FY", form: "20-F", filed: "2026-06-18" }] } },
    Assets: { units: { JPY: [{ end: "2026-03-31", val: -3, fy: 2025, fp: "FY", form: "20-F", filed: "2026-06-18" }] } },
    BasicEarningsLossPerShare: { units: { "JPY/shares": [{ start: "2025-04-01", end: "2026-03-31", val: 1.5, fy: 2025, fp: "FY", form: "20-F", filed: "2026-06-18" }] } },
  } });
});

test("a report SEC's file leaves out is read from the filing once, and kept", async () => {
  const rows = new Map<string, LedgerEntry>();
  const ledger: FilingLedger = { list: async () => [...rows.values()], add: async (_s, _e, entries) => { for (const x of entries) rows.set(x.key, { ...x, checkedAt: new Date().toISOString() }); } };
  const submissions = { filings: { recent: { form: ["20-F", "20-F", "6-K"], accessionNumber: ["0001-26-1", "r2024", "k"], filingDate: ["2026-06-18", "2024-06-20", "2024-01-01"], isXBRL: [1, 1, 0] } } };
  // Seen without figures long ago, as the ledger held it before this was added.
  rows.set("0001-26-1", { key: "0001-26-1", form: "20-F", filed: "2026-06-18", values: null, checkedAt: "2026-07-20T00:00:00Z" });
  const asked: string[] = []; let broken = true;
  const fetchImpl = async (url: string) => {
    asked.push(url);
    // The newest report is there in name only, with one figure from its cover, as Toyota's was.
    const cover = { dei: { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: "2026-03-31", val: 9, accn: "0001-26-1", fy: 2025, fp: "FY", form: "20-F", filed: "2026-06-18" }] } } } };
    if (url.includes("companyfacts")) return Response.json({ cik: 1, entityName: "Example", facts: { ...cover, ...switched() } });
    if (url.endsWith("index.json")) return broken ? new Response("", { status: 503 }) : Response.json({ directory: { item: [{ name: "x-20260331_lab.xml" }, { name: "x20f_htm.xml" }] } });
    return new Response(instance);
  };
  const ask = (now: Date) => companyFactsJson({ cik: "0000000001", submissions, userAgent: "t", fetchImpl, ledger, now });
  const newest = (f: any) => f.facts["ifrs-full"].Revenue.units.JPY.at(-1).end;
  assert.equal(newest(await ask(new Date())), "2024-03-31", "SEC's figures still answer when the filing can't be read");
  broken = false;
  assert.equal(newest(await ask(new Date(Date.now() + 7 * 3_600_000))), "2026-03-31");
  const before = asked.length;
  assert.equal(newest(await ask(new Date(Date.now() + 14 * 3_600_000))), "2026-03-31");
  assert.equal(asked.length, before, "nothing is asked again");
});
