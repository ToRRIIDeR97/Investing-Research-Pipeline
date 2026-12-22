// A document whose published_at only repeats its retrieval stamp (Yahoo snapshot, FRED series, World Bank context)
// is undated: kept for a normal run, excluded for a point-in-time run, never counted as after the cutoff.
import test from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { effectivePublicationDateSql, loadReportInputs } from "../src/lib/research/reporting/store";
import { loadRunSnapshot } from "../src/lib/research/scoring/load";
import { persistEvidence, storeDiscoveredSources } from "../src/lib/research/sources/corpus";
import { cleanup, createRun } from "../Implementations/research-request-routing/acceptance/fixtures";

const skip = process.env.RUN_DB_INTEGRATION !== "1";
if (!process.env.DATABASE_URL && existsSync(".env.local")) {
  const line = readFileSync(".env.local", "utf8").split(/\r?\n/).find(l => l.startsWith("DATABASE_URL="));
  if (line) process.env.DATABASE_URL = line.slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
}

test("the shared publication-date rule compares published_at with metadata retrieved_at and yields NULL", () => {
  const expression = effectivePublicationDateSql("sd");
  assert.match(expression, /sd\.metadata_json->>'retrieved_at'/);
  assert.match(expression, /sd\.published_at = \(sd\.metadata_json->>'retrieved_at'\)::timestamptz THEN NULL ELSE sd\.published_at END/);
  assert.match(effectivePublicationDateSql("d"), /d\.published_at/);
});

test("a retrieval-stamped document is undated for normal runs and excluded for point-in-time runs", { skip }, async () => {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {} });
  const run = await createRun(sql);
  try {
    await sql`UPDATE research_runs SET source_cutoff_at = created_at WHERE id = ${run.runId}`;
    const [row] = await sql`SELECT created_at FROM research_runs WHERE id = ${run.runId}`;
    const at = new Date(row.created_at).getTime();
    const retrievalAt = new Date(at + 60_000).toISOString();
    const afterCutoff = new Date(at + 120_000).toISOString();
    const beforeCutoff = new Date(at - 86_400_000).toISOString();
    const ctx = { runId: run.runId, runType: "deep_dive", assetId: run.assetId, assetName: run.assetName, assetSlug: run.assetSlug,
      symbol: run.symbol, profileId: "", profileKey: "", requiredModules: [], requiredLenses: [], marketDataCutoffAt: null, pipelineVersion: 3 } as any;
    const payload = (title: string, publishedAt: string, metadata: Record<string, unknown>) => ({
      sourceType: "web_industry_primary", title, publisher: "fixture.example", url: `https://fixture.example/${randomUUID()}`,
      content: `${title}: U.S. internet advertising revenues increased 13.9%. ${run.runId}`, mimeType: "text/plain",
      qualityScore: "0.9", publishedAt, periodEnd: null,
      metadata: { source_role: "industry_primary", system_generated: true, ...metadata }, chunkTitle: title,
    });
    const stored = await storeDiscoveredSources(sql, ctx, [
      payload("Retrieval-stamped snapshot", retrievalAt, { source: "yahoo_finance_chart", retrieved_at: retrievalAt }),
      payload("Real dated report", beforeCutoff, {}),
      payload("After-cutoff report", afterCutoff, {}),
    ] as any);
    for (const source of stored) {
      const [chunk] = await sql`SELECT dc.id FROM document_chunks dc JOIN document_parses dp ON dp.id = dc.document_parse_id
        WHERE dc.source_document_id = ${source.sourceId} AND dp.parser_name = 'research-memory' LIMIT 1`;
      await persistEvidence(sql, ctx, [source], { evidence_claims: [{ claim_text: `Claim for ${source.title}: revenue grew 13.9%.`,
        claim_type: "industry", claim_category: "fact", confidence: 0.8, source_id: source.sourceId,
        document_chunk_id: String(chunk.id) }] });
    }
    const cutoff = new Date(at).toISOString();
    const evidence = async () => (await loadReportInputs(sql as any, run.runId, cutoff)).evidence
      .map(e => [e.source_title, e.published_at]).sort();
    assert.deepEqual(await evidence(), [
      ["Real dated report", beforeCutoff],
      ["Retrieval-stamped snapshot", null],
    ], "the retrieval stamp is treated as undated; the real after-cutoff date is excluded");
    const snapshot = await loadRunSnapshot(sql as any, run.runId);
    assert.equal(snapshot.hygiene.claims_after_cutoff, 1, "only the real after-cutoff document counts as after the cutoff");
    assert.equal(snapshot.hygiene.undated_claims, 1, "the retrieval-stamped document counts as undated");
    await sql`UPDATE research_runs SET run_type = 'backtest_only' WHERE id = ${run.runId}`;
    assert.deepEqual(await evidence(), [["Real dated report", beforeCutoff]],
      "a point-in-time run excludes retrieval-stamped and after-cutoff documents");
  } finally {
    await cleanup(sql, [run.runId], [run.assetId]);
    await sql.end();
  }
});
