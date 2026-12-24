import { NextRequest } from "next/server";
import { db } from "@/db";
import { model_call_logs } from "@/db/schema/ai";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { eq, desc } from "drizzle-orm";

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

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const summary = request.nextUrl.searchParams.get("summary") === "1";

    const logs = await (summary ? db.select(summaryFields) : db.select())
      .from(model_call_logs)
      .where(eq(model_call_logs.research_run_id, runId))
      .orderBy(desc(model_call_logs.created_at));

    return successResponse(logs);
  } catch (error) {
    return handleApiError(error);
  }
}
