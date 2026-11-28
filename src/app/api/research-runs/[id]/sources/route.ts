import { NextRequest } from "next/server";
import { db } from "@/db";
import { research_run_sources, source_documents } from "@/db/schema/corpus";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { eq, desc, or } from "drizzle-orm";

// The fields the run page lists. metadata_json (discovery and parse details) is most of a row's size.
const summaryFields = {
  id: source_documents.id,
  title: source_documents.title,
  source_type: source_documents.source_type,
  publisher: source_documents.publisher,
  url: source_documents.url,
  created_at: source_documents.created_at,
};

// `?summary=1` returns only summaryFields; the run page polls it.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params;
    const summary = request.nextUrl.searchParams.get("summary") === "1";

    const rows = await db
      .select({ source: summary ? summaryFields : source_documents })
      .from(source_documents)
      .leftJoin(research_run_sources, eq(research_run_sources.source_document_id, source_documents.id))
      .where(or(
        eq(source_documents.research_run_id, runId),
        eq(research_run_sources.research_run_id, runId)
      ))
      .orderBy(desc(source_documents.created_at));
    const sources = [...new Map(rows.map((row) => [row.source.id, row.source])).values()];

    return successResponse(sources);
  } catch (error) {
    return handleApiError(error);
  }
}
