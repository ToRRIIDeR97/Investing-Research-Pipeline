import assert from "node:assert/strict";
import test from "node:test";
import postgres from "postgres";
import { loadEnv, skipDb as skip } from "../Implementations/research-memory/acceptance/fixtures";

loadEnv();

const INDEXES: Record<string, { table: string; columns: string }> = {
  document_chunks_source_document_idx: { table: "document_chunks", columns: "(source_document_id)" },
  evidence_claims_run_review_idx: { table: "evidence_claims", columns: "(research_run_id, review_status)" },
  evidence_links_claim_idx: { table: "evidence_links", columns: "(evidence_claim_id)" },
  source_locations_chunk_idx: { table: "source_locations", columns: "(document_chunk_id)" },
  source_locations_source_document_idx: { table: "source_locations", columns: "(source_document_id)" },
};

test("chunk, claim, link and location lookups by their foreign keys have indexes the planner can use", { skip }, async () => {
  const sql = postgres(process.env.DATABASE_URL!);
  try {
    const rows = await sql`SELECT indexname, tablename, indexdef FROM pg_indexes WHERE indexname = ANY(${Object.keys(INDEXES)}::text[])`;
    for (const [name, { table, columns }] of Object.entries(INDEXES)) {
      const row = rows.find(r => r.indexname === name);
      assert.ok(row, `${name} exists`);
      assert.equal(row.tablename, table);
      assert.ok(String(row.indexdef).endsWith(`USING btree ${columns}`), String(row.indexdef));
    }
    // The valuation share-count lookup and the source view filter chunks by document.
    const plan = await sql.begin(async tx => {
      await tx`SET LOCAL enable_seqscan = off`;
      return tx`EXPLAIN SELECT id FROM document_chunks WHERE source_document_id = ${"00000000-0000-0000-0000-000000000000"}::uuid AND text LIKE '%diluted%'`;
    });
    assert.match(plan.map(r => r["QUERY PLAN"]).join("\n"), /document_chunks_source_document_idx/);
  } finally { await sql.end(); }
});

// Small reference tables that are never deleted from; a foreign key to one of them needs no index.
const REFERENCE_TABLES = ["research_profiles", "metric_definitions", "valuation_methods", "legal_entities", "investment_checklists"];

test("every foreign key outside the reference tables leads an index (drizzle/0027)", { skip }, async () => {
  const sql = postgres(process.env.DATABASE_URL!);
  try {
    // An unindexed foreign key makes run- and asset-scoped reads, and the FK check on each parent delete, scan the table.
    const rows = await sql`
      SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1
        AND c.confrelid::regclass::text <> ALL(${REFERENCE_TABLES}::text[])
        AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
      ORDER BY 1, 2`;
    assert.deepEqual(rows.map(r => `${r.tbl}.${r.col}`), []);
  } finally { await sql.end(); }
});
