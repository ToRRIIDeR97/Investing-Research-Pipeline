// Foreign filers' figures from 6-K and 20-F documents: nothing is read unless its measure, unit and period are written.
import assert from "node:assert/strict";
import { test } from "node:test";
import { annualDiscussion, foreignFacts, foreignReport } from "../src/lib/financials/kpi-foreign";
import { checkedKpis } from "../src/lib/financials/kpi-foreign-checked";
import { columnPeriod } from "../src/lib/financials/kpi-foreign-periods";
import { exhibitNames, joinKpis, kpisData, readKpiFiling, resultsReleases } from "../src/lib/financials/kpis";

const table = (before: string, rows: string[][]) => `<p>${before}</p><table>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
const year = { filed: "2026-11-04", fiscalYearEnd: "1231" };
const quarters = ["", "Three months ended September 30, 2026", "Three months ended September 30, 2025"];
const read = (html: string) => Object.fromEntries([...Map.groupBy(foreignFacts([html], year), (f) => f.label)].map(([label, all]) => [label, Object.fromEntries(all.map((f) => [`${f.months}|${f.end}`, f.value]))])) as Record<string, Record<string, number>>;
const labels = (html: string) => Object.keys(read(html));

test("a column's heading gives its period, and a heading in doubt gives none", () => {
  const period = (words: string) => columnPeriod(words, year);
  assert.deepEqual(period("Three months ended 30 September 2026"), { months: 3, end: "2026-09-30" });
  assert.deepEqual(period("Year ended 31.12.2025"), { months: 12, end: "2025-12-31" });
  assert.deepEqual(period("3Q26"), { months: 3, end: "2026-09-30" });
  assert.deepEqual(period("1Q (2025/4-6)"), { months: 3, end: "2025-06-30" });
  assert.deepEqual(period("As of June 30, 2026"), { months: 0, end: "2026-06-30" });
  for (const words of ["Nine months ended September 30, 2026", "% change", "9M26", "Forecast 2026", "2026", "September 30, 2026 December 31, 2025", "Q4 2026"]) assert.equal(period(words), null, words);
  assert.equal(columnPeriod("3Q26", { ...year, fiscalYearEnd: "0331" }), null);
});

test("listed measures with a stated unit are read, in full units", () => {
  const got = read(table("Operating highlights", [quarters, ["Sales volume (thousand hl)", "500", "400"], ["Load factor", "82.5%", "80.0%"], ["Total subscribers (thousands)", "2,500", "2,400"]]) + table("Staff", [quarters, ["Number of employees", "9,000", "8,000"]]));
  assert.deepEqual(got["Sales volume (hl)"], { "3|2026-09-30": 500e3, "3|2025-09-30": 400e3 });
  assert.equal(got["Load factor"]["3|2026-09-30"], 0.825);
  assert.equal(got["Number of employees"]["0|2026-09-30"], 9000);
  assert.equal(got["Total subscribers"]["0|2026-09-30"], 2.5e6);
});

test("anything not on the list, or without its unit, is left out", () => {
  assert.deepEqual(labels(table("Summary", [quarters,
    ["Adjusted EBITDA margin", "30%", "29%"], ["Revenue per user (R$)", "3", "2"], ["Trade receivables from customers", "10", "9"], ["Sales volume", "900,000", "800,000"],
    ["Active customers", "8,139", "8,089"], ["Industry vehicle sales (units)", "900", "800"], ["Customer deposits", "700,000", "600,000"], ["Wireless penetration of subscribers", "7,000,000", "6,000,000"],
  ])), []);
});

test("a count is never read under a money heading, and money only for a few measures with their currency", () => {
  const got = read(table("Highlights (R$ million)", [quarters, ["Active clients", "1,200,000", "1,100,000"], ["Total payment volume", "1,200", "1,000"], ["Net revenue", "500", "400"]]));
  assert.deepEqual(Object.keys(got), ["Total payment volume (R$)"]);
  assert.equal(got["Total payment volume (R$)"]["3|2026-09-30"], 1.2e9);
});

test("values that don't line up with the headings drop their line", () => {
  assert.deepEqual(labels(table("Operating data", [quarters, ["Number of stores", "90"], ["Number of employees", "9", "8", "7"]])), []);
});

test("a flow needs a period, a segment is named, and two values for one name leave it out", () => {
  assert.deepEqual(labels(table("Operating data", [["", "September 30, 2026", "September 30, 2025"], ["Sales volume (tonnes)", "500,000", "400,000"]])), []);
  assert.deepEqual(labels(table("Operating data", [quarters, ["Example Trust Bank"], ["Total capital ratio", "17.5%", "17.0%"]])), ["Example Trust Bank: Total capital ratio"]);
  const two = table("A", [quarters, ["Number of stores", "90", "80"]]) + table("B", [quarters, ["Number of stores", "19", "18"]]);
  assert.deepEqual(labels(two), []);
});

test("the notes are not read, and market totals followed by market shares are not", () => {
  const filler = `<p>${"word ".repeat(400)}</p>`;
  const notes = `${filler.repeat(3)}<p>Notes to the consolidated financial statements</p>${table("Loans", [quarters, ["Active customers", "1,100,000", "1,000,000"]])}${filler.repeat(3)}<p>Management's Discussion and Analysis</p>${table("Users", [quarters, ["Monthly active users", "2,100,000", "2,000,000"]])}`;
  assert.deepEqual(labels(notes), ["Monthly active users"]);
  const rows = [quarters, ["Fixed-line subscribers", "25,000,000", "24,000,000"], ["Mobile subscribers", "55,000,000", "54,000,000"], ["Cable subscribers", "12,000,000", "11,000,000"]];
  assert.deepEqual(labels(table("Subscribers", rows) + table("Historical market share", [quarters, ...rows.slice(1).map((r) => [r[0], "30%", "29%"])])), []);
});

test("foreign filings that disagree without a restatement drop the series; US filings keep the newer value", () => {
  const fact = (value: number, extra = {}) => ({ label: "Number of stores", unit: "count" as const, group: "Stores and locations", months: 0 as const, end: "2026-06-30", value, ...extra });
  const join = (a: object, b: object) => joinKpis([{ filed: "2026-11-01", facts: [fact(100, a)] }, { filed: "2026-08-01", facts: [fact(80, b)] }]).flatMap((s) => [...s.points.values()].map((p) => p.value));
  assert.deepEqual(join({ foreign: true }, { foreign: true }), []);
  assert.deepEqual(join({ foreign: true, restated: true }, { foreign: true }), [100]);
  assert.deepEqual(join({}, {}), [100]);
});

test("a 6-K is read for results, not for a meeting notice, and a 20-F without its statements", () => {
  assert.equal(foreignReport("<p>Form 6-K</p><p>Third quarter 2026 results</p>"), true);
  assert.equal(foreignReport("<p>Notice of the Annual General Meeting</p><p>Third quarter 2026 results</p>"), false);
  const body = "text ".repeat(8000), html = `<p>Information on the Company</p><p>${body}</p><p>Directors, Senior Management</p><p>accounts</p>`;
  assert.ok(annualDiscussion(html).length > 30_000 && !annualDiscussion(html).includes("accounts"));
});

test("a foreign company's longest 6-Ks of each quarter are its releases, read with the foreign rules", async () => {
  const rows = [["2026-11-05", 900_000], ["2026-11-04", 800_000], ["2026-11-03", 700_000], ["2026-11-02", 600_000]] as const;
  const column = <T>(pick: (r: (typeof rows)[number], i: number) => T) => rows.map(pick);
  const sub = { filings: { recent: { form: column(() => "6-K"), filingDate: column((r) => r[0]), reportDate: column((r) => r[0]), accessionNumber: column((_, i) => `0000000000-26-00000${i}`), primaryDocument: column(() => "a.htm"), items: column(() => ""), size: column((r) => r[1]) } } };
  const releases = resultsReleases(sub);
  assert.equal(releases.length, 3);
  const index = `<table><tr><td>1</td><td></td><td><a href="x/a.htm">a.htm</a></td><td>EX-99.1 PRESS RELEASE</td></tr></table>`;
  assert.deepEqual([exhibitNames(index, true), exhibitNames(index)], [["a.htm"], []]);
  const release = `<p>Third quarter 2026 results</p>${table("Operating data", [quarters, ["Passengers (thousands)", "7,689", "8,067"]])}`;
  const got = await readKpiFiling("0001432364", releases[0], "1231", async (url) => new Response(url.endsWith("-index.html") ? index : release), "test");
  assert.equal(got.facts.length, 2);
});

test("large hostile input finishes quickly", () => {
  const start = Date.now(), cell = (text: string) => `<table><tr><td>${text}</td><td>2026</td></tr><tr><td>stores</td><td>1</td></tr></table>`;
  foreignFacts(["notes to ".repeat(20_000), cell("a ".repeat(50_000)), cell("(".repeat(20_000)), cell("2025/".repeat(10_000)), `<p>${"(a".repeat(20_000)}</p>${cell("x")}`,
    `<table><tr><td></td><td>${"September 30, 2026 ".repeat(5_000)}</td></tr><tr><td>Number of stores ${"1,".repeat(20_000)}</td><td>${"9".repeat(20_000)}x</td></tr></table>`], year);
  columnPeriod("third ".repeat(50_000), year);
  annualDiscussion("Information on the Company ".repeat(5_000));
  foreignReport("quarter ".repeat(50_000));
  assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms`);
});

test("a part named in a title goes into the label, and revenue, percentage changes and countries are not misread", () => {
  const rows = [quarters, ["Number of stores", "90", "80"]];
  assert.deepEqual(labels(table("Brazil Operating Data", rows)), ["Brazil: Number of stores"]);
  assert.deepEqual(labels(table("Our revenues rose.", [quarters, ["Convenience stores", "190,661", "169,500"]])), []);
  assert.deepEqual(labels(table("Debt", [["", "September 30, 2026", "September 30, 2025", "% var"], ["Leverage ratio", "1.80", "2.52", "5"]])), []);
  assert.deepEqual(labels(table("Operating data", [quarters, ["Total subscribers in Taiwan", "7,000,000", "6,900,000"]])), []);
  assert.equal(foreignFacts([table("Ratios", [quarters, ["Net interest margin", "3.1%", "3.0%"]])], year)[0].months, 3);
});

const index = `<table><tr><td>1</td><td></td><td><a href="x/a.htm">a.htm</a></td><td>EX-99.1 PRESS RELEASE</td></tr></table>`;
const filing = { accession: "0000000000-26-000001", form: "6-K", filed: "2026-11-04", report: "2026-09-30", document: "a.htm" };
const release = (rows: string[][]) => `<p>Third quarter 2026 results</p>${table("Operating data", [quarters, ...rows])}`;
const readAs = (cik: string, html: string, seen: string[] = []) => readKpiFiling(cik, filing, "1231", async (url) => { seen.push(url); return new Response(url.endsWith("-index.html") ? index : html); }, "test");

test("only a company's checked series are kept, under the checked name and in full units", async () => {
  const got = await readAs("0001094972", release([["(in thousand m³)"], ["Total volume sold", "6,100.0", "5,900.0"], ["Number of stores", "90", "80"]]));
  assert.deepEqual(got.facts.map((f) => [f.label, f.value]), [["Ipiranga: Fuel sales volume (m³)", 6_100_000], ["Ipiranga: Fuel sales volume (m³)", 5_900_000]]);
  assert.equal(got.unchecked, undefined);
  const fact = { label: "Passengers", group: "Customers", unit: "percent" as const, months: 3 as const, end: "2026-09-30", value: 1 };
  assert.deepEqual(checkedKpis("0001432364", [fact]), [], "a listed label in another unit is another figure");
});

test("a foreign company that hasn't been checked has no figures, and the note says so", async () => {
  const seen: string[] = [], got = await readAs("0000000001", release([["Number of stores", "90", "80"]]), seen);
  assert.deepEqual([got.facts, got.unchecked, seen], [[], true, []]);
  const calendar = { yearEnds: [], place: () => null };
  assert.equal(kpisData([got], calendar, "releases").note, "This company’s KPIs haven’t been checked yet.");
});

test("a line whose name holds a figure, a guidance range or a count of millions is dropped", () => {
  const named = (name: string) => labels(table("Operating data", [quarters, [name, "500,000", "400,000"]])).length;
  assert.equal(named("Gold production (ounces)"), 1);
  for (const name of ["Gold production guidance (ounces)", "2.0 million gold equivalent production (ounces)", "Production 2,000,000 +/- 5% (ounces)"]) assert.equal(named(name), 0, name);
});
