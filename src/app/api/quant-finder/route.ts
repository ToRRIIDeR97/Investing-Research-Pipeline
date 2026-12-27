import { NextRequest } from "next/server";
import { handleApiError, successResponse } from "@/lib/api/errors";

export async function GET(request: NextRequest) {
  try {
    const q = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 60);
    const { pipelineSql } = await import("@/db/pipeline-sql");
    const { mergeFinderMatches, recentSnapshots, searchDirectory, secDirectory, snapshotsFor, warehouseDirectory } = await import("@/lib/quant/directory");
    const { searchListedCompanies } = await import("@/lib/market-data/company-search");
    const { warehouseClient } = await import("@/lib/fundamentals/warehouse");
    const sql = pipelineSql();
    let recentFailed = false;
    const recent = await recentSnapshots(sql, 8).catch(() => { recentFailed = true; return []; });
    if (!q.trim()) return successResponse({ recent, recentFailed, results: [], directory: "ok" });
    let directory: "ok" | "unavailable" = "ok";
    let listings = "ok";
    const [sec, yahoo, filers] = await Promise.all([
      secDirectory().then((entries) => searchDirectory(entries, q, 8)).catch(() => { directory = "unavailable"; return []; }),
      searchListedCompanies(q, fetch, { international: true, withQuotes: false }).catch((error) => { listings = `unavailable: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200); return []; }),
      // The warehouse is optional: without it, Yahoo search still covers these listings.
      (async () => warehouseDirectory(q, warehouseClient(process.env, fetch)))().catch(() => []),
    ]);
    const matches = mergeFinderMatches(q, sec, [...yahoo, ...filers], 10);
    const snaps = await snapshotsFor(sql, matches.map((m) => m.ticker)).catch(() => new Map());
    return successResponse({ recent, results: matches.map((m) => ({ ...m, snapshot: snaps.get(m.ticker) ?? null })), directory, listings });
  } catch (error) {
    return handleApiError(error);
  }
}
