import { NextRequest } from "next/server";
import { assetKpis } from "@/lib/api/financials";
import { handleApiError, successResponse } from "@/lib/api/errors";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    return successResponse(await assetKpis((await params).id));
  } catch (error) {
    return handleApiError(error);
  }
}
