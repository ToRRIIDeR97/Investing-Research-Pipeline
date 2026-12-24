import { NextRequest } from "next/server";
import { ApiError, handleApiError, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { cancelRun } from "@/lib/workflow/orchestrator";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    requireSameOrigin(request);
    const body = await request.json().catch(() => ({}));
    const result = await cancelRun(runId, String(body.actor || "user"));
    if (!result) throw new ApiError("Research run not found", 404, "NOT_FOUND");
    if (!result.cancelled) throw new ApiError(`Run cannot be cancelled from status ${result.status}`, 422, "INVALID_RUN_STATUS");
    return successResponse({ runId, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
