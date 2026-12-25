import { mergeSourceReaderOutputs, type SourceReaderBatch, type SourceReaderChunk } from "../source-reader-batching";
import { claimsPerQuestion, type PlanQuestion } from "../sources/reading-coverage";

type Row = Record<string, unknown>;
export interface ReaderUsage { inputTokens: number; outputTokens: number; reasoningTokens: number; costUsd: number; latencyMs: number }
export interface ReaderSample { chunks: SourceReaderChunk[]; output: Row; usage: ReaderUsage }

const text = (claim: Row) => String(claim.claim_text || claim.text || claim.claim || "");
const words = (value: string) => new Set(value.toLowerCase().match(/[a-z]{4,}/g) ?? []);
const figures = (value: string) => new Set((value.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((item) => item.replace(/,/g, "")).filter((item) => !/^(?:19|20)\d\d$/.test(item)));
const share = (a: Set<string>, b: Set<string>) => {
  const both = [...a].filter((item) => b.has(item)).length;
  return both / Math.max(1, a.size + b.size - both);
};

export function sameFact(a: Row, b: Row): boolean {
  if (String(a.document_chunk_id || a.chunk_id) !== String(b.document_chunk_id || b.chunk_id)) return false;
  const [left, right] = [figures(text(a)), figures(text(b))], wording = share(words(text(a)), words(text(b)));
  if (left.size && right.size) return [...left].some((item) => right.has(item)) && wording >= 0.3;
  return left.size === right.size && wording >= 0.5;
}

export function readerOverlap(a: Row[], b: Row[]) {
  const open = new Set(b);
  const onlyA = a.filter((claim) => {
    const match = [...open].find((other) => sameFact(claim, other));
    if (match) open.delete(match);
    return !match;
  });
  return { shared: a.length - onlyA.length, only_a: onlyA.map(text), only_b: [...open].map(text) };
}

export function summarizeReader(samples: ReaderSample[], questions: PlanQuestion[]) {
  const batches: SourceReaderBatch[] = samples.map((sample, index) => ({ id: String(index), chunks: sample.chunks, estimatedInputTokens: 0, inputBytes: 0 }));
  const merged = mergeSourceReaderOutputs(samples.map((sample) => sample.output), batches);
  const total = (key: keyof ReaderUsage) => samples.reduce((sum, sample) => sum + (sample.usage[key] || 0), 0);
  const counts = claimsPerQuestion(merged.evidence_claims, questions);
  return { claims: merged.evidence_claims, summary: {
    claims_accepted: merged.evidence_claims.length, citations_rejected: merged.rejected_invalid_citations.length,
    claims_with_figures: merged.evidence_claims.filter((claim) => figures(text(claim)).size).length,
    passages_with_claims: new Set(merged.evidence_claims.map((claim) => String(claim.document_chunk_id || claim.chunk_id))).size,
    questions_answered: Object.values(counts).filter(Boolean).length, claims_per_question: counts,
    input_tokens: total("inputTokens"), output_tokens: total("outputTokens"), reasoning_tokens: total("reasoningTokens"),
    cost_usd: Number(total("costUsd").toFixed(6)), latency_ms: total("latencyMs"),
  } };
}

export function compareReaders(withThinking: ReaderSample[], without: ReaderSample[], questions: PlanQuestion[]) {
  const a = summarizeReader(withThinking, questions), b = summarizeReader(without, questions);
  const overlap = readerOverlap(a.claims, b.claims);
  return { batches: withThinking.length, with_thinking: a.summary, without_thinking: b.summary, shared_claims: overlap.shared,
    share_of_thinking_claims_kept: a.claims.length ? Number((overlap.shared / a.claims.length).toFixed(3)) : null,
    only_with_thinking: overlap.only_a, only_without_thinking: overlap.only_b };
}

export function sampleEvenly<T>(items: T[], count: number): T[] {
  if (count >= items.length) return items;
  return Array.from({ length: count }, (_, index) => items[Math.floor((index * items.length) / count)]);
}
