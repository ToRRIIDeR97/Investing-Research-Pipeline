import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, readJson, successResponse } from "@/lib/api/errors";
import { holdingInput } from "@/lib/portfolio/input";
import { editHolding, removeHolding } from "@/lib/portfolio/store";

type Context = { params: Promise<{ id: string }> };
const holdingId = async ({ params }: Context) => z.string().guid().parse((await params).id);

export async function PUT(request: NextRequest, context: Context) {
  try {
    const id = await holdingId(context), input = holdingInput.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await editHolding(pipelineSql(), id, input));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const id = await holdingId(context);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await removeHolding(pipelineSql(), id));
  } catch (error) {
    return handleApiError(error);
  }
}
