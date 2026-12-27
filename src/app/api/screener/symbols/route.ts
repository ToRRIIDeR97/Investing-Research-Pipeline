import { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, readJson, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { symbolSchema } from "@/lib/screener/http";

const body = z.discriminatedUnion("from", [
  z.strictObject({ from: z.literal("typed"), symbols: z.array(symbolSchema).min(1).max(200) }),
  z.strictObject({ from: z.literal("mine") }),
  z.strictObject({ from: z.literal("us-large") }),
]);

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request);
    const input = body.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { addSymbols, largeUsList, ownSymbols } = await import("@/lib/screener/store");
    const sql = pipelineSql();
    const symbols = input.from === "typed" ? input.symbols : input.from === "mine" ? await ownSymbols(sql) : await largeUsList();
    return successResponse({ added: await addSymbols(sql, symbols), found: symbols.length });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    requireSameOrigin(request);
    const symbol = symbolSchema.parse(request.nextUrl.searchParams.get("symbol") ?? "");
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { removeRow } = await import("@/lib/screener/store");
    await removeRow(pipelineSql(), symbol);
    return successResponse({ removed: symbol });
  } catch (error) {
    return handleApiError(error);
  }
}
