import { handleApiError, successResponse } from "@/lib/api/errors";
import { checkAlerts } from "@/lib/alerts/store";

export async function POST() {
  try {
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await checkAlerts(pipelineSql()));
  } catch (error) {
    return handleApiError(error);
  }
}
