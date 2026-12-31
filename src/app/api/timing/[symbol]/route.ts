import { successResponse } from "@/lib/api/errors";
import { handleMarketError, requireSymbol } from "@/lib/markets/api";
import { timingFor } from "@/lib/timing/analyse";

export async function GET(_request: Request, { params }: { params: Promise<{ symbol: string }> }) {
  try {
    return successResponse(await timingFor(requireSymbol((await params).symbol)));
  } catch (error) {
    return handleMarketError(error);
  }
}
