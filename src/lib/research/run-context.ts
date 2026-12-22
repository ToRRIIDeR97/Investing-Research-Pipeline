/**
 * Research OS v3 run context and stage-handler shared services.
 *
 * The research runtime is deliberately separate from the legacy monolith:
 * each stage handler receives a ResearchRunContext and produces one bounded
 * artifact family. Model access goes through callResearchAgent, which enforces
 * budget preflight and per-attempt ledger recording identically to v2.
 */

import { jsonbText } from "@/db/pipeline-sql";
import postgres from "postgres";
import { createHash } from "node:crypto";
import { runResearchAgent, buildTaskPrompt, UNTRUSTED_DATA_RULE } from "@/lib/agent-harness/runner";
import { getAgentConfig, type ResearchAgentName } from "@/lib/agent-harness/registry";
import { recordEffectiveTaskConfig, taskExecution } from "./model-tiering";
import { validateSchema } from "@/lib/agent-harness/validation";
import { assertModelBudgetAvailable, recordModelCall } from "@/lib/agents/model-calls";
import { composeProfile } from "./archetypes/compose";
import type { ComposedProfile } from "./archetypes/types";
import type { ValidationResult } from "@/lib/workflow/validators";
import { CURRENT_PIPELINE_VERSION } from "./version";
import { RESEARCH_DOCTRINE } from "./reporting/contracts";
import { STAGE_OWNERS, TEAM_ROLES, STAGE_DEPENDENCIES, SOURCE_REQUEST_ROLES } from "./team-plan";
import { SourceRequestsPending, getStageSourceRequests, parseSourceRequests, queueSourceRequests,
  sourceRequestContext, sourceRequestRule } from "./sources/source-requests";
import { loadReportInputs } from "./reporting/store";
import { getStageOutputContract } from "./stage-contracts";
import { researchPacketForModel } from "./reporting/packet";
import { ANALYSIS_PACKET_BYTES, ANALYSIS_PACKET_STAGES, CAPPED_PACKET_RULE, fitCallPacket } from "./call-packet";
import { FILING_PASSAGE_RULE, FILING_PASSAGE_TASKS, loadFilingPassages } from "./memory/filing-passages";
import { FinancialAnalytics, analyticsDigest } from "./history/analytics";
import { PRIOR_RESEARCH_RULE, PRIOR_RESEARCH_STAGES } from "./lineage/prior-research";
import { loadPriorResearch } from "./lineage/runs";
import { FRAMING_EXCLUDED_TASKS, FRAMING_RULE } from "./framing";
export type { ValidationResult };

export type Sql = ReturnType<typeof postgres>;

export const HANDLER_VERSION = "3.0.0";
export const SCHEMA_VERSION = "3.0.0";
export const VALIDATOR_VERSION = "1.0.0";
// v2: instructions sent as a system message and run-wide packet context first, for provider prompt caching.
// v3: the untrusted-data rule, and per-call packet keys last, after the shared context and its cache breakpoint.
export const PROMPT_VERSION = "v3-runtime-v3";

export interface ResearchRunContext {
  runId: string;
  assetId: string;
  assetName: string;
  assetSlug: string;
  symbol: string;
  runType: string;
  pipelineVersion: typeof CURRENT_PIPELINE_VERSION;
  cutoffAt: Date;
  marketDataCutoffAt: Date | null;
  profileId: string | null;
  profileKey: string | null;
  researchQuestion: string;
  budgetLimitUsd: number;
  /** The run's forecast years from the plan gate; null uses the environment default. */
  forecastYears?: number | null;
  budgetSpentUsd: number;
  budgetRemainingUsd: number;
  testMode: boolean;
  syntheticFixtureId: string | null;
  composedProfile: ComposedProfile | null;
  archetypeKeys: string[];
  overlayKeys: string[];
  /** The framing the human approved at the plan gate (metadata.research_framing); null before approval or for older runs. */
  researchFraming?: Record<string, unknown> | null;
  timingHypothesis: {
    hypothesis_text: string;
    accepted: boolean;
    accepted_at?: string;
    accepted_by?: string;
  } | null;
  /** Aborts in-flight model calls when the worker stops, loses its lease or the run is cancelled. */
  signal?: AbortSignal;
}

export interface StageHandler<TOutput = unknown> {
  stageKey: string;
  execute(context: ResearchRunContext): Promise<TOutput>;
  validate?(context: ResearchRunContext, output: TOutput): Promise<ValidationResult>;
}

type RunRow = {
  id: string;
  run_type: string;
  status: string;
  asset_id: string;
  profile_id: string | null;
  research_question: string | null;
  source_cutoff_at: string | Date | null;
  created_at: string | Date | null;
  market_data_cutoff_at: string | Date | null;
  budget_limit_usd: string | number | null;
  forecast_years: number | null;
  actual_cost_usd: string | number | null;
  pipeline_version: number | string | null;
  metadata_json: unknown;
  canonical_name: string;
  slug: string;
  profile_key: string | null;
  symbol: string | null;
};

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/**
 * Load the run-scoped context for a execution. The composed profile is
 * rebuilt from run metadata when an archetype composition has already been
 * accepted; otherwise it is composed on demand from the requested archetypes
 * so later handlers can rely on it without re-deriving asset identity.
 */
export async function loadRunContext(sql: Sql, runId: string): Promise<ResearchRunContext> {
  const rows = await sql<RunRow[]>`
    SELECT
      rr.id, rr.run_type, rr.status, rr.asset_id, rr.profile_id,
      rr.research_question, rr.source_cutoff_at, rr.created_at, rr.market_data_cutoff_at,
      rr.budget_limit_usd, rr.forecast_years, rr.actual_cost_usd, rr.pipeline_version, rr.metadata_json,
      a.canonical_name, a.slug,
      rp.profile_key,
      l.symbol
    FROM research_runs rr
    JOIN assets a ON a.id = rr.asset_id
    LEFT JOIN research_profiles rp ON rp.id = rr.profile_id
    LEFT JOIN instruments i ON i.asset_id = a.id
    LEFT JOIN listings l ON l.instrument_id = i.id AND l.active_to IS NULL
    WHERE rr.id = ${runId}
    ORDER BY l.is_primary DESC NULLS LAST, l.created_at ASC NULLS LAST
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw new Error(`Research run not found: ${runId}`);
  const pipelineVersion = Number(row.pipeline_version || 1);
  if (pipelineVersion !== CURRENT_PIPELINE_VERSION) {
    throw new Error(`Run ${runId} has unsupported pipeline_version ${pipelineVersion}. Only pipeline_version ${CURRENT_PIPELINE_VERSION} is supported.`);
  }

  const metadata = asObject(row.metadata_json);
  const archetypeKeys = Array.isArray(metadata.v3_archetypes)
    ? (metadata.v3_archetypes as unknown[]).map(String)
    : [];
  const overlayKeys = Array.isArray(metadata.v3_overlays)
    ? (metadata.v3_overlays as unknown[]).map(String)
    : [];
  const timingHypothesis = metadata.timing_hypothesis && typeof metadata.timing_hypothesis === "object"
    ? (metadata.timing_hypothesis as ResearchRunContext["timingHypothesis"])
    : null;

  let composedProfile: ComposedProfile | null = null;
  if (archetypeKeys.length > 0) {
    const { profile, errors } = composeProfile(
      `${row.slug}-v3`,
      row.asset_id,
      archetypeKeys,
      overlayKeys,
      timingHypothesis || undefined
    );
    if (!errors.some((error) => error.code === "conflict")) {
      composedProfile = profile;
    }
  }

  // Runs store their cutoff at creation; older rows without one fall back to the
  // creation time so every stage, retry and resume sees the same point in time.
  const cutoffAt = new Date(row.source_cutoff_at ?? row.created_at ?? Date.now());
  const budgetLimit = Number(row.budget_limit_usd || 0);
  const budgetSpent = Number(row.actual_cost_usd || 0);

  return {
    runId,
    assetId: row.asset_id,
    assetName: row.canonical_name,
    assetSlug: row.slug,
    symbol: String(row.symbol || row.slug).toUpperCase(),
    runType: row.run_type,
    pipelineVersion: CURRENT_PIPELINE_VERSION,
    cutoffAt,
    marketDataCutoffAt: row.market_data_cutoff_at ? new Date(row.market_data_cutoff_at) : null,
    profileId: row.profile_id,
    profileKey: row.profile_key,
    researchQuestion: row.research_question || "",
    budgetLimitUsd: budgetLimit,
    forecastYears: row.forecast_years == null ? null : Number(row.forecast_years),
    budgetSpentUsd: budgetSpent,
    budgetRemainingUsd: Math.max(0, budgetLimit - budgetSpent),
    testMode: process.env.RESEARCH_TEST_MODE === "1",
    syntheticFixtureId: process.env.RESEARCH_TEST_MODE === "1"
      ? String(metadata.synthetic_fixture_id || `fixture:${row.slug}:v3`)
      : null,
    composedProfile,
    archetypeKeys,
    overlayKeys,
    researchFraming: metadata.research_framing && typeof metadata.research_framing === "object"
      ? metadata.research_framing as Record<string, unknown> : null,
    timingHypothesis,
  };
}

/**
 * Persist the accepted archetype composition on the run so every later
 * handler and resume shares the same composed profile.
 */
export async function persistV3Composition(
  sql: Sql,
  runId: string,
  archetypes: string[],
  overlays: string[]
): Promise<void> {
  await sql`
    UPDATE research_runs
    SET metadata_json = coalesce(metadata_json, '{}'::jsonb)
                         || ${jsonbText({ v3_archetypes: archetypes, v3_overlays: overlays })}::text::jsonb,
        updated_at = NOW()
    WHERE id = ${runId}
  `;
}

export async function createV3Task(
  sql: Sql,
  runId: string,
  stageKey: string,
  taskKey: string,
  taskType: string,
  agentName: string,
  input: Record<string, unknown> = {}
): Promise<{ id: string; stage_id: string }> {
  const existing = await sql`
    SELECT id, stage_id, status FROM research_tasks
    WHERE research_run_id = ${runId} AND task_key = ${taskKey}
    ORDER BY created_at DESC
    LIMIT 1
  `;
  if (existing[0] && existing[0].status === "completed") {
    return { id: existing[0].id, stage_id: existing[0].stage_id };
  }
  // Find the stage_id first (avoid INSERT...SELECT which breaks sql.json in postgres.js v3.4.5)
  const stage = await sql`
    SELECT id FROM research_stages
    WHERE research_run_id = ${runId} AND stage_key = ${stageKey}
    LIMIT 1
  `;
  if (!stage[0]) throw new Error(`Stage not found for task: ${stageKey}`);
  const rows = await sql`
    INSERT INTO research_tasks (
      research_run_id, stage_id, task_key, task_type, agent_name,
      status, priority, input_json, started_at
    ) VALUES (
      ${runId}, ${stage[0].id}, ${taskKey}, ${taskType}, ${agentName},
      'running', 80, ${JSON.stringify({ system_generated: true, pipeline_version: CURRENT_PIPELINE_VERSION, ...input })}::text::jsonb, NOW()
    )
    RETURNING id, stage_id
  `;
  return rows[0] as { id: string; stage_id: string };
}

export async function latestV3TaskOutput(
  sql: Sql,
  runId: string,
  taskKey: string
): Promise<Record<string, unknown> | null> {
  const rows = await sql`
    SELECT output_json
    FROM research_tasks
    WHERE research_run_id = ${runId}
      AND task_key = ${taskKey}
      AND status = 'completed'
      AND validation_status IS DISTINCT FROM 'invalid'
      AND output_json IS NOT NULL
    ORDER BY completed_at DESC NULLS LAST, created_at DESC
    LIMIT 1
  `;
  const output = rows[0]?.output_json;
  if (output && typeof output === "object") return output as Record<string, unknown>;
  if (typeof output === "string") {
    try {
      const parsed = JSON.parse(output);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function completeV3Task(sql: Sql, taskId: string, output: unknown): Promise<void> {
  await sql`
    UPDATE research_tasks
    SET status = 'completed',
        output_json = ${JSON.stringify(output ?? {})}::text::jsonb,
        failure_reason = NULL,
        completed_at = NOW(),
        updated_at = NOW()
    WHERE id = ${taskId}
  `;
}

export async function failV3Task(sql: Sql, taskId: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await sql`
    UPDATE research_tasks
    SET status = 'failed',
        failure_reason = ${message.slice(0, 4000)},
        completed_at = NOW(),
        updated_at = NOW()
    WHERE id = ${taskId}
  `;
}

// Run-wide context leads the packet, so calls with the same instructions (report sections, extraction
// batches, retries) also share the packet's leading bytes and the provider can reuse them from cache.
// prior_research is present only when the run builds on a prior run; without it the packet is unchanged.
const RUN_CONTEXT_KEYS = ["asset", "research_question", "research_framing", "prior_research", "source_cutoff", "profile", "coverage_requirements", "evidence_claims", "filing_passages",
  "financial_analytics", "financial_statement_summary", "report_facts", "peer_benchmark", "demand_backdrop"];

/** Stages whose calls get the financial_analytics digest in their shared packet prefix. */
export const ANALYTICS_DIGEST_STAGES = new Set(["company_genesis", "business_process_analysis", "moat_analysis", "operating_model",
  "operating_scenarios", "asset_valuation", "decision_synthesis"]);
export const FINANCIAL_ANALYTICS_RULE = "financial_analytics is computed by code from the filed statements: 20-quarter statistics (median, min, max, latest, percentile of the latest), segment economics (who earns, who burns), cash conversion, working-capital days and capital allocation. Tables are { columns, rows }; amounts are currency millions and ratios are decimals. Use its figures instead of recomputing them, compare current values with their history, and cite its artifact_id for them. A null value means the input was not captured: say so rather than estimating it.";

export const PEER_BENCHMARK_RULE = "peer_benchmark holds named peers' consolidated SEC figures (USD millions): last 8 quarters of revenue and operating income, TTM operating margin and revenue growth, and annual cash flow and capex. Compare the company's growth, margin and capex intensity with them and cite the artifact_id; its gaps name peers without SEC data. It has no segment detail.";
export const DEMAND_BACKDROP_RULE = "demand_backdrop holds the home country's demand series (retail sales, consumption, e-commerce, inflation or GDP growth) with latest values and year-on-year change. State whether the forecast's revenue growth needs share gains or pricing above end-demand growth, and cite the artifact_id.";
const BENCHMARK_INJECTIONS: [string, Set<string>, string][] = [
  ["peer_benchmark", new Set(["business_process_analysis", "moat_analysis", "asset_valuation", "decision_synthesis"]), PEER_BENCHMARK_RULE],
  ["demand_backdrop", new Set(["business_process_analysis", "operating_model", "operating_scenarios"]), DEMAND_BACKDROP_RULE],
];

export function runContextFirst(packet: Record<string, unknown>): Record<string, unknown> {
  const leading = RUN_CONTEXT_KEYS.filter(key => key in packet);
  const keys = Object.keys(packet);
  if (leading.every((key, index) => keys[index] === key)) return packet;
  return { ...Object.fromEntries(leading.map(key => [key, packet[key]])), ...packet };
}

/** Moves the keys that differ between sibling calls to the end, after everything they share. */
export function perCallKeysLast(packet: Record<string, unknown>, perCallKeys: string[] = []): Record<string, unknown> {
  const last = perCallKeys.filter(key => key in packet);
  if (!last.length) return packet;
  return { ...Object.fromEntries(Object.entries(packet).filter(([key]) => !last.includes(key))),
    ...Object.fromEntries(last.map(key => [key, packet[key]])) };
}

export function exactJsonPrompt(params: {
  agentName: string;
  requiredKeys: string[];
  packet: Record<string, unknown>;
  extraRules?: string[];
}): string {
  return [
    `Run Research OS v3 agent: ${params.agentName}.`,
    "",
    "Return exactly one JSON object. Do not return Markdown, prose, code fences, or nested wrapper objects.",
    `The top-level object must contain exactly these required keys: ${params.requiredKeys.join(", ")}.`,
    "For every top-level artifact object, artifact_type must exactly equal its enclosing top-level key.",
    "If evidence is insufficient, return empty arrays for the relevant fields and explain gaps in source_gaps or unresolved fields.",
    UNTRUSTED_DATA_RULE,
    ...(["asset-analyst", "valuation-analyst", "research-reviewer", "metric-normalizer", "table-normalizer", "source-reader", "export-writer"].includes(params.agentName) ? RESEARCH_DOCTRINE : []),
    ...(params.extraRules || []),
    "",
    "Task packet:",
    JSON.stringify(runContextFirst(params.packet)),
  ].join("\n");
}

const PACKET_HEADING = "Task packet:\n";

/**
 * The task row keeps the packet once. A prompt that ends with exactly that packet (the exactJsonPrompt layout)
 * is stored as the instructions before it, with the prompt's SHA-256 and byte length; any other prompt is
 * stored whole. jsonb reorders object keys, so the hash, not a rebuild from the stored packet, names the bytes sent.
 */
export function storedTaskRequest<T extends { packet: Record<string, unknown>; prompt: string }>(request: T) {
  const { prompt, ...rest } = request;
  const at = prompt.lastIndexOf(PACKET_HEADING);
  if (at < 0 || prompt.slice(at + PACKET_HEADING.length) !== JSON.stringify(runContextFirst(request.packet))) return request;
  return { ...rest, prompt_instructions: prompt.slice(0, at), prompt_sha256: createHash("sha256").update(prompt).digest("hex"),
    prompt_bytes: Buffer.byteLength(prompt) };
}

/** A completed model task is reusable only for the same request and contract. */
export function researchTaskKey(taskKey: string, request: Record<string, unknown>): string {
  return `${taskKey}:${createHash("sha256").update(JSON.stringify(request)).digest("hex").slice(0, 24)}`;
}

export type ResearchCallParams = {
  sql: Sql;
  ctx: ResearchRunContext;
  stageKey: string;
  taskKey: string;
  taskType: string;
  agentName: Parameters<typeof runResearchAgent>[0]["agentName"];
  /** "premium", "mid" or "cheap" picks the task's model, effort and limits (model-tiering.ts); other values keep the agent's. */
  modelTier: string;
  packet: Record<string, unknown>;
  prompt?: string;
  promptFactory?: (packet: Record<string, unknown>) => string;
  outputFormat?: Parameters<typeof runResearchAgent>[0]["outputFormat"];
  /** Packet keys that differ between sibling calls; they follow the shared context and its cache breakpoint. */
  perCallKeys?: string[];
  /**
   * Applied to the finished packet, after every block above is added (filing passages, prior research, benchmarks).
   * The report runtime passes its citation tokenizer here, so blocks added late carry tokens too and are matched to
   * claims by their stored ids first.
   */
  packetTransform?: (packet: Record<string, unknown>) => Record<string, unknown>;
};

/**
 * The packet a call sends: per-call keys last, the model view of large artifacts, fitted to `budget` bytes when one
 * is given (analysis stages, fitCallPacket), then the caller's transform.
 */
export function finishCallPacket(packet: Record<string, unknown>, perCallKeys?: string[], transform?: ResearchCallParams["packetTransform"],
  budget?: number) {
  const view = researchPacketForModel(perCallKeysLast(packet, perCallKeys));
  const fitted = budget ? fitCallPacket(view, perCallKeys, budget) : view;
  return transform ? transform(fitted) : fitted;
}

/**
 * The packet and rules a stage call sends: team context, source-request state, the analytics digest and filing
 * passages are added here. It only reads the database, so scripts can rebuild a call's exact prompt.
 */
export async function prepareResearchCall(params: ResearchCallParams) {
  const role = STAGE_OWNERS[params.stageKey];
  // Only the stage owner's own analysis may ask the collector for documents; helpers such as the
  // repair agent and team coordination calls cannot.
  const asksForSources = Boolean(role && SOURCE_REQUEST_ROLES.includes(role) && !params.taskType.startsWith("team_")
    && params.agentName === TEAM_ROLES[role].agent);
  const sourceLedger = asksForSources ? await getStageSourceRequests(params.sql, params.ctx.runId, params.stageKey) : null;
  const sourceRequests = asksForSources ? sourceRequestContext(sourceLedger) : null;
  // Rules precede the task packet, which stays the last part of the prompt.
  const addRule = (rule: string, unlessPresent = false) => {
    const withRule = (text: string) => {
      const at = text.lastIndexOf("\n\nTask packet:");
      // Only the instructions count: packet text could quote the rule.
      if (unlessPresent && text.slice(0, at >= 0 ? at : undefined).includes(rule)) return text;
      return at >= 0 ? `${text.slice(0, at)}\n${rule}${text.slice(at)}` : `${rule}\n${text}`;
    };
    const factory = params.promptFactory;
    if (factory) params = { ...params, promptFactory: packet => withRule(factory(packet)) };
    else if (params.prompt) params = { ...params, prompt: withRule(params.prompt) };
  };
  // exactJsonPrompt states the untrusted-data rule; a hand-written prompt gets it here, so no stage call lacks it (#27).
  addRule(UNTRUSTED_DATA_RULE, true);
  if (sourceRequests) addRule(sourceRequestRule(sourceRequests.allowed));
  // The approved framing is the same for every call of a run, so it leads the shared, cached part of the packet.
  if (params.ctx.researchFraming && !FRAMING_EXCLUDED_TASKS.has(params.taskType) && !("research_framing" in params.packet)) {
    params = { ...params, packet: { ...params.packet, research_framing: params.ctx.researchFraming } };
    addRule(FRAMING_RULE);
  }
  if (role && !params.taskType.startsWith("team_")) {
    const rows = await params.sql`SELECT artifact_type, scope_key, content_json FROM research_artifacts
      WHERE research_run_id = ${params.ctx.runId} AND status IN ('validated', 'accepted')
        AND (artifact_type = 'team_requests' OR (artifact_type = 'agent_brief' AND scope_key = ${role}))`;
    const requests = rows.find(r => r.artifact_type === "team_requests")?.content_json?.requests || [];
    // Handlers supply tailored views of older inputs; do not copy the whole archive into every successor.
    const dependencies = STAGE_DEPENDENCIES[params.stageKey] || [];
    // Stages after historical_record read its economics from the financial_analytics digest, not raw observations.
    const types = new Set(dependencies.flatMap(key => getStageOutputContract(key)?.requiredKeys || []));
    // Only the dependency types and, when the packet has none, the evidence are read; no input hash is needed.
    // Report packets carry their own artifact selection, which upstream_artifacts would only repeat.
    const ownArtifacts = "artifacts" in params.packet;
    const inputs = role === "data" || (ownArtifacts && params.packet.evidence_claims) ? { artifacts: [], evidence: [] } :
      await loadReportInputs(params.sql, params.ctx.runId, params.ctx.cutoffAt.toISOString(),
        { types: [...types], fingerprint: false, evidence: !params.packet.evidence_claims });
    params = { ...params, packet: { ...params.packet,
      ...(!params.packet.evidence_claims && role !== "data" ? { evidence_claims: inputs.evidence } : {}),
      team_context: { role, purpose: TEAM_ROLES[role].purpose,
        brief: rows.find(r => r.artifact_type === "agent_brief")?.content_json || null,
        // The report packet already carries the same requests as specialist_requests.
        ...("specialist_requests" in params.packet ? {} : { requests }), ...(ownArtifacts ? {} : { upstream_artifacts: inputs.artifacts }),
        ...(sourceRequests ? { source_requests: { ...sourceRequests, instructions: sourceRequestRule(sourceRequests.allowed) } } : {}) },
    } };
  }
  // What the asset's previous run found, saved once at run creation; it sits in the shared, cached part of the packet.
  if (PRIOR_RESEARCH_STAGES.has(params.stageKey) && !params.taskType.startsWith("team_") && !("prior_research" in params.packet)) {
    const prior = await loadPriorResearch(params.sql, params.ctx.runId);
    if (prior) {
      params = { ...params, packet: { ...params.packet, prior_research: prior } };
      addRule(PRIOR_RESEARCH_RULE);
    }
  }
  if (ANALYTICS_DIGEST_STAGES.has(params.stageKey) && !params.taskType.startsWith("team_") && !("financial_analytics" in params.packet)) {
    const [row] = await params.sql`SELECT id, content_json FROM research_artifacts WHERE research_run_id = ${params.ctx.runId}
      AND artifact_type = 'financial_analytics' AND status IN ('validated', 'accepted') ORDER BY artifact_version DESC, created_at DESC LIMIT 1`;
    const pack = row ? FinancialAnalytics.safeParse(row.content_json) : null;
    if (pack?.success) {
      params = { ...params, packet: { ...params.packet, financial_analytics: analyticsDigest(pack.data, String(row.id)) } };
      addRule(FINANCIAL_ANALYTICS_RULE);
    }
  }
  // Peer and demand benchmarks are code-built from SEC companyfacts, FRED and the World Bank; stages that test the
  // moat, the forecast or the valuation against them get them in the shared prefix, with their artifact_id.
  if (!params.taskType.startsWith("team_")) {
    for (const [type, stages, rule] of BENCHMARK_INJECTIONS) {
      if (!stages.has(params.stageKey) || type in params.packet) continue;
      const [row] = await params.sql`SELECT id, content_json FROM research_artifacts WHERE research_run_id = ${params.ctx.runId}
        AND artifact_type = ${type} AND status IN ('validated', 'accepted') ORDER BY artifact_version DESC, created_at DESC LIMIT 1`;
      if (row?.content_json?.status !== "complete") continue;
      params = { ...params, packet: { ...params.packet, [type]: { artifact_id: String(row.id), ...row.content_json } } };
      addRule(rule);
    }
  }
  // Filing text (MD&A, segment notes, results discussion) for stages that explain drivers. It is the same for
  // every call of a run, so it sits in the shared, cached part of the packet after evidence_claims.
  if (FILING_PASSAGE_TASKS.has(params.taskType) && !("filing_passages" in params.packet)) {
    const evidence = Array.isArray(params.packet.evidence_claims) ? params.packet.evidence_claims as Array<{ id?: unknown }> : [];
    const passages = await loadFilingPassages(params.sql, params.ctx.runId,
      { cutoff: params.ctx.cutoffAt, claimIds: evidence.map(claim => String(claim?.id)) });
    if (passages.length) {
      params = { ...params, packet: { ...params.packet, filing_passages: passages } };
      addRule(FILING_PASSAGE_RULE);
    }
  }
  // Analysis calls stay under the model's long-prompt rate: the packet is fitted to ANALYSIS_PACKET_BYTES, and a
  // capped packet carries packet_cap and a rule naming what was left out.
  const budget = ANALYSIS_PACKET_STAGES.has(params.stageKey) ? ANALYSIS_PACKET_BYTES : undefined;
  params = { ...params, packet: finishCallPacket(params.packet, params.perCallKeys, params.packetTransform, budget) };
  if ("packet_cap" in params.packet) addRule(CAPPED_PACKET_RULE);
  return { params, sourceLedger, sourceRequests };
}

/**
 * Bounded agent call for v3 handlers. Mirrors the v2 callAgent behavior:
 * budget preflight before every attempt and a per-attempt model-call ledger.
 */
export async function callResearchAgent<T extends Record<string, unknown>>(input: ResearchCallParams): Promise<T> {
  const { params, sourceLedger, sourceRequests } = await prepareResearchCall(input);
  const role = STAGE_OWNERS[params.stageKey];
  const config = getAgentConfig(params.agentName);
  const outputFormat = params.outputFormat || config.outputFormat;
  const execution = taskExecution({ agentName: params.agentName as ResearchAgentName, modelTier: params.modelTier, stageKey: params.stageKey });
  const request = {
    packet: params.packet,
    prompt: buildTaskPrompt({ agentName: params.agentName, taskPacket: params.packet, prompt: params.prompt, promptFactory: params.promptFactory }, config),
    output_format: outputFormat,
    agent: params.agentName,
    // The model and effort are part of the task key, so an output from another model or effort is never reused.
    model: execution.model,
    ...(execution.effort ? { effort: execution.effort } : {}),
    provider: process.env.RESEARCH_MODEL_PROVIDER || "direct-openai-compatible",
    base_url: process.env.RESEARCH_MODEL_BASE_URL || null,
    prompt_version: PROMPT_VERSION,
    agent_prompt_version: config.promptVersion,
    validator_version: VALIDATOR_VERSION,
  };
  const taskKey = researchTaskKey(params.taskKey, request);
  // A specialist that asks for documents pauses its stage; the runner fetches them and reruns the stage.
  const finish = async (output: Record<string, unknown>): Promise<T> => {
    if (!sourceRequests) return output as T;
    const { source_requests: asked, ...rest } = output;
    const searches = sourceRequests.allowed ? parseSourceRequests(asked, sourceLedger, { name: params.ctx.assetName, symbol: params.ctx.symbol }) : [];
    const waiting = sourceLedger?.rounds.some(round => round.task_key === taskKey && round.state === "queued");
    if (searches.length || waiting) {
      if (searches.length) await queueSourceRequests(params.sql, params.ctx, params.stageKey, role!, taskKey, searches);
      throw new SourceRequestsPending(params.stageKey);
    }
    return rest as T;
  };
  const prior = await latestV3TaskOutput(params.sql, params.ctx.runId, taskKey);
  if (prior && validateSchema(prior, outputFormat).length === 0) return finish(prior);
  // A previously generated output can become invalid after a validator change.
  // Preserve its audit record, but do not replay it through the same failed stage.
  await params.sql`
    UPDATE research_tasks SET status = 'failed', validation_status = 'invalid', updated_at = NOW()
    WHERE research_run_id = ${params.ctx.runId} AND task_key = ${taskKey}
      AND status = 'completed'
  `;
  const task = await createV3Task(params.sql, params.ctx.runId, params.stageKey, taskKey, params.taskType, params.agentName,
    storedTaskRequest(request));
  // The run records what each task type ran with (AR-QOL-3). A failed write never blocks the call.
  await recordEffectiveTaskConfig(params.sql, params.ctx.runId, params.taskType, { ...execution, agentName: params.agentName })
    .catch((error) => console.warn(`effective_config write failed for run ${params.ctx.runId}:`, error));

  const escalationReason = params.modelTier === "premium" || params.modelTier === "specialist"
    ? "Research OS v3 stage requires specialist reasoning"
    : undefined;
  let recordedAttempts = 0;
  let structured: T;
  try {
    const result = await runResearchAgent<T>({
      agentName: params.agentName,
      title: `${params.agentName} ${params.ctx.symbol} ${params.ctx.runId}`,
      taskPacket: params.packet,
      prompt: params.prompt,
      promptFactory: params.promptFactory,
      builtPrompt: request.prompt,
      outputFormat: params.outputFormat,
      cacheScope: params.ctx.runId,
      limitScope: `${params.ctx.runId}:${params.stageKey}:${params.taskType}`,
      perCallKeys: params.perCallKeys,
      signal: params.ctx.signal,
      model: execution.model,
      ...(execution.fallbackModel !== undefined ? { fallbackModel: execution.fallbackModel } : {}),
      policy: execution.policy,
      hooks: {
        beforeAttempt: async () => {
          await assertModelBudgetAvailable({
            researchRunId: params.ctx.runId,
            stageId: task.stage_id,
            taskId: task.id,
            modelTier: params.modelTier,
            reserveUsd: execution.reserveUsd,
          });
        },
        onAttemptComplete: async (attempt) => {
          await recordModelCall({
            researchRunId: params.ctx.runId,
            stageId: task.stage_id,
            taskId: task.id,
            agentName: params.agentName,
            modelProvider: attempt.provider,
            modelName: attempt.model,
            modelTier: params.modelTier,
            promptVersion: PROMPT_VERSION,
            inputTokens: attempt.inputTokens,
            outputTokens: attempt.outputTokens,
            costUsd: attempt.costUsd,
            latencyMs: attempt.latencyMs,
            status: attempt.status,
            errorMessage: attempt.errorMessage,
            requestMetadata: {
              attempt: attempt.attempt,
              fallback: attempt.fallback,
              model_attempt: attempt.modelAttempt,
              compaction_occurred: attempt.compactionOccurred,
              input_bytes: attempt.inputBytes,
              max_output_tokens: attempt.maxOutputTokens,
              // input_tokens sums the attempt's passes (a generation and its repair); Haiku's long-prompt rate is per request.
              largest_request_input_tokens: Math.max(0, ...(attempt.passes || []).map((pass) => pass.inputTokens)) || attempt.inputTokens,
              original_input_bytes: attempt.originalInputBytes,
              effort: execution.effort ?? null,
              model_source: execution.modelSource,
              model_variable: execution.modelVariable ?? null,
              budget_reserve_usd: execution.reserveUsd,
            },
            responseMetadata: {
              request_id: attempt.requestId,
              started_at: attempt.startedAt,
              completed_at: attempt.completedAt,
              error_category: attempt.errorCategory,
              timeout_type: attempt.timeoutType,
              reasoning_tokens: attempt.reasoningTokens,
              cache_read_tokens: attempt.cacheReadTokens,
              cache_write_tokens: attempt.cacheWriteTokens,
              repair_attempted: attempt.repairAttempted,
              validation_errors: attempt.validationErrors,
              raw_response_excerpt: attempt.rawResponseExcerpt,
              provider_requests: attempt.passes,
              local_coercion_applied: attempt.localCoercionApplied,
              completion_recovered_at_timeout: attempt.completionRecoveredAtTimeout,
            },
            escalationReason,
          }).then(() => { recordedAttempts += 1; }, (error) => {
            // recordModelCall already retried without metadata. A paid, valid output is kept rather than lost.
            if (attempt.status !== "success") throw error;
            console.error(`model call ledger write failed for task ${task.id} ($${attempt.costUsd} unrecorded):`, error);
          });
        },
      },
    });
    await completeV3Task(params.sql, task.id, result.structured);
    structured = result.structured as T;
  } catch (error) {
    if (!recordedAttempts) {
      await recordModelCall({
        researchRunId: params.ctx.runId,
        stageId: task.stage_id,
        taskId: task.id,
        agentName: params.agentName,
        modelProvider: process.env.RESEARCH_MODEL_PROVIDER || "local-harness",
        modelName: "not-started",
        modelTier: params.modelTier,
        status: "failed",
        errorMessage: error instanceof Error ? error.message : String(error),
        responseMetadata: { pre_attempt_failure: true },
        escalationReason,
      });
    }
    await failV3Task(params.sql, task.id, error);
    throw error;
  }
  return finish(structured);
}

export function makeValidationResult(errors: string[] = [], warnings: string[] = []): ValidationResult {
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}
