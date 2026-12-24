import { NextRequest } from "next/server";
import { assetFinancials } from "@/lib/api/financials";
import { handleApiError, successResponse } from "@/lib/api/errors";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    return successResponse(await assetFinancials((await params).id));
  } catch (error) {
    return handleApiError(error);
  }
}
