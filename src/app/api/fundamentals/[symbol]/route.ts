import { NextRequest } from "next/server";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { asApiError, securitySymbol } from "@/lib/fundamentals/api";

export async function GET(request: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  try {
    const symbol = securitySymbol((await params).symbol);
    const refresh = request.nextUrl.searchParams.get("refresh") === "1";
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { loadFundamentals } = await import("@/lib/fundamentals/load");
    return successResponse(await loadFundamentals(symbol, { sql: pipelineSql(), refresh }));
  } catch (error) {
    return handleApiError(asApiError(error));
  }
}
