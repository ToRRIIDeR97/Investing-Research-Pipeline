import { NextRequest } from "next/server";
import { db } from "@/db";
import { agent_traces } from "@/db/schema/ai";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { eq, desc } from "drizzle-orm";

const summaryFields = {
  id: agent_traces.id,
  task_id: agent_traces.task_id,
  agent_name: agent_traces.agent_name,
  tool_name: agent_traces.tool_name,
  status: agent_traces.status,
  created_at: agent_traces.created_at,
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const summary = request.nextUrl.searchParams.get("summary") === "1";

    const traces = await (summary ? db.select(summaryFields) : db.select())
      .from(agent_traces)
      .where(eq(agent_traces.research_run_id, runId))
      .orderBy(desc(agent_traces.created_at));

    return successResponse(traces);
  } catch (error) {
    return handleApiError(error);
  }
}
