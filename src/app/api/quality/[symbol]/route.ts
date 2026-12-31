import { NextRequest } from "next/server";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { asApiError, securitySymbol } from "@/lib/fundamentals/api";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  try {
    const symbol = securitySymbol((await params).symbol);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { loadFundamentals } = await import("@/lib/fundamentals/load");
    const { scoreQuality } = await import("@/lib/quality/score");
    return successResponse(scoreQuality(await loadFundamentals(symbol, { sql: pipelineSql() })));
  } catch (error) {
    return handleApiError(asApiError(error));
  }
}
