import { NextRequest } from "next/server";
import { approveResearchPlan } from "@/lib/workflow/orchestrator";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { enqueueResearchRun } from "@/lib/research/run-queue";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const body = await request.json().catch(() => ({}));
    const approvedBy = body.approved_by || "user";
    const forecastYears = body.forecast_years === undefined || body.forecast_years === null ? undefined : Number(body.forecast_years);
    const result = await approveResearchPlan(runId, approvedBy, { framing: body.framing, archetypes: body.archetypes, overlays: body.overlays, forecastYears });
    if (result.success) {
      const job = await enqueueResearchRun(runId, approvedBy);
      return successResponse({ ...result, jobId: job.id, job });
    }
    return successResponse(result, result.alreadyApproved ? 409 : 422);
  } catch (error) {
    return handleApiError(error);
  }
}
