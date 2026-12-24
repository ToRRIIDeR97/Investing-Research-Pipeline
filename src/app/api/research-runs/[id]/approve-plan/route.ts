import { NextRequest } from "next/server";
import { approveResearchPlan } from "@/lib/workflow/orchestrator";
import { ApiError, handleApiError, successResponse } from "@/lib/api/errors";
import { enqueueResearchRun } from "@/lib/research/run-queue";

const UNAUTHENTICATED_REVIEWER = "api:unauthenticated";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const body = await request.json().catch(() => ({}));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("The request body must be a JSON object", 400, "VALIDATION_ERROR");
    }
    const approvedBy = UNAUTHENTICATED_REVIEWER;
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
