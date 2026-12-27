import type { NextRequest } from "next/server";
import { z } from "zod";
import { successResponse } from "@/lib/api/errors";
import { handleMarketError, requireSymbol } from "@/lib/markets/api";
import { compareSymbols, MAX_COMPARE } from "@/lib/markets/compare";

const query = z.object({ symbols: z.string().min(1).max(200), range: z.enum(["6M", "1Y", "3Y", "5Y"]).default("1Y") });

export async function GET(request: NextRequest) {
  try {
    const { symbols, range } = query.parse(Object.fromEntries(request.nextUrl.searchParams));
    const list = z.array(z.string()).min(1).max(MAX_COMPARE).parse(symbols.split(",").map((s) => s.trim()).filter(Boolean)).map(requireSymbol);
    return successResponse(await compareSymbols(list, range));
  } catch (error) {
    return handleMarketError(error);
  }
}
