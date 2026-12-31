import { test } from "node:test";
import assert from "node:assert/strict";
import { findReports, hkexReader, identifyHkex } from "../src/lib/fundamentals/readers/hkex";
import { judge, mergeDocuments } from "../src/lib/fundamentals/readers/documents";
import type { Statements } from "../src/lib/fundamentals/periods";

const list = JSON.stringify([{ i: 7609, c: "00700", n: "TENCENT", s: 1 }]);
const row = (id: string, title: string, link: string) => ({ NEWS_ID: id, TITLE: title, FILE_LINK: link, FILE_TYPE: "PDF" });
const serve = (body: string) => async () => new Response(body);

test("the stock code comes from the exchange's own list", async () => {
  assert.deepEqual(await identifyHkex("700", { fetchImpl: serve(list) }), { stockId: 7609, code: "00700", name: "TENCENT" });
  assert.equal(await identifyHkex("9999", { fetchImpl: serve(list) }), null);
  assert.equal(await hkexReader.identify("7203.T", { now: new Date(), fetchImpl: serve(list) }), null);
});

test("only annual report files on the exchange's own site are taken", async () => {
  const rows = [
    row("1", "ANNUAL REPORT 2025", "/listedco/listconews/sehk/2026/0409/a.pdf"),
    row("2", "Summary Annual Report 2025", "/listedco/listconews/sehk/2026/0409/b.pdf"),
    row("3", "ANNUAL REPORT 2024", "https://elsewhere.example/c.pdf"),
    row("4", "ANNUAL REPORT 2023", "/listedco/listconews/../../d.pdf"),
  ];
  const found = await findReports(7609, { fetchImpl: serve(JSON.stringify({ result: JSON.stringify(rows) })), now: new Date("2026-12-01T00:00:00Z") });
  assert.deepEqual(found, [{ key: "1", title: "ANNUAL REPORT 2025", url: "https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0409/a.pdf" }]);
});

const statements = (end: string, revenue: number, currency = "HKD"): Statements => ({
  currency,
  annual: [{ period_end: end, period: "FY", values: Object.fromEntries(Object.entries({ revenue, total_assets: 100, total_liabilities: 40, stockholders_equity: 60 })
    .map(([code, value]) => [code, { value, origin: "report_pdf", concept: code, accession: "x" }])) } as never],
  quarterly: [],
});

test("an unbalanced report is rejected, and a later report wins a shared year", () => {
  const bad = statements("2025-12-31", 10);
  bad.annual[0].values.total_assets!.value = 500;
  assert.equal(judge({ statements: bad }).status, "rejected");
  assert.equal(judge({ rejected: "No text." }).reason, "No text.");

  const good = judge({ statements: statements("2025-12-31", 10) });
  assert.equal(good.status, "accepted");
  const older = { status: "accepted" as const, period_end: "2024-12-31", statements: statements("2024-12-31", 7) };
  const newer = { status: "accepted" as const, period_end: "2025-12-31", statements: statements("2025-12-31", 10) };
  const restated = { ...newer, statements: { ...newer.statements, annual: [...newer.statements.annual, ...statements("2024-12-31", 8).annual] } };
  const merged = mergeDocuments([older, restated, { status: "rejected", period_end: null, statements: null }])!;
  assert.deepEqual(merged.annual.map((p) => [p.period_end, p.values.revenue!.value]), [["2025-12-31", 10], ["2024-12-31", 8]]);
  assert.equal(mergeDocuments([newer, { ...older, statements: statements("2024-12-31", 7, "USD") }])!.annual.length, 1);
});
