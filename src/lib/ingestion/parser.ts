import { pipelineSql } from "@/db/pipeline-sql";
import { parserEnv } from "@/lib/parser-env";

export interface ParseResult {
  chunks: ParsedChunk[];
  tables: ParsedTable[];
  metadata: Record<string, unknown>;
  warnings: string[];
}

export interface ParsedChunk {
  chunkIndex: number;
  sectionTitle?: string;
  pageStart?: number;
  pageEnd?: number;
  charStart?: number;
  charEnd?: number;
  text: string;
  tokenCount?: number;
}

export interface ParsedTable {
  tableIndex: number;
  pageStart?: number;
  pageEnd?: number;
  title?: string;
  tableJson: Record<string, unknown>;
  confidence?: number;
}

const CHUNK_INSERT_BATCH = 200;

export async function storeParseResults(params: {
  sourceDocumentId: string;
  parserName: string;
  parserVersion: string;
  parseResult: ParseResult;
  storagePath?: string;
}): Promise<{ parseId: string; chunkCount: number; tableCount: number }> {
  const sql = pipelineSql();

  const parseId = await sql.begin(async (tx) => {
    const [parse] = await tx`
      INSERT INTO document_parses (
        source_document_id, parser_name, parser_version,
        status, warnings_json, output_storage_path
      ) VALUES (
        ${params.sourceDocumentId},
        ${params.parserName},
        ${params.parserVersion},
        'running',
        ${tx.json(params.parseResult.warnings)},
        ${params.storagePath || null}
      )
      RETURNING id
    `;
    const rows = params.parseResult.chunks.map((chunk) => ({
      source_document_id: params.sourceDocumentId,
      document_parse_id: parse.id,
      chunk_index: chunk.chunkIndex,
      section_title: chunk.sectionTitle || null,
      page_start: chunk.pageStart || null,
      page_end: chunk.pageEnd || null,
      char_start: chunk.charStart ?? null,
      char_end: chunk.charEnd ?? null,
      text: chunk.text.replace(/\u0000/g, ""),
      token_count: chunk.tokenCount || null,
    }));
    for (let start = 0; start < rows.length; start += CHUNK_INSERT_BATCH) {
      await tx`INSERT INTO document_chunks ${tx(rows.slice(start, start + CHUNK_INSERT_BATCH), "source_document_id",
        "document_parse_id", "chunk_index", "section_title", "page_start", "page_end", "char_start", "char_end", "text", "token_count")}`;
    }

    for (const table of params.parseResult.tables) {
      await tx`
        INSERT INTO extracted_tables (
          source_document_id, document_parse_id, table_index,
          page_start, page_end, table_title,
          table_json, confidence
        ) VALUES (
          ${params.sourceDocumentId},
          ${parse.id},
          ${table.tableIndex},
          ${table.pageStart || null},
          ${table.pageEnd || null},
          ${table.title || null},
          ${tx.json(table.tableJson as any)},
          ${table.confidence || null}
        )
      `;
    }
    await tx`UPDATE document_parses SET status = 'completed', completed_at = NOW() WHERE id = ${parse.id}`;
    return String(parse.id);
  });

  return {
    parseId,
    chunkCount: params.parseResult.chunks.length,
    tableCount: params.parseResult.tables.length,
  };
}

export async function invokeDoclingParser(filePath: string): Promise<ParseResult> {
  const { execFile } = await import("child_process");
  const { join } = await import("path");
  const { promisify } = await import("util");
  const { withPlainFile } = await import("@/lib/storage/stored-file");

  const parserScript = join(process.cwd(), "python", "parsers", "docling_parser.py");

  try {
    const { stdout } = await withPlainFile(filePath, (plainPath) => promisify(execFile)(
      "python3",
      [parserScript, plainPath],
      { env: parserEnv(), timeout: 120000, encoding: "utf-8", maxBuffer: 50 * 1024 * 1024 }
    ));
    return JSON.parse(stdout) as ParseResult;
  } catch (error) {
    console.warn("Docling parser not available, using basic extraction:", error);
    return basicTextExtraction(filePath);
  }
}

export class UnparseableUploadError extends Error {}

export async function basicTextExtraction(filePath: string): Promise<ParseResult> {
  const { readStoredFile } = await import("@/lib/storage/stored-file");

  const bytes = await readStoredFile(filePath);
  let content: string | null = null;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {}
  if (content === null || content.includes("\u0000")) {
    throw new UnparseableUploadError("This file is binary (for example PDF, xlsx or docx) and needs the Docling parser, which is unavailable");
  }

  const chunkSize = 2000;
  const chunks: ParsedChunk[] = [];
  for (let i = 0; i < content.length; i += chunkSize) {
    chunks.push({
      chunkIndex: Math.floor(i / chunkSize),
      text: content.slice(i, i + chunkSize),
      tokenCount: Math.ceil(content.slice(i, i + chunkSize).length / 4),
      charStart: i,
      charEnd: Math.min(content.length, i + chunkSize),
    });
  }

  return {
    chunks,
    tables: [],
    metadata: { parser: "basic_fallback" },
    warnings: ["Using basic text extraction — Docling not available"],
  };
}
