import { handleApiError, successResponse } from "@/lib/api/errors";
import { listActivity } from "@/lib/portfolio/store";

export async function GET() {
  try {
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await listActivity(pipelineSql()));
  } catch (error) {
    return handleApiError(error);
  }
}
