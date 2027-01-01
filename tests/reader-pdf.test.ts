import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { pdfStatements, readPdf } from "../src/lib/fundamentals/readers/pdf";
import { checkStatements } from "../src/lib/fundamentals/readers/checks";
import { makePdf, sampleReport } from "./helpers/pdf";

const installed = (() => { try { execFileSync("python3", ["-c", "import pdfplumber"], { stdio: "ignore" }); return true; } catch { return false; } })();
const options = { skip: !installed && "pdfplumber is not installed" };

test("reads the consolidated statements and skips contents, parent-only and notes", options, async () => {
  const read = await readPdf(makePdf(sampleReport()), "doc");
  assert.ok("statements" in read, JSON.stringify(read));
  assert.equal(read.statements.currency, "HKD");
  const [now, before] = read.statements.annual;
  assert.deepEqual([now.period_end, before.period_end], ["2025-12-31", "2024-12-31"]);
  const got = (code: keyof typeof now.values) => now.values[code]?.value;
  assert.equal(got("revenue"), 1_200_000); // not the note number 5
  assert.equal(got("cost_of_revenue"), 700_000);
  assert.equal(got("selling_general_administrative"), 180_000);
  assert.equal(got("income_tax_expense"), 50_000);
  assert.equal(got("net_income"), 240_000);
  assert.equal(got("diluted_eps"), 0.235); // HK cents, not scaled by the table's unit
  assert.equal(got("total_current_assets"), 1_000_000);
  assert.equal(got("total_current_liabilities"), 300_000);
  assert.equal(got("current_debt"), 100_000);
  assert.equal(got("long_term_debt"), 400_000);
  assert.equal(got("total_debt"), 500_000);
  assert.equal(got("stockholders_equity"), 1_250_000);
  assert.equal(got("capital_expenditures"), 150_000);
  assert.equal(got("dividends_paid"), 90_000);
  assert.equal(got("free_cash_flow"), 230_000);
  assert.equal(now.values.revenue!.origin, "report_pdf");
  assert.match(now.values.revenue!.concept, /^pdf:p3 /);
  assert.equal(checkStatements(read.statements, read.totals).statements.annual.length, 2);
});

test("a misread balance sheet fails the checks, and an unstated currency rejects the file", options, async () => {
  const wrong = await readPdf(makePdf(sampleReport({ totalAssets: "2,500" })));
  assert.ok("statements" in wrong);
  assert.deepEqual(checkStatements(wrong.statements, wrong.totals).statements.annual.map((p) => p.period_end), ["2024-12-31"]);
  const unclear = await readPdf(makePdf(sampleReport({ unit: "$'000" })));
  assert.ok("rejected" in unclear);
  const scanned = await readPdf(makePdf([[], [], []]));
  assert.ok("rejected" in scanned);
  assert.ok("rejected" in (await readPdf(new TextEncoder().encode("not a pdf"))));
});

test("parser errors are passed on as the reason", () => {
  assert.deepEqual(pdfStatements({ error: "No consolidated statements were found by their headings." }, null), { rejected: "No consolidated statements were found by their headings." });
});

test("the PDF parsers cap their own memory, so a small file can't unpack until the machine runs out", { skip: process.platform !== "linux" }, () => {
  const probe = ["import sys", "sys.path.insert(0, 'python/parsers')", "from limits import cap_memory", "cap_memory(512 * 1024 * 1024)",
    "try:", "    bytearray(1024 * 1024 * 1024); print('allocated')", "except MemoryError:", "    print('refused')"].join("\n");
  assert.equal(spawnSync("python3", ["-c", probe], { encoding: "utf8" }).stdout.trim(), "refused");
  for (const script of ["statement_pdf.py", "kpi_pdf.py"]) {
    const main = ["import resource, runpy, sys", `sys.argv = ['${script}', '/nonexistent.pdf']`, "sys.path.insert(0, 'python/parsers')",
      "try:", `    runpy.run_path('python/parsers/${script}', run_name='__main__')`, "except SystemExit:", "    pass",
      "print('\\nlimit', resource.getrlimit(resource.RLIMIT_AS)[0])"].join("\n");
    assert.match(spawnSync("python3", ["-c", main], { encoding: "utf8" }).stdout, /limit 4294967296$/m, script);
  }
});
