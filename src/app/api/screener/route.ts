import { NextRequest } from "next/server";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { readQuery } from "@/lib/screener/http";

export async function GET(request: NextRequest) {
  try {
    const { rules, sort, page } = readQuery(request.nextUrl.searchParams);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { PAGE_SIZE, screen } = await import("@/lib/screener/results");
    const { savedScreens, screenerRows, staleSymbols } = await import("@/lib/screener/store");
    const sql = pipelineSql();
    const [rows, stale, saved] = await Promise.all([screenerRows(sql), staleSymbols(sql), savedScreens(sql)]);
    const { matches, ...counts } = screen(rows, rules, sort);
    return successResponse({
      ...counts, matched: matches.length, page, pageSize: PAGE_SIZE, rows: matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      problems: rows.filter((r) => r.error !== null).slice(0, 50).map((r) => ({ symbol: r.symbol, error: r.error })), stale, saved,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
