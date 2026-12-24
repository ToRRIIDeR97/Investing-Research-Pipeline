import { NextRequest } from "next/server";
import { createdResponse, handleApiError, successResponse } from "@/lib/api/errors";
import { createChecklist, listChecklists, readChecklistBody } from "@/lib/api/checklists";

export async function GET() {
  try {
    return successResponse(await listChecklists());
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    return createdResponse(await createChecklist(await readChecklistBody(request)));
  } catch (error) {
    return handleApiError(error);
  }
}
