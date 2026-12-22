import type { ResearchRunContext, StageHandler } from "../run-context";
import { callResearchAgent, exactJsonPrompt } from "../run-context";
import { DECISION_REGISTERS_CONTRACT, DECISION_REGISTER_KEYS, DECISION_SYNTHESIS_CONTRACT, DECISION_THESIS_CONTRACT, DECISION_THESIS_KEYS } from "../stage-contracts";
import { createArtifactRepository } from "../artifacts/repository";
import postgres from "postgres";
import { pipelineDb, pipelineSql } from "@/db/pipeline-sql";
import { loadAcceptedEvidencePacket, reconcileSourceGaps } from "../sources/corpus";
import { v2RunContext } from "../sources/role-coverage";
import { CURRENT_PIPELINE_VERSION } from "../version";
import { withheldValuationReason } from "../valuation/contracts";
import {
  DECISION_GAP_OWNER, decisionOutputFormat, dilutionCovered, finalizeDecisionOutput, stripCodeOwnedFields, type DecisionFinalizeInputs,
} from "../decision/finalize";
import { fillMonitoringLevels } from "../decision/monitoring-levels";
import { FinancialAnalytics } from "../history/analytics";
import { loadBenchmarkPriceHistory, loadStoredPriceHistory } from "@/lib/market-data/price-history";
import { buildStockRating, splitAdjustedCloses } from "../rating/build";

type Sql = ReturnType<typeof postgres>;

/**
 * Write the code-built `stock_rating` (Pragma's grade bands and trend conditions, `src/lib/research/rating`)
 * from the accepted valuation, the run's market_price_history and the stored daily bars by the market-data
 * cutoff. The rating is information, not a gate: if building it throws, a withheld rating records why.
 */
async function saveStockRating(sql: Sql, ctx: ResearchRunContext, valuation: Record<string, any> | null, historicalRecord: Record<string, any> | null) {
  const cutoffAt = ctx.marketDataCutoffAt || ctx.cutoffAt;
  let content: Record<string, unknown>;
  try {
    const [priceHistory] = await sql`
      SELECT content_json FROM research_artifacts
      WHERE research_run_id = ${ctx.runId} AND artifact_type = 'market_price_history' AND status IN ('validated', 'accepted')
      ORDER BY artifact_version DESC, created_at DESC LIMIT 1`;
    const [stock, benchmark] = await Promise.all([
      loadStoredPriceHistory(sql, ctx.assetId, ctx.symbol, cutoffAt),
      loadBenchmarkPriceHistory(sql, cutoffAt),
    ]);
    const observations: any[] = Array.isArray(historicalRecord?.observations) ? historicalRecord!.observations : [];
    const years = new Set(observations
      .filter((o) => !o.segment && !o.geography && o.periodicity === "annual" && Number.isFinite(Number(o.fiscal_year)))
      .map((o) => Number(o.fiscal_year)));
    content = buildStockRating({
      valuation, priceHistory: priceHistory?.content_json ?? null,
      stockCloses: splitAdjustedCloses(stock.bars, stock.splits),
      benchmarkCloses: benchmark.bars.length ? splitAdjustedCloses(benchmark.bars, benchmark.splits) : null,
      yearsCaptured: years.size,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`stock rating failed for run ${ctx.runId}: ${message}`);
    content = { ...buildStockRating({ valuation: null, priceHistory: null, stockCloses: [], benchmarkCloses: null, yearsCaptured: 0 }),
      withheld_reason: `Rating failed: ${message}` };
  }
  await createArtifactRepository(pipelineDb()).upsertArtifact({
    research_run_id: ctx.runId,
    asset_id: ctx.assetId,
    profile_id: ctx.profileId || undefined,
    artifact_type: "stock_rating",
    scope_key: `${ctx.assetSlug}-stock-rating`,
    status: "validated",
    content_json: content,
    schema_version: "1.0.0",
    validator_version: "1.0.0",
    prompt_version: "none",
    created_by: "system-research-os",
  });
}

/**
 * Write the thesis, risks and catalysts tables from this attempt's output in one transaction.
 * A retry or re-run replaces the earlier attempt's rows: the thesis is updated in place (thesis_drivers
 * reference it), and risks and catalysts, which nothing references, are deleted and rewritten.
 */
export async function persistDecisionRows(sql: Sql, ctx: Pick<ResearchRunContext, "runId" | "assetId">, output: Record<string, any>) {
  const thesis = output.investment_thesis as any || {};
  const riskAssessment = output.risk_register as any || output.risk_assessment as any || {};
  const risks = Array.isArray(riskAssessment.risks) ? riskAssessment.risks : [];
  const catalystTimeline = output.catalyst_register as any || output.catalyst_timeline as any || {};
  const catalysts = Array.isArray(catalystTimeline.catalysts) ? catalystTimeline.catalysts : [];
  await sql.begin(async (tx) => {
    const statement = thesis.thesis_statement || thesis.one_sentence_thesis || "Thesis statement";
    const whyNow = thesis.why_now || thesis.causal_chain || null;
    const marketMissing = thesis.market_missing || thesis.market_mispricing || null;
    const updated = await tx`
      UPDATE theses SET one_sentence_thesis = ${statement}, why_now = ${whyNow}, market_missing = ${marketMissing}, updated_at = NOW()
      WHERE research_run_id = ${ctx.runId}
    `;
    if (!updated.count) await tx`
      INSERT INTO theses (asset_id, research_run_id, one_sentence_thesis, why_now, market_missing, status, created_by)
      VALUES (${ctx.assetId}, ${ctx.runId}, ${statement}, ${whyNow}, ${marketMissing}, 'draft', 'system-research-os')
    `;
    await tx`DELETE FROM risks WHERE research_run_id = ${ctx.runId}`;
    for (const r of risks) {
      // A name repeated within one answer is stored once.
      await tx`
        INSERT INTO risks (
          asset_id, research_run_id, risk_name, risk_type, description, severity, probability,
          evidence_claim_ids, mitigants_json
        )
        SELECT
          ${ctx.assetId}, ${ctx.runId}, ${r.risk_name || "Risk factor"}, ${r.risk_type || "market"},
          ${r.description || r.causal_mechanism || null}, ${String(r.severity || "medium")},
          ${String(r.probability ?? "medium")},
          ${tx.array(Array.isArray(r.supporting_claim_ids) ? r.supporting_claim_ids : [])}::uuid[],
          ${tx.json(Array.isArray(r.mitigants) ? r.mitigants : [])}
        WHERE NOT EXISTS (
          SELECT 1 FROM risks
          WHERE research_run_id = ${ctx.runId} AND risk_name = ${r.risk_name || "Risk factor"}
        )
      `;
    }
    await tx`DELETE FROM catalysts WHERE research_run_id = ${ctx.runId}`;
    for (const cat of catalysts) {
      await tx`
        INSERT INTO catalysts (
          asset_id, research_run_id, catalyst_name, catalyst_type, description, upside_downside, status
        )
        SELECT
          ${ctx.assetId}, ${ctx.runId}, ${cat.catalyst_name || "Catalyst event"}, ${cat.catalyst_type || "earnings"},
          ${cat.description || cat.event_mechanism || null},
          ${cat.upside_downside || cat.direction || "neutral"}, 'open'
        WHERE NOT EXISTS (
          SELECT 1 FROM catalysts
          WHERE research_run_id = ${ctx.runId}
            AND catalyst_name = ${cat.catalyst_name || "Catalyst event"}
        )
      `;
    }
  });
}

/** True when a merged-decision check fails on a key the thesis call owns, so retrying the registers alone cannot fix it. */
export function decisionErrorsBlameThesis(errors: { path: string }[]): boolean {
  return errors.some((error) => (DECISION_THESIS_KEYS as readonly string[]).includes(String(error.path).split(".")[0]));
}

/**
 * The two decision calls. When the registers call fails and its last merged check blamed the thesis (a cached thesis
 * the registers cannot repair), the thesis task is invalidated once and both calls run again; any other failure, or
 * a second failure, propagates to the stage's normal retry.
 */
export async function runDecisionCalls(steps: {
  thesis: () => Promise<Record<string, unknown>>;
  registers: (thesis: Record<string, unknown>) => Promise<Record<string, unknown>>;
  thesisBlamed: () => boolean;
  invalidateThesis: () => Promise<void>;
}): Promise<Record<string, unknown>> {
  let thesis = await steps.thesis();
  try {
    return { ...thesis, ...await steps.registers(thesis) };
  } catch (error) {
    if (!steps.thesisBlamed()) throw error;
    await steps.invalidateThesis();
    thesis = await steps.thesis();
    return { ...thesis, ...await steps.registers(thesis) };
  }
}

export const decisionSynthesisHandler: StageHandler<Record<string, unknown>> = {
  stageKey: "decision_synthesis",
  async execute(ctx: ResearchRunContext): Promise<Record<string, unknown>> {
    const sql = pipelineSql();
    const evidenceClaims = await loadAcceptedEvidencePacket(sql, {
      runId: ctx.runId, runType: ctx.runType, assetId: ctx.assetId,
      assetName: ctx.assetName, assetSlug: ctx.assetSlug, symbol: ctx.symbol,
      profileId: ctx.profileId || "", profileKey: ctx.profileKey || "",
      requiredModules: [], requiredLenses: [],
      marketDataCutoffAt: ctx.marketDataCutoffAt?.toISOString() || null,
      pipelineVersion: CURRENT_PIPELINE_VERSION,
    });
    const [backtestReview] = await sql`
      SELECT content_json
      FROM research_artifacts
      WHERE research_run_id = ${ctx.runId}
        AND artifact_type = 'backtest_review'
        AND status IN ('validated', 'accepted')
      ORDER BY created_at DESC
      LIMIT 1
    `;
    const valuationRows = await sql`
      SELECT artifact_type, content_json
      FROM research_artifacts
      WHERE research_run_id = ${ctx.runId}
        AND artifact_type IN ('valuation_scenario_set', 'reverse_valuation', 'annual_price_target_path')
        AND status IN ('validated', 'accepted')
      ORDER BY artifact_type
    `;
    const [operatingScenarios] = await sql`
      SELECT content_json
      FROM research_artifacts
      WHERE research_run_id = ${ctx.runId}
        AND artifact_type = 'operating_scenario_set'
        AND status IN ('validated', 'accepted')
      ORDER BY created_at DESC
      LIMIT 1
    `;
    const [historicalRecord] = await sql`
      SELECT content_json
      FROM research_artifacts
      WHERE research_run_id = ${ctx.runId}
        AND artifact_type = 'historical_record'
        AND status IN ('validated', 'accepted')
      LIMIT 1
    `;
    const computedRows = await sql`
      SELECT artifact_type, content_json FROM research_artifacts
      WHERE research_run_id = ${ctx.runId} AND artifact_type IN ('financial_analytics', 'financial_statement_summary')
        AND status IN ('validated', 'accepted')
      ORDER BY artifact_version DESC, created_at DESC
    `;
    const analyticsParse = FinancialAnalytics.safeParse(computedRows.find((row) => row.artifact_type === "financial_analytics")?.content_json);
    const statementSummary = computedRows.find((row) => row.artifact_type === "financial_statement_summary")?.content_json ?? null;
    // Consolidated rows only: a share-class or segment row is not the company total.
    const latestMetrics = Object.values((Array.isArray(historicalRecord?.content_json?.observations)
      ? historicalRecord.content_json.observations.filter((o: any) => !o.segment && !o.geography) : [] as any[])
      .reduce((latest: Record<string, any>, observation: any) => {
        const prior = latest[observation.metric_key];
        const period = Number(observation.fiscal_year) * 10 + Number(observation.fiscal_quarter);
        if (!prior || period > Number(prior.fiscal_year) * 10 + Number(prior.fiscal_quarter)) {
          latest[observation.metric_key] = observation;
        }
        return latest;
      }, {}));
    const acceptedValuation = Object.fromEntries(
      valuationRows.map((row) => [String(row.artifact_type), row.content_json])
    ) as Record<string, any>;
    const valuationWithheld = withheldValuationReason(acceptedValuation.valuation_scenario_set);
    const terminalYear = Number(acceptedValuation.valuation_scenario_set?.terminal_year);
    const marketPrice = Number(acceptedValuation.valuation_scenario_set?.current_market_price);
    const terminalProjection = acceptedValuation.annual_price_target_path?.annual_projections?.find(
      (row: any) => Number(row.fiscal_year) === terminalYear
    );
    const terminalRows = acceptedValuation.annual_price_target_path?.price_target_path?.filter(
      (row: any) => Number(row.fiscal_year) === terminalYear
    ) || [];
    const terminalReturns: Record<string, number> = {};
    if (marketPrice > 0) {
      for (const scenarioType of ["bear", "base", "bull"]) {
        const row = terminalRows.find((item: any) => item.scenario_type === scenarioType);
        if (row && Number.isFinite(Number(row.price_target)) && Number.isFinite(Number(row.dividend_per_share))) {
          terminalReturns[scenarioType] = Number(((Number(row.price_target) + Number(row.dividend_per_share) - marketPrice) / marketPrice).toFixed(6));
        }
      }
    }
    const terminalReturnInputs = Object.keys(terminalReturns).length === 3 ? {
      terminal_year: terminalYear,
      market_price: marketPrice,
      diluted_shares_millions: Number(terminalProjection?.balance_sheet_values?.shares_outstanding_millions),
      reported_diluted_shares: Number(acceptedValuation.valuation_scenario_set?.dilution_assumption?.reported_diluted_weighted_average_shares),
      scenario_returns: terminalReturns,
    } : null;
    const packet = {
      asset: {
        runId: ctx.runId,
        assetId: ctx.assetId,
        assetName: ctx.assetName,
        symbol: ctx.symbol,
        profileKey: ctx.profileKey,
      },
      required_modules: ["thesis_synthesis"],
      applicable_archetypes: ctx.archetypeKeys,
      applicable_overlays: ctx.overlayKeys,
      backtest_review: backtestReview?.content_json || null,
      accepted_valuation: acceptedValuation,
      terminal_return_inputs: terminalReturnInputs,
      operating_scenario_probabilities: operatingScenarios?.content_json
        ? {
            probability_bear: operatingScenarios.content_json.probability_bear,
            probability_base: operatingScenarios.content_json.probability_base,
            probability_bull: operatingScenarios.content_json.probability_bull,
          }
        : null,
      financial_statement_summary: statementSummary,
      latest_reported_metrics: (latestMetrics as any[]).map((o) => ({ metric_key: o.metric_key, period: o.fiscal_quarter ? `${o.fiscal_year}Q${o.fiscal_quarter}` : `FY${o.fiscal_year}`,
        value: o.value_numeric, unit: o.unit, label: o.metadata_json?.statement_label ?? null })),
      output_contract: "decision_synthesis",
      output_schema: DECISION_SYNTHESIS_CONTRACT.schema,
      evidence_claims: evidenceClaims,
    };
    const taskKey = "asset-analyst:decision";
    const weights = operatingScenarios?.content_json || {};
    const finalizeInputs: DecisionFinalizeInputs = {
      acceptedClaimIds: evidenceClaims.map((claim: any) => String(claim.id)),
      valuation: {
        status: valuationWithheld ? "withheld" : "complete",
        terminalYear: Number.isFinite(terminalYear) ? terminalYear : undefined,
        withheldReason: valuationWithheld || undefined,
      },
      marketPrice: marketPrice > 0 ? marketPrice : null,
      terminalReturns: terminalReturnInputs
        ? { bear: terminalReturns.bear, base: terminalReturns.base, bull: terminalReturns.bull } : null,
      probabilities: ["bear", "base", "bull"].every((t) => Number.isFinite(weights[`probability_${t}`]))
        ? { probability_bear: weights.probability_bear, probability_base: weights.probability_base, probability_bull: weights.probability_bull }
        : null,
      // The projection counts listed shares (ADS for a depositary listing); the reported count is ordinary shares.
      dilutionCovered: Boolean(terminalReturnInputs) && dilutionCovered({
        listedSharesMillions: terminalReturnInputs!.diluted_shares_millions,
        depositaryRatio: Number(acceptedValuation.valuation_scenario_set?.currency_conversion?.depositary_ratio) || null,
        reportedDilutedShares: terminalReturnInputs!.reported_diluted_shares,
      }),
      priceCurrency: acceptedValuation.annual_price_target_path?.market_price_currency ?? null,
      noReratingReturn: Number.isFinite(acceptedValuation.valuation_scenario_set?.cross_checks?.no_rerating?.base?.return)
        ? Number(acceptedValuation.valuation_scenario_set.cross_checks.no_rerating.base.return) : null,
    };

    const decisionRules = [
        "Synthesize the final investment decision, including a clear thesis statement, risk factors, and upcoming catalysts.",
        "Use the backtest only as timing/risk evidence. Preserve its proxy-data limitations and do not claim that it proves the fundamental thesis.",
        "If the backtest framework gate did not pass, state exactly: Conclusion withheld - research incomplete.",
        "Follow output_schema exactly. Cover each material, evidence-supported risk, catalyst, thesis breaker, and monitoring indicator; do not limit these registers to a single item.",
        "Copy risk supporting_claim_ids exactly from evidence_claims; never invent UUIDs.",
        "Derive material risks from this asset's business, applicable archetypes, overlays and accepted evidence. Include regulatory capital only when relevant to the business. Explain capital allocation, ownership and dilution where material; do not import another company's metrics. Map confidence to specific evidence gaps.",
        ...(valuationWithheld ? [
          "accepted_valuation is withheld: no price target exists. Do not state price targets or returns; use investment_thesis.expected_return_linkage to say what the conclusion depends on, and name the missing valuation inputs in confidence_assessment.",
        ] : []),
        "Code sets investment_thesis.valuation_accepted_first and the expected_return_matrix status, bear, base, bull and probability-weighted returns and dilution_omitted from accepted_valuation, terminal_return_inputs and operating_scenario_probabilities; values you give for them are replaced. Code also sets no_rerating_return from accepted_valuation.valuation_scenario_set.cross_checks.no_rerating (base case). Judge weak_stock_outcome and permanent_loss_limit over the terminal_year horizon; for permanent_loss_limit weigh the code-built stress_cases (impairment and tail below bear) rather than copying the bear return.",
        "Risk probability and confidence must be between 0 and 1; risk severity must be between 1 and 5.",
        "The decision must remain pending because human review is the approval gate.",
        "For a KPI that financial_analytics covers, use its metric key (for example operating_margin, fcf_ttm, dso, net_cash, shares, segment.<Segment>.operating_income): code then sets current_level and its 20-quarter median and percentile. Otherwise use latest_reported_metrics. When a current level is unavailable or stale, set it to null and explain the gap in source_role; never use zero as a missing-data placeholder.",
        "Each KPI must have a stable metric_key matching the captured quarterly history, a precise definition, reporting_basis and unit. Express current levels and bear/bull thresholds in that same unit. When the required series is absent, retain the KPI with current_level null and explain the missing disclosure; do not map it to a different definition.",
    ];
    const pick = (value: unknown, keys: readonly string[]) => Object.fromEntries(keys
      .filter((key) => value && typeof value === "object" && key in (value as Record<string, unknown>))
      .map((key) => [key, (value as Record<string, unknown>)[key]]));
    const promptFactory = (keys: readonly string[], rules: string[]) => (p: Record<string, unknown>) => exactJsonPrompt({
      agentName: "asset-analyst", requiredKeys: [...keys], packet: p, extraRules: [...decisionRules, ...rules] });

    // 1. Premium: the thesis, the confidence assessment and the decision record.
    const thesisFormat = {
      requiredKeys: [...DECISION_THESIS_KEYS], schema: DECISION_THESIS_CONTRACT.schema,
      validate(value: unknown) {
        const { output, errors } = finalizeDecisionOutput(stripCodeOwnedFields(pick(value, DECISION_THESIS_KEYS)), finalizeInputs);
        return [...(DECISION_THESIS_CONTRACT.validate?.(pick(output, DECISION_THESIS_KEYS)) || []), ...errors];
      },
    };
    const runThesis = async () => pick(await callResearchAgent<Record<string, any>>({
      sql, ctx, stageKey: "decision_synthesis", taskKey: `${taskKey}:thesis`,
      taskType: "decision_synthesis", agentName: "asset-analyst", modelTier: "premium",
      packet: { ...packet, output_contract: "decision_synthesis_thesis", output_schema: thesisFormat.schema },
      promptFactory: promptFactory(DECISION_THESIS_KEYS, [
        "This call writes only investment_thesis, confidence_assessment and decision_record: the judgment. A second call then writes the risk, catalyst, return, thesis-breaker and monitoring registers from your thesis, so state the must-be-true conditions and disproving evidence they will be built on.",
      ]),
      outputFormat: thesisFormat,
    }), DECISION_THESIS_KEYS);

    // 2. Cheap: the registers, built from the accepted thesis. The merged answer is judged as one decision.
    let lastRegisterErrors: { path: string; message: string }[] = [];
    const registersFormat = (thesis: Record<string, unknown>) => ({
      requiredKeys: [...DECISION_REGISTER_KEYS], schema: DECISION_REGISTERS_CONTRACT.schema,
      validate(value: unknown) {
        lastRegisterErrors = decisionOutputFormat(finalizeInputs).validate!({ ...thesis, ...pick(value, DECISION_REGISTER_KEYS) });
        return lastRegisterErrors;
      },
    });
    const runRegisters = async (thesis: Record<string, unknown>) => pick(await callResearchAgent<Record<string, any>>({
      sql, ctx, stageKey: "decision_synthesis", taskKey: `${taskKey}:registers`,
      taskType: "decision_registers", agentName: "asset-analyst", modelTier: "cheap",
      packet: { ...packet, output_contract: "decision_synthesis_registers", output_schema: DECISION_REGISTERS_CONTRACT.schema, decided_thesis: thesis },
      promptFactory: promptFactory(DECISION_REGISTER_KEYS, [
        "decided_thesis holds the accepted investment_thesis, confidence_assessment and decision_record. Do not restate or change them. Write only risk_register, catalyst_register, expected_return_matrix, thesis_breakers and monitoring_dashboard, consistent with that thesis: each thesis breaker tests one of its must-be-true conditions or disproving evidence.",
      ]),
      outputFormat: registersFormat(thesis),
    }), DECISION_REGISTER_KEYS);
    const raw = await runDecisionCalls({
      thesis: runThesis, registers: runRegisters,
      thesisBlamed: () => decisionErrorsBlameThesis(lastRegisterErrors),
      // The cached thesis is what fails the merged check: invalidate it so the next thesis call generates afresh.
      invalidateThesis: async () => {
        await sql`UPDATE research_tasks SET status = 'failed', validation_status = 'invalid', updated_at = NOW(),
            failure_reason = 'The merged decision failed on the thesis; regenerating it'
          WHERE research_run_id = ${ctx.runId} AND task_key LIKE ${`${taskKey}:thesis:%`} AND status = 'completed'`;
      },
    });
    // The model-facing format already judged a finalized copy; finalizing again yields the same output.
    const { output, adjustments, gaps, errors } = finalizeDecisionOutput(stripCodeOwnedFields(raw), finalizeInputs);
    if (adjustments.dropped_citation_ids.length) {
      console.warn(`decision synthesis dropped citations outside the accepted packet: ${adjustments.dropped_citation_ids.join(", ")}`);
    }
    // Captured current levels replace the model's, matched by metric_key against the analytics pack and the reported history.
    const monitoringItems = output.monitoring_dashboard?.items;
    if (Array.isArray(monitoringItems)) {
      fillMonitoringLevels(monitoringItems, { analytics: analyticsParse.success ? analyticsParse.data : null, latestReported: latestMetrics as any[] });
    }
    // Check everything before the first write, so an invalid answer never leaves partial rows.
    const problems = [...errors, ...(DECISION_SYNTHESIS_CONTRACT.validate?.(output) || [])];
    if (problems.length) {
      throw new Error(`Decision synthesis output is invalid: ${problems.map((p) => `${p.path}: ${p.message}`).join("; ")}`);
    }

    await persistDecisionRows(sql, ctx, output);

    // Persist generated sub-artifacts
    const db = pipelineDb();
    const repo = createArtifactRepository(db);
    const subKeys = DECISION_SYNTHESIS_CONTRACT.requiredKeys;
    for (const k of subKeys) {
      if (output[k]) {
        await repo.upsertArtifact({
          research_run_id: ctx.runId,
          asset_id: ctx.assetId,
          profile_id: ctx.profileId || undefined,
          artifact_type: k,
          scope_key: `${ctx.assetSlug}-${k.replace(/_/g, "-")}`,
          status: "validated",
          content_json: output[k],
          schema_version: "3.0.0",
          validator_version: "1.0.0",
          prompt_version: "current",
          created_by: "system-research-os",
        });
      }
    }
    await saveStockRating(sql, ctx, acceptedValuation.valuation_scenario_set ?? null, historicalRecord?.content_json ?? null);

    // Source-gap and uncited risks are evidence gaps, not operating risks. Gaps an earlier attempt
    // opened and this one no longer produces are resolved, so a re-run converges.
    await reconcileSourceGaps(sql, v2RunContext(ctx), { source_gaps: gaps }, DECISION_GAP_OWNER);

    return output;
  },
};
