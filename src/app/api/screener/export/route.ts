import { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api/errors";
import { readQuery } from "@/lib/screener/http";

export async function GET(request: NextRequest) {
  try {
    const { rules, sort } = readQuery(request.nextUrl.searchParams);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { screen, toCsv } = await import("@/lib/screener/results");
    const { screenerRows } = await import("@/lib/screener/store");
    const { matches } = screen(await screenerRows(pipelineSql()), rules, sort);
    return new Response(toCsv(matches), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="screen.csv"', "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
