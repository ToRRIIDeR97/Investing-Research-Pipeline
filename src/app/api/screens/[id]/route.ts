import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, handleApiError, readJson, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { screenName } from "@/lib/screener/http";
import { rulesSchema } from "@/lib/screener/rules";

const change = z.strictObject({ name: screenName.optional(), rules: rulesSchema.optional() }).refine((c) => c.name || c.rules, { message: "Nothing to change." });
const missing = () => new ApiError("That saved screen no longer exists.", 404, "NOT_FOUND");

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const id = z.uuid().parse((await params).id);
    const { name, rules } = change.parse(await readJson(request));
    const { jsonbText, pipelineSql } = await import("@/db/pipeline-sql");
    const sql = pipelineSql();
    if (name) {
      const [taken] = await sql`SELECT 1 FROM saved_screens WHERE lower(name) = lower(${name}) AND id <> ${id}`;
      if (taken) throw new ApiError("A screen with that name already exists.", 409, "NAME_TAKEN");
    }
    const [row] = await sql`UPDATE saved_screens SET name = coalesce(${name ?? null}, name),
      definition_json = coalesce(${rules ? jsonbText({ rules }) : null}::text::jsonb, definition_json) WHERE id = ${id} RETURNING id, name, definition_json`;
    if (!row) throw missing();
    return successResponse({ id: row.id, name: row.name, rules: row.definition_json.rules });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const id = z.uuid().parse((await params).id);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const [row] = await pipelineSql()`DELETE FROM saved_screens WHERE id = ${id} RETURNING id`;
    if (!row) throw missing();
    return successResponse({ id });
  } catch (error) {
    return handleApiError(error);
  }
}
