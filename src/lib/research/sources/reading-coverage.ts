import type postgres from "postgres";
import { jsonbText } from "@/db/pipeline-sql";
import type { RetrievalNeed } from "@/lib/research/memory";

export interface PlanQuestion { id: string; question: string; falsifier: string; why: string }

export function planQuestions(framing: Record<string, unknown> | null | undefined): PlanQuestion[] {
  const rows = Array.isArray(framing?.key_questions) ? framing.key_questions as Record<string, unknown>[] : [];
  return rows.filter((row) => row && typeof row.id === "string" && typeof row.question === "string")
    .map((row) => ({ id: String(row.id), question: String(row.question), falsifier: String(row.falsifier ?? ""), why: String(row.why_it_decides_value ?? "") }));
}

const GENERIC = /\b(?:does|would|could|can|rather|than|merely|through|above|below|under|over|within|without|consecutive|quarters?|years?|annual|annualized|disprove|disproved|value|values|company|shareholders?|required|justify|worth|durable|more|less|falling|rising|fell|falls)\b/gi;
const searchText = (text: string) => text.replace(/\S*\d\S*/g, " ").replace(/[^\p{L}\s-]+/gu, " ").replace(GENERIC, " ").replace(/\s+/g, " ").trim();

export const questionTerms = (text: string) => searchText(text).toLowerCase().split(/[\s-]+/).filter((word) => word.length >= 4)
  .map((word) => word.replace(/(?:ies|es|s|ing|ed)$/, ""));

export const MIN_QUESTION_CLAIMS = 3;
const QUESTION_PASSAGES = 8;

export function questionNeed(question: PlanQuestion, sourceIds: string[], wider = false): RetrievalNeed {
  return { key: `question:${question.id}`, sourceIds, maxPassages: wider ? QUESTION_PASSAGES * 5 : QUESTION_PASSAGES,
    query: searchText([question.question, question.falsifier, ...(wider ? [question.why] : [])].join(" ")) };
}

export function cleanQuestionIds(value: unknown, questions: Pick<PlanQuestion, "id">[]): string[] {
  const allowed = new Set(questions.map((question) => question.id));
  return Array.isArray(value) ? [...new Set(value.map(String))].filter((id) => allowed.has(id)) : [];
}

export function claimsPerQuestion(claims: Record<string, unknown>[], questions: PlanQuestion[]): Record<string, number> {
  const counts = Object.fromEntries(questions.map((question) => [question.id, 0]));
  for (const claim of claims) for (const id of cleanQuestionIds(claim.question_ids, questions)) counts[id] += 1;
  return counts;
}

export interface CoreCoverage { source_id: string; title: string; kind: string; mode: "full" | "sections"; stored: number; eligible: number; read: number }
export interface SourceCoverage {
  documents: number; documents_read: number; passages: number; passages_read: number; claims: number;
  passages_reused?: number; documents_reused?: number; claims_reused?: number;
  core: CoreCoverage[];
  questions: { id: string; question: string; claims: number; searched_again: boolean }[];
}

export async function recordSourceCoverage(sql: postgres.Sql, runId: string, coverage: Omit<SourceCoverage, "claims" | "questions">,
  questions: PlanQuestion[], searchedAgain: Set<string>): Promise<SourceCoverage> {
  const rows = await sql`SELECT metadata_json->'agent_output'->'question_ids' AS question_ids,
      metadata_json->'agent_output' ? 'reused_from_run' AS reused FROM evidence_claims
    WHERE research_run_id = ${runId} AND review_status = 'accepted' AND claim_type <> 'source_inventory_fact'`;
  const counts = claimsPerQuestion([...rows], questions);
  const stored: SourceCoverage = { ...coverage, claims: rows.length, claims_reused: rows.filter((row) => row.reused).length,
    questions: questions.map(({ id, question }) => ({ id, question, claims: counts[id], searched_again: searchedAgain.has(id) })) };
  await sql`UPDATE research_runs SET metadata_json = COALESCE(metadata_json, '{}'::jsonb)
    || jsonb_build_object('source_coverage', ${jsonbText(stored)}::text::jsonb) WHERE id = ${runId}`;
  return stored;
}
