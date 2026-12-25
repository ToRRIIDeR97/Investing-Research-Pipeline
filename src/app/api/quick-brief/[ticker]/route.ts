import { after, type NextRequest } from "next/server";
import { handleApiError, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { briefTicker, quickBriefState, startQuickBrief } from "@/lib/api/quick-brief";

type Params = { params: Promise<{ ticker: string }> };
export const maxDuration = 300;

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    return successResponse(await quickBriefState(briefTicker((await params).ticker)));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    requireSameOrigin(request);
    const { brief, work } = await startQuickBrief(briefTicker((await params).ticker));
    after(work);
    return successResponse(brief, 202);
  } catch (error) {
    return handleApiError(error);
  }
}
