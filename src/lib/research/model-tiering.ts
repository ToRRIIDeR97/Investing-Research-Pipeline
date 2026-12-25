import { execFileSync } from "node:child_process";
import type postgres from "postgres";
import type { ExecutionPolicy } from "@/lib/agent-harness/types";
import { MODEL_TIERS, TIER_EFFORT, resolveTaskEffort, resolveTaskModel, resolveTaskThinking, taskSettingVariables, type ResearchAgentName } from "@/lib/agent-harness/registry";
import { calculateCost } from "@/lib/agent-harness/telemetry";

type Sql = ReturnType<typeof postgres>;

export const LONG_OUTPUT_STAGES = new Set(["decision_synthesis", "operating_scenarios", "business_process_analysis", "company_genesis",
  "moat_analysis", "operating_model", "ai_reviewer"]);
export const LONG_OUTPUT_TOKENS = 65_536;

export const STAGE_EFFORT_DEFAULTS: Record<string, ExecutionPolicy["effort"]> = { operating_scenarios: "medium" };
const DEFAULT_OUTPUT_TOKENS = 32_768;

export const PREMIUM_TIMEOUT_MS = 1_200_000;

export const RESERVE_PROMPT_TOKENS = 100_001;

const positive = (name: string) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
};
const isTier = (tier: string) => (MODEL_TIERS as readonly string[]).includes(tier);

export type TaskExecution = {
  tier: string; model: string; modelSource: string; fallbackModel?: string | null;
  modelVariable?: string | null; effortVariable?: string | null;
  effort?: ExecutionPolicy["effort"]; thinking?: "off"; policy: Partial<ExecutionPolicy>; reserveUsd: number;
};

const deepseekEffortDefault = (model: string, input: { agentName: ResearchAgentName; modelTier: string }) =>
  /deepseek/i.test(model) && input.modelTier === "cheap" && input.agentName !== "source-reader"
    && !process.env.RESEARCH_CHEAP_EFFORT?.trim() && !process.env.RESEARCH_EFFORT?.trim() ? "high" : undefined;

export function taskExecution(input: { agentName: ResearchAgentName; modelTier: string; stageKey: string }): TaskExecution {
  const resolved = resolveTaskModel({ agentName: input.agentName, tier: input.modelTier, stageKey: input.stageKey });
  const thinking = resolveTaskThinking(input.agentName, resolved.model);
  const effort = thinking ? undefined : resolveTaskEffort({ tier: input.modelTier, stageKey: input.stageKey, stageDefault: STAGE_EFFORT_DEFAULTS[input.stageKey] ?? deepseekEffortDefault(resolved.model, input) });
  const policy: Partial<ExecutionPolicy> = {
    ...(effort ? { effort } : {}),
    ...(thinking ? { thinking } : {}),
    ...(LONG_OUTPUT_STAGES.has(input.stageKey) ? { maxOutputTokens: LONG_OUTPUT_TOKENS } : {}),
    ...(input.modelTier === "premium" ? { totalTimeoutMs: positive("RESEARCH_PREMIUM_TIMEOUT_MS") ?? PREMIUM_TIMEOUT_MS } : {}),
  };
  const outputLimit = policy.maxOutputTokens ?? positive("RESEARCH_MAX_OUTPUT_TOKENS") ?? DEFAULT_OUTPUT_TOKENS;
  const floor = positive("RESEARCH_ATTEMPT_BUDGET_RESERVE_USD") ?? 0.1;
  const tierReserve = isTier(input.modelTier) ? positive(`RESEARCH_${input.modelTier.toUpperCase()}_ATTEMPT_BUDGET_RESERVE_USD`) : undefined;
  const reserveUsd = tierReserve ?? Math.max(floor, Number(calculateCost(resolved.model, RESERVE_PROMPT_TOKENS, outputLimit, {}, "peak").toFixed(4)));
  const variables = taskSettingVariables({ agentName: input.agentName, tier: input.modelTier, stageKey: input.stageKey });
  return { tier: input.modelTier, model: resolved.model, modelSource: resolved.source, modelVariable: variables.model, effortVariable: variables.effort,
    ...(resolved.fallbackModel !== undefined ? { fallbackModel: resolved.fallbackModel } : {}), effort, ...(thinking ? { thinking } : {}), policy, reserveUsd };
}

const host = (url: string | undefined) => { try { return url ? new URL(url).host : null; } catch { return null; } };
let gitHead: string | null | undefined;
const head = () => {
  if (gitHead === undefined) {
    try { gitHead = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2_000 }).trim() || null; }
    catch { gitHead = process.env.RESEARCH_GIT_SHA || null; }
  }
  return gitHead;
};

export function effectiveRunConfig() {
  const env = (name: string) => process.env[name] ?? null;
  return {
    provider: env("RESEARCH_MODEL_PROVIDER") ?? "direct-openai-compatible",
    base_url_host: host(process.env.RESEARCH_MODEL_BASE_URL),
    anthropic_structured_output: process.env.RESEARCH_ANTHROPIC_STRUCTURED_OUTPUT !== "0",
    anthropic_effort: process.env.RESEARCH_ANTHROPIC_EFFORT !== "0",
    all_agents_model: env("RESEARCH_ALL_AGENTS_MODEL"),
    tier_models: Object.fromEntries(MODEL_TIERS.map((tier) => [tier, env(`RESEARCH_${tier.toUpperCase()}_MODEL`)])),
    tier_efforts: Object.fromEntries(MODEL_TIERS.map((tier) => [tier, env(`RESEARCH_${tier.toUpperCase()}_EFFORT`) ?? TIER_EFFORT[tier]])),
    stage_models: Object.fromEntries(Object.entries(process.env).filter(([key]) => /^RESEARCH_STAGE_[A-Z0-9_]+_(MODEL|EFFORT)$/.test(key))),
    forecast_years_default: env("RESEARCH_FORECAST_YEARS"),
    source_reader_thinking: env("RESEARCH_SOURCE_READER_THINKING"),
    agent_concurrency: env("RESEARCH_AGENT_CONCURRENCY"),
    evidence_passages_max: env("RESEARCH_EVIDENCE_PASSAGES_MAX"),
    core_passages_max: env("RESEARCH_CORE_PASSAGES_MAX"),
    evidence_target_max: env("RESEARCH_EVIDENCE_TARGET_MAX"),
    max_output_tokens: env("RESEARCH_MAX_OUTPUT_TOKENS"),
    agent_timeout_ms: env("RESEARCH_AGENT_TIMEOUT_MS"),
    premium_timeout_ms: positive("RESEARCH_PREMIUM_TIMEOUT_MS") ?? PREMIUM_TIMEOUT_MS,
    attempt_budget_reserve_usd: env("RESEARCH_ATTEMPT_BUDGET_RESERVE_USD"),
    git_head: head(),
  };
}

export async function recordEffectiveRunConfig(sql: Sql, runId: string) {
  const config = { ...effectiveRunConfig(), recorded_at: new Date().toISOString() };
  const [row] = await sql`SELECT metadata_json->'effective_config' AS config FROM research_runs WHERE id = ${runId}`;
  const prior = row?.config?.run as Record<string, unknown> | undefined;
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])])) : value;
  const same = prior && JSON.stringify(canonical({ ...prior, recorded_at: null })) === JSON.stringify(canonical({ ...config, recorded_at: null }));
  if (same) return;
  const history = [...(Array.isArray(row?.config?.history) ? row.config.history : []), ...(prior ? [prior] : [])].slice(-10);
  await sql`UPDATE research_runs SET metadata_json = COALESCE(metadata_json, '{}'::jsonb) || jsonb_build_object('effective_config',
    COALESCE(metadata_json->'effective_config', '{}'::jsonb) || ${JSON.stringify({ run: config, history })}::text::jsonb)
    WHERE id = ${String(runId)}::uuid`;
}

const recordedTaskConfigs = new Map<string, string>();

export async function recordEffectiveTaskConfig(sql: Sql, runId: string, taskType: string, execution: TaskExecution & { agentName: string }) {
  const entry = { agent: execution.agentName, tier: execution.tier, model: execution.model, model_source: execution.modelSource,
    model_variable: execution.modelVariable ?? null, effort_variable: execution.effortVariable ?? null,
    effort: execution.effort ?? null, ...(execution.thinking ? { thinking: execution.thinking } : {}), max_output_tokens: execution.policy.maxOutputTokens ?? null,
    total_timeout_ms: execution.policy.totalTimeoutMs ?? null, reserve_usd: execution.reserveUsd };
  const type = String(taskType), model = String(execution.model), run = String(runId), json = JSON.stringify(entry);
  const memo = `${run}:${type}`;
  if (recordedTaskConfigs.get(memo) === json) return false;
  recordedTaskConfigs.set(memo, json);
  await sql`UPDATE research_runs SET metadata_json = COALESCE(metadata_json, '{}'::jsonb) || jsonb_build_object('effective_config',
    COALESCE(metadata_json->'effective_config', '{}'::jsonb) || jsonb_build_object('tasks',
      COALESCE(metadata_json->'effective_config'->'tasks', '{}'::jsonb) || jsonb_build_object(${type}::text,
        ${json}::text::jsonb || jsonb_build_object('models', (
          SELECT COALESCE(jsonb_agg(DISTINCT m), '[]'::jsonb) FROM jsonb_array_elements_text(
            COALESCE(metadata_json->'effective_config'->'tasks'->${type}::text->'models', '[]'::jsonb) || to_jsonb(${model}::text)) m)))))
    WHERE id = ${run}::uuid`.catch((error) => { recordedTaskConfigs.delete(memo); throw error; });
  return true;
}
