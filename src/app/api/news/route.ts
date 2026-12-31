import type { NextRequest } from "next/server";
import { successResponse } from "@/lib/api/errors";
import { handleMarketError, requireSymbol } from "@/lib/markets/api";
import { loadNews } from "@/lib/markets/news";
import { knownSymbols } from "@/lib/markets/known-symbols";
import { loadDailySeries } from "@/lib/market-data/providers/yahoo-series";

export async function GET(request: NextRequest) {
  try {
    const raw = request.nextUrl.searchParams.get("symbol")?.trim();
    const symbol = raw ? requireSymbol(raw) : null;
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const symbols = await knownSymbols(pipelineSql()).catch(() => []);
    const companyName = symbol ? async () => (await loadDailySeries(symbol, { years: 1 })).name : undefined;
    return successResponse(await loadNews(symbol, symbols, { companyName }));
  } catch (error) {
    return handleMarketError(error);
  }
}
