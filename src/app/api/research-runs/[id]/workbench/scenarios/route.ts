import { NextRequest } from "next/server";
import { createdResponse, handleApiError, successResponse } from "@/lib/api/errors";
import { listScenarios, readWorkbenchBody, requireRun, saveScenario } from "@/lib/api/workbench";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    return successResponse(await listScenarios(await requireRun((await params).id)));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const runId = await requireRun((await params).id);
    return createdResponse(await saveScenario(runId, await readWorkbenchBody(request)));
  } catch (error) {
    return handleApiError(error);
  }
}
