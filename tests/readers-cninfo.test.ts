// Fixtures are real CNINFO answers for Midea (000333) and China Merchants Bank (600036).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { value } from "@/lib/fundamentals/contracts";
import { cninfoReader } from "@/lib/fundamentals/readers/cninfo";

const fetchImpl = async (url: string) => {
  const [, statement, code] = /\/(\w+)\?scode=(\d+)/.exec(url)!;
  try { return new Response(readFileSync(path.join(process.cwd(), `tests/fixtures/cninfo/${code}_${statement}.json`))); }
  catch { return Response.json({ code: 9240002, data: null }); }
};
const deps = { fetchImpl, now: new Date("2026-12-27T00:00:00Z") };
const read = (code: string, suffix: string) => cninfoReader.read({ yahoo_symbol: `${code}.${suffix}`, entity_id: code } as never, deps);

test("the six digit code identifies the company, and an unknown code is no match", async () => {
  assert.deepEqual(await cninfoReader.identify("000333.SZ", deps), { entity_scheme: "local_code", entity_id: "000333", name: "" });
  assert.equal(await cninfoReader.identify("999999.SS", deps), null);
  assert.equal(await cninfoReader.identify("0700.HK", deps), null);
});

test("figures are scaled from ten thousands of yuan and minority interests stay out of shareholders' equity", async () => {
  const midea = await read("000333", "SZ");
  assert.equal(midea.currency, "CNY");
  const year = midea.annual[0];
  assert.equal(year.period_end, "2025-12-31");
  assert.equal(value(year, "revenue"), 458_502_407_000);
  assert.equal(value(year, "net_income"), 43_945_411_000);
  assert.equal(value(year, "total_assets"), 608_791_766_000);
  assert.equal(value(year, "stockholders_equity"), null);
  assert.equal(midea.annual.length, 5);
});

test("year-to-date interim figures become single quarters", async () => {
  const midea = await read("000333", "SZ");
  const year = midea.annual[0];
  const quarters = midea.quarterly.filter((p) => p.period_end.startsWith("2025"));
  assert.equal(quarters.length, 4);
  const sum = quarters.reduce((total, p) => total + value(p, "revenue")!, 0);
  assert.ok(Math.abs(sum - value(year, "revenue")!) < 1);
  // A balance sheet is a point in time, so it isn't subtracted.
  assert.equal(value(quarters.find((p) => p.period_end === "2025-12-31")!, "total_assets"), value(year, "total_assets"));
});

test("a bank without current assets still reads", async () => {
  const bank = await read("600036", "SS");
  assert.equal(value(bank.annual[0], "revenue"), 337_532_000_000);
  assert.equal(value(bank.annual[0], "total_current_assets"), null);
});

test("a changed answer shape fails cleanly", async () => {
  await assert.rejects(cninfoReader.read({ entity_id: "000333" } as never, { ...deps, fetchImpl: async () => Response.json({ code: 200, data: { records: [{}] } }) }), /changed shape/);
});
