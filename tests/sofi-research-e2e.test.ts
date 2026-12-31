import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test, { before, after, describe } from "node:test";
import postgres from "postgres";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { db } from "../src/db";
import { POST as createRun } from "../src/app/api/assets/[id]/research-runs/route";
import { POST as queueRun } from "../src/app/api/research-runs/[id]/run-system-pipeline/route";
import { POST as approvePlan } from "../src/app/api/research-runs/[id]/approve-plan/route";
import { POST as requestPlanChanges } from "../src/app/api/research-runs/[id]/request-plan-changes/route";
import { POST as submitReview } from "../src/app/api/research-runs/[id]/review/route";
import { POST as refreshRun } from "../src/app/api/research-runs/[id]/refresh/route";
import {POST as askResearch, GET as loadChat} from '../src/app/api/research-runs/[id]/chat/route';
import {loadReportInputs} from '../src/lib/research/reporting/store';
import {loadWhatIfData} from '../src/lib/research/valuation/whatif-data';
import {GET as listChecklists} from '../src/app/api/checklists/route';
import {POST as evaluateChecklistRoute} from '../src/app/api/assets/[id]/checklist-evaluations/route';
import {scenarioProposalErrors,whatIfAvailability} from '../src/lib/research/valuation/whatif';
import { processNextResearchRunJob } from "../src/workers/research-worker";
import { getLatestResearchRunJob, claimNextResearchRun, requeueExpiredResearchRunJobs } from "../src/lib/research/run-queue";
import { callResearchAgent, loadRunContext } from "../src/lib/research/run-context";
import { runResearchPipeline } from "../src/lib/research/pipeline-runner";
import { runSystemResearchPipeline } from "../src/lib/research/system-pipeline";
import { createStagesForRun, approveResearchPlan, advanceStage, resumeResearchRun } from "../src/lib/workflow/orchestrator";
import { createArtifactRepository } from "../src/lib/research/artifacts/repository";
import { evaluateQualityGates } from "../src/lib/workflow/quality-gates";
import { generateMarkdownReport } from "../src/lib/export/report-generator";
import { loadReviewQueue } from "../src/lib/review/review-queue";
import { MockProvider } from "../src/lib/agent-harness/providers/mock";
import { assertModelBudgetAvailable, recordModelCall } from "../src/lib/agents/model-calls";
import { createV3Task } from "../src/lib/research/run-context";
import { getTeamRequests } from "../src/lib/research/team";
import { STAGE_HANDLERS } from "../src/lib/research/handlers";

function request(body: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/test", { method: "POST", body: JSON.stringify(body) });
}
const paramsFor = (id: string) => ({ params: Promise.resolve({ id }) });

async function runQueuedJob(runId: string) {
  assert.equal(await processNextResearchRunJob({ runId }), true);
  const job = await getLatestResearchRunJob(runId);
  assert.equal(job?.status, "completed", job?.failure_reason || "Worker should finish its job");
  assert.ok(job?.result_json);
  return job.result_json as { status: string; failure_reason?: string };
}

function loadLocalEnv() {
  if (!existsSync(".env.local")) return;
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
  }
}

async function deleteAssetCascade(sql: ReturnType<typeof postgres>, targetAssetId: string, targetRunId?: string) {
  const runQ = targetRunId
    ? sql`SELECT id FROM research_runs WHERE id = ${targetRunId} AND asset_id = ${targetAssetId}`
    : sql`SELECT id FROM research_runs WHERE asset_id = ${targetAssetId}`;
  const docQ = sql`SELECT id FROM source_documents WHERE asset_id = ${targetAssetId}
    ${targetRunId ? sql`AND research_run_id = ${targetRunId}` : sql``}`;
  const stageQ = sql`SELECT id FROM research_stages WHERE research_run_id IN (${runQ})`;
  const taskQ = sql`SELECT id FROM research_tasks WHERE research_run_id IN (${runQ})`;
  const parseQ = sql`SELECT id FROM document_parses WHERE source_document_id IN (${docQ})`;
  const chunkQ = sql`SELECT id FROM document_chunks WHERE source_document_id IN (${docQ})`;
  const extractQ = sql`SELECT id FROM extracted_tables WHERE source_document_id IN (${docQ})`;
  const locQ = sql`SELECT id FROM source_locations WHERE source_document_id IN (${docQ})`;
  const btQ = sql`SELECT id FROM backtest_runs WHERE research_run_id IN (${runQ})`;
  const vmQ = sql`SELECT id FROM valuation_model_runs WHERE research_run_id IN (${runQ})`;
  const evQ = sql`SELECT id FROM evidence_claims WHERE research_run_id IN (${runQ})`;
  const nbQ = sql`SELECT id FROM notebooks WHERE research_run_id IN (${runQ})`;
  const indQ = sql`SELECT id FROM indicator_definitions WHERE research_run_id IN (${runQ})`;
  const artifactQ = sql`SELECT id FROM research_artifacts WHERE research_run_id IN (${runQ})`;
  const assumptionQ = sql`SELECT id FROM research_assumptions WHERE research_run_id IN (${runQ})`;

  await sql`DELETE FROM thesis_drivers WHERE thesis_id IN (SELECT id FROM theses WHERE research_run_id IN (${runQ}))`;
  await sql`DELETE FROM research_artifact_claim_links WHERE artifact_id IN (${artifactQ})`;
  await sql`DELETE FROM research_artifact_dependencies WHERE artifact_id IN (${artifactQ})`;
  await sql`DELETE FROM research_assumption_claim_links WHERE assumption_id IN (${assumptionQ})`;
  await sql`DELETE FROM indicator_observations WHERE indicator_definition_id IN (${indQ})`;
  await sql`DELETE FROM metric_observation_inputs WHERE metric_observation_id IN (SELECT id FROM metric_observations WHERE research_run_id IN (${runQ}))`;
  await sql`DELETE FROM valuation_artifacts WHERE valuation_model_run_id IN (${vmQ})`;
  await sql`DELETE FROM claim_relationships WHERE from_claim_id IN (${evQ}) OR to_claim_id IN (${evQ})`;
  await sql`DELETE FROM document_embeddings WHERE document_chunk_id IN (${chunkQ})`;
  await sql`DELETE FROM task_dependencies WHERE task_id IN (${taskQ}) OR depends_on_task_id IN (${taskQ})`;
  await sql`DELETE FROM note_links WHERE note_block_id IN (SELECT id FROM note_blocks WHERE notebook_id IN (${nbQ}))`;
  await sql`DELETE FROM note_blocks WHERE notebook_id IN (${nbQ})`;
  await sql`DELETE FROM evidence_links WHERE evidence_claim_id IN (${evQ})`;

  await sql`DELETE FROM source_role_assignments WHERE source_document_id IN (${docQ})`;
  await sql`DELETE FROM source_document_metadata WHERE source_document_id IN (${docQ})`;
  await sql`DELETE FROM source_document_relations WHERE parent_source_document_id IN (${docQ}) OR child_source_document_id IN (${docQ})`;
  await sql`DELETE FROM source_retrieval_attempts WHERE research_run_id IN (${runQ})`;

  await sql`DELETE FROM agent_output_staging WHERE task_id IN (${taskQ})`;
  await sql`DELETE FROM agent_traces WHERE task_id IN (${taskQ})`;
  await sql`DELETE FROM stage_validation_results WHERE stage_id IN (${stageQ})`;
  await sql`DELETE FROM model_budget_ledger WHERE stage_id IN (${stageQ})`;
  await sql`DELETE FROM model_call_logs WHERE stage_id IN (${stageQ})`;

  await sql`DELETE FROM strategy_combinations WHERE backtest_run_id IN (${btQ})`;
  await sql`DELETE FROM backtest_artifacts WHERE backtest_run_id IN (${btQ})`;
  await sql`DELETE FROM scenarios WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM scenarios WHERE valuation_model_run_id IN (${vmQ})`;
  await sql`DELETE FROM analysis_sections WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM indicator_definitions WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM exports WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM notebooks WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM source_role_coverage WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM research_run_sources WHERE research_run_id IN (${runQ})`;

  await sql`DELETE FROM source_locations WHERE source_document_id IN (${docQ})`;
  await sql`DELETE FROM document_chunks WHERE source_document_id IN (${docQ})`;
  await sql`DELETE FROM extracted_tables WHERE source_document_id IN (${docQ})`;
  await sql`DELETE FROM document_parses WHERE source_document_id IN (${docQ})`;

  await sql`DELETE FROM metric_observations WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM valuation_signals WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM evidence_claims WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM theses WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM risks WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM catalysts WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM backtest_runs WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM valuation_model_runs WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM research_assumptions WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM research_artifacts WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM source_documents WHERE id IN (${docQ})`;
  await sql`DELETE FROM source_gaps WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM review_decisions WHERE research_run_id IN (${runQ})`;

  await sql`DELETE FROM research_run_jobs WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM research_tasks WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM research_stages WHERE research_run_id IN (${runQ})`;
  await sql`DELETE FROM asset_profile_assignments WHERE ${targetRunId ? sql`research_run_id IN (${runQ})` : sql`asset_id = ${targetAssetId}`}`;
  await sql`DELETE FROM research_runs WHERE ${targetRunId ? sql`id IN (${runQ})` : sql`asset_id = ${targetAssetId}`}`;

  if (targetRunId) return;
  await sql`DELETE FROM listings WHERE instrument_id IN (SELECT id FROM instruments WHERE asset_id = ${targetAssetId})`;
  await sql`DELETE FROM asset_entities WHERE asset_id = ${targetAssetId}`;
  await sql`DELETE FROM asset_classifications WHERE asset_id = ${targetAssetId}`;
  for (const table of ["market_price_bars", "corporate_actions", "market_data_fetches"]) {
    await sql`DELETE FROM ${sql(table)} WHERE instrument_id IN (SELECT id FROM instruments WHERE asset_id = ${targetAssetId})`;
  }
  await sql`DELETE FROM instruments WHERE asset_id = ${targetAssetId}`;
  await sql`DELETE FROM assets WHERE id = ${targetAssetId}`;
}

describe("SOFI Research End-to-End Acceptance (Component 9)", { skip: process.env.RUN_DB_INTEGRATION !== "1" }, () => {
  loadLocalEnv();
  const sql = postgres(process.env.DATABASE_URL!);
  
  const testAssetId = crypto.randomUUID();
  const testInstrumentId = crypto.randomUUID();
  const testSlug = `sofi-e2e-${testAssetId.slice(0, 8)}`;
  let financialsProfileId: string;
  let preExistingSofiId: string | null = null;
  let preExistingSofiCreatedAt: string | null = null;

  before(async () => {
    const profileRows = await sql`
      SELECT id FROM research_profiles WHERE profile_key = 'financials' LIMIT 1
    `;
    assert.ok(profileRows.length > 0, "financials profile must be seeded");
    financialsProfileId = profileRows[0].id;

    const existingSofi = await sql`SELECT id, created_at FROM assets WHERE slug = 'sofi' LIMIT 1`;
    if (existingSofi.length > 0) {
      preExistingSofiId = existingSofi[0].id;
      preExistingSofiCreatedAt = String(existingSofi[0].created_at);
    } else {
      preExistingSofiId = crypto.randomUUID();
      const preInstId = crypto.randomUUID();
      await sql`
        INSERT INTO assets (id, canonical_name, slug, primary_profile_id, status, asset_kind, base_currency)
        VALUES (${preExistingSofiId}, 'Pre-existing SoFi', 'sofi', ${financialsProfileId}, 'active', 'equity', 'USD')
      `;
      await sql`
        INSERT INTO instruments (id, asset_id, name, instrument_type)
        VALUES (${preInstId}, ${preExistingSofiId}, 'Pre-existing SoFi common', 'equity')
      `;
      await sql`
        INSERT INTO listings (id, instrument_id, exchange, symbol, is_primary)
        VALUES (${crypto.randomUUID()}, ${preInstId}, 'NASDAQ', 'SOFI', true)
      `;
      const created = await sql`SELECT created_at FROM assets WHERE id = ${preExistingSofiId}`;
      preExistingSofiCreatedAt = String(created[0].created_at);
    }

    await sql`
      INSERT INTO assets (id, canonical_name, slug, primary_profile_id, status, asset_kind, base_currency)
      VALUES (${testAssetId}, 'SoFi Technologies, Inc. (Test)', ${testSlug}, ${financialsProfileId}, 'active', 'equity', 'USD')
    `;
    await sql`
      INSERT INTO instruments (id, asset_id, name, instrument_type)
      VALUES (${testInstrumentId}, ${testAssetId}, 'SoFi common stock (Test)', 'equity')
    `;
    await sql`
      INSERT INTO listings (id, instrument_id, exchange, symbol, is_primary)
      VALUES (${crypto.randomUUID()}, ${testInstrumentId}, 'NASDAQ', ${`SOFI_TEST_${testAssetId.slice(0, 4)}`}, true)
    `;
  });

  after(async () => {
    await deleteAssetCascade(sql, testAssetId);

    if (preExistingSofiId) {
      const checkPre = await sql`SELECT id, created_at FROM assets WHERE id = ${preExistingSofiId}`;
      assert.equal(checkPre.length, 1, "Pre-existing SOFI asset must not be deleted by tests");
      assert.equal(String(checkPre[0].created_at), preExistingSofiCreatedAt, "Pre-existing SOFI asset must not be mutated by tests");
    }

    await sql.end();
    await db.$client.end();
  });

  test("C9-T1: Full research flow through all three pipeline invocations and gates", async () => {
    const cutoffAt = "2026-01-01T00:00:00.000Z";
    const created = await createRun(request({
      run_type: "deep_dive", research_question: "Mock SOFI Deep Dive?",
      requested_by: "system-test-harness", budget_limit_usd: 100,
      source_cutoff_at: cutoffAt, market_data_cutoff_at: cutoffAt,
    }), paramsFor(testAssetId));
    assert.equal(created.status, 201);
    const { id: runId } = await created.json();
    assert.ok(runId);
    const queued = await queueRun(request(), paramsFor(runId));
    assert.equal(queued.status, 202);
    const firstJob = await queued.json();
    const duplicate = await queueRun(request(), paramsFor(runId));
    assert.equal((await duplicate.json()).jobId, firstJob.jobId, "Queue requests are idempotent");

    const claimed = await claimNextResearchRun("expired-test-worker", undefined, { runId });
    assert.equal(claimed?.id, firstJob.jobId);
    assert.equal(await claimNextResearchRun("other-test-worker", undefined, { runId }), null);
    await sql`UPDATE research_run_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = ${firstJob.jobId}`;
    const recovered = await requeueExpiredResearchRunJobs();
    assert.ok(recovered.some((job) => job.id === firstJob.jobId && job.status === "queued"));

    let state = await runQueuedJob(runId);
    assert.equal(state.status, "waiting_for_human");

    const [planStage] = await sql`
      SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'research_plan'
    `;
    assert.equal(planStage?.status, "waiting_for_human");
    const [persistedPlan] = await sql`
      SELECT id, content_json FROM research_artifacts
      WHERE research_run_id = ${runId} AND artifact_type = 'research_plan'
        AND status IN ('validated', 'accepted')
    `;
    assert.ok(persistedPlan, "Research plan must exist before approval");
    assert.deepEqual(persistedPlan.content_json.composed_archetypes, ["bank", "lender"]);
    assert.equal(persistedPlan.content_json.required_historical_metrics.some((item: any) => item.metric_family === "gmv"), false);

    const runningTasks1 = await sql`SELECT id FROM research_tasks WHERE research_run_id = ${runId} AND status = 'running'`;
    assert.equal(runningTasks1.length, 0);

    assert.ok(persistedPlan.content_json.framing?.central_question, "the plan carries a drafted framing");
    const changes = await requestPlanChanges(request({ notes: "Value the lending engine separately from the tech platform.", requested_by: "system-test-harness" }), paramsFor(runId));
    assert.equal(changes.status, 200);
    assert.equal((await changes.json()).status, "redraft_queued");
    state = await runQueuedJob(runId);
    assert.equal(state.status, "waiting_for_human");
    const [redrafted] = await sql`SELECT artifact_version, content_json FROM research_artifacts WHERE research_run_id = ${runId}
      AND artifact_type = 'research_plan' AND status = 'validated' ORDER BY artifact_version DESC LIMIT 1`;
    assert.equal(redrafted.artifact_version, 2);
    assert.match(redrafted.content_json.framing.decisive_insight_hypothesis, /lending engine separately/);
    assert.equal(redrafted.content_json.plan_feedback.length, 1);
    const editedFraming = { ...redrafted.content_json.framing, central_question: "Does the lending engine earn above its cost of funding through a credit cycle?" };
    const invalid = await approvePlan(request({ approved_by: "system-test-harness", framing: editedFraming, forecast_years: 6, archetypes: ["lender"] }), paramsFor(runId));
    assert.equal(invalid.status, 422, "archetypes without a base are refused");
    const [untouched] = await sql`SELECT forecast_years FROM research_runs WHERE id = ${runId}`;
    assert.equal(untouched.forecast_years, null, "a refused edit rolls back the horizon too");
    const planApproval = await approvePlan(request({ approved_by: "system-test-harness", framing: editedFraming, forecast_years: 6 }), paramsFor(runId));
    assert.equal(planApproval.status, 200);
    assert.equal((await planApproval.json()).success, true);
    const late = await approvePlan(request({ approved_by: "system-test-harness", framing: editedFraming }), paramsFor(runId));
    assert.equal(late.status, 409, "edits after approval are refused, not dropped");
    const [horizon] = await sql`SELECT forecast_years, (SELECT content_json->'forecast_years' FROM research_artifacts WHERE research_run_id = ${runId}
      AND artifact_type = 'research_plan' ORDER BY artifact_version DESC LIMIT 1) AS planned FROM research_runs WHERE id = ${runId}`;
    assert.deepEqual([horizon.forecast_years, Number(horizon.planned)], [6, 6], "the reviewer's plan version carries the new horizon");
    const [approvedRun] = await sql`SELECT metadata_json->'research_framing' AS framing FROM research_runs WHERE id = ${runId}`;
    assert.equal(approvedRun.framing.central_question, editedFraming.central_question, "the approved framing is the reviewer's edit");
    const [edited] = await sql`SELECT artifact_version, status, content_json->>'framing_source' AS source FROM research_artifacts WHERE research_run_id = ${runId}
      AND artifact_type = 'research_plan' ORDER BY artifact_version DESC LIMIT 1`;
    assert.deepEqual([edited.artifact_version, edited.status, edited.source], [3, "accepted", "reviewer"]);

    state = await runQueuedJob(runId);
    if (state.status !== "completed") {
      const failed = await sql`
        SELECT stage_key, status, failure_reason FROM research_stages
        WHERE research_run_id = ${runId} AND status IN ('failed', 'needs_more_work')
        ORDER BY stage_order
      `;
      assert.fail(`Expected the run to finish by itself, got ${state.status}: ${JSON.stringify(failed)}`);
    }
    const unframed = await sql`SELECT DISTINCT task_type FROM research_tasks WHERE research_run_id = ${runId} AND input_json ? 'packet'
      AND task_type IN ('moat_analysis', 'business_process_analysis', 'management_assessment', 'operating_model', 'decision_synthesis', 'report_outline')
      AND NOT (input_json->'packet' ? 'research_framing')`;
    assert.deepEqual(unframed.map((r) => r.task_type), [], "analysis packets without research_framing");
    const [framedCalls] = await sql`SELECT count(*)::int AS n FROM research_tasks WHERE research_run_id = ${runId}
      AND input_json->'packet'->'research_framing'->>'central_question' = ${editedFraming.central_question}`;
    assert.ok(framedCalls.n >= 5, `the approved framing reached ${framedCalls.n} calls`);
    const [management] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId} AND artifact_type = 'management_assessment'`;
    assert.equal(management?.content_json.axes.length, 5, "management is scored on five axes");

    const [finalStage] = await sql`
      SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'human_review'
    `;
    assert.equal(finalStage?.status, "completed");
    const [settledRun] = await sql`SELECT status, metadata_json->'report_settlement' AS settlement, metadata_json->'report_approval' AS approval FROM research_runs WHERE id = ${runId}`;
    assert.ok(["passed", "open_problems"].includes(settledRun.settlement.status));
    assert.equal(settledRun.approval, null, "finishing never counts as an approval");
    assert.equal((await sql`SELECT id FROM review_decisions WHERE research_run_id = ${runId}`).length, 0, "no decision is recorded for the user");

    const [draftStage] = await sql`SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'report_draft'`;
    assert.equal(draftStage?.status, "completed", "the report draft stage completed");
    const draftAndReviewTasks = await sql`SELECT t.task_type, s.stage_key FROM research_tasks t JOIN research_stages s ON s.id = t.stage_id
      WHERE t.research_run_id = ${runId} AND t.task_type IN ('report_outline', 'report_section', 'ai_review') ORDER BY t.created_at, t.id`;
    const stagesOf = (type: string) => draftAndReviewTasks.filter(t => t.task_type === type).map(t => String(t.stage_key));
    assert.equal(stagesOf("report_outline")[0], "report_draft", "the first outline belongs to report_draft");
    assert.ok(stagesOf("report_section").length > 0 && stagesOf("report_section").includes("report_draft"), "first-draft sections belong to report_draft");
    const firstReview = draftAndReviewTasks.findIndex(t => t.task_type === "ai_review");
    assert.ok(firstReview > 0, "the report was reviewed");
    assert.ok(draftAndReviewTasks.slice(0, firstReview).every(t => t.stage_key === "report_draft"), "everything written before the first review is the draft's");
    assert.ok(stagesOf("ai_review").every(stage => stage === "ai_reviewer"), "review calls belong to ai_reviewer");
    const reviewArtifacts = await sql`SELECT DISTINCT artifact_type FROM research_artifacts WHERE research_run_id = ${runId}
      AND status IN ('validated', 'accepted') AND artifact_type IN ('report_review', 'review_summary', 'findings', 'quality_score', 'recommendations', 'review_verdict', 'depth_checks')`;
    assert.equal(reviewArtifacts.length, 7, `review artifacts: ${reviewArtifacts.map(a => a.artifact_type).join(", ")}`);

    const trackStages = await sql`SELECT stage_key, status FROM research_stages
      WHERE research_run_id = ${runId} AND stage_key IN ('financial_analysis', 'signal_design', 'signal_test')`;
    assert.equal(trackStages.length, 3);
    assert.ok(trackStages.every((s) => s.status === "completed"));
    const [backtestCount] = await sql`SELECT COUNT(*) AS count FROM backtest_runs WHERE research_run_id = ${runId}`;
    assert.equal(Number(backtestCount.count), 0, "a research run no longer runs share-price backtests");

    const artifacts = await sql`
      SELECT artifact_type, status, content_json FROM research_artifacts WHERE research_run_id = ${runId}
    `;
    assert.ok(artifacts.length > 0);

    const artifactTypes = artifacts.map((a) => a.artifact_type);
    const expectedTypes = [
      "company_genesis", "founder_profile", "strategic_history_timeline", "strategic_dna",
      "historical_diagnosis", "segment_model", "customer_decision_map", "business_process_map",
      "bottleneck_register", "competitive_response_matrix", "moat_assessment", "moat_attack_matrix",
      "no_moat_counterfactual", "driver_tree", "operating_model", "top_down_bottom_up_reconciliation", "reinvestment_model", "operating_scenario_set",
      "valuation_scenario_set", "reverse_valuation", "annual_price_target_path", "investment_thesis",
      "risk_register", "catalyst_register", "expected_return_matrix", "thesis_breakers",
      "monitoring_dashboard", "confidence_assessment", "decision_record",
      "income_statement_analysis", "balance_sheet_analysis", "cash_flow_analysis", "financial_cross_check", "reported_measures", "signal_plan", "signal_results"
    ];

    for (const type of expectedTypes) {
      assert.ok(artifactTypes.includes(type), `Missing expected artifact in registry: ${type}`);
    }

    const researchPlan = artifacts.find((a) => a.artifact_type === "research_plan")?.content_json as any;
    const roleCoverage = await sql`
      SELECT source_role, artifact_type FROM source_role_coverage WHERE research_run_id = ${runId}
    `;
    const allowedCoverage = new Set((researchPlan.required_source_roles || []).flatMap((role: any) =>
      (role.blockedArtifacts || []).map((artifact: string) => `${role.role}:${artifact}`)
    ));
    assert.ok(roleCoverage.length > 0, "source roles must have covered artifacts");
    assert.ok(roleCoverage.every((row) => allowedCoverage.has(`${row.source_role}:${row.artifact_type}`)));

    const operatingModel = artifacts.find((a) => a.artifact_type === "operating_model")?.content_json as any;
    const reinvestmentModel = artifacts.find((a) => a.artifact_type === "reinvestment_model")?.content_json as any;
    const scenarioSet = artifacts.find((a) => a.artifact_type === "operating_scenario_set")?.content_json as any;
    const baseStatements = scenarioSet.scenarios.find((scenario: any) => scenario.scenario_type === "base")?.resulting_financial_statements_json;
    assert.equal(baseStatements.consolidated_revenue, operatingModel.consolidated_revenue);
    assert.equal(baseStatements.consolidated_operating_income, operatingModel.consolidated_operating_income);
    assert.deepEqual(baseStatements.working_capital_forecast, reinvestmentModel.working_capital_forecast);
    assert.deepEqual(baseStatements.segment_revenue, Object.fromEntries(
      operatingModel.segments.map((segment: any) => [segment.segment_name, segment.forecast_revenue])
    ));
    assert.deepEqual(baseStatements.segment_operating_income, Object.fromEntries(
      operatingModel.segments.map((segment: any) => [segment.segment_name, segment.forecast_operating_income])
    ));

    const pathArtifact = artifacts.find((a) => a.artifact_type === "annual_price_target_path");
    assert.ok(pathArtifact, "annual_price_target_path artifact must exist");
    const pathContent = pathArtifact.content_json as any;
    assert.ok(Array.isArray(pathContent.price_target_path), "price_target_path must be an array");

    const targets: Array<{ fiscal_year: number; scenario_type: string; price_target: number; currency: string }> = pathContent.price_target_path;
    
    const years = [2026, 2027, 2028, 2029, 2030];
    const scenariosList = ["bear", "base", "bull"];
    const seenPairs = new Set<string>();

    for (const yr of years) {
      for (const sc of scenariosList) {
        const pairKey = `${yr}:${sc}`;
        assert.ok(!seenPairs.has(pairKey), `Duplicate (fiscal_year, scenario_type) pair found: ${pairKey}`);
        seenPairs.add(pairKey);

        const target = targets.find((t) => t.fiscal_year === yr && t.scenario_type === sc);
        assert.ok(target, `Missing required target for year ${yr}, scenario ${sc}`);
        assert.ok(Number.isFinite(target.price_target) && target.price_target > 0, `Price target for ${pairKey} must be finite positive`);
        assert.equal(target.currency || "USD", "USD", `Currency for ${pairKey} must be USD`);
      }
    }

    const [reviewStage] = await sql`
      SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'ai_reviewer'
    `;
    assert.equal(reviewStage?.status, "completed");

    const [operatingTask] = await sql`SELECT input_json FROM research_tasks
      WHERE research_run_id = ${runId} AND task_type = 'operating_model' ORDER BY started_at DESC LIMIT 1`;
    const operatingPacket = operatingTask.input_json.packet;
    assert.ok(Object.keys(operatingPacket.recent_reported_history).length > 0);
    assert.ok(operatingPacket.team_context.upstream_artifacts.some((a: any) => a.artifact_type === 'historical_diagnosis'));
    assert.ok(!operatingPacket.team_context.upstream_artifacts.some((a: any) => a.artifact_type === 'historical_record'),
      'Specialists must not receive the complete archive again alongside their tailored historical inputs');
    const reportTasks = await sql`SELECT input_json FROM research_tasks
      WHERE research_run_id = ${runId} AND task_key LIKE 'report:%'`;
    assert.ok(reportTasks.length >= 3);
    for (const task of reportTasks) {
      const request = task.input_json;
      assert.deepEqual(request.packet.output_schema, request.output_format.schema,
        `Missing first-attempt schema for ${request.packet.output_contract}`);
      assert.equal(request.prompt, undefined);
      assert.match(request.prompt_instructions, /Return exactly one JSON object/);
      assert.match(request.prompt_sha256, /^[0-9a-f]{64}$/);
      const sentPacket = request.packet;
      assert.deepEqual(sentPacket.output_schema, request.output_format.schema);
      if (sentPacket.output_contract === "report_review") {
        assert.equal("markdown" in sentPacket.report_document, false, "Review must not duplicate rendered tables and source passages");
        assert.equal("artifacts" in sentPacket.report_document, false);
        assert.equal("evidence" in sentPacket.report_document, false);
        assert.ok(sentPacket.artifacts.length > 0);
        assert.ok(sentPacket.report_document.sections.length > 0);
      }
    }

    const runningStages2 = await sql`SELECT id FROM research_stages WHERE research_run_id = ${runId} AND status = 'running'`;
    assert.equal(runningStages2.length, 0);

    const [runData] = await sql`SELECT * FROM research_runs WHERE id = ${runId}`;
    const sources = await sql`SELECT * FROM source_documents WHERE research_run_id = ${runId}`;
    const evidence = await sql`SELECT * FROM evidence_claims WHERE research_run_id = ${runId}`;
    const metrics = await sql`SELECT * FROM metric_observations WHERE research_run_id = ${runId}`;
    const signals = await sql`SELECT * FROM valuation_signals WHERE research_run_id = ${runId}`;
    const scenarios = await sql`SELECT * FROM scenarios WHERE research_run_id = ${runId}`;
    const reviewDecisions = await sql`SELECT * FROM review_decisions WHERE research_run_id = ${runId}`;

    const qualityGateResult = evaluateQualityGates({
      run: runData, sources, evidence, metrics, signals, scenarios, artifacts, reviewDecisions
    });
    assert.notEqual(qualityGateResult.actionReadiness, "investment_ready");

    let [draft] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
      AND artifact_type = 'report_document' AND status IN ('validated', 'accepted') ORDER BY artifact_version DESC LIMIT 1`;
    assert.ok(draft?.content_json?.content_hash, "report must exist before human approval");
    const inputsBeforeChat=await loadReportInputs(sql,runId,cutoffAt);
    const reply=await askResearch(request({message:'What drives the base-case valuation?'}),paramsFor(runId));
    assert.equal(reply.status,200,JSON.stringify(await reply.clone().json()));
    const conversation=await reply.json();assert.equal(conversation.messages.length,2);
    const chat=await loadChat(new NextRequest('http://localhost/api/test'),paramsFor(runId));
    assert.equal((await chat.json()).messages.length,2);
    const chapter=draft.content_json.sections[0];
    const asked=await askResearch(request({message:'What if margins compress?',passage:{quote:'  The base case\u0007 assumes steady margins. ',section_id:chapter.id}}),paramsFor(runId));
    assert.equal(asked.status,200,JSON.stringify(await asked.clone().json()));
    const withPassage=(await asked.json()).messages;
    assert.deepEqual(withPassage.at(-2).passage,{quote:'The base case assumes steady margins.',section_id:chapter.id,section_title:chapter.title});
    const whatIf=await loadWhatIfData(sql,runId);
    const proposals=withPassage.at(-1).scenario_proposals;
    assert.ok(Array.isArray(proposals));
    if(whatIfAvailability(whatIf).available){assert.equal(proposals.length,1);assert.deepEqual(scenarioProposalErrors(proposals,whatIf),[]);}
    else assert.deepEqual(proposals,[]);
    assert.equal((await askResearch(request({message:'x',passage:{quote:'q',section_id:'no-such-chapter'}}),paramsFor(runId))).status,400);
    assert.equal((await askResearch(request({message:'x',passage:{quote:'q'.repeat(301),section_id:chapter.id}}),paramsFor(runId))).status,400);
    const [{asset_id:runAssetId}]=await sql`SELECT asset_id FROM research_runs WHERE id=${runId}`;
    const defaultList=(await (await listChecklists()).json()).find((c:any)=>c.is_default);
    assert.ok(defaultList,'the default checklist is seeded on first listing');
    const evaluated=await evaluateChecklistRoute(new NextRequest(`http://localhost/api/assets/${runAssetId}/checklist-evaluations`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({checklist_id:defaultList.id})}),paramsFor(String(runAssetId)));
    assert.equal(evaluated.status,201,JSON.stringify(await evaluated.clone().json()));
    const evaluation=await evaluated.json();
    assert.equal(evaluation.research_run_id,runId,'defaults to the asset\'s newest run with a report');
    assert.equal(evaluation.judged_by,'model');
    const judgedItems=evaluation.results.filter((r:any)=>r.kind==='judgement');
    assert.ok(judgedItems.length>0&&judgedItems.some((r:any)=>r.status!=='unknown'));
    const runEvidence=new Set(draft.content_json.evidence.map((e:any)=>e.id));
    assert.ok(judgedItems.every((r:any)=>r.evidence.every((e:any)=>runEvidence.has(e.id))));
    assert.equal(evaluation.max,evaluation.results.filter((r:any)=>r.status!=='unknown').reduce((n:number,r:any)=>n+r.weight,0));
    assert.equal((await loadReportInputs(sql,runId,cutoffAt)).input_hash,inputsBeforeChat.input_hash,'Chat must not change report inputs or invalidate approval');
    const maliciousOrigin=new NextRequest('http://localhost/api/test',{method:'POST',headers:{origin:'https://unrelated.example'},body:JSON.stringify({message:'Test'})});
    assert.equal((await askResearch(maliciousOrigin,paramsFor(runId))).status,403);
    const methods=artifacts.find(a=>a.artifact_type==='valuation_scenario_set')!.content_json.method_schedules;
    assert.equal(methods.length,3);assert.ok(methods.every((m:any)=>Number.isFinite(m.value_per_share)));
    assert.equal(draft.content_json.sections.filter((s:any)=>s.coverage.includes('valuation')).length,1);
    assert.ok(!draft.content_json.sections.some((s:any)=>s.coverage.every((k:string)=>k==='evidence')));
    const staleReview = await submitReview(request({ status: "approved_for_tracking", reportHash: "stale", reviewed_by: "human-reviewer-1" }), paramsFor(runId));
    assert.equal(staleReview.status, 409, "stale report approval must be rejected");
    const firstHash = draft.content_json.content_hash;
    const revision = await submitReview(request({ status: "needs_more_work", reportHash: firstHash,
      open_questions: "Explain capital spending versus returns on that spending.", reviewed_by: "human-reviewer-1" }), paramsFor(runId));
    assert.equal(revision.status, 201);
    assert.equal((await revision.json()).workflow.status, "revision_queued");
    assert.equal((await runQueuedJob(runId)).status, "completed", "a requested revision finishes by itself");
    [draft] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
      AND artifact_type = 'report_document' AND status IN ('validated', 'accepted') ORDER BY artifact_version DESC LIMIT 1`;
    assert.notEqual(draft.content_json.content_hash, firstHash, "a substantive revision changes the report hash");
    const [oldVersion] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
      AND artifact_type = 'report_document' AND content_json->>'content_hash' = ${firstHash}`;
    assert.equal(oldVersion.content_json.content_hash, firstHash, "prior report text remains available");
    const currentHash = draft.content_json.content_hash;
    await sql`UPDATE research_artifacts SET content_json = content_json || ${sql.json({ effective_verdict: "needs_more_work",
      findings: [{ section_id: "valuation", category: "calculation", severity: "high", issue: "Terminal value exceeds enterprise value." }],
      blocking: [{ reason: "High calculation finding confirmed by code: terminal value share above 85%." }] })}
      WHERE research_run_id = ${runId} AND artifact_type = 'report_review' AND content_json->>'report_hash' = ${currentHash}`;
    const blockedPosition = await submitReview(request({ status: "approved_for_position", reviewed_by: "human-reviewer-1",
      reportHash: currentHash, acknowledgeFindings: true }), paramsFor(runId));
    assert.equal(blockedPosition.status, 422);
    assert.equal((await blockedPosition.json()).code, "REVIEW_BLOCKS_POSITION");
    const unacknowledged = await submitReview(request({ status: "approved_for_tracking", reviewed_by: "human-reviewer-1", reportHash: currentHash }), paramsFor(runId));
    assert.equal(unacknowledged.status, 422);
    assert.equal((await unacknowledged.json()).code, "FINDINGS_NOT_ACKNOWLEDGED");
    const reviewResponse = await submitReview(request({
      status: "approved_for_tracking", reviewed_by: "human-reviewer-1",
      reportHash: draft.content_json.content_hash, acknowledgeFindings: true,
      rubricRatings: { framing: 2, valuation: 1 },
    }), paramsFor(runId));
    assert.equal(reviewResponse.status, 201);
    assert.equal((await reviewResponse.json()).workflow.success, true);
    const [rated] = await sql`SELECT metadata_json->'review_rubric' AS rubric FROM research_runs WHERE id = ${runId}`;
    assert.deepEqual([rated.rubric.ratings, rated.rubric.report_hash], [{ framing: 2, valuation: 1 }, currentHash], "ratings stored with the report version they judged");

    const [completion] = await sql`SELECT metadata_json->'quality_gate' AS quality FROM research_runs WHERE id = ${runId}`;
    const [finished] = await sql`SELECT status FROM research_runs WHERE id = ${runId}`;
    assert.equal(finished.status, "completed", JSON.stringify(completion.quality));

    const [exportStage] = await sql`SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'export'`;
    assert.equal(exportStage?.status, "completed");

    const [refreshStage] = await sql`SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'refresh_schedule'`;
    assert.equal(refreshStage?.status, "completed");

    const [syntheticArtifact] = await sql`
      SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId} AND artifact_type = 'synthetic_report'
      ORDER BY artifact_version DESC LIMIT 1
    `;
    assert.ok(syntheticArtifact, "synthetic_report artifact must be created by export handler");
    const report = readFileSync(syntheticArtifact.content_json.storagePath, "utf8");
    assert.ok(report.endsWith(draft.content_json.markdown), "export must reproduce the reviewed report");
    const settlement = syntheticArtifact.content_json.settlement;
    assert.equal(report.startsWith("## Open problems"), settlement === "open_problems", "open problems come first");
    assert.ok(!report.includes("[object Object]"), "export must render typed artifacts as readable text");

    const [refreshArtifact] = await sql`
      SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId} AND artifact_type = 'refresh_schedule'
    `;
    assert.ok(refreshArtifact, "refresh_schedule artifact must be created by refresh handler");

    const current = await sql`SELECT artifact_type, scope_key, status FROM research_artifacts
      WHERE research_run_id = ${runId} AND status <> 'superseded'`;
    const keys = current.map((r) => `${r.artifact_type}:${r.scope_key}`);
    assert.equal(new Set(keys).size, keys.length, "each artifact type and scope has one current version");
    const statuses = (type: string) => current.filter((r) => r.artifact_type === type).map((r) => r.status);
    assert.deepEqual(statuses("research_plan"), ["accepted"], "the plan gate accepts the research plan");
    assert.deepEqual(statuses("report_document"), ["accepted"], "the final gate accepts the approved report");
    assert.deepEqual(statuses("valuation_scenario_set"), ["accepted"], "the final gate accepts the report inputs");
    assert.deepEqual([...new Set(current.filter((r) => r.status === "validated").map((r) => r.artifact_type))].sort(),
      ["refresh_schedule", "synthetic_report"], "only products written after the final gate stay validated");

    await deleteAssetCascade(sql, testAssetId, runId);
  });

  test("four specialist plans overlap and report requests escalate to collection and return to review", { timeout: 120_000 }, async () => {
    const created = await createRun(request({ run_type: "deep_dive", budget_limit_usd: 100, research_question: "Which disclosed cash flows support the valuation?",
      source_cutoff_at: "2026-01-01T00:00:00.000Z", market_data_cutoff_at: "2026-01-01T00:00:00.000Z" }), paramsFor(testAssetId));
    const { id: runId } = await created.json();
    const original = MockProvider.prototype.stream;
    let briefCount = 0;
    let interrupted = false;
    let release!: () => void;
    const allBriefsStarted = new Promise<void>(resolve => { release = resolve; });
    MockProvider.prototype.stream = async function* (req, signal) {
      const packet = JSON.parse(req.prompt.slice(req.prompt.lastIndexOf("Task packet:") + 12).trim());
      if (packet.output_contract === "team_brief") {
        briefCount++;
        if (briefCount === 4) release();
        await allBriefsStarted;
      }
      let response;
      if (packet.output_contract === "team_requests" && !packet.previous_requests.length) {
        response = { requests: [{ role: "valuation", question: "What maintenance capex is disclosed separately from growth capex?",
          material: true, needs_sources: false, source_role: "regulatory_filing" }] };
      } else if (packet.output_contract === "team_answer") {
        if (!interrupted) { interrupted = true; throw new Error("Simulated interrupted specialist answer"); }
        response = { status: packet.source_search_attempted ? "unavailable" : "needs_sources",
          answer: "Maintenance capex is not disclosed separately in the available documents.", evidence_ids: [], artifact_ids: [] };
      }
      if (response) {
        yield { type: "response.started", requestId: "team-test" };
        yield { type: "text.delta", text: JSON.stringify(response) };
        yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } };
        yield { type: "response.completed" };
      } else yield* original.call(this, req, signal);
    };
    try {
      const initial = await runResearchPipeline(runId);
      assert.equal(initial.status, "waiting_for_human", initial.failure_reason || initial.notes.join("\n"));
      assert.equal(briefCount, 0, "specialists must not start before plan approval");
      await approveResearchPlan(runId, "team-test");
      const interruptedRun = await runResearchPipeline(runId);
      assert.equal(interruptedRun.status, "needs_more_work");
      assert.match(interruptedRun.failure_reason || "", /Simulated interrupted specialist/);
      assert.equal((await getTeamRequests(sql, runId))?.state, "processing");
      await resumeResearchRun(runId);
      const result = await runResearchPipeline(runId);
      assert.equal(result.status, "completed", result.failure_reason || result.notes.join("\n"));
      assert.equal(briefCount, 4, "all four specialist roles actually entered concurrent model calls");
      const batch = await getTeamRequests(sql, runId);
      assert.equal(batch?.state, "answered");
      assert.equal(batch?.source_escalated, true);
      assert.equal(batch?.requests[0].response?.status, "unavailable");
      const attempts = await sql`SELECT id FROM source_retrieval_attempts WHERE research_run_id = ${runId}
        AND attempt_metadata_json->>'request_id' = ${batch!.requests[0].id}`;
      assert.equal(attempts.length, 1, "specialist's missing evidence was routed back to the collector");
      const [report] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
        AND artifact_type = 'report_document' AND status = 'accepted'`;
      assert.equal(report.content_json.conclusion_status, "withheld");
      const callsBeforeResume = await sql`SELECT id FROM model_call_logs WHERE research_run_id = ${runId}`;
      assert.equal((await runResearchPipeline(runId)).status, "completed");
      const callsAfterResume = await sql`SELECT id FROM model_call_logs WHERE research_run_id = ${runId}`;
      assert.equal(callsAfterResume.length, callsBeforeResume.length, "running a finished run again does not repeat specialist work");
      const [exportStage] = await sql`SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'export'`;
      assert.equal(exportStage.status, "completed");
    } finally {
      release();
      MockProvider.prototype.stream = original;
      await deleteAssetCascade(sql, testAssetId, runId);
    }
  });

  test("specialists plan only after discovery, and a specialist's document request pauses and reruns only its stage", { timeout: 120_000 }, async () => {
    const created = await createRun(request({ run_type: "deep_dive", budget_limit_usd: 100, research_question: "How durable is the lending moat?",
      source_cutoff_at: "2026-01-01T00:00:00.000Z", market_data_cutoff_at: "2026-01-01T00:00:00.000Z" }), paramsFor(testAssetId));
    const { id: runId } = await created.json();
    const original = MockProvider.prototype.stream;
    const discoveryAtBrief: string[] = [];
    const moatPackets: any[] = [];
    const peerQuery = "Upstart Holdings 2025 annual report 10-K";
    MockProvider.prototype.stream = async function* (req, signal) {
      const packet = JSON.parse(req.prompt.slice(req.prompt.lastIndexOf("Task packet:") + 12).trim());
      if (packet.output_contract === "team_brief") {
        const [stage] = await sql`SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'source_discovery'`;
        discoveryAtBrief.push(stage.status);
      }
      if (packet.output_contract !== "moat_analysis_assessment") { yield* original.call(this, req, signal); return; }
      moatPackets.push(packet);
      let text = "";
      for await (const event of original.call(this, req, signal)) if (event.type === "text.delta") text += event.text;
      const output = JSON.parse(text);
      if (moatPackets.length === 1) output.source_requests = [{ source_role: "peer_company_primary", query: peerQuery, reason: "Compare origination economics with a named lending peer" }];
      yield { type: "response.started", requestId: "source-request-test" };
      yield { type: "text.delta", text: JSON.stringify(output) };
      yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } };
      yield { type: "response.completed" };
    };
    try {
      assert.equal((await runResearchPipeline(runId)).status, "waiting_for_human");
      await sql`INSERT INTO source_gaps (asset_id, research_run_id, gap_key, description, severity, status, owner)
        VALUES (${testAssetId}, ${runId}, 'system_source_reader_required_source_role_peer_company_primary_is_not_covered_by_any_',
          'Required source role ''peer_company_primary'' is not covered by any fetched documents', 'high', 'open', 'system:source-reader')`;
      await approveResearchPlan(runId, "source-request-test");
      const result = await runResearchPipeline(runId);
      assert.equal(result.status, "completed", result.failure_reason || result.notes.join("\n"));
      assert.ok(discoveryAtBrief.length > 0 && discoveryAtBrief.every(status => status === "completed"), "briefs start only after the collector finishes");
      const [review] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
        AND artifact_type = 'source_review' AND status IN ('validated', 'accepted')`;
      assert.equal(review.content_json.sufficient, true);
      assert.ok(result.notes.some(note => /moat_analysis is waiting for requested sources/.test(note)));
      const [ledger] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
        AND artifact_type = 'source_requests' AND scope_key = 'moat_analysis' AND status IN ('validated', 'accepted')`;
      assert.equal(ledger.content_json.rounds.length, 1);
      assert.equal(ledger.content_json.rounds[0].state, "fetched");
      assert.equal(ledger.content_json.rounds[0].requests[0].query, peerQuery);
      assert.equal(ledger.content_json.rounds[0].requests[0].status, "unavailable");
      assert.equal(moatPackets.length, 2);
      assert.equal(moatPackets[1].team_context.source_requests.previous[0].status, "unavailable");
      const [attempt] = await sql`SELECT attempt_metadata_json FROM source_retrieval_attempts WHERE research_run_id = ${runId}
        AND attempt_metadata_json->>'query' = ${peerQuery}`;
      assert.equal(attempt.attempt_metadata_json.requested_by, "business:moat_analysis");
      const legacy = await sql`SELECT status FROM source_gaps WHERE research_run_id = ${runId} AND owner = 'system:source-reader'
        AND description LIKE 'Required source role%'`;
      assert.deepEqual(legacy.map(gap => gap.status), ["resolved"]);
      const roleGaps = await sql`SELECT gap_key, severity FROM source_gaps WHERE research_run_id = ${runId}
        AND owner = 'system:source-collector' AND status = 'open'`;
      assert.ok(roleGaps.every(gap => gap.gap_key.startsWith("missing_") && gap.severity === "medium"));
      const [moat] = await sql`SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'moat_analysis'`;
      assert.equal(moat.status, "completed");
      const [reviewStage] = await sql`SELECT status FROM research_stages WHERE research_run_id = ${runId} AND stage_key = 'human_review'`;
      assert.equal(reviewStage.status, "completed");
    } finally {
      MockProvider.prototype.stream = original;
      await deleteAssetCascade(sql, testAssetId, runId);
    }
  });

  test("a serious finding is repaired once, and what remains finishes as open problems", { timeout: 120_000 }, async () => {
    const created = await createRun(request({ run_type: "deep_dive", budget_limit_usd: 100, research_question: "Does the repair run once?",
      source_cutoff_at: "2026-01-01T00:00:00.000Z", market_data_cutoff_at: "2026-01-01T00:00:00.000Z" }), paramsFor(testAssetId));
    const { id: runId } = await created.json();
    const original = MockProvider.prototype.stream;
    let reviews = 0;
    const repairPackets: any[] = [];
    const issue = "The deposit cost is described as falling while the table shows it rising.";
    MockProvider.prototype.stream = async function* (req, signal) {
      const packet = JSON.parse(req.prompt.slice(req.prompt.lastIndexOf("Task packet:") + 12).trim());
      if (reviews > 0 && packet.output_contract === "report_section") repairPackets.push(packet);
      const rewrite = reviews > 0 && packet.output_contract === "report_section" && JSON.stringify(packet.feedback ?? "").includes(issue);
      if (packet.output_contract !== "report_review" && !rewrite) { yield* original.call(this, req, signal); return; }
      if (!rewrite) reviews++;
      let text = "";
      for await (const event of original.call(this, req, signal)) if (event.type === "text.delta") text += event.text;
      const output = JSON.parse(text);
      if (rewrite) {
        output.section.paragraphs[0].text += " The deposit cost rose.";
        yield { type: "response.started", requestId: "repair-test" };
        yield { type: "text.delta", text: JSON.stringify(output) };
        yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } };
        yield { type: "response.completed" };
        return;
      }
      const section = (packet.document?.sections ?? packet.report?.sections ?? []).find((s: any) => !s.coverage?.includes("conclusion"));
      output.review_verdict = "needs_more_work";
      output.findings = [{ section_id: section?.id ?? "business", category: "writing", severity: "high", issue, repair: "Match the table." }];
      yield { type: "response.started", requestId: "repair-test" };
      yield { type: "text.delta", text: JSON.stringify(output) };
      yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } };
      yield { type: "response.completed" };
    };
    try {
      assert.equal((await runResearchPipeline(runId)).status, "waiting_for_human");
      await approveResearchPlan(runId, "repair-test");
      const result = await runResearchPipeline(runId);
      assert.equal(result.status, "completed", result.failure_reason || result.notes.join("\n"));
      assert.ok(repairPackets.length > 0, "the named chapter was rewritten");
      assert.ok(repairPackets.some(packet => JSON.stringify(packet.feedback ?? "").includes(issue)), "the writer received the finding");
      const [run] = await sql`SELECT metadata_json->'report_settlement' AS settlement, metadata_json->'auto_repair' AS repair FROM research_runs WHERE id = ${runId}`;
      assert.equal(run.settlement.status, "open_problems");
      assert.equal(run.settlement.repaired, true);
      assert.ok(run.settlement.problems.some((p: any) => p.issue === issue));
      const [repairs] = await sql`SELECT count(*)::int AS n FROM research_artifacts WHERE research_run_id = ${runId} AND artifact_type = 'report_document'`;
      assert.equal(repairs.n, 2, "the first draft is kept as an earlier version");
      const [exported] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId} AND artifact_type = 'synthetic_report'`;
      const text = readFileSync(exported.content_json.storagePath, "utf8");
      assert.ok(text.startsWith("## Open problems") && text.includes(issue));
      const queue = await loadReviewQueue(sql as any, { summaries: false, runId });
      assert.ok(queue.some(item => item.run_id === runId), "a finished run can be opened to record a decision");
      const [{ content_json: document }] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
        AND artifact_type = 'report_document' AND status = 'accepted' ORDER BY artifact_version DESC LIMIT 1`;
      const decided = await submitReview(request({ status: "watchlist", reviewed_by: "human-reviewer-1", reportHash: document.content_hash, acknowledgeFindings: true }), paramsFor(runId));
      assert.equal(decided.status, 201, JSON.stringify(await decided.clone().json()));
      const [after] = await sql`SELECT status FROM research_runs WHERE id = ${runId}`;
      assert.equal(after.status, "completed");
    } finally {
      MockProvider.prototype.stream = original;
      await deleteAssetCascade(sql, testAssetId, runId);
    }
  });

  test("concurrent calls reserve shared budget and record spend above estimates", async () => {
    const created = await createRun(request({ run_type: "deep_dive", budget_limit_usd: 0.15 }), paramsFor(testAssetId));
    const { id: runId } = await created.json();
    try {
      const tasks = await Promise.all(["a", "b"].map(key => createV3Task(sql, runId, "historical_record", `budget-${key}`, "team_brief", "metric-normalizer")));
      const outcomes = await Promise.allSettled(tasks.map(task => assertModelBudgetAvailable({ researchRunId: runId,
        taskId: task.id, stageId: task.stage_id, modelTier: "cheap", reserveUsd: 0.1 })));
      assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(outcomes.filter(r => r.status === "rejected").length, 1);
      const winner = tasks[outcomes.findIndex(r => r.status === "fulfilled")];
      await recordModelCall({ researchRunId: runId, taskId: winner.id, stageId: winner.stage_id,
        modelProvider: "mock", modelName: "test", modelTier: "cheap", costUsd: 0.2, status: "success" });
      const [run] = await sql`SELECT actual_cost_usd FROM research_runs WHERE id = ${runId}`;
      assert.equal(Number(run.actual_cost_usd), 0.2, "actual cost must never disappear because it exceeded the estimate");
      const [task] = await sql`SELECT input_json, budget_reservation_usd FROM research_tasks WHERE id = ${winner.id}`;
      assert.equal(task.budget_reservation_usd, null);
      assert.equal(task.input_json.budget_reservation, undefined, "the reservation never touches input_json");
      await assert.rejects(assertModelBudgetAvailable({ researchRunId: runId, taskId: winner.id, stageId: winner.stage_id,
        modelTier: "cheap", reserveUsd: 0.1 }), /budget exceeded/);
    } finally { await deleteAssetCascade(sql, testAssetId, runId); }
  });

  test("model task reuse follows inputs and contracts, and rejects invalid cached output", async () => {
    const response = await createRun(request({ run_type: "deep_dive", budget_limit_usd: 100 }), paramsFor(testAssetId));
    assert.equal(response.status, 201);
    const { id: runId } = await response.json();
    const ctx = await loadRunContext(sql, runId);
    const params = {
      sql, ctx, stageKey: "historical_record", taskKey: "cache-regression",
      taskType: "metric_normalization", agentName: "metric-normalizer" as const, modelTier: "cheap",
      packet: { revision: 1 }, prompt: "Normalize this fixture.",
      outputFormat: { requiredKeys: ["normalized_observations"], schema: {
        type: "object", required: ["normalized_observations"],
        properties: { normalized_observations: { type: "array" } },
      } },
    };
    const calls = async () => Number((await sql`SELECT count(*) AS count FROM model_call_logs WHERE research_run_id = ${runId}`)[0].count);
    await callResearchAgent(params);
    assert.equal(await calls(), 1);
    await callResearchAgent(params);
    assert.equal(await calls(), 1, "Identical successful request is reused");
    await callResearchAgent({ ...params, packet: { revision: 2 } });
    await callResearchAgent({ ...params, prompt: "Normalize the revised fixture." });
    await callResearchAgent({ ...params, outputFormat: { ...params.outputFormat, schema: { ...params.outputFormat.schema, description: "Revised contract" } } });
    assert.equal(await calls(), 4, "Input, prompt, and contract changes each require a new call");
    await sql`UPDATE research_tasks SET output_json = '{}'::jsonb WHERE research_run_id = ${runId}`;
    await callResearchAgent(params);
    assert.equal(await calls(), 5, "An invalid cached result is regenerated");
    const rejected = await sql`SELECT id FROM research_tasks WHERE research_run_id = ${runId} AND validation_status = 'invalid'`;
    assert.equal(rejected.length, 1);
    await sql`UPDATE research_runs SET status = 'running' WHERE id = ${runId}`;
    await sql`UPDATE research_stages SET status = 'running' WHERE research_run_id = ${runId} AND stage_key = 'historical_record'`;
    const retry = await advanceStage(runId, { valid: false, errors: ["Invalid fixture stage"], warnings: [], checkedAt: new Date().toISOString() });
    assert.equal(retry.action, "retry");
    await callResearchAgent(params);
    assert.equal(await calls(), 6, "Stage retry must not replay output rejected by stage validation");
    await assert.rejects(createArtifactRepository(db).upsertArtifact({
      research_run_id: runId, asset_id: testAssetId, artifact_type: "company_genesis",
      scope_key: "invalid-fixture", status: "validated", content_json: {},
      schema_version: "3.0.0", validator_version: "1.0.0", prompt_version: "test", created_by: "test",
    }), /Invalid company_genesis/);
    await deleteAssetCascade(sql, testAssetId, runId);
  });

  test("C9-T3: Failure cleanup on forced required stage failure", async () => {
    const runId = crypto.randomUUID();
    const cutoffAt = "2026-01-01T00:00:00.000Z";

    await sql`
      INSERT INTO research_runs (
        id, asset_id, run_type, status, research_question, requested_by,
        profile_id, profile_version, source_cutoff_at, market_data_cutoff_at,
        budget_limit_usd, pipeline_version, metadata_json
      ) VALUES (
        ${runId}, ${testAssetId}, 'deep_dive', 'pending', 'Failure cleanup test?', 'system-test-harness',
        ${financialsProfileId}, 1, ${cutoffAt}, ${cutoffAt},
        100.00, 3, ${sql.json({ acceptance_provider: "mock" })}
      )
    `;
    await sql`
      INSERT INTO asset_profile_assignments (
        asset_id, research_run_id, profile_id, assignment_reason,
        assigned_by, confidence, status
      ) VALUES (
        ${testAssetId}, ${runId}, ${financialsProfileId},
        'Run-scoped assignment', 'system-test-harness', '1.0', 'active'
      )
    `;

    await createStagesForRun(runId);

    await sql`
      UPDATE research_stages
      SET status = 'failed', failure_reason = 'Simulated stage failure'
      WHERE research_run_id = ${runId} AND stage_key = 'source_discovery'
    `;

    const state = await runResearchPipeline(runId);
    assert.ok(["failed", "needs_more_work"].includes(state.status));

    const runningStages = await sql`SELECT id FROM research_stages WHERE research_run_id = ${runId} AND status = 'running'`;
    assert.equal(runningStages.length, 0);

    const runningTasks = await sql`SELECT id FROM research_tasks WHERE research_run_id = ${runId} AND status = 'running'`;
    assert.equal(runningTasks.length, 0);

    const exports = await sql`SELECT id FROM research_artifacts WHERE research_run_id = ${runId} AND artifact_type = 'synthetic_report'`;
    assert.equal(exports.length, 0);

    const resumed = await queueRun(request(), paramsFor(runId));
    assert.equal(resumed.status, 202);
    const resumedState = await runQueuedJob(runId);
    assert.equal(resumedState.status, "waiting_for_human");
    const failedStages = await sql`SELECT id FROM research_stages WHERE research_run_id = ${runId} AND status = 'failed'`;
    assert.equal(failedStages.length, 0);
    await deleteAssetCascade(sql, testAssetId, runId);
  });

  test("AC-4.4: a review failure keeps the draft, and the resume reviews it without writing it again", { timeout: 120_000 }, async () => {
    const cutoffAt = "2026-01-01T00:00:00.000Z";
    const created = await createRun(request({ run_type: "deep_dive", research_question: "Mock SOFI review failure?",
      requested_by: "system-test-harness", budget_limit_usd: 100, source_cutoff_at: cutoffAt, market_data_cutoff_at: cutoffAt }), paramsFor(testAssetId));
    assert.equal(created.status, 201);
    const { id: runId } = await created.json();
    assert.equal((await queueRun(request(), paramsFor(runId))).status, 202);
    assert.equal((await runQueuedJob(runId)).status, "waiting_for_human");
    assert.equal((await approvePlan(request({ approved_by: "system-test-harness" }), paramsFor(runId))).status, 200);
    const reviewer = STAGE_HANDLERS.ai_reviewer;
    STAGE_HANDLERS.ai_reviewer = { ...reviewer, async execute() { throw new Error("Reviewer crashed (test)"); } };
    try {
      assert.equal((await runQueuedJob(runId)).status, "needs_more_work");
    } finally { STAGE_HANDLERS.ai_reviewer = reviewer; }
    const stage = async (key: string) => (await sql`SELECT status, completed_at FROM research_stages WHERE research_run_id = ${runId} AND stage_key = ${key}`)[0];
    const draftBefore = await stage("report_draft");
    assert.equal(draftBefore.status, "completed", "the draft stage stays completed");
    assert.equal((await stage("ai_reviewer")).status, "failed");
    const draftTasks = async () => sql`SELECT t.id, t.task_type, t.validation_status FROM research_tasks t JOIN research_stages s ON s.id = t.stage_id
      WHERE t.research_run_id = ${runId} AND s.stage_key = 'report_draft' AND t.status = 'completed'`;
    const before = await draftTasks();
    assert.ok(before.some(t => t.task_type === "report_outline") && before.some(t => t.task_type === "report_section"));
    assert.ok(before.every(t => t.validation_status !== "invalid"), "the draft's tasks stay valid");
    const writersBefore = await sql`SELECT count(*)::int AS n FROM research_tasks WHERE research_run_id = ${runId} AND task_type IN ('report_outline', 'report_section')`;

    assert.equal((await queueRun(request(), paramsFor(runId))).status, 202);
    assert.equal((await runQueuedJob(runId)).status, "completed");
    const draftAfter = await stage("report_draft");
    assert.equal(draftAfter.status, "completed");
    assert.equal(String(draftAfter.completed_at), String(draftBefore.completed_at), "report_draft did not run again");
    const firstDraft = await sql`SELECT count(*)::int AS n FROM research_tasks t JOIN research_stages s ON s.id = t.stage_id
      WHERE t.research_run_id = ${runId} AND s.stage_key = 'report_draft' AND t.task_type IN ('report_outline', 'report_section')`;
    assert.equal(firstDraft[0].n, before.filter(t => ["report_outline", "report_section"].includes(t.task_type)).length, "no first-draft call was made again");
    const reviewTasks = await sql`SELECT count(*)::int AS n FROM research_tasks t JOIN research_stages s ON s.id = t.stage_id
      WHERE t.research_run_id = ${runId} AND s.stage_key = 'ai_reviewer' AND t.task_type = 'ai_review' AND t.status = 'completed'`;
    assert.ok(reviewTasks[0].n >= 1, "the resumed stage reviewed the draft");
    const writersAfter = await sql`SELECT count(*)::int AS n FROM research_tasks WHERE research_run_id = ${runId} AND task_type IN ('report_outline', 'report_section')`;
    const repairs = await sql`SELECT count(*)::int AS n FROM research_tasks t JOIN research_stages s ON s.id = t.stage_id
      WHERE t.research_run_id = ${runId} AND t.task_type IN ('report_outline', 'report_section') AND s.stage_key = 'ai_reviewer'`;
    assert.equal(writersAfter[0].n, writersBefore[0].n + repairs[0].n);
  });

  test("a second run links to the first completed run, starts from its prior_research and reports what changed", { timeout: 120_000 }, async () => {
    const cutoffAt = "2026-01-01T00:00:00.000Z";
    const create = async (body: Record<string, unknown>) => createRun(request({ run_type: "deep_dive", research_question: "Mock SOFI lineage?",
      requested_by: "system-test-harness", budget_limit_usd: 100, source_cutoff_at: cutoffAt, market_data_cutoff_at: cutoffAt, ...body }), paramsFor(testAssetId));
    const toFinish = async (runId: string) => {
      assert.equal((await queueRun(request(), paramsFor(runId))).status, 202);
      assert.equal((await runQueuedJob(runId)).status, "waiting_for_human");
      assert.equal((await approvePlan(request({ approved_by: "system-test-harness" }), paramsFor(runId))).status, 200);
      assert.equal((await runQueuedJob(runId)).status, "completed");
      const [draft] = await sql`SELECT content_json FROM research_artifacts WHERE research_run_id = ${runId}
        AND artifact_type = 'report_document' AND status IN ('validated', 'accepted') ORDER BY artifact_version DESC LIMIT 1`;
      return draft.content_json;
    };

    const createdA = await create({ prior_run_id: null });
    assert.equal(createdA.status, 201);
    const runA = await createdA.json();
    assert.equal(runA.prior_run_id, null);
    const draftA = await toFinish(runA.id);
    assert.ok(!draftA.markdown.includes("Changes since the prior run"), "a run without a prior has no change log");
    const approval = await submitReview(request({ status: "approved_for_tracking", reviewed_by: "human-reviewer-1", reportHash: draftA.content_hash,
      acknowledgeFindings: true, open_questions: "Explain capital spending versus returns." }), paramsFor(runA.id));
    assert.equal(approval.status, 201, JSON.stringify(await approval.clone().json()));
    const tasksA = await sql`SELECT input_json FROM research_tasks WHERE research_run_id = ${runA.id} AND input_json ? 'packet'`;
    assert.ok(tasksA.length > 0 && tasksA.every(t => !("prior_research" in t.input_json.packet)));
    const [noLog] = await sql`SELECT count(*)::int AS n FROM research_artifacts WHERE research_run_id = ${runA.id} AND artifact_type IN ('prior_research', 'version_change_log')`;
    assert.equal(noLog.n, 0);
    const [valuationA] = await sql`UPDATE research_artifacts SET content_json = jsonb_set(content_json, '{weighted_target}',
        to_jsonb(COALESCE((content_json->>'weighted_target')::numeric, 10) * 1.25))
      WHERE research_run_id = ${runA.id} AND artifact_type = 'valuation_scenario_set' AND status = 'accepted' RETURNING content_json->>'weighted_target' AS weighted`;
    assert.ok(valuationA);

    assert.equal((await create({ prior_run_id: crypto.randomUUID() })).status, 404);
    const otherAsset = crypto.randomUUID(), otherRun = crypto.randomUUID();
    await sql`INSERT INTO assets (id, canonical_name, slug, status, asset_kind) VALUES (${otherAsset}, 'Lineage other asset', ${`lineage-${otherAsset.slice(0, 8)}`}, 'active', 'equity')`;
    await sql`INSERT INTO research_runs (id, asset_id, run_type, status, pipeline_version) VALUES (${otherRun}, ${otherAsset}, 'deep_dive', 'completed', 3)`;
    try {
      const crossed = await create({ prior_run_id: otherRun });
      assert.equal(crossed.status, 422);
      assert.equal((await crossed.json()).code, "PRIOR_RUN_OTHER_ASSET");
    } finally {
      await sql`DELETE FROM research_runs WHERE id = ${otherRun}`;
      await sql`DELETE FROM assets WHERE id = ${otherAsset}`;
    }
    assert.equal((await create({ run_type: "valuation_refresh" })).status, 400);

    const abandoned = [crypto.randomUUID(), crypto.randomUUID()], unfinished = crypto.randomUUID();
    for (const [index, id] of abandoned.entries()) {
      await sql`INSERT INTO research_runs (id, asset_id, run_type, status, pipeline_version, completed_at, created_at)
        VALUES (${id}, ${testAssetId}, 'deep_dive', ${index ? "failed" : "cancelled"}, 3, NOW() + INTERVAL '1 hour', NOW() + INTERVAL '1 hour')`;
      await sql`INSERT INTO review_decisions (asset_id, research_run_id, status, reviewed_by) VALUES (${testAssetId}, ${id}, 'approved_for_tracking', 'human-reviewer-1')`;
    }
    await sql`INSERT INTO research_runs (id, asset_id, run_type, status, pipeline_version) VALUES (${unfinished}, ${testAssetId}, 'deep_dive', 'pending', 3)`;
    const incomplete = await create({ prior_run_id: unfinished });
    assert.equal(incomplete.status, 422);
    assert.equal((await incomplete.json()).code, "PRIOR_RUN_INCOMPLETE");
    assert.equal((await refreshRun(request({}), paramsFor(unfinished))).status, 422, "a refresh of an unfinished run is refused");

    const createdB = await create({});
    assert.equal(createdB.status, 201);
    const runB = await createdB.json();
    assert.equal(runB.prior_run_id, runA.id, "newer approved-then-cancelled or failed runs are skipped");
    await sql`DELETE FROM review_decisions WHERE research_run_id = ANY(${abandoned}::uuid[])`;
    await sql`DELETE FROM research_stages WHERE research_run_id = ANY(${[...abandoned, unfinished]}::uuid[])`;
    await sql`DELETE FROM research_runs WHERE id = ANY(${[...abandoned, unfinished]}::uuid[])`;
    const [prior] = await sql`SELECT content_json, length(content_json::text) AS bytes FROM research_artifacts
      WHERE research_run_id = ${runB.id} AND artifact_type = 'prior_research'`;
    assert.ok(prior, "prior_research is saved when the run is created");
    assert.ok(Number(prior.bytes) <= 10 * 1024 + 64);
    assert.equal(prior.content_json.prior_run_id, runA.id);
    assert.equal(prior.content_json.review_status, "accepted");
    assert.equal(prior.content_json.human_decision, "approved_for_tracking");
    assert.equal(prior.content_json.human_follow_up.open_questions, "Explain capital spending versus returns.");
    assert.ok(prior.content_json.documents.length > 0 || prior.content_json.omitted.documents > 0);
    assert.equal(prior.content_json.valuation_summary.weighted_value_per_share, Number(valuationA.weighted));

    const draftB = await toFinish(runB.id);
    const tasksB = await sql`SELECT task_type, input_json FROM research_tasks WHERE research_run_id = ${runB.id}
      AND task_type IN ('operating_model', 'report_outline', 'report_section')`;
    assert.ok(tasksB.some(t => t.task_type === "operating_model") && tasksB.some(t => t.task_type === "report_section"));
    for (const task of tasksB) {
      if (task.task_type === "operating_model") {
        assert.equal(task.input_json.packet.prior_research?.prior_run_id, runA.id, `${task.task_type} lacks prior_research`);
      } else {
        const prior = task.input_json.packet.prior_research;
        assert.ok(prior, `${task.task_type} lacks prior_research`);
        assert.match(String(prior.prior_run_id), /^id\d+$/, `${task.task_type} prior_run_id is a token`);
        assert.notEqual(prior.prior_run_id, runA.id);
        assert.doesNotMatch(JSON.stringify(task.input_json.packet), /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, `${task.task_type} packet holds a UUID`);
        assert.equal(String(task.input_json.prompt_instructions).split("prior_research is a code-built summary").length - 1, 1, `${task.task_type} has the prior_research rule once`);
      }
      assert.match(task.input_json.prompt_instructions, /prior_research is a code-built summary/);
    }
    const [log] = await sql`SELECT id, status, content_json FROM research_artifacts WHERE research_run_id = ${runB.id}
      AND artifact_type = 'version_change_log' AND status <> 'superseded'`;
    assert.ok(log, "version_change_log is saved before the report");
    assert.equal(log.content_json.prior_run_id, runA.id);
    const weighted = log.content_json.changes.find((c: any) => c.field === "valuation.weighted_value_per_share");
    assert.equal(weighted?.previous, Number(valuationA.weighted));
    assert.equal(weighted?.material, true);
    assert.ok(draftB.artifacts.some((a: any) => a.id === String(log.id)), "the change log is a report input");
    assert.match(draftB.markdown, /## Changes since the prior run/);
    assert.match(draftB.markdown, /\| Probability-weighted terminal-year target \|/);

    const refreshed = await refreshRun(request({}), paramsFor(runA.id));
    assert.equal(refreshed.status, 201);
    const runC = await refreshed.json();
    assert.deepEqual([runC.run_type, runC.prior_run_id, runC.requested_by], ["deep_dive", runA.id, "refresh"]);
    assert.equal((await refreshRun(request({ run_type: "valuation_refresh" }), paramsFor(runA.id))).status, 400);

    for (const id of [runC.id, runB.id, runA.id]) await deleteAssetCascade(sql, testAssetId, id);
  });
});
