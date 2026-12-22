import postgres from "postgres";
import { pipelineSql } from "@/db/pipeline-sql";
import { advanceStage, startRun, startReadyStages, failRun, getRunProgress } from "@/lib/workflow/orchestrator";
import type { ValidationResult } from "@/lib/workflow/validators";
import { ResearchAgentRunError } from "@/lib/agent-harness/errors";
import { ModelBudgetExhausted } from "@/lib/agents/model-calls";
import { loadRunContext, type Sql } from "./run-context";
import { STAGE_HANDLERS } from "./handlers";
import { CURRENT_PIPELINE_VERSION } from "./version";
import { STAGE_CONFIGS } from "@/lib/workflow/stages";
import { prepareResearchTeam, processResearchRequests, ResearchRequestsPending, teamBriefScheduler } from "./team";
import { processSourceRequests } from "./sources/collector";
import { SourceRequestsPending } from "./sources/source-requests";
import { recordEffectiveRunConfig } from "./model-tiering";

export interface SystemPipelineResult {
  runId: string;
  status: string;
  completedStages: number;
  totalStages: number;
  notes: string[];
  failure_reason?: string | null;
}

/**
 * Scheduling passes one job may make: each claim of ready stages and each dataflow launch after a stage
 * settles counts as one. A run that needs more is looping, and the runner fails it instead of spinning.
 * The budget is eight passes per stage (200 for the 25 stages).
 */
export const MAX_SCHEDULING_PASSES = 8 * STAGE_CONFIGS.length;

/** Another worker holds the run's session lock; the job should wait, not fail. */
export class ResearchRunLocked extends Error {}
/** The caller aborted the run (worker shutdown, lost lease or cancellation); the run was left resumable. */
export class ResearchRunInterrupted extends Error {}

// Provider and stream failures that a later attempt can clear; quota, authentication and request errors cannot.
const TRANSIENT_AGENT_ERRORS = new Set(["provider_timeout", "malformed_stream", "connection", "server_error", "rate_limit", "output_exhausted"]);

function* causes(error: unknown) {
  for (let current = error, depth = 0; current && depth < 5; current = (current as { cause?: unknown }).cause, depth += 1) yield current;
}

export function isTransientAgentError(error: unknown): boolean {
  for (const current of causes(error)) {
    if (current instanceof ResearchAgentRunError) return TRANSIENT_AGENT_ERRORS.has(String(current.responseMetadata.error_type));
  }
  return false;
}

/** A provider or run-budget stop says nothing about the outputs the stage already has. */
export function isModelCallStop(error: unknown): boolean {
  for (const current of causes(error)) {
    if (current instanceof ResearchAgentRunError || current instanceof ModelBudgetExhausted) return true;
  }
  return false;
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

type Advance = { success: boolean; action?: string; error?: string };
export interface StageFailure { stageKey: string; reason: unknown }

/**
 * Advance every stage that finished before handling any that failed, so a failing stage does not discard
 * finished siblings. Paused requests become notes; the other rejections are returned.
 */
export async function settleBatch(
  stages: string[],
  results: PromiseSettledResult<ValidationResult | undefined>[],
  advance: (stageKey: string, value: ValidationResult | undefined) => Promise<Advance>,
  notes: string[]
): Promise<{ stop: boolean; failures: StageFailure[] }> {
  let stop = false;
  for (let i = 0; i < stages.length && !stop; i++) {
    const result = results[i];
    if (result.status === "rejected") continue;
    const outcome = await advance(stages[i], result.value);
    notes.push(outcome.error || `Stage ${stages[i]}: ${outcome.action}`);
    stop = (!outcome.success && outcome.action !== "retry") || outcome.action === "pause_for_human";
  }
  const failures: StageFailure[] = [];
  results.forEach((result, i) => {
    if (result.status !== "rejected") return;
    if (result.reason instanceof ResearchRequestsPending || result.reason instanceof SourceRequestsPending) notes.push(result.reason.message);
    else failures.push({ stageKey: stages[i], reason: result.reason });
  });
  return { stop, failures };
}

/**
 * A stage whose model call failed transiently stays running and is dispatched again after a backoff, up to its
 * configured max_retries. Returns false when any failing stage has used its retries.
 */
async function retryTransientFailures(sql: Sql, runId: string, failures: StageFailure[], notes: string[], signal?: AbortSignal) {
  if (!failures.every((failure) => isTransientAgentError(failure.reason))) return false;
  const keys = failures.map((failure) => failure.stageKey);
  const rows = await sql`SELECT stage_key, max_retries, transient_failures AS failures
    FROM research_stages WHERE research_run_id = ${runId} AND stage_key = ANY(${keys}::text[]) AND status = 'running'`;
  if (rows.length !== keys.length || rows.some((row) => Number(row.failures) >= Number(row.max_retries ?? 2))) return false;
  for (const failure of failures) {
    const message = (failure.reason instanceof Error ? failure.reason.message : String(failure.reason)).slice(0, 1000);
    await sql`UPDATE research_stages SET transient_failures = transient_failures + 1, last_transient_error = ${message},
        updated_at = NOW()
      WHERE research_run_id = ${runId} AND stage_key = ${failure.stageKey}`;
    notes.push(`Stage ${failure.stageKey}: transient failure, retrying (${message})`);
  }
  const used = Math.max(...rows.map((row) => Number(row.failures))) + 1;
  const configured = Number(process.env.RESEARCH_STAGE_RETRY_DELAY_MS);
  const base = process.env.RESEARCH_STAGE_RETRY_DELAY_MS && Number.isFinite(configured) && configured >= 0 ? configured : 30_000;
  await sleep(Math.min(120_000, base * 2 ** (used - 1)), signal);
  return true;
}

/** Execute handlers; the workflow orchestrator owns every stage transition. */
export async function runResearchPipeline(runId: string, options: { signal?: AbortSignal } = {}): Promise<SystemPipelineResult> {
  const { signal } = options;
  // The run lock is a session-level advisory lock, so it lives on a connection of its own for the whole job;
  // every other query uses the shared pool.
  const lockClient = postgres(process.env.DATABASE_URL!, { max: 1 });
  const sql = pipelineSql();
  const notes: string[] = [];
  const lease = await lockClient.reserve();
  let locked = false;
  let interrupted = false;
  try {
    const [lock] = await lease`SELECT pg_try_advisory_lock(hashtextextended(${`research-run:${runId}`}, 0)) AS acquired`;
    locked = Boolean(lock.acquired);
    if (!locked) throw new ResearchRunLocked("Another worker is still executing this research run");
    const [run] = await sql`SELECT pipeline_version, status FROM research_runs WHERE id = ${runId}`;
    if (!run) throw new Error(`Research run not found: ${runId}`);
    // The provider, models, effort and limits this process runs the job with (AR-QOL-3).
    await recordEffectiveRunConfig(sql, runId).catch((error) => console.warn(`effective_config write failed for run ${runId}:`, error));
    if (Number(run.pipeline_version) !== CURRENT_PIPELINE_VERSION) {
      throw new Error(`Run ${runId} has unsupported pipeline_version ${run.pipeline_version}. Only pipeline_version ${CURRENT_PIPELINE_VERSION} is supported.`);
    }
    // Owning the session lock proves no previous runner can still be calling a model.
    await sql`UPDATE research_tasks SET status = 'failed', failure_reason = 'Interrupted worker attempt',
      budget_reservation_usd = NULL, updated_at = NOW()
      WHERE research_run_id = ${runId} AND status = 'running'`;
    const briefs = teamBriefScheduler(ctx => prepareResearchTeam(sql, ctx));
    try {
      if (run.status === "pending") await startRun(runId);
      for (let iteration = 0; ; iteration += 1) {
        // Checked here, not in the loop condition: a `continue` on the last pass must not leave the run running.
        if (iteration >= MAX_SCHEDULING_PASSES) throw new Error(`Pipeline exceeded ${MAX_SCHEDULING_PASSES} stage iterations`);
        if (signal?.aborted) throw new ResearchRunInterrupted("Research run interrupted");
        const [state] = await sql`SELECT status FROM research_runs WHERE id = ${runId}`;
        if (state.status !== "running") break;
        const stages = await startReadyStages(runId);
        if (!stages.length) {
          // A run left running with nothing to dispatch would only be requeued by the reconcile step; stop it visibly.
          const [after] = await sql`SELECT status FROM research_runs WHERE id = ${runId}`;
          if (after?.status === "running") throw new Error("No stage can run, but the run is still running");
          break;
        }
        const context = { ...(await loadRunContext(sql, runId)), signal };
        await briefs.before(context, stages);
        // Specialists paused on document requests rerun once the collector has served them.
        if (await processSourceRequests(sql, context)) continue;
        if (await processResearchRequests(sql, context)) continue;
        // Dataflow: each stage is advanced when it settles, and a clean completion starts its newly ready
        // dependents at once. Any failure, pause, request or skip stops new launches; in-flight work drains
        // before any failure, replay, request or gate transition.
        type Settled = { key: string; result: PromiseSettledResult<ValidationResult | undefined> };
        const inFlight = new Map<string, Promise<Settled>>();
        const launch = (keys: string[], ctx: typeof context) => {
          for (const key of keys) inFlight.set(key, (async () => {
            const handler = STAGE_HANDLERS[key];
            if (!handler) throw new Error(`No stage handler for ${key}`);
            const output = await handler.execute(ctx);
            return handler.validate?.(ctx, output);
          })().then((value): Settled => ({ key, result: { status: "fulfilled", value } }),
            (reason): Settled => ({ key, result: { status: "rejected", reason } })));
        };
        launch(stages, context);
        let stop = false;
        let hold = false;
        let loopError: unknown;
        const failures: StageFailure[] = [];
        while (inFlight.size) {
          const { key, result } = await Promise.race(inFlight.values());
          inFlight.delete(key);
          if (stop && result.status === "fulfilled") continue;
          let action: string | undefined;
          try {
            const settled = await settleBatch([key], [result], async (stageKey, value) => {
              const outcome = await advanceStage(runId, value, { stageKey, deferNext: true });
              action = outcome.action;
              return outcome;
            }, notes);
            stop ||= settled.stop;
            failures.push(...settled.failures);
          } catch (error) {
            // Never leave the loop (and release the run lock) while sibling handlers still run.
            hold = true;
            loopError ??= error;
          }
          // A retried stage stays running and is relaunched by the next claim.
          if (action !== "continue" && action !== "retry") hold = true;
          if (hold || stop || signal?.aborted) continue;
          try {
            iteration += 1;
            if (iteration >= MAX_SCHEDULING_PASSES - 1) throw new Error(`Pipeline exceeded ${MAX_SCHEDULING_PASSES} stage iterations`);
            const next = (await startReadyStages(runId)).filter(stageKey => !inFlight.has(stageKey));
            if (!next.length) continue;
            const nextContext = { ...(await loadRunContext(sql, runId)), signal };
            await briefs.before(nextContext, next);
            launch(next, nextContext);
          } catch (error) {
            hold = true;
            loopError ??= error;
          }
        }
        if (signal?.aborted) throw new ResearchRunInterrupted("Research run interrupted");
        if (failures.length) {
          if (!stop && !loopError && await retryTransientFailures(sql, runId, failures, notes, signal)) continue;
          // A handler or post-check that threw rejected the stage's outputs, including ones replayed from an earlier
          // attempt (they keep their original completed_at), so a resume must call the model again. Outputs of a stage
          // stopped by the provider or the run budget stay replayable.
          const fatal = failures.filter((failure) => !isTransientAgentError(failure.reason));
          const rejected = failures.filter((failure) => !isModelCallStop(failure.reason));
          if (rejected.length) await sql`UPDATE research_tasks SET validation_status = 'invalid', updated_at = NOW()
            WHERE research_run_id = ${runId} AND status = 'completed'
              AND stage_id IN (SELECT id FROM research_stages WHERE research_run_id = ${runId}
                AND stage_key = ANY(${rejected.map((failure) => failure.stageKey)}::text[]))`;
          throw (fatal[0] ?? failures[0]).reason;
        }
        if (loopError) throw loopError;
        if (stop) break;
        if (iteration === MAX_SCHEDULING_PASSES - 1) throw new Error(`Pipeline exceeded ${MAX_SCHEDULING_PASSES} stage iterations`);
      }
    } catch (error) {
      if (signal?.aborted) {
        // Leave the running stage as it is; the requeued job reruns it.
        interrupted = true;
        notes.push("Research run interrupted");
      } else {
        const reason = error instanceof Error ? error.message : String(error);
        await failRun(runId, reason, "needs_more_work");
        notes.push(reason);
      }
    }
    await briefs.drain();
    if (interrupted) throw new ResearchRunInterrupted(`Research run ${runId} interrupted`);
    const [result] = await sql`
      SELECT rr.status, rr.failure_reason,
        count(rs.id) FILTER (WHERE rs.status = 'completed') AS completed,
        count(rs.id) AS total
      FROM research_runs rr LEFT JOIN research_stages rs ON rs.research_run_id = rr.id
      WHERE rr.id = ${runId} GROUP BY rr.id
    `;
    console.log(`research run ${runId}: pipeline stopped with status ${result.status}`);
    return { runId, status: result.status, completedStages: Number(result.completed),
      totalStages: Number(result.total), notes, failure_reason: result.failure_reason };
  } finally {
    // An unlock failure must not replace the run's result or skip closing the lock connection.
    if (locked) await lease`SELECT pg_advisory_unlock(hashtextextended(${`research-run:${runId}`}, 0))`
      .catch((error) => console.warn(`advisory unlock failed for run ${runId}; closing the connection releases it:`, error));
    lease.release();
    // Bounded: a stalled connection must not keep the worker from closing the job (seen in run dd02bb41).
    await lockClient.end({ timeout: 5 });
  }
}

export { getRunProgress };
