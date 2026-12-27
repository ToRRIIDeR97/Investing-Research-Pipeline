import { successResponse } from "@/lib/api/errors";
import { handleMarketError } from "@/lib/markets/api";
import { marketsOverview } from "@/lib/markets/overview";

export async function GET() {
  try {
    return successResponse(await marketsOverview());
  } catch (error) {
    return handleMarketError(error);
  }
}
