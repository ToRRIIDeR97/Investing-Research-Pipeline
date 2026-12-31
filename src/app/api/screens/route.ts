import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, createdResponse, handleApiError, readJson, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { screenName } from "@/lib/screener/http";
import { rulesSchema } from "@/lib/screener/rules";

const body = z.strictObject({ name: screenName, rules: rulesSchema });

export async function GET() {
  try {
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { savedScreens } = await import("@/lib/screener/store");
    return successResponse({ screens: await savedScreens(pipelineSql()) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request);
    const { name, rules } = body.parse(await readJson(request));
    const { jsonbText, pipelineSql } = await import("@/db/pipeline-sql");
    const { MAX_SAVED } = await import("@/lib/screener/store");
    const sql = pipelineSql();
    const [{ count }] = await sql`SELECT count(*)::int AS count FROM saved_screens`;
    if (count >= MAX_SAVED) throw new ApiError("Delete a saved screen before adding another.", 409, "TOO_MANY_SCREENS");
    const [row] = await sql`INSERT INTO saved_screens (name, definition_json) VALUES (${name}, ${jsonbText({ rules })}::text::jsonb)
      ON CONFLICT (lower(name)) DO NOTHING RETURNING id, name`;
    if (!row) throw new ApiError("A screen with that name already exists.", 409, "NAME_TAKEN");
    return createdResponse({ id: row.id, name: row.name, rules });
  } catch (error) {
    return handleApiError(error);
  }
}
