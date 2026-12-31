import type { NextRequest } from "next/server";
import { createdResponse, handleApiError, readJson } from "@/lib/api/errors";
import { holdingInput } from "@/lib/portfolio/input";
import { addHolding } from "@/lib/portfolio/store";

export async function POST(request: NextRequest) {
  try {
    const input = holdingInput.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return createdResponse(await addHolding(pipelineSql(), input));
  } catch (error) {
    return handleApiError(error);
  }
}
