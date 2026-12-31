import type { ResearchRunContext, StageHandler } from "../run-context";
import { callResearchAgent, exactJsonPrompt } from "../run-context";
import { SIGNAL_DESIGN_CONTRACT } from "../stage-contracts";
import { createArtifactRepository } from "../artifacts/repository";
import { pipelineDb, pipelineSql } from "@/db/pipeline-sql";
import { loadAcceptedEvidencePacket } from "../sources/corpus";
import { CURRENT_PIPELINE_VERSION } from "../version";
import { loadCompanySeries } from "../signals/inputs";
import { metricCatalogue } from "../signals/company-metrics";
import { ECONOMIC_SERIES } from "../signals/economic-series";
import { SIGNAL_RULES, normalizeSignalPlan, signalPlanErrors } from "../signals/rules";
import type { SignalPlan } from "../signals/contracts";

export const signalDesignHandler: StageHandler<Record<string, unknown>> = {
  stageKey: "signal_design",
  async execute(ctx: ResearchRunContext): Promise<Record<string, unknown>> {
    const sql = pipelineSql();
    const cutoff = ctx.cutoffAt.toISOString().slice(0, 10);
    const { metrics } = await loadCompanySeries(sql, ctx.runId, cutoff);
    const design = async (): Promise<Record<string, any>> => {
      const evidence = await loadAcceptedEvidencePacket(sql, {
        runId: ctx.runId, runType: ctx.runType, assetId: ctx.assetId, assetName: ctx.assetName, assetSlug: ctx.assetSlug, symbol: ctx.symbol,
        profileId: ctx.profileId || "", profileKey: ctx.profileKey || "", requiredModules: [], requiredLenses: [],
        marketDataCutoffAt: ctx.marketDataCutoffAt?.toISOString() || null, pipelineVersion: CURRENT_PIPELINE_VERSION,
      });
      const claims = new Map(evidence.map((claim: any) => [String(claim.id), `${claim.claim_text ?? ""} ${claim.quote ?? claim.quoted_text ?? ""}`] as const));
      const claimIds = new Set(claims.keys());
      const contract = SIGNAL_DESIGN_CONTRACT;
      const answer = await callResearchAgent<Record<string, unknown>>({
        sql, ctx, stageKey: "signal_design", taskKey: "signal-analyst:design", taskType: "signal_design", agentName: "asset-analyst", modelTier: "premium",
        packet: {
          asset: { runId: ctx.runId, assetId: ctx.assetId, assetName: ctx.assetName, symbol: ctx.symbol, profileKey: ctx.profileKey }, research_cutoff: cutoff,
          evidence_claims: evidence, company_metrics: metricCatalogue(metrics), economic_series: ECONOMIC_SERIES,
          output_contract: "signal_design", output_schema: contract.schema,
        },
        promptFactory: (packet) => exactJsonPrompt({ agentName: "asset-analyst", requiredKeys: contract.requiredKeys, packet, extraRules: SIGNAL_RULES }),
        outputFormat: { ...contract, validate(value) {
          const normalized = normalizeSignalPlan(value as Record<string, any>, claimIds);
          const errors = contract.validate?.(normalized) || [];
          return errors.length ? errors : signalPlanErrors(normalized.signal_plan as SignalPlan, { metrics, claims, cutoff });
        } },
      });
      return normalizeSignalPlan(answer, claimIds).signal_plan;
    };
    const plan = metrics.size ? await design()
      : { artifact_type: "signal_plan", signals: [], source_gaps: ["Fewer than eight quarters of company results are stored, so no signal could be tested."] };
    await createArtifactRepository(pipelineDb()).upsertArtifact({
      research_run_id: ctx.runId, asset_id: ctx.assetId, profile_id: ctx.profileId || undefined,
      artifact_type: "signal_plan", scope_key: `${ctx.assetSlug}-signal-plan`, status: "validated", content_json: plan,
      schema_version: "1.0.0", validator_version: "1.0.0", prompt_version: "signal-design-v1", created_by: "system-research-os",
    });
    return { signal_plan: plan };
  },
};
