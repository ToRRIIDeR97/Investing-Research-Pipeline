// Fixtures are rows cut from the real CVM archives for Petrobras and Itaú (2025 annual, 2026 quarterly).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { value } from "@/lib/fundamentals/contracts";
import { cvmReader, sharesOutstanding } from "@/lib/fundamentals/readers/cvm";
import { makeZip } from "./helpers/zip";

const DIR = path.join(process.cwd(), "tests/fixtures/cvm");
const files = readdirSync(DIR);
const zipOf = (prefix: string, year: number) => {
  const own = files.filter((f) => f.startsWith(`${prefix}_cia_aberta_`) && f.endsWith(`${year}.csv`));
  return own.length ? makeZip(Object.fromEntries(own.map((f) => [f, readFileSync(path.join(DIR, f))]))) : null;
};
const fetchImpl = async (url: string) => {
  const [, kind, year] = /(fca|dfp|itr)_cia_aberta_(\d{4})\.zip$/.exec(url)!;
  const zip = zipOf(kind, Number(year));
  return new Response(zip ? new Uint8Array(zip) : null, { status: zip ? 200 : 404 });
};
const deps = { fetchImpl, now: new Date("2026-12-27T00:00:00Z") };
const load = async (symbol: string) => {
  const id = await cvmReader.identify(symbol, deps);
  return { id, result: await cvmReader.read({ yahoo_symbol: symbol, entity_id: id!.entity_id } as never, deps) };
};

test("a B3 code is matched exactly to a CVM company", async () => {
  assert.deepEqual(await cvmReader.identify("PETR4.SA", deps), { entity_scheme: "cvm_code", entity_id: "009512", name: "PETROLEO BRASILEIRO S.A. PETROBRAS" });
  assert.equal(await cvmReader.identify("NOPE3.SA", deps), null);
});

test("Petrobras statements map in reais, scaled from thousands, with contract signs", async () => {
  const { result } = await load("PETR4.SA");
  assert.equal(result.currency, "BRL");
  const year = result.annual[0];
  assert.equal(year.period_end, "2025-12-31");
  assert.equal(value(year, "revenue"), 497_549_000_000);
  assert.equal(value(year, "cost_of_revenue"), 260_551_000_000);
  assert.equal(value(year, "net_income"), 110_129_000_000);
  assert.equal(value(year, "total_assets"), 1_223_389_000_000);
  assert.equal(value(year, "total_liabilities"), 805_802_000_000);
  assert.equal(value(year, "stockholders_equity"), 415_786_000_000);
  assert.equal(value(year, "capital_expenditures"), 108_714_000_000);
  assert.equal(value(year, "diluted_eps"), 8.54);
  assert.equal(value(year, "shares_outstanding"), 12_888_732_761);
  assert.equal(year.values.revenue!.origin, "exchange_filing");
  assert.match(year.values.revenue!.concept!, /^cvm:3\.01 /);
  assert.ok(result.quarterly.length >= 3);
  // The cash flow is filed year to date: the third quarter is nine months less six.
  assert.ok(value(result.quarterly[0], "operating_cash_flow")! < value(year, "operating_cash_flow")! / 2);
  assert.ok(result.documents.length > 0);
});

test("a bank gets net interest income instead of revenue", async () => {
  const { result } = await load("ITUB4.SA");
  const year = result.annual[0];
  assert.equal(value(year, "revenue"), null);
  assert.equal(value(year, "net_interest_income"), 35_452_000_000);
  assert.equal(value(year, "provision_for_credit_losses"), 32_617_000_000);
  assert.equal(value(year, "net_income"), 44_857_000_000);
  assert.equal(value(result.quarterly[0], "net_interest_income"), 16_788_000_000);
});

test("the share count's unit is taken from profit per share", () => {
  const capital = { QT_ACAO_TOTAL_CAP_INTEGR: "4539007", QT_ACAO_TOTAL_TESOURO: "270228" };
  assert.equal(sharesOutstanding(capital, 13_814_000_000, 3.24), 4_268_779_000);
  assert.equal(sharesOutstanding(capital, 13_814_000_000, null), null);
});
