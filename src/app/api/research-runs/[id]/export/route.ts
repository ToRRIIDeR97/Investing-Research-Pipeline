import { NextRequest } from "next/server";
import { generateMemo } from "@/lib/export/memo-generator";
import { generateResearchPackage } from "@/lib/export/research-package-generator";
import { handleApiError, createdResponse, ApiError } from "@/lib/api/errors";
import { pipelineSql } from "@/db/pipeline-sql";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const sql = pipelineSql();

    const [run] = await sql`
      SELECT id, asset_id FROM research_runs WHERE id = ${runId}
    `;
    if (!run) {
      throw new ApiError("Research run not found", 404);
    }

    const memo = await generateMemo({
      runId,
      assetId: run.asset_id,
      generatedBy: "api",
    });

    const researchPackage = await generateResearchPackage({
      runId,
      assetId: run.asset_id,
      generatedBy: "api",
    });

    return createdResponse({ memo, researchPackage });
  } catch (error) {
    return handleApiError(error);
  }
}
