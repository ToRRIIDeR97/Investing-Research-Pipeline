import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, readJson, successResponse } from "@/lib/api/errors";
import { removeAlert, updateAlert } from "@/lib/alerts/store";

type Context = { params: Promise<{ id: string }> };
const alertId = async ({ params }: Context) => z.string().guid().parse((await params).id);
const change = z.union([z.strictObject({ active: z.boolean() }), z.strictObject({ dismissed: z.literal(true) })]);

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const id = await alertId(context), body = change.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await updateAlert(pipelineSql(), id, body));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const id = await alertId(context);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(await removeAlert(pipelineSql(), id));
  } catch (error) {
    return handleApiError(error);
  }
}
