import assert from "node:assert/strict";
import test from "node:test";
import { hkexKpis, factsOf, reportedDay } from "../src/lib/financials/kpi-readers/hkex";
import { chooseFilings, listResults, titleDate } from "../src/lib/financials/kpi-readers/hkex-list";
import { readHeading } from "../src/lib/financials/kpi-readers/hkex-periods";
import { sentenceFacts } from "../src/lib/financials/kpi-readers/hkex-sentences";
import { cleanLabel, labelUnit, tableFacts, type HkexContext } from "../src/lib/financials/kpi-readers/hkex-tables";
import { checkedKpis, hasCheckedKpis } from "../src/lib/financials/kpi-readers/hkex-checked";
import type { GridTable, ReadDocument } from "../src/lib/research/history/kpi-tables";

/** A table from rows of [label, ...cells]; a cell is a text in the next column, or [text, from, to]. */
const table = (rows: (string | [string, number, number])[][], before = ""): GridTable => ({
  before,
  rows: rows.map((row) => row.flatMap((c, i) => (Array.isArray(c) ? [{ text: c[0], from: c[1], to: c[2] }] : c ? [{ text: c, from: i, to: i + 1 }] : []))),
});
const quarter: HkexContext = { filed: "2026-11-12", form: "quarterly", reported: "2026-09-30", yearEndMonth: 12 };
const year: HkexContext = { filed: "2026-03-20", form: "final", reported: "2025-12-31", yearEndMonth: 12 };
const brief = (facts: { label: string; months: number; end: string; value: number; unit: string }[]) => facts.map((f) => `${f.label}|${f.unit}|${f.months}|${f.end}|${f.value}`);

const row = (id: string, category: string, title: string, when: string, link = `/listedco/listconews/sehk/2026/${id}.pdf`) =>
  ({ NEWS_ID: id, TITLE: title, LONG_TEXT: `Announcements and Notices - [${category}]`, FILE_LINK: link, FILE_TYPE: "PDF", DATE_TIME: `${when} 16:30` });

test("keeps one results document for each period, newest first", () => {
  const chosen = chooseFilings([
    row("1", "Quarterly Results", "RESULTS FOR THE THREE MONTHS ENDED 30 SEPTEMBER 2026", "12/11/2026"),
    row("2", "Date of Board Meeting", "DATE OF BOARD MEETING", "01/11/2026"),
    row("4", "Interim Results", "2026 INTERIM RESULTS (Chinese)", "13/08/2026"),
    row("3", "Interim Results", "Interim Results for the six months ended June 30, 2026", "12/08/2026"),
    row("5", "Final Results &#x2f; Dividend or Distribution", "2025 ANNUAL RESULTS", "20/03/2026"),
    row("6", "Final Results", "Poll results of the annual general meeting", "20/05/2026"),
    row("7", "Profit Warning", "Profit warning", "20/01/2026"),
    row("8", "Final Results", "2024 ANNUAL RESULTS", "20/03/2025", "https://elsewhere.example/a.pdf"),
  ]);
  assert.deepEqual(chosen.map((f) => [f.key, f.form, f.reported]), [["1", "quarterly", "2026-09-30"], ["4", "interim", null], ["5", "final", null]]);
});

test("refuses an answer of an unexpected shape", async () => {
  assert.throws(() => chooseFilings([{ NEWS_ID: 5 }]));
  const fetchImpl = async (url: string) => new Response(url.includes("activestock") ? JSON.stringify([{ i: 1, c: "00700", n: "X" }]) : JSON.stringify({ rows: [] }));
  await assert.rejects(listResults("00700", { ledger: null, fetchImpl }));
  await assert.rejects(hkexKpis.read({ key: "a", form: "final", filed: "2026-01-01", url: "https://example.com/a.pdf", title: "" }, { code: "00700", fiscalYearEnd: "1231" }, { ledger: null }), /HKEXnews/);
});

test("takes the code from a Hong Kong symbol only", () => {
  assert.equal(hkexKpis.codeOf("0700.HK"), "00700");
  assert.equal(hkexKpis.codeOf("AAPL"), null);
  assert.equal(hkexKpis.codeOf("600519.SS"), null);
});

test("reads dates and periods from headings and titles", () => {
  assert.equal(titleDate("RESULTS FOR THE YEAR ENDED 31ST MARCH, 2026"), "2026-03-31");
  assert.deepEqual([readHeading("Three months ended 30 September 2026").flows, readHeading("Three months ended 30 September 2026").end], [[3], "2026-09-30"]);
  assert.deepEqual(readHeading("For the period from 1 January 2026 to 30 September 2026").flows, [9]);
  assert.deepEqual(readHeading("July to September 2026").flows, [3]);
  assert.equal(readHeading("As at Sept 30, 2026").at, true);
  assert.equal(readHeading("3Q26").end, "2026-09-30");
});

test("reads a table of operating figures with a wrapped label and a change column", () => {
  const facts = tableFacts([table([
    ["", ["As at", 1, 3], "", "Quarter-"],
    ["", "30 September", "30 September", "on-quarter"],
    ["", "2026", "2025", "change"],
    ["", ["(in millions, unless specified)", 1, 3]],
    ["Combined MAU of"],
    ["our apps", "1,449", "1,414", "2%"],
    ["Revenues", "207,336", "192,869", "8%"],
  ])], quarter);
  assert.deepEqual(brief(facts), ["Combined MAU of our apps|count|0|2026-09-30|1449000000", "Combined MAU of our apps|count|0|2025-09-30|1414000000"]);
});

test("keeps quarters and years, and leaves out half-year and nine-month flows", () => {
  const sales = (months: string) => table([["", [`${months} ended 30 September`, 1, 3]], ["", "2026", "2025"], ["Sales volume (thousand tonnes)", "5.5", "4.0"], ["Passenger load factor (%)", "80.1", "79.0"]]);
  assert.deepEqual(brief(tableFacts([sales("Three months")], quarter)).slice(0, 1), ["Sales volume (tonnes)|count|3|2026-09-30|5500"]);
  assert.deepEqual(tableFacts([sales("Six months")], quarter), []);
  assert.deepEqual(tableFacts([sales("Nine months")], quarter), []);
  // A balance on the half-year date is kept.
  const stores = table([["", ["Six months ended 30 June", 1, 3]], ["", "2026", "2025"], ["Number of restaurants", "1,290", "1,322"]]);
  assert.deepEqual(brief(tableFacts([stores], { ...quarter, form: "interim", reported: "2026-06-30" })), ["Number of restaurants|count|0|2026-06-30|1290", "Number of restaurants|count|0|2025-06-30|1322"]);
});

/** A full-year heading over two year columns, the plain form of an annual table. */
const YEARS = [["", ["For the year ended 31 December", 1, 3]], ["", "2025", "2024"]] as (string | [string, number, number])[][];

test("needs a plain unit and scale", () => {
  const money = table([...YEARS, ["", ["(RMB in millions)", 1, 3]], ["Contracted sales", "1,200", "900"], ["Mobile subscribers", "300", "290"], ["Revenue from subscribers", "1", "2"], ["Customer deposits", "5", "6"]]);
  // The count may or may not be in millions, and revenue and deposits are statement lines.
  assert.deepEqual(brief(tableFacts([money], year)), ["Contracted sales (RMB)|money|12|2025-12-31|1200000000", "Contracted sales (RMB)|money|12|2024-12-31|900000000"]);
  const banks = table([["", ["For the year ended", 1, 2]], ["", "31 December 2025"], ["Non-performing loan ratio (%)", "1.05"], ["Net interest margin (%)", "1.60"], ["ADT of Stock Connect (RMBbn)", "309.7"]]);
  assert.deepEqual(brief(tableFacts([table([["", ["(RMB million)", 1, 2]]]), banks], year)).slice(0, 2), ["Non-performing loan ratio|percent|0|2025-12-31|0.0105", "Net interest margin|percent|12|2025-12-31|0.016"]);
});

test("a column headed by a segment or a change is not a period", () => {
  const segments = table([["", "Hong Kong", "Total"], ["", "2025", "2025"], ["Number of stores", "10", "25"]]);
  assert.deepEqual(tableFacts([segments], year), []);
  const changed = table([["", "31 December 2025", "Change"], ["Number of hotels", "10", "25"]]);
  assert.equal(tableFacts([changed], year).length, 1);
});

test("a section names the segment of the lines under it", () => {
  const facts = tableFacts([table([["", "31 December 2025"], ["Coal Brand"], ["Number of stores", "10"], ["Tea Brand"], ["Number of stores", "25"]])], year);
  assert.deepEqual(facts.map((f) => f.label), ["Coal Brand: Number of stores", "Tea Brand: Number of stores"]);
});

test("cleans labels and reads the unit they state", () => {
  assert.equal(cleanLabel("(III) Net interest margin3"), "Net interest margin");
  assert.equal(cleanLabel("Capital adequacy ratio 1,2"), "Capital adequacy ratio");
  assert.deepEqual([labelUnit("Coal output (Ten thousand tonnes)").scale, labelUnit("Coal output Million tonnes").label], [10_000, "Coal output (tonnes)"]);
});

test("takes a measure from a sentence only for the period it names", () => {
  const facts = sentenceFacts([
    "In September 2026, our global MAU reached 771.9 million, up 4.1% year-over-year.",
    "In the third quarter of 2026, our smartphone shipments reached 30.7 million units.",
    "In the third quarter of 2026, the average selling price (ASP) of our smartphones reached RMB1,486.",
    "In June 2026, our DAU reached 10.0 million.",
    "In September 2026, our subscribers exceeded 270 million.",
    "We expect our MAU to reach 900.0 million in September 2026.",
    "In September 2026, our fastest growing users reached 5.0 million.",
  ], { ...quarter, currency: "RMB" });
  assert.deepEqual(brief(facts), ["Global MAU|count|0|2026-09-30|771900000", "Smartphone shipments|count|3|2026-09-30|30700000", "ASP of smartphones (RMB)|perUnit|3|2026-09-30|1486"]);
});

test("dates a document from its opening, and uses the document's own year end", () => {
  const document: ReadDocument = { text: ["Results for the year ended 31 March 2026"], tables: [] };
  const filing = { key: "a", form: "final", filed: "2026-05-28", url: "", title: "", reported: null };
  assert.equal(reportedDay(filing, document), "2026-03-31");
  document.tables = [table([["", ["As at 31 March", 1, 3]], ["", "2026", "2025"], ["Number of shops", "10", "9"]])];
  assert.deepEqual(factsOf(filing, document, "1231").map((f) => f.end), ["2026-03-31", "2025-03-31"]);
});

test("a hostile large document finishes quickly", () => {
  const long = `${"(".repeat(3000)}${"1 ".repeat(1000)}`;
  const rows = Array.from({ length: 400 }, () => [long.slice(0, 400), "1".repeat(400), "2025"]);
  const document: ReadDocument = { tables: Array.from({ length: 40 }, () => table(rows, long)), text: Array.from({ length: 300 }, () => `our ${"a ".repeat(1400)}MAU reached `) };
  const start = Date.now();
  factsOf({ key: "a", form: "final", filed: "2026-03-20", url: "", title: "", reported: "2025-12-31" }, document, "1231");
  assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms`);
});

test("a count in a table of money, or at the start of a period, is left out; openings are a period's figure", () => {
  const money = table([["", "2025", "2024"], ["", "HK$ million", "HK$ million"], ["Department stores", "1,461", "1,548"]]);
  assert.deepEqual(tableFacts([money], year), []);
  const movement = table([["", ["As at 28 February", 1, 3]], ["", "2026", "2025"], ["At the beginning of the year: stores", "5,020", "6,144"], ["Opening of new stores", "201", "258"], ["Number of stores", "4,360", "5,020"]]);
  assert.deepEqual(brief(tableFacts([movement], { filed: "2026-05-20", form: "final", reported: "2026-02-28", yearEndMonth: 2 })), ["Number of stores|count|0|2026-02-28|4360", "Number of stores|count|0|2025-02-28|5020"]);
});

test("a column of units gives the scale, whatever the quotation mark", () => {
  const facts = tableFacts([table([["", "", ["For the year ended 31 December", 2, 4]], ["", "Unit", "2025", "2024"], ["Revenue passengers carried", "‘000", "28,871", "22,827"]])], year);
  assert.deepEqual(brief(facts), ["Revenue passengers carried|count|12|2025-12-31|28871000", "Revenue passengers carried|count|12|2024-12-31|22827000"]);
});

test("a part of the line above, and one name over two figures, are left out", () => {
  const parts = table([...YEARS, ["Stores in Hong Kong", "30", "31"], ["– Directly operated stores", "21", "18"]]);
  assert.deepEqual(brief(tableFacts([parts], year)).map((f) => f.split("|")[0]), ["Stores in Hong Kong", "Stores in Hong Kong"]);
  const twice = table([...YEARS, ["Partner stores", "30", "31"], ["Partner stores", "7", "8"]]);
  assert.deepEqual(tableFacts([twice], year), []);
  // Two tables of one document that disagree are as ambiguous as two rows of one.
  const other = table([...YEARS, ["Partner stores", "7", "8"]]);
  assert.deepEqual(tableFacts([table([...YEARS, ["Partner stores", "30", "31"]]), other], year), []);
});

test("a column's own year beats the year in a phrase over several columns", () => {
  const facts = tableFacts([table([["", ["For the year ended 31 December 2025", 1, 3]], ["", "2025", "2024"], ["Number of customers", "300", "200"]])], year);
  assert.deepEqual(brief(facts), ["Number of customers|count|0|2025-12-31|300", "Number of customers|count|0|2024-12-31|200"]);
});

test("a title that gives both ends of a period is dated by the last", () => {
  assert.equal(titleDate("Announcement of Annual Results from 1 January 2025 to 31 December 2025"), "2025-12-31");
});

test("a footnote mark goes, a figure that is part of a name stays", () => {
  assert.equal(cleanLabel("CET1 capital adequacy ratio(4)"), "CET1 capital adequacy ratio");
  assert.equal(cleanLabel("- Common Equity Tier 1"), "Common Equity Tier 1");
  assert.equal(cleanLabel("Non-performing loan ratio1"), "Non-performing loan ratio");
});

test("columns headed by a currency hold money, not counts", () => {
  const sales = table([["", "2025", "2024"], ["", "RMB", "RMB"], ["Delivery orders", "2,009,288", "1,719,832"]]);
  assert.deepEqual(tableFacts([sales], year), []);
});

const shops = (...rows: (string | [string, number, number])[][]) => table([...YEARS, ...rows]);
const names = (tables: GridTable[], context = year) => [...new Set(tableFacts(tables, context).map((f) => f.label))];

test("a year alone, without its day, dates nothing", () => {
  assert.deepEqual(tableFacts([table([["", "2025", "2024"], ["Number of stores", "10", "9"]])], year), []);
  // The title just above the table may give the day.
  assert.equal(tableFacts([table([["", "2025", "2024"], ["Number of stores", "10", "9"]], "Stores as at 31 December")], year).length, 2);
});

test("half a year of a year is not a year", () => {
  assert.deepEqual(readHeading("The first half of the year ended 30 June 2026").flows, [6]);
});

test("a heading is dropped when it only sorts, kept when it names a part, else the row goes", () => {
  assert.deepEqual(names([shops(["KEY OPERATING DATA"], ["Number of stores", "10", "9"])]), ["Number of stores"]);
  assert.deepEqual(names([shops(["Mobile business"], ["Number of subscribers", "10", "9"])]), ["Mobile: Number of subscribers"]);
  assert.deepEqual(names([shops(["Sunrise Holdings"], ["Number of stores", "10", "9"])]), []);
  // The same name under two headings shows that they separate parts.
  assert.deepEqual(names([shops(["Sunrise"], ["Number of stores", "10", "9"], ["Moonlight"], ["Number of stores", "3", "2"])]), ["Sunrise: Number of stores", "Moonlight: Number of stores"]);
  // A row that only names its part isn't a measure by itself.
  assert.deepEqual(names([shops(["Number of stores"], ["Hong Kong", "10", "9"])]), []);
});

test("a tier under a heading of capital ratios is named by both", () => {
  assert.deepEqual(names([shops(["Capital adequacy ratios"], ["Tier 1", "15.1%", "14.0%"])]), ["Tier 1 capital ratio"]);
});

test("labels cut off, run together or holding a figure are left out", () => {
  for (const label of ["number of stores", "NumberOfStores in CapitalZone", "Stores serving 2.5 million", "Number of stores (Hong Kong"]) assert.deepEqual(names([shops([label, "10", "9"])]), [], label);
});

test("money needs the report's own currency, stated", () => {
  const sales = (note: string, label: string) => table([["", ["For the year ended 31 December 2025", 1, 2]], ["", [note, 1, 2]], [label, "5"]]);
  const report = sales("(RMB million)", "Contracted sales");
  assert.deepEqual(names([report]), ["Contracted sales (RMB)"]);
  assert.deepEqual(names([report, report, sales("(million)", "Gross merchandise value (US$)")]), ["Contracted sales (RMB)"]);
  assert.deepEqual(names([sales("(million)", "Gross merchandise value")]), []);
});

test("a volume needs its unit, and a ratio or a count of directors is not the measure", () => {
  assert.deepEqual(names([shops(["Coal sales volume", "10", "9"], ["Coal production", "10", "9"])]), []);
  assert.deepEqual(names([shops(["Coal sales volume (tonnes)", "10", "9"])]), ["Coal sales volume (tonnes)"]);
  assert.deepEqual(names([shops(["ATK per employee", "10", "9"], ["Number of board members", "10", "9"], ["Fuel consumption per million ATK (Barrels)", "10", "9"])]), []);
});

test("an average over a period is not a count on its last day", () => {
  assert.equal(tableFacts([shops(["Average MAUs (thousands)", "10", "9"])], year)[0].months, 12);
});

test("a count under a note with exceptions, or with an unexplained fraction, is left out", () => {
  assert.deepEqual(names([table([["", ["As at 31 December 2025", 1, 2]], ["", ["(in thousands, except store data)", 1, 2]], ["Number of stores", "10"]])]), []);
  assert.deepEqual(names([shops(["Number of stores", "1.5", "1.2"])]), []);
});

test("one company of the group, and a broker's own risk ratios, are left out", () => {
  const ratios = (before: string, ...rows: (string | [string, number, number])[][]) => table([["", "31 December 2025"], ...rows], before);
  assert.deepEqual(names([ratios("Indicators of the Parent Company", ["Liquidity coverage ratio", "150%"])]), []);
  assert.deepEqual(names([ratios("", ["Risk coverage ratio", "300%"], ["Liquidity coverage ratio", "150%"], ["Net stable funding ratio", "130%"])]), []);
});

test("a half-year report has no whole year ending on its own date", () => {
  const t = table([["", ["For the twelve months ended 30 June 2026", 1, 2]], ["", "30 June 2026"], ["Passenger load factor (%)", "80.1"]]);
  assert.deepEqual(tableFacts([t], { ...quarter, form: "interim", reported: "2026-06-30" }), []);
});

test("a unit left in the middle of a wrapped label goes to the end, and footnote words go", () => {
  assert.equal(labelUnit("Sales volume of refined oil (million tonnes) products").label, "Sales volume of refined oil products (tonnes)");
  assert.equal(cleanLabel("Number of customers (note 5)"), "Number of customers");
  assert.equal(cleanLabel("NBV of the life companynote 1"), "NBV of the life company");
});

test("one business reads the same whatever its heading calls it", () => {
  assert.deepEqual(names([shops(["Banking business"], ["NPL ratio", "1.1%", "1.2%"])]), ["Banking: NPL ratio"]);
});

test("a price in another money than the report's is left out", () => {
  const said = ["In the third quarter of 2026, the average selling price (ASP) of our smartphones reached US$186."];
  assert.deepEqual(sentenceFacts(said, { ...quarter, currency: "RMB" }), []);
});

test("rows under a heading that names a rate are rates, never a count of stores", () => {
  for (const heading of ["Average daily room rate", "Occupancy rate", "Averagedailyroomrate(inEUR)"]) {
    assert.deepEqual(names([shops([heading], ["Leased hotels", "115", "110"], [heading], ["Leased hotels", "115", "110"])]), [], heading);
  }
});

test("a price per head without the report's currency is left out", () => {
  const report = table([["", ["For the year ended 31 December 2025", 1, 2]], ["", ["(RMB million)", 1, 2]], ["Contracted sales", "5"]]);
  assert.deepEqual(names([report, shops(["RevPAR", "74", "79"], ["Average daily rate (EUR)", "115", "117"], ["ARPU (€)", "10", "9"])]), ["Contracted sales (RMB)"]);
});

test("a table of the stores open long enough to compare isn't the company's stores", () => {
  const compared = table([["", ["Same-hotel data", 1, 3]], ["", "31 December 2025", "31 December 2024"], ["Number of hotels", "10", "9"]]);
  assert.deepEqual(tableFacts([compared], year), []);
});

test("new customers and those who bought are counted over the period", () => {
  const facts = tableFacts([shops(["New customers", "300", "200"], ["Members who had made spending", "40", "30"])], year);
  assert.deepEqual([...new Set(facts.map((f) => f.months))], [12]);
});

test("words run together are not a label", () => {
  assert.deepEqual(names([shops(["Numberofoperatingstores", "10", "9"])]), []);
});

test("rows after a line announcing same-store data are that subset's", () => {
  const data = shops(["Number of hotels", "20", "18"], [["Same-hotel operational data", 1, 3]], ["Number of rooms", "10", "9"]);
  assert.deepEqual(names([data]), ["Number of hotels"]);
});

test("a heading of indicators in per cent gives its rows their unit", () => {
  const ratios = shops(["Profitability indicators (%)"], ["Net interest margin", "1.75", "1.92"]);
  assert.deepEqual(brief(tableFacts([ratios], year)).map((f) => f.split("|").slice(1).join("|")), ["percent|12|2025-12-31|0.0175", "percent|12|2024-12-31|0.0192"]);
});

test("a notice of a meeting is not the year's results", () => {
  const chosen = chooseFilings([row("9", "Final Results", "NOTICE OF 2025 ANNUAL GENERAL MEETING", "20/05/2026"), row("5", "Final Results", "2025 ANNUAL RESULTS", "20/03/2026")]);
  assert.deepEqual(chosen.map((f) => f.key), ["5"]);
});

test("a price for each square metre isn't the price of a product", () => {
  const said = ["In the third quarter of 2026, the average selling price of our users was RMB12,192 per sq.m."];
  assert.deepEqual(sentenceFacts(said, { ...quarter, currency: "RMB" }), []);
});

test("the scale is the unit note's, not one a sentence above the table mentions", () => {
  const said = "Third-party assets amounted to RMB225.94 billion. Unit: RMB in millions, except for percentages";
  const aum = table([["", "31 December 2025"], ["Assets under management", "782,786"]], said);
  assert.deepEqual(tableFacts([aum], year).map((f) => f.value), [782_786_000_000]);
});

test("a count isn't scaled by a note on money in another currency, and a joint venture's isn't the company's", () => {
  const korea = table([["", ["As at 31 December", 1, 3]], ["", "2025", "2024"], ["(In Korean Won million)", "", ""], ["Stores at period end", "95", "114"]]);
  assert.deepEqual(tableFacts([korea], year), []);
  const venture = table([["", "31 December 2025"], ["Number of stores", "95"]], "Table 9: the joint venture's store count");
  assert.deepEqual(tableFacts([venture], year), []);
});

test("rows under revenue are money, and new customers of any kind are counted over the period", () => {
  const revenue = table([...YEARS, ["", ["(RMBinthousands)", 1, 3]], ["Revenues"], ["Services to enterprise customers", "7,270,026", "8,192,714"]]);
  assert.deepEqual(tableFacts([revenue], year), []);
  assert.deepEqual(tableFacts([shops(["New pipeline gas customers", "300", "200"])], year).map((f) => f.months), [12, 12]);
});

test("areas under words about one kind of property need that kind in the name", () => {
  const offices = table([["", "31 December 2025"], ["Contracted GFA (sq.m.)", "2,206"]], "The table below sets forth our GFA of office buildings:");
  assert.deepEqual(tableFacts([offices], year), []);
});

test("a footnote mark inside a label goes", () => {
  assert.equal(cleanLabel("GFA(2) under management"), "GFA under management");
});

test("the end of a note isn't the rest of a label", () => {
  const t = table([...YEARS, ["Quarterly paying users", "10", "9"], ["respectively."]]);
  assert.deepEqual(names([t]), ["Quarterly paying users"]);
});

test("rows of a table counting distributors aren't stores", () => {
  const t = table([["", "31 December 2025"], ["Featured stores", "942"]], "The table sets forth the number of distributors in each type of channel:");
  assert.deepEqual(tableFacts([t], year), []);
});

test("a year's users are an average over it, and a heading stuck into a label drops it", () => {
  assert.deepEqual(tableFacts([shops(["Annual total MAUs", "63", "87"])], year).map((f) => f.months), [12, 12]);
  assert.deepEqual(names([shops(["ARPU periodoflastyear (RMB)", "26", "27"])]), []);
});

test("a spaced thousand is still a scale, and one month's count is left out", () => {
  assert.deepEqual(tableFacts([shops(["Monthly active users (in’ 000)", "19", "55"])], year).map((f) => f.value), [19_000, 55_000]);
  assert.deepEqual(tableFacts([shops(["Paying users during the month", "176", "339"])], year), []);
});

const fact = (label: string, unit: "count" | "percent", value = 1) => ({ label, group: "Operating", unit, value, months: 0 as const, end: "2025-12-31" });

test("only the checked rows of a company pass, under the name that says whose they are", () => {
  const out = checkedKpis("02318", [fact("Banking: NPL ratio", "percent"), fact("Retail customers", "count"), fact("Retail customers", "percent"), fact("Sales agents", "count")]);
  assert.deepEqual(out.map((f) => f.label), ["Ping An Bank: Non-performing loan ratio", "Ping An Bank: Retail customers"]);
  assert.deepEqual(checkedKpis("99999", [fact("Retail customers", "count")]), []);
});

test("a company nobody has checked is flagged, and its document isn't fetched", async () => {
  const fetchImpl = async () => { throw new Error("fetched"); };
  const reading = await hkexKpis.read({ key: "a", form: "final", filed: "2026-01-01", url: "https://www1.hkexnews.hk/listedco/listconews/a.pdf", title: "" }, { code: "99999", fiscalYearEnd: "1231" }, { ledger: null, fetchImpl });
  assert.deepEqual(reading, { filed: "2026-01-01", facts: [], unchecked: true });
  assert.equal(hasCheckedKpis("00700"), true);
  assert.equal(hasCheckedKpis("toString"), false);
});

test("a subsidiary's figure under the group's label is left out", () => {
  const fact = (value: number) => ({ label: "Number of retail customers", group: "Customers", unit: "count" as const, value, months: 0 as const, end: "2024-12-31" });
  assert.deepEqual(checkedKpis("02318", [fact(242_470_000), fact(125_537_900)]).map((f) => f.value), [242_470_000]);
});
