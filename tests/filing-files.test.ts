// Filings are downloaded once and kept in the database.
import { test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { companyFactsJson, keptFile, sqlFileStore, type FileStore } from "@/lib/research/history/filing-files";
import { sqlFiledStore } from "@/lib/fundamentals/filed-store";
import { keptFiling } from "@/lib/fundamentals/readers/cvm";

const memory = (): FileStore => {
  const rows = new Map<string, { version: string; body: Buffer; retrievedAt: string }>();
  return { get: async (k) => rows.get(k) ?? null, put: async (k, version, body) => { rows.set(k, { version, body: Buffer.from(body), retrievedAt: new Date().toISOString() }); } };
};
const submissions = (accession: string, filed = "2026-01-30") => ({ filings: { recent: { form: ["4", "10-Q"], accessionNumber: ["x", accession], filingDate: ["2026-12-01", filed] } } });

async function factsRoundTrip(store: FileStore) {
  let calls = 0, listed = "a-1", down = false;
  const fetchImpl = async () => { calls++; return down ? new Response("x", { status: 503 }) : Response.json({ facts: listed }); };
  const ask = (accession: string) => companyFactsJson({ cik: "0000000099", submissions: submissions(accession), userAgent: "t", fetchImpl, store });
  assert.deepEqual([(await ask("a-1")).facts, (await ask("a-1")).facts, calls], ["a-1", "a-1", 1]);
  listed = "a-2";
  assert.deepEqual([(await ask("a-2")).facts, calls], ["a-2", 2], "a newer report downloads the file again");
  down = true;
  assert.deepEqual([(await ask("a-3")).facts, calls], ["a-2", 3], "the stored copy stands when the SEC is down");
}

test("SEC facts are downloaded once per new report", () => factsRoundTrip(memory()));

test("facts that don't hold the newest report yet are checked again", async () => {
  const store = memory();
  let calls = 0;
  const today = new Date();
  const ask = (now: Date) => companyFactsJson({ cik: "1", submissions: submissions("late", today.toISOString().slice(0, 10)), userAgent: "t", store, now, fetchImpl: async () => { calls++; return Response.json({}); } });
  await ask(today); await ask(today);
  assert.equal(calls, 1);
  await ask(new Date(today.getTime() + 7 * 3_600_000));
  assert.equal(calls, 2);
});

test("a filing's file is kept only when it is sound", async () => {
  const store = memory();
  let calls = 0;
  const get = (ok: boolean) => keptFile(store, "k", async () => { calls++; return Buffer.from("file"); }, () => { if (!ok) throw new Error("bad"); });
  await assert.rejects(get(false));
  await get(true);
  assert.equal(Buffer.from(await get(true)).toString(), "file");
  assert.equal(calls, 2);
});

test("a CVM archive is read again only when it changed, and old years never", async () => {
  const store = memory(), asked: (string | null)[] = [];
  const row = { DT_REFER: "2025-12-31" };
  await store.put("cvm:DFP:2025:9512:v1", "Sun, 20 Dec 2026 10:50:46 GMT", Buffer.from(JSON.stringify({ documents: [row] })));
  await store.put("cvm:DFP:2023:9512:v1", "x", Buffer.from("null"));
  let status = 304;
  const deps = { now: new Date("2026-12-27"), fetchImpl: async (_: string, init?: RequestInit) => { asked.push(new Headers(init?.headers).get("if-modified-since")); return new Response(null, { status }); } };
  assert.deepEqual((await keptFiling("DFP", 2025, "9512", deps, store))?.filing?.documents, [row]);
  assert.deepEqual(await keptFiling("DFP", 2023, "9512", deps, store), { filing: null });
  assert.deepEqual(asked, ["Sun, 20 Dec 2026 10:50:46 GMT"]);
  status = 503;
  assert.deepEqual((await keptFiling("DFP", 2025, "9512", deps, store))?.filing?.documents, [row]);
});

test("filed statements and files survive in Postgres", { skip: process.env.RUN_DB_INTEGRATION !== "1" }, async () => {
  const schema = `filed_test_${process.pid}`;
  const admin = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  for (const table of ["filed_statements", "filing_files"]) await admin.unsafe(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
  const sql = postgres(process.env.DATABASE_URL!, { max: 2, connection: { search_path: schema }, onnotice: () => {} });
  try {
    await factsRoundTrip(sqlFileStore(sql));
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
