import { NextRequest } from "next/server";
import { ApiError, handleApiError, successResponse } from "@/lib/api/errors";
import { asApiError, securitySymbol } from "@/lib/fundamentals/api";

/** The statements and the price they are compared with, for the calculator. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  try {
    const symbol = securitySymbol((await params).symbol);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { loadFundamentals } = await import("@/lib/fundamentals/load");
    const { loadMarket } = await import("@/lib/fundamentals/market");
    const fundamentals = await loadFundamentals(symbol, { sql: pipelineSql() });
    const market = await loadMarket(symbol, fundamentals.currency);
    if (!market) throw new ApiError("Yahoo Finance has no price for this listing just now.", 503, "NO_PRICE");
    return successResponse({ fundamentals, market });
  } catch (error) {
    return handleApiError(asApiError(error));
  }
}
