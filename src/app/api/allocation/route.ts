import type { NextRequest } from "next/server";
import { readJson, successResponse } from "@/lib/api/errors";
import { allocationRequest, runAllocation } from "@/lib/allocation/service";
import { handleMarketError } from "@/lib/markets/api";

export async function POST(request: NextRequest) {
  try {
    return successResponse(await runAllocation(allocationRequest.parse(await readJson(request))));
  } catch (error) {
    return handleMarketError(error);
  }
}
