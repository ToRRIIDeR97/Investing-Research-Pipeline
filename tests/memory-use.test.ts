import assert from "node:assert/strict";
import test from "node:test";
import { holdFacts } from "../src/lib/financials/held-facts";
import { csvRows } from "../src/lib/fundamentals/readers/cvm";
import { idleCollector } from "../src/lib/idle-memory";
import { fetchCapped } from "../src/lib/net";
import { repairStatements } from "../src/lib/research/repair/statement-repair";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("figures packed away read back the same, in the same order", async () => {
  const facts = {
    "us-gaap": Object.fromEntries(Array.from({ length: 173 }, (_, i) => [`Tag${(i * 37) % 173}`, { label: `é ${i}`, units: { USD: [{ end: "2025-12-31", val: i / 3, accn: `a-${i}`, fy: null }] } }])),
    dei: {},
    "ifrs-full": { Equity: { units: {} } },
  };
  const before = JSON.stringify(facts), read = holdFacts(facts, 5);
  assert.equal(await read(), facts, "figures in use are not copied");
  await pause(120);
  const [first, second] = await Promise.all([read(), read()]);
  assert.notEqual(first, facts, "unused figures are packed");
  assert.equal(first, second, "two readers share one copy");
  assert.equal(JSON.stringify(first), before);
  await pause(120);
  assert.equal(JSON.stringify(await read()), before, "they can be packed and read again");
});

/** How rows were read before lines were found in the bytes. */
function plainRows(file: Buffer, needle: string | null) {
  const lines = new TextDecoder("windows-1252").decode(file).split(/\r?\n/);
  const head = lines[0].split(";");
  return lines.slice(1).filter((line) => line && (!needle || line.includes(needle)))
    .map((line) => { const cells = line.split(";"); return Object.fromEntries(head.map((name, n) => [name, cells[n] ?? ""])); });
}

test("CSV rows are the same as from the whole text", () => {
  const bodies = ["A;B;C\r\n1;x;9512\r\n2;9512;é\r\n\r\n3;y", "A;B\n;9512;\n;9512;;9512;\n", "A;B", "", "A;B\r\n", "9512;B\r\nz;q\r\n", "A;B\r\r\n1;9512\r\r\n\r2;3", "\n1;9512", "A;B\r\n1;9512\r"];
  for (const body of bodies) for (const needle of [null, "", ";9512;", "9512", "é", "none"]) {
    const file = Buffer.from(body, "latin1");
    assert.deepEqual(csvRows(file, needle), plainRows(file, needle), JSON.stringify([body, needle]));
  }
});

test("memory is collected twice after a busy spell and then left alone", () => {
  let collected = 0;
  const check = idleCollector(() => { collected += 1; });
  for (const share of [0.5, 0.9]) check(share);
  assert.equal(collected, 0);
  for (let i = 0; i < 5; i += 1) check(0.001);
  assert.equal(collected, 2);
  check(0.4);
  for (let i = 0; i < 5; i += 1) check(0.001);
  assert.equal(collected, 4);
});

test("a capped download gives the same body however it is read", async () => {
  const body = Buffer.from(JSON.stringify({ text: "é漢😀".repeat(60_000) }));
  const server = createServer((_request, response) => { response.setHeader("content-type", "application/json"); response.end(body); }).listen(0);
  await new Promise((done) => server.once("listening", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    assert.equal(await (await fetchCapped(url)).text(), body.toString("utf8"));
    assert.deepEqual(await (await fetchCapped(url)).json(), JSON.parse(body.toString("utf8")));
    const response = await fetchCapped(url);
    assert.ok(Buffer.from(await response.clone().arrayBuffer()).equals(body));
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(body));
    assert.equal(response.headers.get("content-type"), "application/json");
  } finally { server.close(); }
});

test("statements are the same whether a report is given or read on demand", async () => {
  const html = `<html><body><ix:header><xbrli:context id="c"><xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period></xbrli:context></ix:header>
    <p>Consolidated Balance Sheets</p><table><tr><td>Assets</td><td><ix:nonFraction contextRef="c" name="us-gaap:Assets" unitRef="usd">5</ix:nonFraction></td></tr></table></body></html>`;
  const source = { id: "1", url: "u", published_at: "2026-02-01T00:00:00Z", period_end: "2025-12-31", metadata_json: { form: "10-K" } };
  const writeModule = async () => ({ module_source: "function locateStatements() { return []; }", rationale: "" });
  let reads = 0;
  const given = await repairStatements({ filings: [{ source, html }], writeModule, maxAttempts: 1 });
  const onDemand = await repairStatements({ filings: [{ source, html: async () => { reads += 1; return html; } }], writeModule, maxAttempts: 1 });
  assert.deepEqual(onDemand, given);
  assert.equal(given.tables.length, 1);
  assert.ok(reads >= 2);
});

test("the server start hook still applies the saved model settings", { skip: process.env.RESEARCH_MODEL_PROVIDER === "mock" || process.env.PRAGMA_IGNORE_SETTINGS === "1" }, async () => {
  const { register } = await import("../src/instrumentation");
  const directory = await mkdtemp(join(tmpdir(), "start-hook-")), before = { cwd: process.cwd(), env: { ...process.env } };
  try {
    await writeFile(join(directory, ".env.settings.local"), "RESEARCH_AGENT_CONCURRENCY=3\n");
    for (const name of ["RESEARCH_AGENT_CONCURRENCY"]) delete process.env[name];
    process.chdir(directory);
    process.env.NEXT_RUNTIME = "nodejs";
    await register();
    assert.equal(process.env.RESEARCH_AGENT_CONCURRENCY, "3");
  } finally {
    process.chdir(before.cwd);
    for (const name of Object.keys(process.env)) if (!(name in before.env)) delete process.env[name];
    Object.assign(process.env, before.env);
    await rm(directory, { recursive: true, force: true });
  }
});
