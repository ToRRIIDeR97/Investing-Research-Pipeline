import type { NextRequest } from "next/server";
import { readJson, successResponse } from "@/lib/api/errors";
import { handleMarketError } from "@/lib/markets/api";
import { runStrategies, strategyRequest } from "@/lib/strategies/service";

export async function POST(request: NextRequest) {
  try {
    return successResponse(await runStrategies(strategyRequest.parse(await readJson(request))));
  } catch (error) {
    return handleMarketError(error);
  }
}
