import test from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, gzipSync } from "node:zlib";
import { MAX_DECOMPRESSED_BYTES, readStoredFile, readStoredText, withPlainFile, writeStoredFile } from "../src/lib/storage/stored-file";
import { applyCompaction, planCompaction } from "../src/lib/maintenance/storage-compact";
import { referencedWithGz } from "../src/lib/maintenance/storage-gc";
import { importFiles, importStore, exportStore, mirrorFiles } from "../src/lib/maintenance/research-store";
import { applyTaskPacks, planTaskPacks, unpackTasks, withTaskInputs } from "../src/lib/maintenance/task-packs";
import { invokeDoclingParser } from "../src/lib/ingestion/parser";
import { symlinkSkip } from "./helpers/platform";

const skipDb = process.env.RUN_DB_INTEGRATION !== "1";
if (!process.env.DATABASE_URL && existsSync(".env.local")) {
  const line = readFileSync(".env.local", "utf8").split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
  if (line) process.env.DATABASE_URL = line.slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
}

function scratch() {
  const root = mkdtempSync(join(tmpdir(), "storage-footprint-"));
  const put = (path: string, body: string | Buffer) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), body); return join(root, path); };
  return { root, put, done: () => rmSync(root, { recursive: true, force: true }) };
}
const filing = "<html><body>" + "<p>Revenue grew – café \u{1F600} 12%.</p>\r\n".repeat(400) + "</body></html>";
const day = 86_400_000;

test("a stored text file is compressed when written and reads back byte for byte", async () => {
  const t = scratch();
  try {
    const path = join(t.root, "a.html");
    await writeStoredFile(path, filing);
    assert.deepEqual(readdirSync(t.root), ["a.html.br"]);
    assert.ok(statSync(`${path}.br`).size < Buffer.byteLength(filing) / 10);
    assert.ok((await readStoredFile(path)).equals(Buffer.from(filing)));
    assert.equal(await readStoredText(path), filing);
    const written = statSync(`${path}.br`).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await writeStoredFile(path, filing);
    assert.equal(statSync(`${path}.br`).mtimeMs, written, "the same content is not written again");
  } finally { t.done(); }
});

test("small files, binary files and files that don't shrink stay plain", async () => {
  const t = scratch();
  try {
    await writeStoredFile(join(t.root, "small.json"), "{}");
    await writeStoredFile(join(t.root, "a.pdf"), Buffer.alloc(50_000, 1));
    await writeStoredFile(join(t.root, "noise.txt"), randomBytes(9000));
    assert.deepEqual(readdirSync(t.root).sort(), ["a.pdf", "noise.txt", "small.json"]);
  } finally { t.done(); }
});

test("an old plain or .gz copy is kept as it is, and a torn one is replaced", async () => {
  const t = scratch();
  try {
    const plain = t.put("plain.html", filing), zipped = t.put("zipped.html.gz", gzipSync(filing)).slice(0, -3);
    const torn = t.put("torn.html", filing.slice(0, 50)), tornBr = t.put("tornbr.html.br", brotliCompressSync(filing).subarray(0, 40)).slice(0, -3);
    for (const path of [plain, zipped, torn, tornBr]) {
      await writeStoredFile(path, filing);
      assert.equal(await readStoredText(path), filing, path);
    }
    assert.deepEqual(readdirSync(t.root).sort(), ["plain.html", "torn.html.br", "tornbr.html.br", "zipped.html.gz"]);
  } finally { t.done(); }
});

test("a file that would decompress past the cap is refused, whichever codec", async () => {
  const t = scratch();
  try {
    const bomb = Buffer.alloc(MAX_DECOMPRESSED_BYTES + 1);
    t.put("a.html.gz", gzipSync(bomb)); t.put("b.html.br", brotliCompressSync(bomb, { params: { 1: 1 } }));
    for (const name of ["a.html", "b.html"]) await assert.rejects(readStoredFile(join(t.root, name)), { code: "ERR_BUFFER_TOO_LARGE" });
  } finally { t.done(); }
});

test("programs that open a path get a plain file of the same name, removed afterwards", async () => {
  const t = scratch();
  try {
    const plain = t.put("p.html", filing), packed = join(t.root, "c.html");
    await writeStoredFile(packed, filing);
    await withPlainFile(plain, async (path) => assert.equal(path, plain));
    let copy = "";
    await withPlainFile(packed, async (path) => { copy = path; assert.equal(basename(path), "c.html"); assert.equal(readFileSync(path, "utf8"), filing); });
    assert.equal(existsSync(copy), false);
    await assert.rejects(withPlainFile(packed, async (path) => { copy = path; throw new Error("child failed"); }), /child failed/);
    assert.equal(existsSync(copy), false);
    const parsed = async (path: string) => { const { metadata, chunks } = await invokeDoclingParser(path); return { metadata, chunks }; };
    assert.deepEqual(await parsed(packed), await parsed(plain), "the Python parser reads the same document");
  } finally { t.done(); }
});

test("compaction plans without changing anything, converts plain and .gz files, and leaves the rest", { skip: symlinkSkip }, async () => {
  const t = scratch();
  try {
    const old = (Date.now() - 10 * day) / 1000;
    const files: Record<string, string | Buffer> = { "plain.html": filing, "zipped.json.gz": gzipSync(filing), "tiny.json": "{}", "doc.pdf": filing,
      "both.html": filing, "both.html.gz": gzipSync("an older copy"), "fast.html.br": brotliCompressSync(filing, { params: { 1: 5 } }) };
    for (const [name, body] of Object.entries(files)) utimesSync(t.put(name, body), old, old);
    t.put("new.html", filing);
    symlinkSync(join(t.root, "plain.html"), join(t.root, "link.html"));
    const before = readdirSync(t.root).sort();
    const plan = await planCompaction([t.root], { minAgeMs: 7 * day });
    assert.deepEqual(readdirSync(t.root).sort(), before);
    assert.deepEqual(plan.candidates.map((c) => basename(c.file)).sort(), ["both.html", "plain.html", "zipped.json.gz"]);
    assert.equal(plan.tooNew, 1);
    assert.equal(plan.done, 1);
    const result = await applyCompaction(plan);
    assert.deepEqual(result.failed, []);
    assert.equal(result.files, 3);
    for (const name of ["plain.html", "zipped.json", "both.html", "fast.html"]) assert.equal(await readStoredText(join(t.root, name)), filing, name);
    assert.deepEqual(["plain.html", "zipped.json.gz", "both.html"].filter((name) => existsSync(join(t.root, name))), []);
    assert.ok(existsSync(join(t.root, "link.html")) === false && existsSync(join(t.root, "both.html.gz")), "a leftover form is not touched");
    const again = await planCompaction([t.root], { minAgeMs: 0, recompress: true });
    assert.equal(again.candidates.some((c) => c.file.endsWith("fast.html.br")), true);
    await applyCompaction(again);
    assert.equal(await readStoredText(join(t.root, "both.html")), filing, "the older copy never replaces the current one");
    await applyCompaction(await planCompaction([t.root], { minAgeMs: 0, expand: true }), { expand: true });
    for (const name of ["plain.html", "zipped.json", "both.html", "fast.html"]) assert.equal(readFileSync(join(t.root, name), "utf8"), filing, `${name} is plain again`);
  } finally { t.done(); }
});

test("a file that changed after planning is left alone", async () => {
  const t = scratch();
  try {
    const path = t.put("a.html", filing);
    const plan = await planCompaction([t.root], { minAgeMs: 0, now: Date.now() + day });
    writeFileSync(path, filing + "more");
    assert.equal((await applyCompaction(plan)).files, 0);
    assert.equal(readFileSync(path, "utf8"), filing + "more");
  } finally { t.done(); }
});

test("storage GC counts a .br as referenced by its plain path", () => {
  assert.ok(referencedWithGz(new Set(["/s/sources/a.html"])).has("/s/sources/a.html.br"));
});

test("machines that hold a source in different forms agree on it and don't rewrite each other's copy", { skip: symlinkSkip }, async () => {
  const t = scratch();
  try {
    const options = { storeDir: join(t.root, "store"), projectRoot: join(t.root, "project") };
    const pushed = join(t.root, "store/files/storage/sources");
    const refs = ["storage/sources/a.html", "storage/sources/b.html", "storage/sources/gone.html"];
    t.put("store/files/storage/sources/a.html.gz", gzipSync(filing));
    t.put("store/files/storage/sources/b.html", filing);
    t.put("store/files/storage/sources/gone.html.br", brotliCompressSync(filing));
    t.put("store/files/storage/sources/unnamed.html", filing);
    await Promise.all(["a.html", "b.html"].map(async (name) => { mkdirSync(join(t.root, "project/storage/sources"), { recursive: true }); await writeStoredFile(join(t.root, "project/storage/sources", name), filing); }));
    const r = await mirrorFiles(refs, options);
    assert.equal(r.files, 3);
    assert.deepEqual(readdirSync(pushed).sort(), ["a.html.gz", "b.html.br", "gone.html.br"], "same content: keep the pushed .gz, replace the plain copy, keep the only copy of a file missing here");
    const imported = await importFiles(options);
    assert.deepEqual(imported, { copied: 1, conflicts: [], skipped: [] });
    assert.deepEqual(readdirSync(join(t.root, "project/storage/sources")).sort(), ["a.html.br", "b.html.br", "gone.html.br"], "no second copy in another form");
    writeFileSync(join(pushed, "a.html.gz"), gzipSync("other"));
    assert.deepEqual((await importFiles(options)).conflicts, ["storage/sources/a.html.gz"]);
    assert.equal(await readStoredText(join(t.root, "project/storage/sources/a.html")), filing);
  } finally { t.done(); }
});

async function runFixture(sql: postgres.Sql, status = "completed") {
  const assetId = randomUUID(), runId = randomUUID(), stageId = randomUUID();
  await sql`INSERT INTO assets (id, canonical_name, slug, asset_kind, status, base_currency) VALUES (${assetId}, 'Pack Fixture', ${`pack-${assetId.slice(0, 8)}`}, 'equity', 'active', 'USD')`;
  await sql`INSERT INTO research_runs (id, asset_id, run_type, status, pipeline_version) VALUES (${runId}, ${assetId}, 'deep_dive', ${status}, 3)`;
  await sql`INSERT INTO research_stages (id, research_run_id, stage_key, stage_order, status) VALUES (${stageId}, ${runId}, 'asset_valuation', 1, 'completed')`;
  const claims = Array.from({ length: 200 }, (_, i) => ({ id: `ev${i}`, claim_text: `Claim ${i} – "quoted" \\ back\nslash ${randomUUID()}`, value: i / 3 }));
  const add = async (key: string, type: string, input: unknown, taskStatus = "completed") => {
    const [row] = await sql`INSERT INTO research_tasks (research_run_id, stage_id, task_key, task_type, status, input_json, updated_at)
      VALUES (${runId}, ${stageId}, ${key}, ${type}, ${taskStatus}, ${sql.json(input as any)}, NOW() - INTERVAL '30 days') RETURNING id`;
    return String(row.id);
  };
  for (let i = 0; i < 6; i += 1) await add(`t${i}`, "report_section", { provider: "mock", model: "m", packet: { evidence_claims: claims, n: i, big: 1e21, tiny: 1.10 }, prompt_instructions: `Write section ${i}. ${"rule ".repeat(100)}` });
  await sql`UPDATE research_tasks SET input_json = jsonb_set(input_json, '{packet,exact}', '1234567890123456789012.50'::jsonb) WHERE research_run_id = ${runId}`;
  await add("read", "evidence_extraction_batch", { provider: "mock", packet: { source_corpus: claims } });
  await add("small", "profile_module", { system_generated: true });
  const all = async () => (await sql`SELECT task_key, input_json::text AS text FROM research_tasks WHERE research_run_id = ${runId} ORDER BY task_key`).map((r) => [r.task_key, r.text]);
  const cleanup = async () => {
    await sql`DELETE FROM research_tasks WHERE research_run_id = ${runId}`;
    await sql`DELETE FROM research_stages WHERE research_run_id = ${runId}`;
    await sql`DELETE FROM research_runs WHERE id = ${runId}`;
    await sql`DELETE FROM assets WHERE id = ${assetId}`;
  };
  return { runId, all, add, cleanup };
}

test("packing a finished run's task inputs is lossless and reversible, and leaves queried and unfinished work alone", { skip: skipDb }, async () => {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {} });
  const done = await runFixture(sql), open = await runFixture(sql, "running");
  const mine = async (minAgeMs: number) => (await planTaskPacks(sql, { minAgeMs })).filter((run) => [done.runId, open.runId].includes(run.runId as typeof done.runId));
  try {
    const before = await done.all(), openBefore = await open.all();
    assert.deepEqual(await mine(60 * day), [], "recent runs wait");
    const plan = await mine(7 * day);
    assert.deepEqual(plan.map((run) => [run.runId, run.tasks]), [[done.runId, 6]]);
    assert.deepEqual(await done.all(), before, "planning changes nothing");
    const result = await applyTaskPacks(sql, plan, { minAgeMs: 7 * day });
    assert.deepEqual([result.runs, result.tasks, result.failed], [1, 6, []]);
    assert.ok(result.after < result.before / 3, `${result.before} → ${result.after}`);
    assert.deepEqual(await open.all(), openBefore);
    const packed = await sql`SELECT id::text AS id, task_key, input_json FROM research_tasks WHERE research_run_id = ${done.runId} ORDER BY task_key`;
    assert.equal(packed.filter((row) => row.input_json.$packed).length, 6);
    assert.ok(packed.find((row) => row.task_key === "read")!.input_json.packet.source_corpus, "claim reuse still reads these in SQL");
    assert.equal(packed[2].input_json.provider, "mock");
    assert.deepEqual((await withTaskInputs(sql, packed as any)).map((row: any) => [row.task_key, row.input_json]), before.map(([key, text]) => [key, JSON.parse(text)]));
    assert.deepEqual(await mine(7 * day), [], "nothing left to pack");
    assert.equal(await unpackTasks(sql) >= 6, true);
    assert.deepEqual(await done.all(), before, "every value is back, digit for digit");
    assert.equal((await sql`SELECT 1 FROM task_input_packs WHERE research_run_id = ${done.runId}`).length, 0);
  } finally { await done.cleanup(); await open.cleanup(); await sql.end(); }
});

test("a store written before packing existed still imports, and packed runs travel with their pack", { skip: skipDb }, async () => {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {} });
  const f = await runFixture(sql);
  const t = scratch();
  const options = { storeDir: join(t.root, "store"), projectRoot: join(t.root, "project"), base: {} };
  try {
    const before = await f.all();
    await exportStore(sql, options);
    const manifestPath = join(t.root, "store/manifest.json"), manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    delete manifest.schema.task_input_packs;
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const same = await importStore(sql, options);
    assert.deepEqual([same.inserted, same.updated, same.deleted], [0, 0, 0]);
    delete manifest.schema.research_tasks;
    writeFileSync(manifestPath, JSON.stringify(manifest));
    await assert.rejects(importStore(sql, options), /Schema mismatch in research_tasks/);

    const plan = (await planTaskPacks(sql, { minAgeMs: 7 * day })).filter((run) => run.runId === f.runId);
    await applyTaskPacks(sql, plan, { minAgeMs: 7 * day });
    const { base } = await exportStore(sql, options);
    await f.cleanup();
    assert.ok(base.task_input_packs);
    await importStore(sql, options);
    await unpackTasks(sql);
    assert.deepEqual(await f.all(), before);
  } finally { await f.cleanup(); await sql.end(); t.done(); }
});
