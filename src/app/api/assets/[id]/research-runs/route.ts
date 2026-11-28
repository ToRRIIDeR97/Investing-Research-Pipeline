import { NextRequest } from "next/server";
import { db } from "@/db";
import { assets } from "@/db/schema/core";
import { asset_profile_assignments, research_profiles } from "@/db/schema/profiles";
import { research_runs, research_stages } from "@/db/schema/workflow";
import { review_decisions } from "@/db/schema/thesis";
import { handleApiError, successResponse, createdResponse, ApiError, readJson } from "@/lib/api/errors";
import { createResearchRunSchema } from "@/lib/api/validation";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";

const HUMAN_GATES = new Set(["research_plan", "human_review"]);
import { createResearchRunWithStages } from "@/lib/research/run-service";
import { CURRENT_PIPELINE_VERSION } from "@/lib/research/version";
import { PriorRunError } from "@/lib/research/lineage/runs";
import { pipelineSql } from "@/db/pipeline-sql";
import { defaultProfileKeyFor, profileIdForKey } from "@/lib/research/asset-profile";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: assetId } = await params;

    const runs = await db
      .select()
      .from(research_runs)
      .where(eq(research_runs.asset_id, assetId))
      .orderBy(asc(research_runs.created_at));

    // Which gate each run waits at (read only): the stage waiting for a human, preferring the two human gates.
    const waiting = runs.length ? await db
      .select({ run_id: research_stages.research_run_id, stage_key: research_stages.stage_key })
      .from(research_stages)
      .where(and(inArray(research_stages.research_run_id, runs.map((run) => run.id)), eq(research_stages.status, "waiting_for_human"))) : [];
    const gateOf = new Map<string, string>();
    for (const row of waiting) {
      const current = gateOf.get(row.run_id);
      if (!current || (!HUMAN_GATES.has(current) && HUMAN_GATES.has(row.stage_key))) gateOf.set(row.run_id, row.stage_key);
    }

    // The newest review decision per run (read only): a final one (approved, watchlist, reject) reads Decided.
    const decisions = runs.length ? await db
      .select({ run_id: review_decisions.research_run_id, status: review_decisions.status })
      .from(review_decisions)
      .where(inArray(review_decisions.research_run_id, runs.map((run) => run.id)))
      .orderBy(desc(review_decisions.reviewed_at), desc(review_decisions.created_at)) : [];
    const decisionOf = new Map<string, string>();
    for (const row of decisions) if (!decisionOf.has(row.run_id)) decisionOf.set(row.run_id, row.status);

    return successResponse(runs.map((run) => ({ ...run, waiting_stage_key: gateOf.get(run.id) ?? null, latest_decision: decisionOf.get(run.id) ?? null })));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: assetId } = await params;

    // Verify the asset exists
    const [asset] = await db
      .select({ id: assets.id, primary_profile_id: assets.primary_profile_id, asset_kind: assets.asset_kind, sector: assets.sector, slug: assets.slug })
      .from(assets)
      .where(eq(assets.id, assetId))
      .limit(1);

    if (!asset) {
      throw new ApiError("Asset not found", 404, "NOT_FOUND");
    }

    const body = await readJson(request);
    const parsed = createResearchRunSchema.parse(body);
    // An asset added before profiles were set on creation has none: the run starts from its kind's default.
    const profileId =
      parsed.profile_id ?? asset.primary_profile_id ?? (await resolveActiveProfileId(assetId))
        ?? (await profileIdForKey(pipelineSql(), defaultProfileKeyFor(asset.asset_kind, asset.sector, asset.slug)));
    const profileVersion = profileId ? await resolveProfileVersion(profileId) : null;

    const run = await createResearchRunWithStages({
      assetId,
      runType: parsed.run_type,
      priorRunId: parsed.prior_run_id,
      researchQuestion: parsed.research_question ?? null,
      requestedBy: parsed.requested_by ?? null,
      profileId,
      profileVersion,
      budgetLimitUsd: parsed.budget_limit_usd ?? null,
      forecastYears: parsed.forecast_years ?? null,
      sourceCutoffAt: parsed.source_cutoff_at ? new Date(parsed.source_cutoff_at) : null,
      marketDataCutoffAt: parsed.market_data_cutoff_at
        ? new Date(parsed.market_data_cutoff_at)
        : null,
    });

    return createdResponse({ ...run, pipeline_version: CURRENT_PIPELINE_VERSION });
  } catch (error) {
    if (error instanceof PriorRunError) return handleApiError(new ApiError(error.message, error.code === "PRIOR_RUN_NOT_FOUND" ? 404 : 422, error.code));
    return handleApiError(error);
  }
}

async function resolveActiveProfileId(assetId: string) {
  const [assignment] = await db
    .select({ profile_id: asset_profile_assignments.profile_id })
    .from(asset_profile_assignments)
    .where(
      and(
        eq(asset_profile_assignments.asset_id, assetId),
        eq(asset_profile_assignments.status, "active"),
        isNull(asset_profile_assignments.research_run_id)
      )
    )
    .orderBy(desc(asset_profile_assignments.created_at))
    .limit(1);

  return assignment?.profile_id ?? null;
}

async function resolveProfileVersion(profileId: string) {
  const [profile] = await db
    .select({ version: research_profiles.version })
    .from(research_profiles)
    .where(eq(research_profiles.id, profileId))
    .limit(1);

  return profile?.version ?? null;
}
