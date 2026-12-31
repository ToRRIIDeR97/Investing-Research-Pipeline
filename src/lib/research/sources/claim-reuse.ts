import { createHash } from "node:crypto";
import type postgres from "postgres";
import { mergeSourceReaderOutputs, type SourceReaderBatch, type SourceReaderChunk } from "../source-reader-batching";
import { cleanQuestionIds, questionTerms, type PlanQuestion } from "./reading-coverage";

type Row = Record<string, any>;
export const FULL_READS = ["evidence_extraction_batch", "evidence_extraction_gap"];
export const FOCUSED_READS = ["evidence_extraction_question", "evidence_extraction_role_gap"];
const MAX_TASKS = 800;

export interface ReaderIdentity {
  provider: string; model: string; effort: string | null; thinking: string | null; promptVersion: string; agentPromptVersion: string;
  rules: string[]; kpis: string[]; claimsPerPassage: number;
}
export interface StoredReading {
  runId: string; full: boolean; completedAt: string; chunks: SourceReaderChunk[]; output: Row;
  questions: { id: string; question: string }[]; instructions: string; claimTarget: number;
}
export interface ReusedReading {
  batch: SourceReaderBatch; output: Row; otherRunIds: Set<string>; sameRunIds: Set<string>; fresh: SourceReaderChunk[]; claimsReused: number;
}

const KPI_LINE = /^Headline operating KPIs for this asset [^:]*: (.*)\. When source_corpus reports one/m;
const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const passageHash = (text: string) => createHash("sha256").update(text).digest("hex");
const claimText = (claim: Row) => String(claim.claim_text || claim.text || claim.claim || "").trim();

export function samePrompt(reading: Pick<StoredReading, "instructions" | "claimTarget" | "chunks">, reader: ReaderIdentity) {
  if (reader.rules.some((rule) => !reading.instructions.includes(rule))) return false;
  const stored = new Set((reading.instructions.match(KPI_LINE)?.[1] ?? "").split("; ").filter(Boolean));
  if (reader.kpis.some((kpi) => !stored.has(kpi))) return false;
  return reading.claimTarget / Math.max(1, reading.chunks.length) >= reader.claimsPerPassage / 2;
}

export function mapQuestionIds(claim: Row, asked: { id: string; question: string }[], questions: PlanQuestion[]): string[] {
  const answered = new Set(cleanQuestionIds(claim.question_ids, asked).map((id) => squash(asked.find((item) => item.id === id)!.question)));
  const words = new Set(questionTerms(claimText(claim)));
  return questions.filter((question) => {
    if (answered.has(squash(question.question))) return true;
    if (asked.some((item) => squash(item.question) === squash(question.question))) return false;
    const terms = [...new Set(questionTerms(`${question.question} ${question.falsifier}`))];
    const shared = terms.filter((term) => words.has(term)).length;
    return shared >= 3 && shared >= terms.length * 0.3;
  }).map((question) => question.id);
}

export function reuseReadings(input: {
  runId: string; chunks: SourceReaderChunk[]; readings: StoredReading[]; reader: ReaderIdentity; questions: PlanQuestion[];
  documentKeys: Map<string, string>; rejected: Set<string>;
}): ReusedReading {
  const { chunks, readings, reader, questions, documentKeys } = input;
  const key = (chunk: SourceReaderChunk) => `${documentKeys.get(chunk.source_id) ?? chunk.source_id}|${passageHash(chunk.content_excerpt)}`;
  const wanted = new Map(chunks.map((chunk) => [key(chunk), chunk]));
  const base = new Map<string, string>(), claims = new Map<string, { claim: Row; runId: string }[]>();
  const contradictions: Row[] = [];
  const ordered = [...readings].sort((a, b) => Number(b.full) - Number(a.full) || b.completedAt.localeCompare(a.completedAt));
  for (const reading of ordered) {
    if (reading.full && !samePrompt(reading, reader)) continue;
    const batch = { id: "stored", chunks: reading.chunks, estimatedInputTokens: 0, inputBytes: 0 };
    const accepted = mergeSourceReaderOutputs([reading.output], [batch]).evidence_claims;
    if (reading.full && !accepted.length) continue;
    let used = false;
    for (const old of reading.chunks) {
      if (!documentKeys.has(old.source_id)) continue;
      const at = key(old), current = wanted.get(at);
      if (!current) continue;
      if (reading.full) {
        if (base.has(at) && base.get(at) !== reading.runId) continue;
        base.set(at, reading.runId);
      } else if (!base.has(at)) continue;
      used = true;
      const shift = Number(current.char_start ?? 0) - Number(old.char_start ?? 0);
      for (const claim of accepted) {
        if (String(claim.document_chunk_id || claim.chunk_id) !== old.document_chunk_id || input.rejected.has(claimText(claim))) continue;
        const { chunk_id: _chunk, source_document_id: _source, ...rest } = claim;
        claims.set(at, [...(claims.get(at) ?? []), { runId: reading.runId, claim: {
          ...rest, source_id: current.source_id, document_chunk_id: current.document_chunk_id,
          ...(Number.isFinite(Number(claim.char_start)) && Number.isFinite(Number(claim.char_end)) && claim.char_end != null
            ? { char_start: Number(claim.char_start) + shift, char_end: Number(claim.char_end) + shift } : {}),
          question_ids: mapQuestionIds(claim, reading.questions, questions),
          ...(reading.runId === input.runId ? {} : { reused_from_run: reading.runId }),
        } }]);
      }
    }
    if (used && Array.isArray(reading.output.contradictions)) contradictions.push(...reading.output.contradictions);
  }
  const kept = chunks.filter((chunk) => base.has(key(chunk)));
  const found = kept.flatMap((chunk) => claims.get(key(chunk)) ?? []);
  const texts = new Set(found.map((item) => claimText(item.claim)));
  const from = (same: boolean) => new Set(kept.filter((chunk) => (base.get(key(chunk)) === input.runId) === same).map((chunk) => chunk.document_chunk_id));
  return {
    batch: { id: "stored", chunks: kept, estimatedInputTokens: 0, inputBytes: 0 },
    output: { evidence_claims: found.map((item) => item.claim), contradictions: contradictions.filter((entry) =>
      Array.isArray(entry?.claim_texts) && entry.claim_texts.length === 2 && entry.claim_texts.every((text: unknown) => texts.has(String(text).trim()))),
      source_gaps: [], low_confidence_items: [], rejected_candidates: [] },
    otherRunIds: from(false), sameRunIds: from(true),
    fresh: chunks.filter((chunk) => !base.has(key(chunk))),
    claimsReused: found.filter((item) => item.runId !== input.runId).length,
  };
}

const object = (value: unknown): Row => {
  if (typeof value === "string") { try { return object(JSON.parse(value)); } catch { return {}; } }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
};
const list = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : [];

export async function loadReusedReadings(sql: postgres.Sql, input: {
  runId: string; assetId: string; cutoff: Date; chunks: SourceReaderChunk[]; reader: ReaderIdentity; questions: PlanQuestion[]; freshRead?: boolean;
}): Promise<ReusedReading> {
  const { runId, chunks, reader } = input;
  const sourceIds = [...new Set(chunks.map((chunk) => chunk.source_id))];
  const documents = await sql`
    SELECT twin.id, COALESCE(twin.url, twin.id::text) AS document_key
    FROM source_documents twin
    WHERE COALESCE(twin.published_at, CASE WHEN twin.id = ANY(${sourceIds}::uuid[]) THEN NULL ELSE twin.created_at END, '-infinity'::timestamptz) <= ${input.cutoff}
      AND (twin.id = ANY(${sourceIds}::uuid[]) OR twin.url IN (SELECT url FROM source_documents WHERE id = ANY(${sourceIds}::uuid[]) AND url IS NOT NULL))
  `;
  const documentKeys = new Map(documents.map((row) => [String(row.id), String(row.document_key)]));
  const rows = documentKeys.size ? await sql`
    SELECT rt.research_run_id, rt.task_type, rt.completed_at, rt.output_json, rt.input_json->'packet'->'source_corpus' AS chunks,
      rt.input_json->'packet'->'research_framing'->'key_questions' AS questions, rt.input_json->>'prompt_instructions' AS instructions,
      rt.input_json->'packet'->'batch'->>'claim_target' AS claim_target
    FROM research_tasks rt JOIN research_runs rr ON rr.id = rt.research_run_id
    WHERE rr.asset_id = ${input.assetId} AND rt.status = 'completed' AND rt.validation_status IS DISTINCT FROM 'invalid'
      AND rt.task_type = ANY(${[...FULL_READS, ...FOCUSED_READS]}::text[])
      AND (rt.research_run_id = ${runId} OR (${!input.freshRead} AND rt.completed_at <= NOW()))
      AND rt.input_json->>'provider' = ${reader.provider} AND rt.input_json->>'model' = ${reader.model}
      AND COALESCE(rt.input_json->>'effort', '') = ${reader.effort ?? ""} AND COALESCE(rt.input_json->>'thinking', '') = ${reader.thinking ?? ""}
      AND rt.input_json->>'prompt_version' = ${reader.promptVersion} AND rt.input_json->>'agent_prompt_version' = ${reader.agentPromptVersion}
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(rt.input_json->'packet'->'source_corpus') = 'array'
        THEN rt.input_json->'packet'->'source_corpus' ELSE '[]'::jsonb END) c WHERE c->>'source_id' = ANY(${[...documentKeys.keys()]}::text[]))
    ORDER BY rt.completed_at DESC LIMIT ${MAX_TASKS}
  ` : [];
  const readings: StoredReading[] = rows.map((row) => ({
    runId: String(row.research_run_id), full: FULL_READS.includes(String(row.task_type)), completedAt: new Date(row.completed_at).toISOString(),
    chunks: list(row.chunks) as unknown as SourceReaderChunk[], output: object(row.output_json), instructions: String(row.instructions ?? ""),
    questions: list(row.questions).map((item) => ({ id: String(item.id), question: String(item.question ?? "") })), claimTarget: Number(row.claim_target) || 0,
  }));
  const rejected = readings.length ? await sql`SELECT DISTINCT claim_text FROM evidence_claims WHERE asset_id = ${input.assetId} AND review_status = 'rejected'` : [];
  return reuseReadings({ runId, chunks, readings, reader, questions: input.questions, documentKeys, rejected: new Set(rejected.map((row) => String(row.claim_text).trim())) });
}

export const freshReadRequested = (metadata: unknown, env: Record<string, string | undefined> = process.env) =>
  env.RESEARCH_FRESH_READ === "1" || object(metadata).fresh_read === true;
