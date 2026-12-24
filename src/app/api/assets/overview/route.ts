import { handleApiError, successResponse } from "@/lib/api/errors";
import { listAssetOverviews } from "@/lib/research/asset-overview";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return successResponse(await listAssetOverviews());
  } catch (error) {
    return handleApiError(error);
  }
}
