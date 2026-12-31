import { createHash } from "crypto";
import { mkdir } from "fs/promises";
import { join } from "path";
import { pipelineSql } from "@/db/pipeline-sql";
import { readStoredFile, writeStoredFile } from "@/lib/storage/stored-file";

const STORAGE_ROOT = join(process.cwd(), "storage", "sources");

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const STORED_EXTENSIONS = new Set(["pdf", "html", "htm", "txt", "md", "csv", "xlsx", "docx", "json"]);

export function storedExtension(fileName: string): string {
  const ext = fileName.includes(".") ? fileName.split(".").pop()!.toLowerCase() : "";
  return STORED_EXTENSIONS.has(ext) ? ext : "bin";
}

export function isSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && value.length <= 2048;
  } catch {
    return false;
  }
}

export function computeHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export async function ingestSourceFile(params: {
  fileName: string;
  buffer: Buffer;
  mimeType?: string;
  assetId?: string;
  researchRunId?: string;
  sourceType?: string;
  title?: string;
  publisher?: string;
  url?: string;
  publishedAt?: string;
  language?: string;
}): Promise<{ sourceDocumentId: string; isNew: boolean }> {
  const sql = pipelineSql();

  const hash = computeHash(params.buffer);
  const storagePath = `storage/sources/${hash}.${storedExtension(params.fileName)}`;

  const existing = await sql`
    SELECT id FROM source_documents WHERE file_hash = ${hash} LIMIT 1
  `;

  if (existing.length > 0) {
    if (params.researchRunId) {
      await sql`
        INSERT INTO research_run_sources (
          research_run_id, source_document_id, role, discovery_metadata_json
        ) VALUES (
          ${params.researchRunId}, ${existing[0].id}, 'uploaded_source', '{}'::jsonb
        )
        ON CONFLICT (research_run_id, source_document_id) DO NOTHING
      `;
    }
    return { sourceDocumentId: existing[0].id, isNew: false };
  }

  await mkdir(STORAGE_ROOT, { recursive: true });
  await writeStoredFile(join(process.cwd(), storagePath), params.buffer);

  const result = await sql`
    INSERT INTO source_documents (
      asset_id, research_run_id, source_type, title, publisher,
      url, file_hash, mime_type, language, storage_path,
      retrieved_at
    ) VALUES (
      ${params.assetId || null},
      ${params.researchRunId || null},
      ${params.sourceType || "uploaded_file"},
      ${params.title || params.fileName},
      ${params.publisher || null},
      ${params.url || null},
      ${hash},
      ${params.mimeType || null},
      ${params.language || "en"},
      ${storagePath},
      NOW()
    )
    RETURNING id
  `;

  if (params.researchRunId) {
    await sql`
      INSERT INTO research_run_sources (
        research_run_id, source_document_id, role, discovery_metadata_json
      ) VALUES (
        ${params.researchRunId}, ${result[0].id}, 'uploaded_source', '{}'::jsonb
      )
      ON CONFLICT (research_run_id, source_document_id) DO NOTHING
    `;
  }
  return { sourceDocumentId: result[0].id, isNew: true };
}

export async function getSourceDocument(id: string) {
  const sql = pipelineSql();
  const rows = await sql`
    SELECT * FROM source_documents WHERE id = ${id}
  `;
  return rows[0] || null;
}

export async function readSourceFile(storagePath: string): Promise<Buffer> {
  return readStoredFile(join(process.cwd(), storagePath));
}
