import { z } from "zod/v4";
import type { ResearchRunContext, Sql } from "../run-context";
import { saveReportArtifact } from "../reporting/store";
import { MAX_STAGE_SOURCE_REQUEST_ROUNDS, type TeamRole } from "../team-plan";
import { SOURCE_ROLES, type SourceRole } from "./roles";

export const SourceSearch = z.object({
  source_role: z.enum(SOURCE_ROLES),
  query: z.string().trim().min(5).max(300),
  reason: z.string().trim().min(5).max(600),
});
export type SourceSearch = z.infer<typeof SourceSearch>;
export const MAX_SEARCHES_PER_REQUEST = 3;

export type FetchedDocument = { source_id: string; title: string; url: string | null };
export type StageSourceRequest = SourceSearch & { id: string; status?: "fetched" | "unavailable" | "in_corpus"; documents?: FetchedDocument[] };

const STOP_WORDS = new Set(["the", "and", "for", "from", "with", "into", "onto", "its", "their", "our", "this", "that", "these", "those",
  "are", "was", "were", "has", "have", "had", "not", "but", "all", "any", "per", "via", "about", "over", "under", "than", "then", "also"]);
const terms = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) || [];

export function queryTermCoverage(query: string, text: string): number {
  const significant = [...new Set(terms(query))].filter(term => term.length >= 3 && !STOP_WORDS.has(term));
  if (!significant.length) return 0;
  const words = new Set(terms(text));
  return significant.filter(term => words.has(term)).length / significant.length;
}
export const MAX_QUERY_CHARS = 200;
const EXTERNAL_ROLES = new Set<SourceRole>(["peer_company_primary", "industry_primary", "regulatory_or_government", "macro_dataset"]);
const DOCUMENT_TERMS = new Set(["annual", "quarterly", "report", "reports", "filing", "filings", "10-k", "10-q", "20-f", "40-f", "6-k",
  "8-k", "prospectus", "statement", "statements", "results", "earnings", "presentation", "transcript", "statistics", "data", "dataset",
  "survey", "census", "bulletin", "publication", "release", "study", "outlook", "review", "index"]);
const NAME_STOP_WORDS = new Set([...STOP_WORDS, "company", "companies", "inc", "incorporated", "corp", "corporation", "holding",
  "holdings", "group", "plc", "ltd", "limited", "llc", "co", "sa", "ag", "nv", "se", "com"]);
const GENERIC_TERMS = new Set([...STOP_WORDS, "latest", "recent", "current", "fiscal", "year", "years", "official", "full", "company",
  "companies", "peer", "peers", "competitor", "competitors"]);
const OPERATOR_TOKEN = /:\/\/|^www\.|@|^[-+]|^[\p{L}_]+:|^(?:OR|AND|NOT)$/u;
const DOMAIN_TOKEN = /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:\p{L}{2,}|xn--[\p{L}\p{N}-]+)(?:\/\S*)?$/u;
const unwrap = (word: string) => word.replace(/^["'()[\]{}<>]+|["'()[\]{}<>.,;:!?]+$/gu, "");
const balanceQuotes = (text: string) => (text.split('"').length - 1) % 2 ? text.replace(/"/g, "") : text;
type SearchAsset = { name: string; symbol: string };
const nameTerms = (name: string) => terms(name).filter(term => term.length >= 3 && !NAME_STOP_WORDS.has(term));

function cleanQueryText(text: string, asset: SearchAsset): string {
  const symbol = asset.symbol.toLowerCase();
  const names = new Set(nameTerms(asset.name));
  return balanceQuotes(balanceQuotes(text.normalize("NFKC")).split(/\s+/).flatMap(raw => {
    const word = raw.replace(/[^\p{L}\p{N}&.,'"()\/-]/gu, "");
    const core = unwrap(word);
    if (!/[\p{L}\p{N}]/u.test(core)) return [];
    if (core.toLowerCase() === symbol) return [word];
    if (OPERATOR_TOKEN.test(raw) || OPERATOR_TOKEN.test(core)) return [];
    if (DOMAIN_TOKEN.test(core)) return names.has(core.split(".")[0].toLowerCase()) ? [core.split(".")[0]] : [];
    return core.split(/[,'"()&\/]+/).some(part => DOMAIN_TOKEN.test(unwrap(part))) ? [] : [word];
  }).join(" "));
}

function truncateWords(text: string, limit: number) {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit + 1);
  const atWord = cut.replace(/\s+\S*$/, "");
  return (atWord.length <= limit ? atWord : cut.slice(0, limit)).trim();
}

export function constrainSearch<T extends SourceSearch>(search: T, asset: SearchAsset): T | null {
  const text = cleanQueryText(search.query, asset);
  const words = new Set(terms(text));
  const symbol = asset.symbol.toLowerCase();
  const nameTerm = nameTerms(asset.name)[0];
  const namesAsset = words.has(symbol) || text.toLowerCase().split(/\s+/).some(word => unwrap(word) === symbol)
    || Boolean(nameTerm && words.has(nameTerm));
  if (![...words].some(word => word.length >= 3 && !STOP_WORDS.has(word))) return null;
  const external = EXTERNAL_ROLES.has(search.source_role);
  if (!namesAsset && external && !([...words].some(word => DOCUMENT_TERMS.has(word))
    && [...words].some(word => word.length >= 3 && !GENERIC_TERMS.has(word) && !DOCUMENT_TERMS.has(word) && !/^\d+$/.test(word)))) return null;
  const prefix = namesAsset || external ? "" : `${cleanQueryText(`"${asset.name}" ${asset.symbol}`, asset)} `;
  const query = cleanQueryText(prefix + truncateWords(text, MAX_QUERY_CHARS - prefix.length), asset).trim();
  return query.length >= 5 ? { ...search, query } : null;
}
export interface SourceRequestRound { round: number; task_key: string; state: "queued" | "fetched"; requests: StageSourceRequest[] }
export interface StageSourceRequests { stage_key: string; role: TeamRole; rounds: SourceRequestRound[] }

export class SourceRequestsPending extends Error {
  constructor(readonly stageKey: string) { super(`Stage ${stageKey} is waiting for requested sources`); }
}

export async function getStageSourceRequests(sql: Sql, runId: string, stageKey: string): Promise<StageSourceRequests | null> {
  const [row] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
    AND artifact_type = 'source_requests' AND scope_key = ${stageKey} AND status IN ('validated', 'accepted')
    ORDER BY artifact_version DESC LIMIT 1`;
  return row?.content_json || null;
}

export async function getQueuedSourceRequests(sql: Sql, runId: string): Promise<StageSourceRequests[]> {
  const rows = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
    AND artifact_type = 'source_requests' AND status IN ('validated', 'accepted')
    AND content_json->'rounds' @> '[{"state": "queued"}]'::jsonb ORDER BY scope_key`;
  return rows.map(row => row.content_json as StageSourceRequests);
}

export function saveStageSourceRequests(sql: Sql, ctx: Pick<ResearchRunContext, "runId" | "assetId" | "assetSlug">, ledger: StageSourceRequests) {
  return saveReportArtifact(sql, ctx, "source_requests", ledger.stage_key, ledger);
}

export function sourceRequestContext(ledger: StageSourceRequests | null) {
  const rounds = ledger?.rounds || [];
  const allowed = rounds.length < MAX_STAGE_SOURCE_REQUEST_ROUNDS;
  return {
    allowed,
    rounds_used: rounds.length,
    max_rounds: MAX_STAGE_SOURCE_REQUEST_ROUNDS,
    previous: rounds.flatMap(round => round.requests.map(request => ({
      source_role: request.source_role, query: request.query, status: request.status || "pending",
      documents: (request.documents || []).map(document => ({ title: document.title, url: document.url })),
    }))),
  };
}

export const SEARCH_QUERY_RULE = `Write each query as plain words of at most ${MAX_QUERY_CHARS} characters: no URLs, domains, email addresses or search operators (site:, inurl:, a leading minus, OR). Queries for the company's own documents are searched with its name; a query for another organisation names it and the document type.`;

export function sourceRequestRule(allowed: boolean): string {
  return allowed
    ? `If a material conclusion depends on a document missing from the corpus, you may add an optional top-level key source_requests alongside the required keys: an array of at most ${MAX_SEARCHES_PER_REQUEST} objects {source_role, query, reason}. Each query must name a specific document or entity to search for (for example a named competitor's latest annual report), never a generic phrase. ${SEARCH_QUERY_RULE} The collector fetches the documents and this task reruns with them; team_context.source_requests.previous lists what earlier requests found. Omit source_requests when the corpus is adequate, and do not repeat a previous query.`
    : "Do not return source_requests: this stage has used its collector rounds. Work with the supplied corpus and record remaining gaps in the output.";
}

export function parseSourceRequests(value: unknown, ledger: StageSourceRequests | null,
  asset: { name: string; symbol: string }): SourceSearch[] {
  if (!Array.isArray(value)) return [];
  const asked = new Set((ledger?.rounds || []).flatMap(round => round.requests.map(request => request.query.toLowerCase())));
  const searches: SourceSearch[] = [];
  for (const item of value) {
    const parsed = SourceSearch.safeParse(item);
    const search = parsed.success ? constrainSearch(parsed.data, asset) : null;
    if (!search) continue;
    const key = search.query.toLowerCase();
    if (asked.has(key)) continue;
    asked.add(key);
    searches.push(search);
    if (searches.length === MAX_SEARCHES_PER_REQUEST) break;
  }
  return searches;
}

export async function queueSourceRequests(sql: Sql, ctx: Pick<ResearchRunContext, "runId" | "assetId" | "assetSlug">,
  stageKey: string, role: TeamRole, taskKey: string, searches: SourceSearch[]) {
  const ledger = await getStageSourceRequests(sql, ctx.runId, stageKey) || { stage_key: stageKey, role, rounds: [] };
  if (ledger.rounds.some(round => round.task_key === taskKey)) return ledger;
  const round = ledger.rounds.length + 1;
  const next: StageSourceRequests = { ...ledger, rounds: [...ledger.rounds, { round, task_key: taskKey, state: "queued",
    requests: searches.map((search, index) => ({ ...search, id: `${stageKey}-${round}-${index + 1}` })) }] };
  await saveStageSourceRequests(sql, ctx, next);
  return next;
}
