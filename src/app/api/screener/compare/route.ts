import { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { symbolSchema } from "@/lib/screener/http";

const query = z.array(symbolSchema).max(5);

/** Stored rows for up to five companies, scored against everything checked. */
export async function GET(request: NextRequest) {
  try {
    const symbols = query.parse((request.nextUrl.searchParams.get("symbols") ?? "").split(",").filter(Boolean));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { screen } = await import("@/lib/screener/results");
    const { screenerRows } = await import("@/lib/screener/store");
    const all = await screenerRows(pipelineSql());
    const rows = screen(all, [], { key: "company", dir: "asc" }).matches;
    return successResponse({
      rows: symbols.flatMap((s) => rows.filter((r) => r.symbol === s)),
      missing: symbols.filter((s) => !rows.some((r) => r.symbol === s)).map((s) => ({ symbol: s, error: all.find((r) => r.symbol === s)?.error ?? null })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
