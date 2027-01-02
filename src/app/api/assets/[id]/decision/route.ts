import { pipelineSql } from "@/db/pipeline-sql";
import { ApiError, handleApiError, successResponse } from "@/lib/api/errors";
import { lastDecision } from "@/lib/research/last-decision";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID.test(id)) throw new ApiError("Asset id must be a UUID.", 400, "INVALID_ID");
    return successResponse(await lastDecision(pipelineSql(), id));
  } catch (error) {
    return handleApiError(error);
  }
}
