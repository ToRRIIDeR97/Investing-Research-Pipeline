import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/errors";
import { writeCsv } from "@/lib/portfolio/csv";
import { backup } from "@/lib/portfolio/service";
import { listHoldings } from "@/lib/portfolio/store";

const query = z.object({ format: z.enum(["csv", "json"]).default("csv") });

export async function GET(request: NextRequest) {
  try {
    const { format } = query.parse(Object.fromEntries(request.nextUrl.searchParams));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const sql = pipelineSql(), day = new Date().toISOString().slice(0, 10);
    const body = format === "csv" ? writeCsv(await listHoldings(sql)) : JSON.stringify(await backup(sql), null, 2);
    return new Response(body, { headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="portfolio-${day}.${format}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    return handleApiError(error);
  }
}
