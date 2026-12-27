import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, readJson, successResponse } from "@/lib/api/errors";
import { undo } from "@/lib/portfolio/store";

const body = z.object({ event_id: z.string().guid() });

export async function POST(request: NextRequest) {
  try {
    const { event_id } = body.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await undo(pipelineSql(), event_id));
  } catch (error) {
    return handleApiError(error);
  }
}
