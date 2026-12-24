import { NextRequest } from "next/server";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { runTheme, sameOrigin } from "@/lib/api/themes";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  try {
    sameOrigin(request);
    const theme = await runTheme((await params).id);
    return successResponse(theme, theme.status === "failed" ? 502 : 200);
  } catch (error) {
    return handleApiError(error);
  }
}
