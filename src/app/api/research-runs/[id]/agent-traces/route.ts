import { NextRequest } from "next/server";
import { db } from "@/db";
import { agent_traces } from "@/db/schema/ai";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { eq, desc } from "drizzle-orm";

// The fields the run page's timeline shows. Tool input and output JSON are most of a row's size.
const summaryFields = {
  id: agent_traces.id,
  task_id: agent_traces.task_id,
  agent_name: agent_traces.agent_name,
  tool_name: agent_traces.tool_name,
  status: agent_traces.status,
  created_at: agent_traces.created_at,
};

// `?summary=1` returns only summaryFields; the run page polls it.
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
