import { NextRequest } from "next/server";
import { createdResponse, handleApiError, successResponse } from "@/lib/api/errors";
import { createTheme, listThemes, readThemeBody, sameOrigin } from "@/lib/api/themes";

export async function GET() {
  try {
    return successResponse(await listThemes());
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    sameOrigin(request);
    return createdResponse(await createTheme(await readThemeBody(request)));
  } catch (error) {
    return handleApiError(error);
  }
}
