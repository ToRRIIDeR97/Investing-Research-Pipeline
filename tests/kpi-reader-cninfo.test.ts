// China A-shares: choosing the reports on CNINFO and reading operating figures out of their Chinese tables.
import assert from "node:assert/strict";
import { test } from "node:test";
import { businessOf, cninfoKpis, reportOf } from "../src/lib/financials/kpi-readers/cninfo";
import { chooseFilings, listReports, periodOf, type Announcement } from "../src/lib/financials/kpi-readers/cninfo-filings";
import { cninfoFacts, labelOf, periodOfColumn, type Business, type Report } from "../src/lib/financials/kpi-readers/cninfo-tables";
import type { GridTable } from "../src/lib/research/history/kpi-tables";

const year: Report = { end: "2025-12-31", span: 12 }, half: Report = { end: "2026-06-30", span: 6 };
const q1: Report = { end: "2026-03-31", span: 3 }, q3: Report = { end: "2026-09-30", span: 3 };

/** A cell is text in the next column, or [text, from, to]. */
type C = string | [string, number, number?];
const table = (rows: C[][], before = ""): GridTable => ({
  before,
  rows: rows.map((row) => row.map((c, i) => (typeof c === "string" ? { text: c, from: i, to: i + 1 } : { text: c[0], from: c[1], to: c[2] ?? c[1] + 1 }))),
});
const read = (tables: GridTable[], report = year, business: Business = null) =>
  Object.fromEntries(cninfoFacts({ tables, text: [] }, business, report).map((f) => [`${f.label}|${f.months}|${f.end}`, f.value]));

test("only a company's own full reports are chosen, one for each period, a corrected one first", () => {
  assert.equal(periodOf("甲公司2025年年度报告"), "2025-12-31");
  assert.equal(periodOf("甲公司2025年度报告"), "2025-12-31");
  assert.equal(periodOf("2026年半年度报告"), "2026-06-30");
  assert.equal(periodOf("2026年一季度报告"), "2026-03-31");
  assert.equal(periodOf("甲公司2026年第三季度报告"), "2026-09-30");
  for (const title of ["2025年年度报告摘要", "2025年年度报告（英文版）", "2025年年度报告（已取消）", "关于2025年年度报告的更正公告", "甲公司H股公告-2026年第三季度报告", "甲公司：乙银行股份有限公司2026年第三季度报告", "董事会决议"]) assert.equal(periodOf(title), null, title);
  const row = (announcementTitle: string, id: number, secCode = "600000"): Announcement => ({ secCode, secName: "甲公司", announcementTitle, announcementTime: id, adjunctUrl: `finalpage/2026-04-01/${id}.PDF` });
  const chosen = chooseFilings([row("2025年年度报告（更新后）", 100001), row("2025年年度报告", 100002), row("2026年第一季度报告", 100003), row("2026年半年度报告", 100004, "000001"), { ...row("2026年第三季度报告", 100005), adjunctUrl: "https://example.com/x.pdf" }], "600000");
  assert.deepEqual(chosen.map((f) => [f.reported, f.key, f.form]), [["2026-03-31", "100003", "quarterly report"], ["2025-12-31", "100001", "annual report"]]);
  assert.equal(chosen[0].url, "https://static.cninfo.com.cn/finalpage/2026-04-01/100003.PDF");
  assert.equal(chosen[0].filed, "2026-04-01");
});

test("codes, the report's period and the kind of business", () => {
  assert.equal(cninfoKpis.codeOf("600519.SS"), "600519");
  assert.equal(cninfoKpis.codeOf("002594.SZ"), "002594");
  assert.equal(cninfoKpis.codeOf("0700.HK"), null);
  const filing = { key: "1", form: "annual report", filed: "2026-04-01", url: "https://static.cninfo.com.cn/finalpage/2026-04-01/1.PDF", title: "甲公司:x" };
  assert.deepEqual(reportOf({ ...filing, reported: "2026-06-30" }), { end: "2026-06-30", span: 6 });
  assert.throws(() => reportOf({ ...filing, reported: null }));
  assert.equal(businessOf("招商银行:招商银行2025年年度报告"), "bank");
  assert.equal(businessOf("中国平安:x"), "insurance group");
  assert.equal(businessOf("中国人寿:x"), "insurer");
  assert.equal(businessOf("比亚迪:2025年年度报告"), null);
});

test("a filing outside CNINFO's files is refused before any request", async () => {
  const fetchImpl = async () => { throw new Error("asked"); };
  await assert.rejects(cninfoKpis.read({ key: "1", form: "", filed: "2026-04-01", title: "", url: "https://example.com/finalpage/1.PDF", reported: "2025-12-31" }, { code: "600000", fiscalYearEnd: "1231" }, { ledger: null, fetchImpl }), /Not a CNINFO/);
});

test("the listing asks for the company by CNINFO's own id and fails cleanly on an unexpected answer", async () => {
  const asked: string[] = [];
  const answers = (query: unknown) => async (url: string, init?: RequestInit) => {
    asked.push(`${url} ${init?.body ?? ""}`);
    return new Response(JSON.stringify(url.endsWith("szse_stock.json") ? { stockList: [{ code: "600000", orgId: "gssh0600000" }] } : query));
  };
  const listed = await listReports("600000", { ledger: null, fetchImpl: answers({ announcements: null }), now: new Date("2026-12-27") });
  assert.deepEqual(listed, []);
  assert.match(asked[1], /stock=600000%2Cgssh0600000/);
  await assert.rejects(listReports("600000", { ledger: null, fetchImpl: answers({ announcements: "none" }) }), /changed shape/);
  assert.deepEqual(await listReports("999999", { ledger: null, fetchImpl: answers({}) }), []);
});

test("a label loses its numbering, footnote and unit; an unknown bracket leaves it out", () => {
  assert.deepEqual(labelOf("1.商品煤产量"), { term: "商品煤产量", unit: null });
  assert.deepEqual(labelOf("核心一级资本充足率（%）（1）"), { term: "核心一级资本充足率", unit: "%" });
  assert.deepEqual(labelOf("2、可用座位公里(百万)3"), { term: "可用座位公里", unit: "百万" });
  assert.equal(labelOf("资本充足率（母公司）"), null);
});

test("a column's heading gives one period or none", () => {
  const flow = (heading: string, report = year) => periodOfColumn(heading, report, "flow"), stock = (heading: string, report = year) => periodOfColumn(heading, report, "stock");
  assert.deepEqual(flow("2024年"), { months: 12, end: "2024-12-31" });
  assert.deepEqual(flow("2026年7-9月", q3), { months: 3, end: "2026-09-30" });
  assert.deepEqual(flow("本报告期", q1), { months: 3, end: "2026-03-31" });
  assert.deepEqual(stock("2026年9月30日", q3), { months: 0, end: "2026-09-30" });
  assert.deepEqual(stock("本年末2025年12月31日"), { months: 0, end: "2025-12-31" });
  assert.deepEqual(stock("上年末", half), { months: 0, end: "2025-12-31" });
  // Half a year, the year so far, a change and two days in one heading are all left out.
  for (const [heading, report] of [["2026年1-6月", half], ["2026年1-9月", q3], ["年初至报告期末", q3], ["2025年比上年增减", year], ["2026年", q1]] as const) assert.equal(flow(heading, report), null, heading);
  assert.equal(stock("截至2025年6月30日止6个月/2024年12月31日", half), null);
  assert.equal(stock("2026年", half), null);
  assert.equal(stock("本公司2025年12月31日"), null);
});

test("production, sales and stock by product take the unit and scale of their row", () => {
  const got = read([table([
    ["主要产品", "单位", "生产量", "销售量", "库存量", "生产量比上年增减"],
    ["酒类", "万吨", "11.5", "8.5", "34", "11.25", "2.13", "9.67"],
    ["新产品甲", "吨", "1", "2", "3", "4", "5", "6"],
  ].map((row, i) => row.map((text, at) => [text, i && at > 4 ? at : at] as C)))]);
  assert.deepEqual(got, { "Production volume: Alcoholic drinks (tonnes)|12|2025-12-31": 115_000, "Sales volume: Alcoholic drinks (tonnes)|12|2025-12-31": 85_000, "Inventory volume: Alcoholic drinks (tonnes)|0|2025-12-31": 340_000 });
});

test("an industry's three rows name it once, and the next industry's rows stay apart", () => {
  const got = read([table([
    ["行业分类", "项目", "单位", "2025年", "2024年", "同比增减"],
    [["销售量", 0], ["万头", 1], ["10", 3], ["8", 4], ["25%", 5]],
    [["生产量", 0], ["万头", 1], ["11", 3], ["9", 4], ["22%", 5]],
    [["商品猪", 0]],
    [["库存量", 0]],
    [["销售量", 0], ["吨", 1], ["300", 3], ["200", 4], ["50%", 5]],
    [["生产量", 0], ["吨", 1], ["310", 3], ["210", 4], ["48%", 5]],
    [["猪肉产品", 0]],
    [["库存量", 0], ["吨", 1], ["7", 3], ["6", 4], ["17%", 5]],
  ])]);
  assert.equal(got["Sales volume: Market hogs (head)|12|2025-12-31"], 100_000);
  assert.equal(got["Sales volume: Pork products (tonnes)|12|2025-12-31"], 300);
  assert.equal(got["Inventory volume: Pork products (tonnes)|0|2024-12-31"], 6);
});

test("a table limited to new-energy vehicles says so, and one limited to a region is left out", () => {
  const vehicles = (title: string) => table([[[title, 0]], [["√适用 □不适用", 0]], [["销量（辆）", 1, 4], ["产量（辆）", 4, 7]], ["车型", "本年累计", "去年累计", "增减", "本年累计", "去年累计", "增减"], ["总计", "4", "3", "33.3", "6", "5", "20.0"]]);
  assert.equal(read([vehicles("整车产销量")])["Sales volume: Vehicles (units)|12|2025-12-31"], 4);
  assert.equal(read([vehicles("新能源汽车产销量")])["Sales volume: Vehicles, new energy (units)|12|2025-12-31"], 4);
  assert.deepEqual(read([vehicles("境内产销量")]), {});
});

test("a bank's ratios are fractions read at their date, and only for a bank", () => {
  const ratios = table([["指标（%）", "2025年12月31日", "2024年12月31日", "本年末比上年末增减"], ["不良贷款率", "0.94", "0.95", "0.01"], ["净利息收益率", "1.87", "1.98", "0.11"]]);
  assert.deepEqual(read([ratios], year, "bank"), { "Non-performing loan ratio|0|2025-12-31": 0.0094, "Non-performing loan ratio|0|2024-12-31": 0.0095 });
  assert.deepEqual(read([ratios]), {});
  assert.deepEqual(read([ratios], year, "insurance group"), {});
});

test("money and subscriber figures take the stated unit; without one they are left out", () => {
  const rows = (unit: string) => table([["指标", "2025年", "2024年"], [`移动用户数${unit}`, "1,005", "1,004"], [`移动ARPU${unit && "（人民币元/户/月）"}`, "46.8", "48.5"]]);
  const got = read([rows("（百万户）")]);
  assert.equal(got["Mobile subscribers|0|2025-12-31"], 1_005_000_000);
  assert.equal(got["Mobile ARPU (per user per month)|12|2024-12-31"], 48.5);
  assert.deepEqual(read([rows("")]), {});
  const value = table([["（人民币百万元）", "2025年", "2024年"], ["新业务价值", "36,897", "28,534"]]);
  assert.equal(read([value], year, "insurer")["Value of new business|12|2025-12-31"], 36_897_000_000);
  // An insurance group's embedded value belongs to its life insurer, not to the group.
  const embedded = table([["（人民币百万元）", "2025年", "2024年"], ["内含价值", "9", "8"]]);
  assert.equal(read([embedded], year, "insurer")["Embedded value|0|2025-12-31"], 9_000_000);
  assert.deepEqual(read([embedded], year, "insurance group"), {});
});

test("rows of a part of the company, and names that disagree, are left out", () => {
  const rows: C[][] = [["指标", "单位", "2026年7-9月", "2026年1-9月"], [["国内航线", 0]], ["旅客周转量", "百万客公里", "5", "9"]];
  assert.deepEqual(read([table(rows)], q3), {});
  const power = (value: string) => table([["指标", "单位", "2026年7-9月"], ["总发电量", "亿千瓦时", value]]);
  assert.equal(read([power("80")], q3)["Power generated (kWh)|3|2026-09-30"], 8e9);
  assert.deepEqual(read([power("80"), power("7")], q3), {});
});

test("a hostile large document finishes quickly", () => {
  const text = `${"销售量(".repeat(60)}${"1,".repeat(100)}`;
  const tables = Array.from({ length: 400 }, () => table(Array.from({ length: 100 }, (_, i) => (i % 2 ? [text, text, "1".repeat(400)] : [text, "1,234", "5"])), text));
  const start = performance.now();
  cninfoFacts({ tables: tables.slice(0, 100), text: [] }, "bank", year);
  assert.ok(performance.now() - start < 1000, `${performance.now() - start} ms`);
});
