import { test } from "node:test";
import assert from "node:assert/strict";
import { readTwse, TWSE_BLOCKED_REASON, TWSE_MAPPING } from "../src/lib/fundamentals/readers/twse";

const context = (id: string, period: string) =>
  `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.twse.com.tw">2330</xbrli:identifier></xbrli:entity><xbrli:period>${period}</xbrli:period></xbrli:context>`;
const report = (year: number) => {
  const contexts = [year, year - 1].map((y) =>
    context(`D${y}`, `<xbrli:startDate>${y}-01-01</xbrli:startDate><xbrli:endDate>${y}-12-31</xbrli:endDate>`) + context(`I${y}`, `<xbrli:instant>${y}-12-31</xbrli:instant>`)).join("");
  const n = (name: string, ctx: string, v: number) => `<ix:nonFraction name="${name}" contextRef="${ctx}" unitRef="TWD" format="ixt:numdotdecimal" scale="3">${v.toLocaleString("en-US")}</ix:nonFraction>`;
  const facts = [year, year - 1].map((y) => n("ifrs-full:Revenue", `D${y}`, 1000) + n("ifrs-full:ProfitLossAttributableToOwnersOfParent", `D${y}`, 100) +
    n("ifrs-full:Assets", `I${y}`, 900) + n("ifrs-full:Liabilities", `I${y}`, 400) + n("ifrs-full:EquityAttributableToOwnersOfParent", `I${y}`, 450) + n("ifrs-full:Equity", `I${y}`, 500) +
    n("tifrs-bsci-ci:OperatingCosts", `D${y}`, 600) + n("tifrs-bsci-ci:LongtermLiabilitiesCurrentPortion", `I${y}`, 30) +
    n("ifrs-full:CurrentPortionOfLongtermBorrowings", `I${y}`, 20) + n("ifrs-full:ShorttermBorrowings", `I${y}`, 5)).join("");
  return `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:ifrs-full="http://xbrl.ifrs.org/taxonomy/2017-03-09/ifrs-full" xmlns:tifrs-bsci-ci="http://www.xbrl.org/tifrs/bsci/ci/2020-06-30" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:xbrli="http://www.xbrl.org/2003/instance">
<body>${contexts}<xbrli:unit id="TWD"><xbrli:measure>iso4217:TWD</xbrli:measure></xbrli:unit>${facts}</body></html>`;
};

test("automated fetching is off; the reader says why", async () => {
  await assert.rejects(readTwse("2330"), { message: TWSE_BLOCKED_REASON });
  await assert.rejects(readTwse("../x", { fetchImpl: fetch }), /Taiwan stock code/);
});

test("reads every other year, consolidated first, and keeps minority interests in the balance check", async () => {
  const asked: string[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url)), year = Number(u.searchParams.get("SYEAR"));
    asked.push(`${year}${u.searchParams.get("REPORT_ID")}`);
    assert.equal((init!.headers as Record<string, string>)["User-Agent"], "PragmaResearch/0.2 (filing reader)");
    return new Response(year >= 2023 ? report(year) : "<html><body>no data</body></html>");
  }) as typeof fetch;
  const read = await readTwse("2330", { fetchImpl, now: new Date("2026-03-01T00:00:00Z") });
  assert.deepEqual(asked, ["2025C", "2023C", "2021C", "2021A"]);
  assert.deepEqual(read.statements.annual.map((p) => p.period_end), ["2025-12-31", "2024-12-31", "2023-12-31", "2022-12-31"]);
  const values = read.statements.annual[0].values;
  assert.equal(values.revenue!.value, 1_000_000);
  assert.equal(values.cost_of_revenue!.value, 600_000);
  assert.equal(values.current_debt!.value, 35_000); // the current portion isn't counted twice
  assert.equal(values.revenue!.accession, "2330-2025Q4-C");
  assert.ok(TWSE_MAPPING.revenue);
});

test("another company's report is refused", async () => {
  const fetchImpl = (async () => new Response(report(2025).replace(/>2330</g, ">9999<"))) as typeof fetch;
  await assert.rejects(readTwse("2330", { fetchImpl, now: new Date("2026-03-01T00:00:00Z") }), /another company/);
});
