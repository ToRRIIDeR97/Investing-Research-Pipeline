import { NextRequest } from "next/server";
import { ApiError, handleApiError, readJson, requireSameOrigin, successResponse } from "@/lib/api/errors";
import { identityChoice, securitySymbol } from "@/lib/fundamentals/api";

type Params = { params: Promise<{ symbol: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const symbol = securitySymbol((await params).symbol);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { resolveIdentity } = await import("@/lib/fundamentals/identity");
    return successResponse(await resolveIdentity(symbol, { sql: pipelineSql() }));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    requireSameOrigin(request);
    const symbol = securitySymbol((await params).symbol);
    const choice = identityChoice.parse(await readJson(request));
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { chooseIdentity } = await import("@/lib/fundamentals/identity");
    const { sqlSnapshotStore } = await import("@/lib/fundamentals/snapshots");
    const sql = pipelineSql();
    const identity = await chooseIdentity(symbol, choice, { sql });
    if (!identity) throw new ApiError("That filer isn't one of the choices offered for this symbol.", 409, "NOT_A_CANDIDATE");
    await sqlSnapshotStore(sql).drop(symbol);
    return successResponse(identity);
  } catch (error) {
    return handleApiError(error);
  }
}
