import type { NextRequest } from "next/server";
import { createdResponse, handleApiError, readJson, successResponse } from "@/lib/api/errors";
import { addAlert, alertInput, listAlerts } from "@/lib/alerts/store";

export async function GET() {
  try {
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await listAlerts(pipelineSql()));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const input = alertInput.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return createdResponse(await addAlert(pipelineSql(), input));
  } catch (error) {
    return handleApiError(error);
  }
}
