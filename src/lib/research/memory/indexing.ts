import type postgres from "postgres";
import { resolve, sep } from "node:path";
import { parseDocument } from "./passages";
import { EMBEDDING_BATCH_SIZE, embedTexts, passageEmbeddingText, type EmbeddingProvider } from "./embeddings";
import { readStoredText } from "@/lib/storage/stored-file";

type Sql = postgres.Sql | postgres.TransactionSql;

export const MEMORY_PARSER = "research-memory";
export const MEMORY_PARSER_VERSION = "2";

export interface IndexResult {
  parseId: string;
  passages: number;
  status: "indexed" | "current" | "unreadable";
  warnings: string[];
}

async function currentParse(sql: Sql, sourceId: string) {
  const [row] = await sql`SELECT dp.id, (SELECT COUNT(*)::int FROM document_chunks dc WHERE dc.document_parse_id = dp.id) AS passages
    FROM document_parses dp WHERE dp.source_document_id = ${sourceId} AND dp.parser_name = ${MEMORY_PARSER}
      AND dp.parser_version = ${MEMORY_PARSER_VERSION} AND dp.status = 'completed'
    ORDER BY dp.completed_at DESC NULLS LAST LIMIT 1`;
  return row ? { parseId: String(row.id), passages: Number(row.passages) } : null;
}

export async function indexDocumentContent(sql: postgres.Sql, input: { sourceId: string; content: string; mimeType: string; title: string }): Promise<IndexResult> {
  const indexed = await currentParse(sql, input.sourceId);
  if (indexed) return { ...indexed, status: "current", warnings: [] };
  const parsed = parseDocument(input.content, input.mimeType);
  return sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`research-memory:${input.sourceId}`}))`;
    const existing = await currentParse(tx, input.sourceId);
    if (existing) return { ...existing, status: "current" as const, warnings: [] };
    const warnings = parsed.passages.length ? [] : ["The document has no readable text."];
    const [parse] = await tx`INSERT INTO document_parses (source_document_id, parser_name, parser_version, status, warnings_json)
      VALUES (${input.sourceId}, ${MEMORY_PARSER}, ${MEMORY_PARSER_VERSION}, 'running', ${tx.json(warnings)})
      ON CONFLICT (source_document_id, parser_name, parser_version, parse_config_json)
      DO UPDATE SET status = 'running', warnings_json = EXCLUDED.warnings_json, output_storage_path = NULL, completed_at = NULL
      RETURNING id`;
    const parseId = String(parse.id);
    await tx`DELETE FROM document_chunks WHERE document_parse_id = ${parseId}`;
    // search_tsv goes in with the row: setting it afterwards left a dead copy of every passage and indexed each one twice.
    for (let start = 0; start < parsed.passages.length; start += 200) {
      const batch = parsed.passages.slice(start, start + 200);
      await tx`INSERT INTO document_chunks (source_document_id, document_parse_id, chunk_index, section_title, page_start, page_end,
          char_start, char_end, text, token_count, metadata_json, search_tsv)
        SELECT ${input.sourceId}, ${parseId}, p.chunk_index, p.section_title, p.page, p.page, p.char_start, p.char_end, p.text, p.token_count, p.metadata::jsonb,
          setweight(to_tsvector('english', COALESCE(p.metadata::jsonb->'section_path', '[]'::jsonb)), 'A') || setweight(to_tsvector('english', p.text), 'B')
        FROM unnest(${batch.map(passage => passage.index)}::int[], ${batch.map(passage => passage.sectionPath.at(-1) || input.title)}::text[],
          ${batch.map(passage => passage.page) as number[]}::int[], ${batch.map(passage => passage.charStart)}::int[], ${batch.map(passage => passage.charEnd)}::int[],
          ${batch.map(passage => passage.text)}::text[], ${batch.map(passage => Math.ceil(passage.text.length / 4))}::int[],
          ${batch.map(passage => JSON.stringify({ section_path: passage.sectionPath, block_types: passage.blockTypes, parser: MEMORY_PARSER }))}::text[])
          WITH ORDINALITY AS p(chunk_index, section_title, page, char_start, char_end, text, token_count, metadata, position) ORDER BY p.position`;
    }
    await tx`UPDATE document_parses SET status = 'completed', completed_at = NOW() WHERE id = ${parseId}`;
    return { parseId, passages: parsed.passages.length, status: "indexed" as const, warnings };
  });
}

async function recordUnreadable(sql: postgres.Sql, sourceId: string, warning: string): Promise<IndexResult> {
  const [parse] = await sql`INSERT INTO document_parses (source_document_id, parser_name, parser_version, status, warnings_json)
    VALUES (${sourceId}, ${MEMORY_PARSER}, ${MEMORY_PARSER_VERSION}, 'failed', ${sql.json([warning])})
    ON CONFLICT (source_document_id, parser_name, parser_version, parse_config_json)
    DO UPDATE SET status = CASE WHEN document_parses.status = 'completed' THEN document_parses.status ELSE 'failed' END,
      warnings_json = CASE WHEN document_parses.status = 'completed' THEN document_parses.warnings_json ELSE EXCLUDED.warnings_json END
    RETURNING id`;
  return { parseId: String(parse.id), passages: 0, status: "unreadable", warnings: [warning] };
}

export async function embedParse(sql: postgres.Sql, input: { parseId: string; sourceId: string; runId?: string; embeddings: EmbeddingProvider }): Promise<string[]> {
  const { embeddings } = input;
  const missing = await sql`SELECT dc.id, dc.text, dc.metadata_json->'section_path' AS section_path FROM document_chunks dc
    WHERE dc.document_parse_id = ${input.parseId}
      AND NOT EXISTS (SELECT 1 FROM document_embeddings de WHERE de.document_chunk_id = dc.id AND de.embedding_model = ${embeddings.model})
    ORDER BY dc.chunk_index`;
  for (let start = 0; start < missing.length; start += EMBEDDING_BATCH_SIZE) {
    const batch = missing.slice(start, start + EMBEDDING_BATCH_SIZE);
    const texts = batch.map(row => passageEmbeddingText(Array.isArray(row.section_path) ? row.section_path.map(String) : [], String(row.text)));
    let vectors: number[][];
    try {
      vectors = await embedTexts(embeddings, texts, { runId: input.runId, purpose: "passages", sourceId: input.sourceId });
    } catch (error) {
      const warning = error instanceof Error ? error.message : String(error);
      await sql`UPDATE document_parses SET warnings_json = COALESCE(warnings_json, '[]'::jsonb) || ${sql.json([warning])}
        WHERE id = ${input.parseId} AND NOT COALESCE(warnings_json, '[]'::jsonb) @> ${sql.json([warning])}`;
      return [warning];
    }
    const rows = batch.map((row, i) => ({ document_chunk_id: row.id, embedding_model: embeddings.model,
      embedding_dimension: vectors[i].length, embedding: sql.json(vectors[i]) }));
    await sql`INSERT INTO document_embeddings ${sql(rows, "document_chunk_id", "embedding_model", "embedding_dimension", "embedding")}
      ON CONFLICT (document_chunk_id, embedding_model) DO NOTHING`;
  }
  return [];
}

export async function ensureDocumentIndexed(sql: postgres.Sql, input: { sourceId: string; runId?: string; embeddings?: EmbeddingProvider | null }): Promise<IndexResult> {
  const result = await indexStoredDocument(sql, input.sourceId);
  if (!input.embeddings || result.status === "unreadable" || !result.passages) return result;
  const warnings = await embedParse(sql, { parseId: result.parseId, sourceId: input.sourceId, runId: input.runId, embeddings: input.embeddings });
  return { ...result, warnings: [...result.warnings, ...warnings] };
}

async function indexStoredDocument(sql: postgres.Sql, sourceId: string): Promise<IndexResult> {
  const existing = await currentParse(sql, sourceId);
  if (existing) return { ...existing, status: "current", warnings: [] };
  const [doc] = await sql`SELECT id, storage_path, mime_type, title FROM source_documents WHERE id = ${sourceId}`;
  if (!doc) throw new Error(`Source document ${sourceId} does not exist`);
  const storageRoot = resolve(process.cwd(), "storage");
  const path = resolve(process.cwd(), String(doc.storage_path || ""));
  if (!doc.storage_path || !path.startsWith(storageRoot + sep)) {
    return recordUnreadable(sql, sourceId, `The stored file path ${String(doc.storage_path || "(none)")} is outside the source storage folder.`);
  }
  let content: string;
  try {
    content = await readStoredText(path);
  } catch (error) {
    return recordUnreadable(sql, sourceId, `The stored file could not be read: ${(error as NodeJS.ErrnoException).code || (error as Error).message}.`);
  }
  return indexDocumentContent(sql, { sourceId, content, mimeType: String(doc.mime_type || "text/plain"), title: String(doc.title || "") });
}
