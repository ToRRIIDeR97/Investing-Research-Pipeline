import { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, readJson, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { symbolSchema } from "@/lib/screener/http";

const body = z.strictObject({ symbols: z.array(symbolSchema).min(1).max(10) });

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request);
    const { symbols } = body.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { refreshSymbols } = await import("@/lib/screener/refresh");
    return successResponse({ results: await refreshSymbols(pipelineSql(), symbols) });
  } catch (error) {
    return handleApiError(error);
  }
}
