import type { NextRequest } from "next/server";
import { handleApiError, readJson, successResponse } from "@/lib/api/errors";
import { restore } from "@/lib/portfolio/service";

export async function POST(request: NextRequest) {
  try {
    const data = await readJson(request);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await restore(pipelineSql(), data));
  } catch (error) {
    return handleApiError(error);
  }
}
