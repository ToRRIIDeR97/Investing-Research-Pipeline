import { NextRequest } from "next/server";
import { createdResponse, handleApiError, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { evaluateForAsset, listEvaluations, readChecklistBody, requireChecklistAsset } from "@/lib/api/checklists";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    return successResponse(await listEvaluations(await requireChecklistAsset((await params).id)));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    requireSameOrigin(request);
    const assetId = await requireChecklistAsset((await params).id);
    return createdResponse(await evaluateForAsset(assetId, await readChecklistBody(request)));
  } catch (error) {
    return handleApiError(error);
  }
}
