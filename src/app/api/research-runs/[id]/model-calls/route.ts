import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { model_call_logs } from "@/db/schema/ai";
import { handleApiError, successResponse, ApiError } from "@/lib/api/errors";
import { and, eq, desc, gt } from "drizzle-orm";

// The fields the run page lists. Request and response metadata are most of a row's size.
const summaryFields = {
  id: model_call_logs.id,
  agent_name: model_call_logs.agent_name,
  model_provider: model_call_logs.model_provider,
  model_name: model_call_logs.model_name,
  model_tier: model_call_logs.model_tier,
  status: model_call_logs.status,
  cost_usd: model_call_logs.cost_usd,
  latency_ms: model_call_logs.latency_ms,
  created_at: model_call_logs.created_at,
  error_message: model_call_logs.error_message,
};

const DEFAULT_MODEL_CALL_LIMIT = 500;
const MAX_MODEL_CALL_LIMIT = 1000;

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_MODEL_CALL_LIMIT).default(DEFAULT_MODEL_CALL_LIMIT),
  since: z.coerce.date().optional(),
});

// Read only: model calls are recorded by the harness itself, never through the API, because their costs count
// against the run's budget. `?summary=1` returns only summaryFields; the run page polls it. Newest first, at most
// `limit` rows (default 500, max 1000); `since` (an ISO time) returns only rows created after it (#130).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const search = request.nextUrl.searchParams;
    const summary = search.get("summary") === "1";
    const query = listQuerySchema.safeParse({
      limit: search.get("limit") ?? undefined,
      since: search.get("since") ?? undefined,
    });
    if (!query.success) throw new ApiError("limit must be 1-1000 and since an ISO time", 400, "VALIDATION_ERROR");
    const { limit, since } = query.data;

    const logs = await (summary ? db.select(summaryFields) : db.select())
      .from(model_call_logs)
      .where(and(eq(model_call_logs.research_run_id, runId), since ? gt(model_call_logs.created_at, since) : undefined))
      .orderBy(desc(model_call_logs.created_at))
      .limit(limit);

    return successResponse(logs);
  } catch (error) {
    return handleApiError(error);
  }
}
