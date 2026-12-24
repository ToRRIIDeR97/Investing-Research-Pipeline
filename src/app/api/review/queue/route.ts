import { NextRequest } from "next/server";
import { pipelineSql } from "@/db/pipeline-sql";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { loadReviewQueue } from "@/lib/review/review-queue";

export async function GET(request: NextRequest) {
  try {
    const summaries = request.nextUrl.searchParams.get("summary") !== "0";
    return successResponse(await loadReviewQueue(pipelineSql(), { summaries }));
  } catch (error) {
    return handleApiError(error);
  }
}
