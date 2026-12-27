import assert from "node:assert/strict";
import test from "node:test";
import { BENCHMARK_SUFFIXES } from "@/lib/quant/benchmarks";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import { EXCHANGE_SUFFIXES, exchangeFor, localCode } from "@/lib/fundamentals/exchanges";
import { chooseIdentity, resolveIdentity, symbolsForEntity } from "@/lib/fundamentals/identity";
import { normalizeName } from "@/lib/fundamentals/names";
import { fakeFetch, memoryIdentityStore, NO_ENV, secTickers, WAREHOUSE_ENV, warehouseRoutes, yahooListing, type FakeCompany } from "./helpers/fundamentals";

const NOW = new Date("2026-12-27T00:00:00Z");
const SEC = secTickers({ AAPL: 320193, "BRK-B": 1067983 });

test("every suffix with a benchmark is in the exchange table", () => {
  assert.deepEqual(BENCHMARK_SUFFIXES.filter((s) => !EXCHANGE_SUFFIXES.includes(s)), []);
  assert.deepEqual(exchangeFor("7203.T").sources, ["edinet"]);
  assert.deepEqual(exchangeFor("INFY.NS").sources, ["nse", "mca"]);
  assert.deepEqual(exchangeFor("SAP.DE").sources, ["esef"]);
  assert.deepEqual(exchangeFor("0700.HK").sources, ["hkex"]);
  assert.deepEqual(exchangeFor("BRK-B").sources, ["sec"]);
  assert.equal(localCode("005930.KS"), "005930");
});

test("ticker symbols may start with a digit only with an exchange suffix", () => {
  for (const ok of ["AAPL", "BRK-B", "BRK.B", "BBCA.JK", "7203.T", "005930.KS", "0700.HK", "TATAMOTORS.NS", "130A.T"]) assert.ok(TICKER_PATTERN.test(ok), ok);
  for (const bad of ["7203", "^GSPC", "", "ABCDEFGHIJK", "7203.TOKYO", "A B", "ABCDEFGHIJK.NS"]) assert.ok(!TICKER_PATTERN.test(bad), bad);
});

test("names are compared without legal suffixes, punctuation, case or accents", () => {
  assert.equal(normalizeName("The L'Oréal S.A."), "loreal");
  assert.equal(normalizeName("SAP SE"), "sap");
  assert.equal(normalizeName("Toyota Motor Co., Ltd."), "toyota motor");
  assert.equal(normalizeName("トヨタ自動車株式会社"), "トヨタ自動車");
  assert.equal(normalizeName("Marks and Spencer Group plc"), "marks and spencer group");
});

test("an SEC filer is mapped to its CIK", async () => {
  const { fetchImpl } = fakeFetch(SEC, yahooListing({ AAPL: { name: "Apple Inc." } }));
  const store = memoryIdentityStore();
  const id = await resolveIdentity("aapl", { store, fetchImpl, now: NOW, env: NO_ENV });
  assert.equal(id.status, "mapped");
  assert.equal(id.filing_source, "sec");
  assert.equal(id.entity_id, "0000320193");
  assert.equal(id.warehouse_key, "320193");
  assert.equal(id.match, "sec_directory");
  assert.deepEqual(await symbolsForEntity("sec", "0000320193", { store }), ["AAPL"]);
});

test("an exchange with no parser says so and never matches a US cross-listing by name", async () => {
  const { fetchImpl, calls } = fakeFetch(secTickers({ PPBCF: 1293451 }), yahooListing({ "BBCA.JK": { name: "PT Bank Central Asia Tbk" } }));
  const id = await resolveIdentity("BBCA.JK", { store: memoryIdentityStore(), fetchImpl, now: NOW, env: WAREHOUSE_ENV });
  assert.equal(id.status, "unmapped");
  assert.equal(id.filing_source, "idx");
  assert.equal(id.entity_scheme, null);
  assert.match(id.reason!, /Indonesia exchange blocks automated downloads/);
  assert.ok(!calls.some((c) => c.includes("127.0.0.1")));
});

const FILERS: FakeCompany[] = [
  { cik: 10_000_000_001, name: "トヨタ自動車株式会社", tickers: ["7203.T"], source: "edinet", entityId: "E02144" },
  { cik: 10_000_000_002, name: "SAP SE", source: "esef", entityId: "529900D6BF99LW9R2E68" },
  { cik: 10_000_000_003, name: "Siemens Aktiengesellschaft Holding", source: "esef", entityId: "LEI-A" },
];
const LISTINGS = yahooListing({ "7203.T": { name: "Toyota Motor Corporation" }, "SAP.DE": { name: "SAP SE" }, "SIE.DE": { name: "Siemens Aktiengesellschaft" } });

test("the exchange code finds a filer whose name is in another script", async () => {
  const { fetchImpl } = fakeFetch(SEC, LISTINGS, warehouseRoutes(FILERS));
  const id = await resolveIdentity("7203.T", { store: memoryIdentityStore(), fetchImpl, now: NOW, env: WAREHOUSE_ENV });
  assert.deepEqual([id.status, id.match, id.filing_source, id.entity_scheme, id.entity_id, id.warehouse_key, id.local_code],
    ["mapped", "exchange_code", "edinet", "edinet_code", "E02144", "10000000001", "7203"]);
});

test("one exact legal name is mapped; a partial one is only offered", async () => {
  const { fetchImpl } = fakeFetch(SEC, LISTINGS, warehouseRoutes(FILERS));
  const store = memoryIdentityStore();
  const deps = { store, fetchImpl, now: NOW, env: WAREHOUSE_ENV };
  const sap = await resolveIdentity("SAP.DE", deps);
  assert.deepEqual([sap.status, sap.match, sap.entity_scheme, sap.entity_id], ["mapped", "legal_name", "lei", "529900D6BF99LW9R2E68"]);
  const siemens = await resolveIdentity("SIE.DE", deps);
  assert.equal(siemens.status, "ambiguous");
  assert.equal(siemens.warehouse_key, null);
  assert.deepEqual(siemens.candidates.map((c) => c.entity_id), ["LEI-A"]);

  assert.equal(await chooseIdentity("SIE.DE", { filing_source: "esef", entity_id: "SOMEONE-ELSE" }, deps), null);
  const picked = await chooseIdentity("SIE.DE", { filing_source: "esef", entity_id: "LEI-A" }, deps);
  assert.deepEqual([picked?.status, picked?.match, picked?.warehouse_key], ["mapped", "manual", "10000000003"]);
  // A manual choice outlives the cache.
  const later = await resolveIdentity("SIE.DE", { ...deps, now: new Date("2027-12-01T00:00:00Z") });
  assert.equal(later.match, "manual");
});

test("a warehouse failure or a missing warehouse is not remembered as unmapped", async () => {
  const store = memoryIdentityStore();
  const down = fakeFetch(SEC, LISTINGS, (url) => (url.hostname === "127.0.0.1" ? new Response("boom", { status: 500 }) : undefined));
  const failed = await resolveIdentity("SAP.DE", { store, fetchImpl: down.fetchImpl, now: NOW, env: WAREHOUSE_ENV });
  assert.equal(failed.status, "unmapped");
  assert.match(failed.reason!, /couldn't be reached/);
  const off = await resolveIdentity("SAP.DE", { store, fetchImpl: down.fetchImpl, now: NOW, env: NO_ENV });
  assert.match(off.reason!, /isn't set up/);
  assert.equal(store.rows.size, 0);
});

test("a stored row is used for 30 days when mapped and one day otherwise", async () => {
  const store = memoryIdentityStore();
  const { fetchImpl, calls } = fakeFetch(SEC, yahooListing({ AAPL: { name: "Apple Inc." } }));
  const deps = { store, fetchImpl, env: NO_ENV };
  await resolveIdentity("AAPL", { ...deps, now: NOW });
  const after = calls.length;
  await resolveIdentity("AAPL", { ...deps, now: new Date("2027-01-20T00:00:00Z") });
  assert.equal(calls.length, after);
  await resolveIdentity("AAPL", { ...deps, now: new Date("2027-02-20T00:00:00Z") });
  assert.ok(calls.length > after);
});
