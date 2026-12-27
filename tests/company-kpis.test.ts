// Company KPIs: read from the tables of releases and reports, joined over time, and checked against danger lines.
import assert from "node:assert/strict";
import { test } from "node:test";
import { discussionOf, fiscalQuarterOf, kpiFacts, plainLabel, readHeading, scanGrid } from "../src/lib/research/history/kpi-tables";
import { kpiSentences } from "../src/lib/research/history/kpi-sentences";
import { exhibitNames, hasOwnKpis, joinKpis, kpisData, periodicReports, readKpiFiling, reportsResults, resultsReleases, yearEndOf } from "../src/lib/financials/kpis";
import { FinancialsEngine, withNewerQuarters } from "../src/lib/financials/metrics";
import { checkCompanyKpis, inUnitOf, matchKpi } from "../src/lib/research/monitoring/company-kpis";
import type { Calendar } from "../src/lib/financials/dataset";
import type { FinancialsData } from "../src/lib/financials/types";
import type { MonitorItemResult } from "../src/lib/research/monitoring/monitor-score";

type C = string | [string, number] | [string, number, number];
const table = (before: string, rows: C[][]) => `<p>${before}</p><table>${rows.map((r) => `<tr>${r.map((c) => { const [text, span = 1, down = 1] = typeof c === "string" ? [c] : c; return `<td colspan="${span}" rowspan="${down}">${text}</td>`; }).join("")}</tr>`).join("")}</table>`;
const q3 = { filed: "2026-11-04", fiscalYearEnd: "1231" };
const read = (html: string, context = q3) => Object.fromEntries([...Map.groupBy(kpiFacts(html, context), (f) => f.label)].map(([label, facts]) => [label, { unit: facts[0].unit, ...Object.fromEntries(facts.map((f) => [`${f.months}|${f.end}`, f.value])) }])) as Record<string, any>;

test("a release's highlights table gives its KPIs, with units, and leaves out changes and statement lines", () => {
  const got = read(table("Financial and Operational Highlights", [
    ["", ["Three Months Ended September 30,", 4], ["", 2]],
    [["(In millions, except percentages)", 1], ["2025", 2], ["2026", 2], ["% Change", 2]],
    ["Monthly Active Consumers (“MAPCs”) (1)", ["189", 2], ["215", 2], "14", "%"],
    ["Gross Bookings", "$", "49,740", "$", "59,819", "20", "%"],
    ["Revenue", "$", "13,467", "$", "14,766", "10", "%"],
    ["Take rate", "27.1", "%", "24.7", "%", "", ""],
  ]));
  assert.deepEqual(got, {
    "Monthly Active Consumers": { unit: "count", "3|2025-09-30": 189e6, "3|2026-09-30": 215e6 },
    "Gross Bookings": { unit: "money", "3|2025-09-30": 49.74e9, "3|2026-09-30": 59.819e9 },
    "Take rate": { unit: "percent", "3|2025-09-30": 0.271, "3|2026-09-30": 0.247 },
  });
});

test("year-to-date columns are skipped, full years are kept, and dollars in thousands don't scale people", () => {
  const got = read(table("Key operating metrics ($ in thousands)", [
    ["", ["Three Months Ended", 2], ["Twelve Months Ended", 1], ["Six Months Ended", 1]],
    ["", "December 31, 2025", "December 31, 2024", "December 31, 2025", "December 31, 2025"],
    ["Members", "13,651,002", "10,127,323", "13,651,002", "13,651,002"],
    ["Average revenue per member", "$74.10", "$71.02", "$290.00", "$150.00"],
  ]), { filed: "2026-01-30", fiscalYearEnd: "1231" });
  assert.deepEqual(got.Members, { unit: "count", "3|2025-12-31": 13651002, "3|2024-12-31": 10127323, "12|2025-12-31": 13651002 });
  assert.equal(got["Average revenue per member"].unit, "perUnit");
  assert.equal(got["Average revenue per member"]["12|2025-12-31"], 290);
});

test("quarter names follow the fiscal year only when the newest one is the quarter reported", () => {
  const rows: C[][] = [["", "Q3 FY27", "Q3 FY26", "Change"], ["Comp sales (ex. fuel)<sup>2</sup>", "2.9%", "4.5%", "NP"]];
  assert.deepEqual(read(table("Results", rows), { filed: "2026-11-19", fiscalYearEnd: "0131" })["Comp sales (ex. fuel)"], { unit: "percent", "3|2026-10-31": 0.029, "3|2025-10-31": 0.045 });
  assert.deepEqual(read(table("Results", rows), { filed: "2026-08-19", fiscalYearEnd: "0131" }), {}, "a quarter that isn't over can't be reported");
});

test("cells that reach over rows and columns keep figures under their own heading", () => {
  const got = read(table("Results", [
    [["Third Quarter Operating Results", 2, 2], ["Thirteen Weeks Ended", 2], "Change"],
    ["October 31, 2026", "November 1, 2025", "%"],
    [["Comparable sales", 2], "0.5%", "(0.9)%", "1.4%"],
  ]), { filed: "2026-12-08", fiscalYearEnd: "0131" });
  assert.deepEqual(got["Comparable sales"], { unit: "percent", "3|2026-10-31": 0.005, "3|2025-11-01": -0.009 });
  assert.deepEqual(scanGrid(table("x", [[["a", 1, 2], "b"], ["c"]]))[0].rows[1], [{ text: "c", from: 1, to: 2 }]);
});

test("a name used twice is told apart by its section or its table, and one that can't be is left out", () => {
  const head: C[] = ["", "September 30, 2026", "September 30, 2025"];
  const sections = read(table("Summary operating data", [head, [["Copper (millions of pounds)", 3]], ["Production", "832", "912"], [["Gold (thousands of ounces)", 3]], ["Production", "234", "287"]]));
  assert.deepEqual(sections["Copper: Production (pounds)"], { unit: "count", "0|2026-09-30": 832e6, "0|2025-09-30": 912e6 });
  assert.equal(sections["Gold: Production (ounces)"]["0|2026-09-30"], 234e3);
  const tables = read(table("Consolidated operating data", [head, ["Stores open", "120", "110"]]) + table("Canada", [head, ["Stores open", "20", "15"]]));
  assert.deepEqual(Object.keys(tables), ["Stores open", "Canada: Stores open"]);
  assert.deepEqual(read(table("Operating data", [head, ["Orders", "20", "15"], ["Orders", "30", "25"]])), {});
});

test("the unit comes from the table, not from a sentence before it, and an exception note is kept", () => {
  const head: C[] = ["", "September 30, 2026", "September 30, 2025"], quarter: C[] = ["", ["Three Months Ended", 2]];
  const prose = read(table("ARR grew by $4.2 million. Annual recurring revenue", [quarter, head, ["ARR (in thousands)", "$10,822", "$15,813"]]));
  assert.equal(prose["ARR"]["3|2026-09-30"], 10_822_000);
  const except = read(table("Key metrics (in thousands, except units)", [quarter, head, ["Revenue", "$90,100", "$88,000"], ["Portable units sold", "51,900", "49,000"]]));
  assert.equal(except["Portable units sold"]["3|2026-09-30"], 51_900);
  const per = read(table("Key metrics (in thousands, except average order value and orders per active customer)", [quarter, head, ["Orders delivered", "3,978", "1,254"]]));
  assert.equal(per["Orders delivered"]["3|2026-09-30"], 3_978_000);
  const own = read(table("Operating data", [quarter, head, ["Silver produced ('000 oz)", "1,661", "2,409"]]));
  assert.equal(Object.values(own)[0]["3|2026-09-30"], 1_661_000);
});

test("lines that add up to a dollar total are money, and are not shown as counts", () => {
  const rows: C[][] = [["", ["As of", 2]], ["(in thousands)", "September 30, 2026", "September 30, 2025"], ["Annual recurring revenue"], ["Customers with less than $50,000", "$43,212", "$42,100"], ["Customers with $50,000 or more", "410,208", "401,148"], ["Total", "$453,420", "$443,248"]];
  const got = read(table("Operating metrics", rows));
  assert.ok(Object.values(got).every((g) => g.unit !== "count"), JSON.stringify(got));
});

test("a year over days, one row above the other, dates each column", () => {
  const got = read(table("Selected ratios", [["", ["Three Months Ended", 3]], ["", ["2026", 2], "2025"], ["", "September 30", "June 30", "September 30"], ["Net interest margin", "3.70%", "3.83%", "4.10%"]]));
  assert.deepEqual(got["Net interest margin"], { unit: "percent", "3|2026-09-30": 0.037, "3|2026-06-30": 0.0383, "3|2025-09-30": 0.041 });
});

test("tables split by division, statements and guidance give nothing", () => {
  const months: C[] = ["", ["Three Months Ended September 30, 2026", 3]];
  assert.deepEqual(read(table("Operating data", [months, ["", "Coal", "Rail", "Total"], ["Tons sold", "8.2", "2.4", "10.6"]])), {});
  assert.deepEqual(read(table("Consolidated Statements of Operations", [["", "September 30, 2026"], ["Subscription members fees", "$ 500,000,000"]])), {});
  assert.deepEqual(read(table("2026 guidance", [["", "Q4 2026"], ["Active customers", "500"]])), {});
});

test("headings and labels are read as written", () => {
  assert.equal(readHeading("Nine Months Ended September 30, 2026"), null);
  assert.equal(readHeading("2Q26 $ O/(U)"), null);
  assert.deepEqual(readHeading("Sept. 30, 2025"), { months: null, date: "2025-09-30", quarter: null, year: null });
  assert.deepEqual(readHeading("3Q26"), { months: 3, date: null, quarter: { quarter: 3, year: 2026 }, year: null });
  assert.equal(plainLabel("Total postpaid accounts (1)(2):"), "Total postpaid accounts");
});

test("only management's discussion is read from a 10-Q", () => {
  const filler = `<p>${"text ".repeat(8000)}</p>`, head: C[] = ["", "September 30, 2026", "September 30, 2025"];
  const html = `Item 2. Management's Discussion and Analysis of Financial Condition 20 Item 3. Quantitative and Qualitative Disclosures 40 ${table("Notes: key metrics", [head, ["Leased vehicles", "5", "6"]])}${filler}
    <p>Item 2. Management's Discussion and Analysis of Financial Condition</p>${filler}${table("Key Business Metrics", [head, ["Funded customers", "28", "27"]])}<p>Item 3. Quantitative and Qualitative Disclosures</p>`;
  assert.ok(!discussionOf(html).includes("Leased vehicles"));
  assert.deepEqual(kpiFacts(discussionOf(html), { ...q3, report: true }).map((f) => f.label), ["Funded customers", "Funded customers"]);
});

const fact = (label: string, end: string, value: number, months: 0 | 3 | 12 = 3) => ({ label, group: "Customers and users", unit: "count" as const, value, months, end });

test("a renamed figure stays one series, a restated value wins, and a chance match stays apart", () => {
  const rows = joinKpis([
    { filed: "2026-05-01", facts: [fact("Active clients", "2026-03-31", 1234567), fact("Active clients", "2025-03-31", 1100001), fact("Branches", "2026-03-31", 50)] },
    { filed: "2027-05-01", facts: [fact("Active customers", "2027-03-31", 1300000), fact("Active customers", "2026-03-31", 1234567), fact("Vans", "2026-03-31", 50)] },
    { filed: "2027-08-01", facts: [fact("Active customers", "2027-06-30", 1310000), fact("Active customers", "2027-03-31", 1299000)] },
  ]);
  assert.deepEqual(rows.map((r) => r.label), ["Active customers", "Vans", "Branches"]);
  assert.deepEqual([...rows[0].points.values()].map((p) => [p.end, p.value]).sort(), [["2025-03-31", 1100001], ["2026-03-31", 1234567], ["2027-03-31", 1299000], ["2027-06-30", 1310000]]);
});

const calendar: Calendar = { yearEnds: [], place: (end) => ({ year: Number(end.slice(0, 4)), quarter: Math.ceil(Number(end.slice(5, 7)) / 3) }) };

test("the page gets quarters and years, including a quarter whose report isn't filed yet", () => {
  const data = kpisData([{ filed: "2026-11-01", facts: [fact("Members", "2025-12-31", 10, 0), fact("Members", "2026-09-30", 12, 0), fact("Orders", "2025-12-31", 99, 12), fact("Orders", "2025-12-31", 30)] }], calendar, "releases");
  assert.deepEqual(data.a, { "kpi:members": { 2025: 10 }, "kpi:orders": { 2025: 99 } });
  assert.equal(data.q["kpi:orders"]["2025-4"], 30);
  const statements = { annual: ["2025"], quarters: ["2025-3", "2025-4", "2026-1", "2026-2"], annualEnds: [], quarterEnds: ["", "", "", ""], sections: { income: [], balance: [], cash: [], segments: [], kpis: [] }, a: {}, q: { rev: [1, 2, 3, 4] }, priceA: [], priceQ: [], template: "company" } as unknown as FinancialsData;
  const wider = withNewerQuarters(statements, data);
  assert.deepEqual([wider.quarters.at(-1), wider.q.rev.length, statements.quarters.length], ["2026-3", 5, 4]);
  assert.deepEqual(new FinancialsEngine(wider, null, data).series("q", "l:kpi:members")!.values, [null, 10, null, null, 12]);
  assert.match(kpisData([], calendar, "releases").note!, /no operating figures/);
  assert.equal(hasOwnKpis([{ filed: "x", facts: [{ ...fact("Adjusted EBITDA", "2026-09-30", 1), group: "Adjusted results" }] }]), false);
});

const submissions = { fiscalYearEnd: "0901", filings: { recent: { form: ["8-K", "8-K", "10-Q", "10-K"], items: ["2.02,9.01", "5.02", "", ""], filingDate: ["2026-11-04", "2026-10-01", "2026-08-05", "2025-12-05"], reportDate: ["2026-11-04", "2026-10-01", "2026-06-30", "2025-09-30"], accessionNumber: ["0000000001-26-000004", "0000000001-26-000003", "0000000001-26-000002", "0000000001-25-000001"], primaryDocument: ["a.htm", "b.htm", "c.htm", "d.htm"] } } };

test("the results release is found, its exhibits are read, and the year end comes from the annual report", async () => {
  assert.deepEqual(resultsReleases(submissions).map((f) => f.accession), ["0000000001-26-000004"]);
  assert.deepEqual(periodicReports(submissions).map((f) => f.form), ["10-Q", "10-K"]);
  assert.equal(yearEndOf(submissions), "0930");
  const row = (type: string, name: string) => `<tr><td>${type}</td><td><a href="/Archives/x/${name}">${name}</a></td></tr>`;
  const index = `<table>${row("8-K", "a.htm")}${row("EX-99.1", "release.htm")}${row("EX-99.2", "../../../evil.htm")}${row("EX-99.3", "deck.pdf")}</table>`;
  assert.deepEqual(exhibitNames(index), ["release.htm", "evil.htm"], "only a bare file name is used");
  const asked: string[] = [];
  const got = await readKpiFiling("0000000001", resultsReleases(submissions)[0], "0930", async (url) => { asked.push(url); return new Response(url.endsWith("index.html") ? index.replace(row("EX-99.2", "../../../evil.htm"), "") : table("Operating data", [["", "September 30, 2026"], ["Stores open", "12"]])); }, "t");
  assert.deepEqual(asked.map((u) => u.split("/").at(-1)), ["0000000001-26-000004-index.html", "release.htm"]);
  assert.deepEqual(got.facts.map((f) => [f.label, f.value, f.end]), [["Stores open", 12, "2026-09-30"]]);
});

test("monitoring checks a KPI the statements don't hold, only from a newer filing and in the same unit", () => {
  const series = joinKpis([{ filed: "2026-11-04", facts: [fact("Members", "2026-09-30", 17e6, 0), { ...fact("Net interest margin", "2026-09-30", 0.0614), unit: "percent" as const }] }]);
  const open = (kpi: string): MonitorItemResult => ({ kpi, metric_key: null, status: "not_checkable", value: null, period: null, bear_threshold: 1, bull_threshold: null, reason: "none" });
  const items = [{ kpi: "Total members", metric_key: "total_members", unit: "millions", bear_threshold: 18 }, { kpi: "NIM", metric_key: "net_interest_margin", unit: "%", bear_threshold: 5.5 }, { kpi: "Member growth", metric_key: "member_growth", unit: "%", bear_threshold: 10 }];
  const results = items.map((i) => open(i.kpi)), got = checkCompanyKpis(items, results, series, "2026-08-01");
  assert.deepEqual(got.map((r) => [r.status, r.value]), [["danger", 17], ["healthy", 6.14], ["not_checkable", null]]);
  assert.deepEqual(checkCompanyKpis(items, results, series, "2026-11-04"), results);
  assert.equal(matchKpi({ kpi: "Members", segment: "Lending" }, series), null);
  assert.equal(inUnitOf({ unit: "USD millions" }, "count", 5e6), null);
});

const said = (text: string, context: Parameters<typeof kpiSentences>[1] = q3, tables: Parameters<typeof kpiSentences>[2] = []) => Object.fromEntries(kpiSentences([`<h2>Third Quarter 2026 Highlights</h2>${text.split("|").map((t) => `<p>${t}</p>`).join("")}`], context, tables).map((f) => [f.label, f.value]));

test("figures given only in sentences are read when the sentence settles what, when and how much", () => {
  assert.deepEqual(said("Backlog grew 7% sequentially to $482 million|Third quarter book-to-bill ratio was 1.3x|Net retention rate (NRR) was 112%, compared to 109% a year ago"), { Backlog: 482e6, "Book-to-bill ratio": 1.3, "Net revenue retention": 1.12 });
  assert.deepEqual(said("Comparable store sales decreased 2.9% compared to the prior year|The Company ended the third quarter with 175 stores in 22 states."), { "Comparable sales growth": -0.029, Stores: 175 });
  assert.deepEqual(said("The Company ended the third quarter with a record $742 million in backlog, compared with $336 million at June 30, 2026|There was a 6.2 percent decline in comparable sales."), { Backlog: 742e6, "Comparable sales growth": -0.062 });
  assert.deepEqual(said("Net sales decreased 2.8% with a decrease in organic net sales of 3.1%."), { "Organic revenue growth": -0.031 });
});

test("sentences about a part, another period, a plan or an unclear amount are left out", () => {
  for (const text of [
    "We expect backlog of $500 million by year end", "Backlog for the marine segment was $12 million", "U.S. same-restaurant sales decreased 5.7%", "Marine backlog was $40 million",
    "Bookings for the nine months ended September 30, 2026 were $90 million", "Second quarter bookings were $30 million", "Backlog was $76.4 million as of December 31, 2025",
    "We closed the quarter with 1,851 customers with $100,000 or greater in ACV", "The average price of the homes in backlog was $517,900", "Backlog increased 12%", "Backlog was $40 million|Backlog was $55 million",
    "Take 5 had a strong third quarter, with same store sales up 4.9%",
  ]) assert.deepEqual(said(text), {}, text);
  assert.deepEqual(said("Backlog was $482 million", q3, [{ label: "Total backlog", group: "x", unit: "money", value: 481.7e6, months: 0, end: "2026-09-30" }]), {}, "a table's figure wins");
  assert.equal(hasOwnKpis([{ filed: "x", facts: kpiSentences(["<p>Third quarter backlog was $482 million</p>"], q3, []) }]), false, "the reports are still read when only sentences were found");
  assert.equal(fiscalQuarterOf({ filed: "2026-11-04", fiscalYearEnd: "0630" }, "2026-09-30"), 1);
});

const list = (rows: [form: string, items: string, filed: string, size?: number][]) => ({ filings: { recent: { form: rows.map((r) => r[0]), items: rows.map((r) => r[1]), filingDate: rows.map((r) => r[2]), reportDate: rows.map((r) => r[2]), accessionNumber: rows.map((_, i) => `0000000001-26-00000${i}`), primaryDocument: rows.map(() => "a.htm"), size: rows.map((r) => r[3] ?? 0) } } });
test("releases from years ago aren't the latest, and ones filed under another item or form are found", () => {
  const picked = (rows: Parameters<typeof list>[0]) => resultsReleases(list(rows)).map((f) => [f.form, f.filed, !!f.unsure]);
  assert.deepEqual(picked([["10-Q", "", "2026-11-05"], ["8-K", "8.01,9.01", "2026-11-04"], ["8-K", "5.02,9.01", "2026-09-20"], ["8-K", "2.02,9.01", "2016-02-01"]]), [["8-K", "2026-11-04", true]]);
  assert.deepEqual(picked([["6-K", "", "2026-11-05", 400_000], ["6-K", "", "2026-10-05", 9_000], ["20-F", "", "2026-03-05", 9_000_000]]), [["6-K", "2026-11-05", true]]);
  assert.deepEqual(picked([["10-Q", "", "2026-11-05"], ["8-K", "2.02", "2026-11-04"], ["8-K", "7.01,9.01", "2026-11-04"]]), [["8-K", "2026-11-04", false]]);
  const row = (type: string, name: string) => `<tr><td>${type}</td><td><a href="/x/${name}">${name}</a></td></tr>`;
  assert.deepEqual([[["8-K", "a.htm"], ["EX-99.PRESSRELEASE", "b.htm"]], [["8-K", "a.htm"], ["EX-10.1", "c.htm"], ["EX-101.SCH", "d.htm"]], [["6-K", "a.htm"]]].map((rows) => exhibitNames(rows.map(([t, n]) => row(t, n)).join(""))), [["b.htm"], ["c.htm"], ["a.htm"]]);
  assert.equal(reportsResults("<p>Acme Reports Third Quarter 2026 Results</p>"), true);
  assert.equal(reportsResults("<p>Acme appoints a new director</p>"), false);
});

test("a foreign interim report's statements aren't taken for counts", () => {
  const html = table("Condensed statements of financial position. Amounts in USD '000", [["", "September 30, 2026"], ["Vessels, net", "662,748"], ["Vessels held for sale", "19,145"], ["Total assets", "912,000"], ["Total liabilities", "300,000"]]) + table("Fleet operating data", [["", "Q3 2026"], ["Operating days", "1,196"], ["Average number of vessels", "13.0"]]);
  assert.deepEqual(kpiFacts(html, { ...q3, foreign: true }).map((f) => [f.label, f.value]), [["Operating days", 1196], ["Average number of vessels", 13]]);
});

test("customers listed under revenue are revenue, and a value a thousand times off its series is dropped", () => {
  const html = table("", [["", "Three months ended September 30, 2026"], ["Revenue:", ""], ["SaaS", "$ 14,000"], ["Legacy customers:", ""], ["Total legacy customers", "7,504"], ["Total revenue", "$ 21,504"]]);
  assert.ok(!kpiFacts(html, q3).some((f) => /legacy/i.test(f.label)));
  const [row] = joinKpis(["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"].map((end, i) => ({ filed: end, facts: [fact("Tons sold", end, i === 2 ? 5100 : 5e6 + i)] })));
  assert.deepEqual([...row.points.values()].map((p) => p.end), ["2026-09-30", "2026-03-31", "2025-12-31"]);
});

test("figures in a table of thousands keep their own size and kind", () => {
  const q = ["", "Three months ended September 30, 2026", "Three months ended September 30, 2025"];
  const got = read(table("Key operating metrics (in thousands, except per share amounts)", [q, ["Marketplace GMV", "$ 2.7 billion", "$ 2.5 billion"], ["Patient visits", "1,682,637", "1,554,210"], ["Tangible book value", "$ 15.46", "$ 14.10"], ["Loans originated", "$ 5,200", "$ 4,900"], ["New light-duty vehicles", "74,496", "49,606"], ["Fuel gallons sold", "238,622", "220,220"], ["Occupancy", "1,058", "3.7%"]]));
  assert.equal(got["Marketplace GMV"]["3|2026-09-30"], 2.7e9);
  assert.equal(got["Patient visits"]["3|2026-09-30"], 1682637);
  assert.deepEqual([got["Tangible book value"].unit, got["Tangible book value"]["3|2026-09-30"]], ["perUnit", 15.46]);
  assert.equal(got["Fuel gallons sold"]["3|2026-09-30"], 238622000);
  assert.ok(!("New light-duty vehicles" in got) && !("Occupancy" in got));
});
