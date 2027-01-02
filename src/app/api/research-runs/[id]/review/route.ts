import { NextRequest } from "next/server";
import { pipelineSql } from "@/db/pipeline-sql";
import { handleApiError, successResponse, createdResponse, ApiError, readJson } from "@/lib/api/errors";
import { approveHumanReview, isApprovedHumanDecision, isKnownHumanDecision } from "@/lib/workflow/orchestrator";
import { enqueueResearchRun, getLatestResearchRunJob } from "@/lib/research/run-queue";
import { reviewDecisionSchema } from "@/lib/api/validation";
import { CURRENT_PIPELINE_VERSION } from "@/lib/research/version";
import { getReportState, loadReportInputs } from "@/lib/research/reporting/store";
import type { Sql } from "@/lib/research/run-context";
import { addToWatchlist, normalizeWatchTicker } from "@/lib/api/watchlist";
import { settlementOf } from "@/lib/research/reporting/settlement";
import { reviewGate } from "@/lib/research/reporting/depth";
import { parseRubricRatings } from "@/lib/research/scoring/rubric";

/** "Keep on the watchlist" puts the stock on the Watchlist too. Assets without a ticker have nothing to follow. */
async function watchCompany(tx: Sql, assetId: string) {
  const [asset] = await tx`
    SELECT a.canonical_name, (SELECT l.symbol FROM listings l JOIN instruments i ON i.id = l.instrument_id WHERE i.asset_id = a.id
      ORDER BY l.is_primary DESC, l.created_at ASC LIMIT 1) AS symbol
    FROM assets a WHERE a.id = ${assetId} AND a.asset_kind = 'equity'`;
  const ticker = normalizeWatchTicker(String(asset?.symbol ?? "").replace(/_TEST.*$/, ""));
  if (ticker) await addToWatchlist(tx, { ticker, name: asset.canonical_name, asset_id: assetId });
}

const UNAUTHENTICATED_REVIEWER = "api:unauthenticated";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("A JSON object body is required", 400, "VALIDATION_ERROR");
    }
    const parsed = reviewDecisionSchema.parse({
      status: body.status,
      conviction: body.conviction,
      priority: body.priority,
      watchlist_reason: body.watchlistReason ?? body.watchlist_reason,
      position_sizing_note: body.positionSizingNote ?? body.position_sizing_note,
      what_would_change_mind: body.whatWouldChangeMind ?? body.what_would_change_mind,
      open_questions: body.openQuestions ?? body.open_questions,
      reviewed_by: UNAUTHENTICATED_REVIEWER,
    });
    const status = parsed.status.toLowerCase();
    if (!isKnownHumanDecision(status)) {
      throw new ApiError("Unknown human review decision", 400, "INVALID_REVIEW_STATUS");
    }
    let rubric: Record<string, number> | null;
    try { rubric = parseRubricRatings(body.rubricRatings ?? body.rubric_ratings); }
    catch (error) { throw new ApiError(error instanceof Error ? error.message : "Invalid rubric ratings", 400, "INVALID_RUBRIC_RATINGS"); }

    const sql = pipelineSql();
    let inserted = false;
    let regenerateReport = false;
    let approvedEarlier = false;
    const transaction = await sql.begin(async (tx) => {
      const runs = await tx`
        SELECT id, asset_id, pipeline_version, status, metadata_json
        FROM research_runs WHERE id = ${runId} LIMIT 1 FOR UPDATE
      `;
      if (!runs[0]) throw new ApiError("Research run not found", 404, "NOT_FOUND");
      if (Number(runs[0].pipeline_version) !== CURRENT_PIPELINE_VERSION) {
        throw new ApiError("Final review is available only for current v3 runs", 422, "UNSUPPORTED_PIPELINE_VERSION");
      }

      const stages = await tx`
        SELECT id, status FROM research_stages
        WHERE research_run_id = ${runId} AND stage_key = 'human_review'
        LIMIT 1 FOR UPDATE
      `;
      if (!stages[0]) throw new ApiError("Human review stage not found", 404, "NOT_FOUND");

      const report = await getReportState(tx as unknown as Sql, runId);
      if (report.required && status === "needs_more_work" && (!report.document || body.reportHash !== report.document.content_hash)) {
        throw new ApiError("Load the current report before requesting a revision.", 409, "STALE_REPORT");
      }
      if (report.required && isApprovedHumanDecision(status)) {
        if (!report.document) throw new ApiError("The research report is not ready for approval", 409, "REPORT_NOT_READY");
        if (body.reportHash !== report.document.content_hash) throw new ApiError("The report changed or was not loaded. Read the current report before approving.", 409, "STALE_REPORT");
        const current = await loadReportInputs(tx as unknown as Sql, runId, report.cutoff);
        if (current.input_hash !== report.document.input_hash) throw new ApiError("Research inputs changed. Regenerate and review the report.", 409, "STALE_REPORT_INPUTS");
        const gate = reviewGate(report.review);
        if (!gate.trackable) throw new ApiError("The report has no completed AI review. Request more work before approving.", 422, "REPORT_REVIEW_FAILED");
        if (status === "approved_for_position" && !gate.positionable) throw new ApiError(`Review findings block position approval: ${gate.blocking.join("; ")}. Request more work or approve for tracking.`, 422, "REVIEW_BLOCKS_POSITION");
        if (status === "approved_for_position" && report.document.conclusion_status === "withheld") throw new ApiError("Material research gaps prevent position approval. Request more work or approve for tracking.", 422, "RESEARCH_INCOMPLETE");
        if (gate.open_severe > 0 && body.acknowledgeFindings !== true) throw new ApiError(`The review left ${gate.open_severe} high or critical findings open. Read and acknowledge them before approving.`, 422, "FINDINGS_NOT_ACKNOWLEDGED");
      }

      const settled = runs[0].status === "completed" && Boolean(settlementOf(runs[0].metadata_json));
      const existing = await tx`
        SELECT * FROM review_decisions
        WHERE research_run_id = ${runId} AND status = ${status}
        ORDER BY reviewed_at DESC LIMIT 1
      `;
      const priorRevision = runs[0].metadata_json?.report_revision_request;
      const sameRevisionRequest = status === "needs_more_work" && priorRevision?.report_hash === body.reportHash &&
        priorRevision?.notes === (parsed.open_questions || parsed.watchlist_reason || "Address unresolved review findings") &&
        stages[0].status !== "waiting_for_human";
      if (existing[0] && (!report.required || runs[0].metadata_json?.report_approval?.report_hash === body.reportHash || sameRevisionRequest)) {
        if (status === "watchlist") await watchCompany(tx as unknown as Sql, String(runs[0].asset_id));
        return { decision: existing[0], inserted: false, settled, stageStatus: String(stages[0].status), runStatus: String(runs[0].status) };
      }
      if (stages[0].status !== "waiting_for_human" && !settled) {
        throw new ApiError(
          `Human review is not actionable (status: ${stages[0].status})`,
          422,
          "INVALID_REVIEW_STAGE_STATUS"
        );
      }

      const rows = await tx`
        INSERT INTO review_decisions (
          asset_id, research_run_id, status, conviction, priority,
          watchlist_reason, position_sizing_note, what_would_change_mind,
          open_questions, reviewed_by, reviewed_at
        ) VALUES (
          ${runs[0].asset_id}, ${runId}, ${status}, ${parsed.conviction || null},
          ${parsed.priority || null}, ${parsed.watchlist_reason || null},
          ${parsed.position_sizing_note || null}, ${parsed.what_would_change_mind || null},
          ${parsed.open_questions || null}, ${parsed.reviewed_by}, NOW()
        )
        RETURNING *
      `;
      if (!rows[0]) throw new ApiError("Unable to persist human review", 500, "REVIEW_NOT_SAVED");
      if (status === "watchlist") await watchCompany(tx as unknown as Sql, String(runs[0].asset_id));
      if (rubric) await tx`UPDATE research_runs SET metadata_json = (CASE WHEN jsonb_typeof(metadata_json) = 'object' THEN metadata_json ELSE '{}'::jsonb END)
        || ${tx.json({ review_rubric: { ratings: rubric, report_hash: report.document?.content_hash ?? null, decision_id: rows[0].id,
          rated_by: parsed.reviewed_by, rated_at: new Date().toISOString() } })} WHERE id = ${runId}`;

      if (report.required && isApprovedHumanDecision(status) && report.document) {
        await tx`UPDATE research_runs SET metadata_json = metadata_json || ${tx.json({ report_approval: {
          report_hash: report.document.content_hash, input_hash: report.document.input_hash,
          decision_id: rows[0].id, reviewed_by: parsed.reviewed_by,
        } })} WHERE id = ${runId}`;
      }

      if (status === "needs_more_work") {
        await tx`
          UPDATE research_runs
          SET status = 'waiting_for_human',
              failure_reason = ${parsed.open_questions || parsed.watchlist_reason || null},
              metadata_json = (CASE WHEN jsonb_typeof(metadata_json) = 'object' THEN metadata_json ELSE '{}'::jsonb END) || ${tx.json({
                human_review_notes: parsed.open_questions || parsed.watchlist_reason || "Needs more work",
                human_review_requested_by: parsed.reviewed_by,
                human_review_requested_at: new Date().toISOString(),
              })}, updated_at = NOW()
          WHERE id = ${runId}
        `;
        if (report.required) {
          await tx`UPDATE research_stages SET status = 'pending', completed_at = NULL, failure_reason = NULL,
            validation_result_json = NULL, transient_failures = 0, last_transient_error = NULL, updated_at = NOW()
            WHERE research_run_id = ${runId} AND stage_key IN ('report_draft', 'ai_reviewer', 'human_review', 'export', 'refresh_schedule')`;
          await tx`UPDATE research_runs SET status = 'running', completed_at = NULL,
            metadata_json = (metadata_json - 'report_approval' - 'report_settlement' - 'auto_repair') || ${tx.json({ report_revision_request: {
              decision_id: rows[0].id, notes: parsed.open_questions || parsed.watchlist_reason || "Address unresolved review findings",
              report_hash: report.document?.content_hash,
            } })} WHERE id = ${runId}`;
        }
      }
      return { decision: rows[0], inserted: true, settled, stageStatus: String(stages[0].status), regenerateReport: report.required && status === "needs_more_work" };
    });
    const decision = transaction.decision as Record<string, unknown>;
    inserted = transaction.inserted;
    regenerateReport = "regenerateReport" in transaction && Boolean(transaction.regenerateReport);
    approvedEarlier = "runStatus" in transaction && transaction.stageStatus === "completed" && transaction.runStatus === "running";

    if (status === "needs_more_work") {
      if (regenerateReport) {
        const job = await enqueueResearchRun(runId, parsed.reviewed_by);
        return createdResponse({ decision, workflow: { success: true, status: "revision_queued" }, jobId: job.id });
      }
      return (inserted ? createdResponse : successResponse)({ decision, workflow: { success: true, status: "needs_more_work" } });
    }

    if (!isApprovedHumanDecision(status)) {
      return (inserted ? createdResponse : successResponse)(decision);
    }

    if (transaction.settled) {
      return (inserted ? createdResponse : successResponse)({ decision, workflow: { success: true, status: "completed" } });
    }

    const approval = await approveHumanReview(runId, parsed.reviewed_by);
    if (!approval.success) {
      if (approvedEarlier) {
        const job = await enqueueResearchRun(runId, parsed.reviewed_by);
        return successResponse({ decision, workflow: approval, jobId: job.id, job });
      }
      const latestJob = await getLatestResearchRunJob(runId);
      if (latestJob?.status === "queued" || latestJob?.status === "running" || latestJob?.status === "completed") {
        return successResponse({ decision, workflow: approval, job: latestJob });
      }
      return successResponse({ decision, workflow: approval }, 422);
    }
    const job = await enqueueResearchRun(runId, parsed.reviewed_by);
    return successResponse({ decision, workflow: approval, jobId: job.id, job }, inserted ? 201 : 200);
  } catch (error) {
    return handleApiError(error);
  }
}
