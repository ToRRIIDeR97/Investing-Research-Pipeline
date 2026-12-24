import assert from "node:assert/strict";
import test from "node:test";
import { buildFinancials, reportingCalendar } from "../src/lib/financials/dataset";
import { filingsWithSegments, joinFacts } from "../src/lib/financials/load";
import { change, FinancialsEngine, yearlyGrowth } from "../src/lib/financials/metrics";
import { plainLabel, readSegments } from "../src/lib/financials/segments";

const quarterEnds = ["03-31", "06-30", "09-30", "12-31"];
const starts = ["01-01", "04-01", "07-01", "10-01"];
const fact = (year: number, quarter: number, val: number, start: string | null, form = "10-Q", extra = {}) => ({
  ...(start ? { start: `${year}-${start}` } : {}), end: `${year}-${quarterEnds[quarter - 1]}`, val, form,
  fy: year, fp: form === "10-K" ? "FY" : `Q${quarter}`, filed: `${quarter === 4 ? year + 1 : year}-${["05-01", "08-01", "11-01", "02-15"][quarter - 1]}`, accn: `${year}-${quarter}`, ...extra,
});
const flow = (scale: number, ytdOnly = false) => [2022, 2023, 2024].flatMap((year, y) => {
  const base = scale * (1 + y * 0.1), quarters = [1, 2, 3, 4].map((q) => base * q);
  return [1, 2, 3].flatMap((q) => [
    ...(ytdOnly && q > 1 ? [] : [fact(year, q, quarters[q - 1], starts[q - 1])]),
    ...(q > 1 ? [fact(year, q, quarters.slice(0, q).reduce((a, b) => a + b, 0), "01-01")] : []),
  ]).concat(fact(year, 4, quarters.reduce((a, b) => a + b, 0), "01-01", "10-K"));
});
const stock = (value: number) => [2022, 2023, 2024].flatMap((year) => [1, 2, 3, 4].map((q) => fact(year, q, value, null, q === 4 ? "10-K" : "10-Q")));
const usd = (rows: unknown[]) => ({ units: { USD: rows } });
const shares = (rows: unknown[]) => ({ units: { shares: rows } });
const facts = () => ({ "us-gaap": {
  Revenues: usd(flow(100e6)), CostOfRevenue: usd(flow(40e6)), OperatingIncomeLoss: usd(flow(30e6)), NetIncomeLoss: usd(flow(20e6)),
  NetCashProvidedByUsedInOperatingActivities: usd(flow(25e6, true)), PaymentsToAcquirePropertyPlantAndEquipment: usd(flow(5e6, true)),
  Assets: usd(stock(2000e6)), StockholdersEquity: usd(stock(800e6)), CashAndCashEquivalentsAtCarryingValue: usd(stock(300e6)),
  CommonStockSharesOutstanding: shares(stock(100e6)),
  EarningsPerShareDiluted: { units: { "USD/shares": flow(0.2) } },
} });
const closes = Array.from({ length: 40 }, (_, i) => ({ day: new Date(Date.UTC(2021, 11 + i, 22)).toISOString().slice(0, 10), close: 50 }));
const build = (over = {}) => buildFinancials({ facts: facts(), ticker: "TEST", name: "Test Co", closes, splits: [], price: { value: 60, day: "2025-03-01" }, priceCurrency: "USD", filingsUrl: null, ...over })!;

test("quarters come from year-to-date figures and the fourth from the full year", () => {
  const data = build();
  assert.deepEqual(data.annual, ["2022", "2023", "2024"]);
  assert.equal(data.quarters.length, 12);
  const at = (key: string, period: string) => Math.round(data.q[key][data.quarters.indexOf(period)]! / 1e6);
  assert.equal(at("rev", "2022-4"), 400);
  assert.equal(at("ocf", "2022-3"), 75);
  assert.equal(at("ocf", "2022-4"), 100);
  assert.equal(at("capex", "2022-2"), -10);
});

test("gross profit and total liabilities are worked out when the company doesn't state them", () => {
  const data = build();
  assert.equal(data.a.gp[0], 600e6);
  assert.equal(data.a.tl[0], 1200e6);
  assert.ok(!data.sections.income.some((row) => row.key === "rd"), "a line the company never reports is left out");
});

test("a split restates per-share figures filed before it and leaves later ones alone", () => {
  const data = build({ splits: [{ day: "2024-04-01", ratio: 2 }] });
  assert.equal(data.a.so[0], 200e6);
  assert.equal(data.a.so[2], 100e6);
  assert.ok(Math.abs(data.a.eps[0]! - 1) < 1e-9);
});

test("ratios use the last four quarters, and price ratios go away when currencies differ", () => {
  const engine = new FinancialsEngine(build());
  assert.equal(engine.series("a", "m:Net margin")!.values[0], 0.2);
  assert.ok(Math.abs(engine.now("Price to earnings")! - 60 / 2.4) < 1e-9);
  assert.equal(engine.series("l", "l:rev")!.values[2], null);
  assert.equal(Math.round(engine.series("l", "l:rev")!.values[3]! / 1e6), 1000);
  assert.equal(change(engine.series("a", "l:rev")!, "a")!.text, "+9.1%");
  assert.ok(Math.abs(yearlyGrowth(engine.line("a", "rev"), "a", 2)! - (1.2 ** 0.5 - 1)) < 1e-9);
  const foreign = new FinancialsEngine(build({ priceCurrency: "DKK" }));
  assert.equal(foreign.now("Price to earnings"), null);
  assert.match(foreign.data.priceNote!, /currency/);
});

test("a company with no full year on file has no statements", () => {
  assert.equal(reportingCalendar({}), null);
  assert.equal(buildFinancials({ facts: {}, ticker: "X", name: "X", closes: [], splits: [], price: null, priceCurrency: null, filingsUrl: null }), null);
});

test("earlier filer's facts are joined without repeating a filing", () => {
  const joined = joinFacts({ "us-gaap": { Assets: usd([{ accn: "b", val: 2 }]) } }, { "us-gaap": { Assets: usd([{ accn: "a", val: 1 }, { accn: "b", val: 2 }]) } }, "0000000001");
  assert.deepEqual(joined["us-gaap"].Assets.units.USD.map((f: { accn: string; cik?: string }) => [f.accn, f.cik]), [["b", undefined], ["a", "0000000001"]]);
  assert.deepEqual(filingsWithSegments(facts()).map((f) => f.accession), ["2024-4", "2022-4", "2024-3", "2024-2", "2024-1", "2022-3", "2022-2", "2022-1"]);
});

const context = (id: string, member: string | null, start: string, end: string) => `<context id="${id}"><entity><identifier scheme="x">1</identifier>${member ? `<segment><xbrldi:explicitMember dimension="srt:ProductOrServiceAxis">${member}</xbrldi:explicitMember></segment>` : ""}</entity><period><startDate>${start}</startDate><endDate>${end}</endDate></period></context>`;
const amount = (ctx: string, value: number) => `<us-gaap:Revenues contextRef="${ctx}" unitRef="usd">${value}</us-gaap:Revenues>`;

test("products are read with the company's own names, without double counting a subtotal", () => {
  const members = [["t", null, 100], ["p", "co:AllProductsMember", 70], ["a", "co:PhoneMember", 40], ["b", "co:LaptopMember", 30], ["c", "co:ServicesMember", 30]] as const;
  const instance = `<xbrl>${members.map(([id, m]) => context(id, m, "2024-01-01", "2024-12-31")).join("")}${members.map(([id, , v]) => amount(id, v)).join("")}</xbrl>`;
  const labels = `<link:loc xlink:label="loc_1" xlink:href="co.xsd#co_PhoneMember"/><link:labelArc xlink:from="loc_1" xlink:to="lab_1"/><link:label xlink:label="lab_1" xlink:role="http://www.xbrl.org/2003/role/terseLabel">Phones &amp;amp; tablets</link:label>`;
  const segments = readSegments([{ instance, labels, filed: "2025-02-15", form: "10-K" }], reportingCalendar(facts())!);
  assert.deepEqual(segments.rows.map((r) => r.label), ["Phones & tablets", "Laptop", "Services"]);
  assert.equal(segments.rows[0].heading, "Revenue by product and service");
  assert.equal(segments.a[segments.rows[0].key]["2024"], 40);
});

test("labels lose footnotes, entities and the word Member", () => {
  assert.equal(plainLabel("Sam's&amp;#160;Club U.S. (2) [Member]"), "Sam's Club U.S.");
  assert.equal(plainLabel("UNITED STATES"), "United States");
});
