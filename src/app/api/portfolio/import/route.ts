import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, readJson, successResponse } from "@/lib/api/errors";
import { MAX_CSV_BYTES } from "@/lib/portfolio/csv";
import { confirmImport, previewImport } from "@/lib/portfolio/service";

const body = z.object({ csv: z.string().min(1).max(MAX_CSV_BYTES), revision: z.string().max(64).optional() });

/** Without a revision it previews; with the preview's revision it applies. */
export async function POST(request: NextRequest) {
  try {
    const { csv, revision } = body.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    return successResponse(revision ? await confirmImport(pipelineSql(), csv, revision) : await previewImport(pipelineSql(), csv));
  } catch (error) {
    return handleApiError(error);
  }
}
