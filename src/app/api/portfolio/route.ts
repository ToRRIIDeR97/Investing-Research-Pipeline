import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { portfolioView } from "@/lib/portfolio/service";
import { REPORTING_CURRENCIES } from "@/lib/portfolio/types";

const query = z.object({ currency: z.enum(REPORTING_CURRENCIES).default("SGD") });

export async function GET(request: NextRequest) {
  try {
    const { currency } = query.parse(Object.fromEntries(request.nextUrl.searchParams));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await portfolioView(pipelineSql(), currency));
  } catch (error) {
    return handleApiError(error);
  }
}
