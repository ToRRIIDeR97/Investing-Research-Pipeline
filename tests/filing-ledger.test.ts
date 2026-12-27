// Each filing is read once: the ledger holds its figures, never the file.
import { test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { companyFactsJson, joinFilings, readOnce, splitByFiling, sqlLedger, type FilingLedger, type LedgerEntry } from "@/lib/research/history/filing-ledger";
import { sqlFiledStore } from "@/lib/fundamentals/filed-store";
import { keptFiling } from "@/lib/fundamentals/readers/cvm";

const memory = () => {
  const rows = new Map<string, LedgerEntry>();
  const ledger: FilingLedger = {
    list: async (s, e) => [...rows].filter(([k]) => k.startsWith(`${s}|${e}|`)).map(([, v]) => structuredClone(v)),
    add: async (s, e, entries) => { for (const x of entries) rows.set(`${s}|${e}|${x.key}`, { ...structuredClone(x), checkedAt: new Date().toISOString() }); },
  };
  return { ...ledger, rows };
};
const fact = (accn: string, end: string, val: number, filed: string, frame?: string) => ({ end, val, accn, fy: 2025, fp: "Q1", form: "10-Q", filed, ...(frame ? { frame } : {}) });
const served = (...facts: ReturnType<typeof fact>[]) => ({ cik: 99, entityName: "Example", facts: { "us-gaap": { Assets: { units: { USD: facts } } } } });
const listing = (...reports: [string, string][]) => ({ filings: { recent: { form: ["4", ...reports.map(() => "10-Q")], accessionNumber: ["x", ...reports.map((r) => r[0])], filingDate: ["2026-12-01", ...reports.map((r) => r[1])] } } });
const A = fact("a-1", "2025-03-31", 10, "2025-05-01", "CY2025Q1I"), B = fact("a-2", "2025-06-30", 20, "2025-08-01", "CY2025Q2I");
const vals = (f: any) => f.facts["us-gaap"].Assets.units.USD.map((x: any) => x.val);

async function appendsNewFilings(ledger: FilingLedger) {
  let calls = 0, body: unknown = served(A), down = false;
  const fetchImpl = async () => { calls++; return down ? new Response("x", { status: 503 }) : Response.json(body); };
  const ask = (...r: [string, string][]) => companyFactsJson({ cik: "0000000099", submissions: listing(...r), userAgent: "t", fetchImpl, ledger });
  await ask(["a-1", "2025-05-01"]);
  assert.deepEqual(await ask(["a-1", "2025-05-01"]), served(A));
  assert.equal(calls, 1, "nothing new is listed, so nothing is downloaded");
  // SEC's file changes an old figure: only the new filing's figures are added.
  body = served({ ...A, val: 11 }, B);
  await ask(["a-2", "2025-08-01"], ["a-1", "2025-05-01"]);
  assert.deepEqual(vals(await ask(["a-2", "2025-08-01"], ["a-1", "2025-05-01"])), [10, 20]);
  assert.equal(calls, 2);
  down = true;
  assert.deepEqual(vals(await ask(["a-3", "2025-11-01"])), [10, 20], "the ledger answers when the SEC is down");
}

test("SEC figures are downloaded only when a listed report is new, and appended", () => appendsNewFilings(memory()));

test("splitting by filing and joining gives back what SEC served, with one mark per period", () => {
  const all = served(A, B), at = (e: object) => ({ ...e, checkedAt: "" }) as LedgerEntry;
  assert.deepEqual(joinFilings("0000000099", splitByFiling(all).map(at)), all);
  const again = joinFilings("99", splitByFiling(served(A, fact("a-2", "2025-03-31", 10, "2025-08-01", "CY2025Q1I"))).map(at));
  assert.deepEqual(again.facts["us-gaap"].Assets.units.USD.map((f: any) => [f.accn, f.frame]), [["a-1", undefined], ["a-2", "CY2025Q1I"]]);
});

test("a report whose figures SEC hasn't published yet is asked for again", async () => {
  const ledger = memory(), today = new Date();
  let calls = 0;
  const ask = (now: Date) => companyFactsJson({ cik: "1", submissions: listing(["late", today.toISOString().slice(0, 10)], ["a-1", "2025-05-01"]), userAgent: "t", ledger, now, fetchImpl: async () => { calls++; return Response.json(served(A)); } });
  await ask(today); await ask(today);
  assert.equal(calls, 1);
  await ask(new Date(today.getTime() + 7 * 3_600_000));
  assert.equal(calls, 2);
});

test("a filing that fails to read isn't entered in the ledger", async () => {
  const ledger = memory(), filing = { source: "bmv", entityId: "W", key: "k" };
  await assert.rejects(readOnce(ledger, [], filing, async () => { throw new Error("bad"); }));
  assert.equal(ledger.rows.size, 0);
  await readOnce(ledger, [], filing, async () => ({ v: 1 }));
  assert.deepEqual(await readOnce(ledger, await ledger.list("bmv", "W"), filing, async () => { throw new Error("not called"); }), { v: 1 });
});

test("a CVM archive is read again only when it changed, and old years never", async () => {
  const ledger = memory(), asked: (string | null)[] = [], row = { DT_REFER: "2025-12-31" };
  await ledger.add("cvm", "9512", [
    { key: "DFP:2025", form: "DFP", filed: null, values: { modified: "Sun, 20 Dec 2026 10:50:46 GMT", filing: { documents: [row] } } },
    { key: "DFP:2023", form: "DFP", filed: null, values: { modified: "x", filing: null } },
  ]);
  let status = 304;
  const deps = { now: new Date("2026-12-27"), fetchImpl: async (_: string, init?: RequestInit) => { asked.push(new Headers(init?.headers).get("if-modified-since")); return new Response(null, { status }); } };
  assert.deepEqual((await keptFiling("DFP", 2025, "9512", deps, ledger))?.filing?.documents, [row]);
  assert.equal((await keptFiling("DFP", 2023, "9512", deps, ledger))?.filing, null);
  assert.deepEqual(asked, ["Sun, 20 Dec 2026 10:50:46 GMT"]);
  status = 503;
  assert.deepEqual((await keptFiling("DFP", 2025, "9512", deps, ledger))?.filing?.documents, [row]);
});

test("filed statements and the ledger survive in Postgres", { skip: process.env.RUN_DB_INTEGRATION !== "1" }, async () => {
  const schema = `filed_test_${process.pid}`;
  const admin = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  for (const table of ["filed_statements", "filing_ledger"]) await admin.unsafe(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
  const sql = postgres(process.env.DATABASE_URL!, { max: 2, connection: { search_path: schema }, onnotice: () => {} });
  try {
    await appendsNewFilings(sqlLedger(sql));
    const store = sqlFiledStore(sql), filer = { symbol: "WALMEX.MX", source: "bmv" as const, entityId: "WALMEX" };
    const period = (period_end: string, value: number) => ({ period_end, fiscal_year: Number(period_end.slice(0, 4)), values: { revenue: { value, origin: "exchange_filing" as const, concept: "ifrs-full:Revenue", accession: "f" } } });
    assert.equal(await store.get(filer), null);
    await store.save(filer, { currency: "MXN", annual: [period("2024-12-31", 1), period("2023-12-31", 2)], quarterly: [period("2024-12-31", 3)] }, "exchange_filing");
    await store.save(filer, { currency: "MXN", annual: [period("2025-12-31", 4), period("2024-12-31", 5)], quarterly: [] }, "exchange_filing");
    const held = await store.get(filer);
    assert.deepEqual(held?.statements.annual.map((p) => [p.period_end, p.values.revenue?.value]), [["2025-12-31", 4], ["2024-12-31", 5], ["2023-12-31", 2]]);
    assert.equal(held?.statements.quarterly.length, 1);
    assert.equal(await store.get({ ...filer, entityId: "OTHER" }), null);
  } finally {
    await sql.end();
    await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
