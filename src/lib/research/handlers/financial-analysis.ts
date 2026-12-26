import type { ResearchRunContext, StageHandler } from "../run-context";
import { runSplitStage } from "./split-calls";
import { BALANCE_SHEET_CONTRACT, CASH_FLOW_CONTRACT, FINANCIAL_ANALYSIS_CONTRACT, FINANCIAL_CROSS_CHECK_CONTRACT, INCOME_STATEMENT_CONTRACT } from "../stage-contracts";
import { createArtifactRepository } from "../artifacts/repository";
import { pipelineDb, pipelineSql } from "@/db/pipeline-sql";
import { loadAcceptedEvidencePacket } from "../sources/corpus";
import { CURRENT_PIPELINE_VERSION } from "../version";
import { buildReportedMeasures } from "../financials/reported-measures";
import { buildStatementLines } from "../financials/statement-lines";
import { CROSS_CHECK_RULES, FINANCIAL_SHARED_RULES, financialKind, statementRules } from "../financials/rules";
import { keepResolvedSupport, supportContext, unsupportedErrors } from "../financials/validation";
import { FinancialAnalytics, analyticsDigest } from "../history/analytics";

export const financialAnalysisHandler: StageHandler<Record<string, unknown>> = {
  stageKey: "financial_analysis",
  async execute(ctx: ResearchRunContext): Promise<Record<string, unknown>> {
    const sql = pipelineSql();
    const evidence = await loadAcceptedEvidencePacket(sql, {
      runId: ctx.runId, runType: ctx.runType, assetId: ctx.assetId, assetName: ctx.assetName, assetSlug: ctx.assetSlug, symbol: ctx.symbol,
      profileId: ctx.profileId || "", profileKey: ctx.profileKey || "", requiredModules: [], requiredLenses: [],
      marketDataCutoffAt: ctx.marketDataCutoffAt?.toISOString() || null, pipelineVersion: CURRENT_PIPELINE_VERSION,
    });
    const stored = await sql`SELECT DISTINCT ON (artifact_type) id, artifact_type,
        CASE WHEN artifact_type = 'financial_statement_set' THEN jsonb_build_object('observations', content_json->'observations') ELSE content_json END AS content_json
      FROM research_artifacts WHERE research_run_id = ${ctx.runId} AND status IN ('validated', 'accepted')
        AND artifact_type IN ('financial_statement_set', 'financial_analytics', 'financial_statement_summary')
      ORDER BY artifact_type, artifact_version DESC, created_at DESC`;
    const byType = Object.fromEntries(stored.map((row) => [String(row.artifact_type), row]));
    const observations = byType.financial_statement_set?.content_json?.observations;
    const lines = buildStatementLines(Array.isArray(observations) ? observations : [], ctx.cutoffAt.toISOString().slice(0, 10));
    const pack = FinancialAnalytics.safeParse(byType.financial_analytics?.content_json);
    const analytics = pack.success ? analyticsDigest(pack.data, String(byType.financial_analytics.id)) : null;
    const context = supportContext(analytics, lines, evidence.map((claim: any) => String(claim.id)));
    const kind = financialKind(ctx.archetypeKeys);
    const rules = statementRules(kind);
    const checked = { normalize: (value: Record<string, any>) => keepResolvedSupport(value, context), validate: unsupportedErrors };

    const output = keepResolvedSupport(await runSplitStage({
      sql, ctx, stageKey: "financial_analysis", taskKey: "financial-analyst:statements", taskType: "financial_analysis",
      agentName: "asset-analyst", modelTier: "premium", rules: FINANCIAL_SHARED_RULES,
      packet: {
        asset: { runId: ctx.runId, assetId: ctx.assetId, assetName: ctx.assetName, symbol: ctx.symbol, profileKey: ctx.profileKey },
        evidence_claims: evidence, financial_statement_summary: byType.financial_statement_summary?.content_json ?? null, statement_lines: lines,
      },
      parts: [
        { name: "income", contract: INCOME_STATEMENT_CONTRACT, rules: rules.income, ...checked },
        { name: "balance", contract: BALANCE_SHEET_CONTRACT, rules: rules.balance, ...checked },
        { name: "cash", contract: CASH_FLOW_CONTRACT, rules: rules.cash, ...checked },
        { name: "cross_check", contract: FINANCIAL_CROSS_CHECK_CONTRACT, rules: CROSS_CHECK_RULES, after: ["income", "balance", "cash"], ...checked },
      ],
    }), context);

    const repo = createArtifactRepository(pipelineDb());
    for (const key of FINANCIAL_ANALYSIS_CONTRACT.requiredKeys) await repo.upsertArtifact({
      research_run_id: ctx.runId, asset_id: ctx.assetId, profile_id: ctx.profileId || undefined,
      artifact_type: key, scope_key: `${ctx.assetSlug}-${key.replace(/_/g, "-")}`, status: "validated", content_json: output[key],
      schema_version: "1.0.0", validator_version: "1.0.0", prompt_version: "financial-analysis-v1", created_by: "system-research-os",
    });
    await repo.upsertArtifact({
      research_run_id: ctx.runId, asset_id: ctx.assetId, profile_id: ctx.profileId || undefined,
      artifact_type: "reported_measures", scope_key: `${ctx.assetSlug}-reported-measures`, status: "validated",
      content_json: buildReportedMeasures(evidence as unknown as Parameters<typeof buildReportedMeasures>[0], ctx.cutoffAt.toISOString().slice(0, 10)),
      schema_version: "1.0.0", validator_version: "1.0.0", prompt_version: "current", created_by: "system-research-os",
    });
    return output;
  },
};
