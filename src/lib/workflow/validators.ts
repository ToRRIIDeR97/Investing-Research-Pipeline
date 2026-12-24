import { pipelineSql } from "@/db/pipeline-sql";
import { getStageOutputContract, validateArtifactContent } from "@/lib/research/stage-contracts";
import { getStageConfig } from "./stages";
import { evaluateResearchQuality, VALUATION_WITHHELD_KEY, type ResearchQualityGateResult } from "./quality-gates";

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  checkedAt: string;
  founderPassTaskKey?: string;
}

export async function validateStageCompletion(
  runId: string,
  stageKey: string
): Promise<ValidationResult> {
  if (stageKey !== "ai_reviewer" && getStageOutputContract(stageKey)) {
    return validateStageArtifacts(runId, stageKey);
  }
  const sql = pipelineSql();
  const errors: string[] = [];
  const warnings: string[] = [];
  const config = getStageConfig(stageKey);
  if (!config) {
    return {
      valid: false,
      errors: [`Unknown stage key: ${stageKey}`],
      warnings: [],
      checkedAt: new Date().toISOString(),
    };
  }

  const runs = await sql`
    SELECT id, asset_id, run_type, profile_id
    FROM research_runs
    WHERE id = ${runId}
  `;
  if (runs.length === 0) {
    return {
      valid: false,
      errors: [`Research run not found: ${runId}`],
      warnings: [],
      checkedAt: new Date().toISOString(),
    };
  }
  const run = runs[0];

  for (const output of config.requiredOutputs) {
    switch (output) {
      case "profile_assignment": {
        const rows = await sql`
          SELECT id FROM asset_profile_assignments
          WHERE asset_id = ${run.asset_id}
            AND (research_run_id = ${runId} OR research_run_id IS NULL)
            AND status = 'active'
          LIMIT 1
        `;
        if (rows.length === 0) {
          errors.push("No active profile assignment found for asset");
        }
        break;
      }

      case "research_plan_json": {
        const rows = await sql`
          SELECT stage_key, completion_criteria_json
          FROM research_stages
          WHERE research_run_id = ${runId} AND stage_key = 'research_plan'
        `;
        if (rows.length === 0 || !rows[0].completion_criteria_json) {
          errors.push("Research plan JSON not found in stage completion criteria");
        }
        break;
      }

      case "source_inventory": {
        const rows = await sql`
          SELECT COUNT(DISTINCT sd.id) as cnt
          FROM source_documents sd
          LEFT JOIN research_run_sources rrs ON rrs.source_document_id = sd.id
          WHERE sd.research_run_id = ${runId} OR rrs.research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No source documents ingested for this run");
        }
        break;
      }

      case "source_gaps": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM source_gaps
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          warnings.push(
            "No source gaps recorded — this may indicate gaps were not assessed"
          );
        }
        break;
      }

      case "parsed_documents": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM document_parses dp
          JOIN source_documents sd ON dp.source_document_id = sd.id
          LEFT JOIN research_run_sources rrs ON rrs.source_document_id = sd.id
          WHERE (sd.research_run_id = ${runId} OR rrs.research_run_id = ${runId})
            AND dp.status = 'completed'
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No completed document parses for this run");
        }
        break;
      }

      case "evidence_claims": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM evidence_claims
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No evidence claims extracted for this run");
        }
        break;
      }

      case "metric_observations": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM metric_observations
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No metric observations recorded for this run");
        }
        const invalidMarketMetrics = await sql`
          SELECT md.metric_key, mo.value_numeric
          FROM metric_observations mo
          JOIN metric_definitions md ON md.id = mo.metric_definition_id
          WHERE mo.research_run_id = ${runId}
            AND mo.review_status = 'accepted'
            AND md.metric_key IN ('market_price', 'market_cap')
            AND (mo.value_numeric IS NULL OR mo.value_numeric::numeric <= 0)
        `;
        for (const metric of invalidMarketMetrics) {
          errors.push(`Accepted ${metric.metric_key} must be positive; received ${metric.value_numeric ?? "null"}`);
        }
        break;
      }

      case "analysis_sections": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM research_tasks
          WHERE research_run_id = ${runId}
            AND task_type = 'analysis'
            AND status = 'completed'
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No completed analysis tasks for this run");
        }
        break;
      }

      case "valuation_signals": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM valuation_signals
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No valuation signals generated for this run");
        }
        break;
      }

      case "scenarios": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM scenarios
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No scenarios generated for this run");
        }
        break;
      }

      case "thesis": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM theses
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No thesis created for this run");
        }
        break;
      }

      case "risks": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM risks
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No risks documented for this run");
        }
        break;
      }

      case "catalysts": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM catalysts
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No catalysts documented for this run");
        }
        break;
      }

      case "review_findings": {
        const rows = await sql`
          SELECT output_json FROM research_tasks
          WHERE research_run_id = ${runId}
            AND task_type = 'ai_review'
            AND status = 'completed'
        `;
        if (rows.length === 0) {
          errors.push("AI reviewer has not produced review findings");
        }
        break;
      }

      case "backtest_results": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM backtest_runs
          WHERE research_run_id = ${runId}
            AND status = 'completed'
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No completed backtest results found for this run");
        }
        break;
      }

      case "export_artifact": {
        const rows = await sql`
          SELECT COUNT(*) as cnt FROM exports
          WHERE research_run_id = ${runId}
        `;
        if (Number(rows[0].cnt) === 0) {
          errors.push("No export artifact generated for this run");
        }
        break;
      }

      default:
        warnings.push(`No validation rule registered for output: ${output}`);
    }
  }

  const result: ValidationResult = {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedAt: new Date().toISOString(),
  };

  return result;
}

export async function validateSourceLinks(
  runId: string
): Promise<ValidationResult> {
  const sql = pipelineSql();
  const errors: string[] = [];
  const warnings: string[] = [];

  const unlinked = await sql`
    SELECT ec.id, ec.claim_text, ec.claim_category, ec.no_source_reason
    FROM evidence_claims ec
    LEFT JOIN evidence_links el ON el.evidence_claim_id = ec.id
    WHERE ec.research_run_id = ${runId}
      AND ec.claim_category != 'assumption'
      AND ec.no_source_reason IS NULL
      AND el.id IS NULL
  `;

  for (const claim of unlinked) {
    errors.push(
      `Claim ${claim.id} ("${String(claim.claim_text).slice(0, 60)}...") has no source link, no_source_reason is null, and category is not assumption`
    );
  }

  const assumptionsNoSource = await sql`
    SELECT ec.id, ec.claim_text
    FROM evidence_claims ec
    LEFT JOIN evidence_links el ON el.evidence_claim_id = ec.id
    WHERE ec.research_run_id = ${runId}
      AND ec.claim_category = 'assumption'
      AND ec.no_source_reason IS NULL
      AND el.id IS NULL
  `;

  for (const claim of assumptionsNoSource) {
    warnings.push(
      `Assumption ${claim.id} ("${String(claim.claim_text).slice(0, 60)}...") has no source link or no_source_reason`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

export async function validateSourceDepth(
  runId: string,
  loaded?: ResearchQualityGateResult
): Promise<ValidationResult> {
  const quality = loaded ?? await evaluateResearchQuality(runId);
  const sourceItems = quality.missingCoverage.filter(
    (item) =>
      item.area.includes("source") ||
      item.area.includes("formal") ||
      item.area.includes("industry")
  );
  const sourceErrors =
    quality.counts.sources === 0
      ? ["No source documents are attached to this run."]
      : [];
  const sourceWarnings = [
    ...quality.warnings.filter((warning) => /source/i.test(warning)),
    ...sourceItems
      .filter((item) => !item.requiredForCompletion)
      .map((item) => item.description),
  ];
  const blockingSourceItems = sourceItems.filter((item) => item.requiredForCompletion);

  return {
    valid: sourceErrors.length === 0 && blockingSourceItems.length === 0,
    errors: [
      ...sourceErrors,
      ...blockingSourceItems.map((item) => item.description),
    ],
    warnings: sourceWarnings,
    checkedAt: new Date().toISOString(),
  };
}

export async function validateAnalysisCoverage(
  runId: string,
  loaded?: ResearchQualityGateResult
): Promise<ValidationResult> {
  const quality = loaded ?? await evaluateResearchQuality(runId);
  const analysisItems = quality.missingCoverage.filter(
    (item) => item.area === "analysis coverage"
  );

  return {
    valid: analysisItems.filter((item) => item.requiredForCompletion).length === 0,
    errors: analysisItems
      .filter((item) => item.requiredForCompletion)
      .map((item) => item.description),
    warnings: analysisItems
      .filter((item) => !item.requiredForCompletion)
      .map((item) => item.description),
    checkedAt: new Date().toISOString(),
  };
}

export async function validateValuationDepth(
  runId: string,
  loaded?: ResearchQualityGateResult
): Promise<ValidationResult> {
  const quality = loaded ?? await evaluateResearchQuality(runId);
  const valuationItems = quality.missingCoverage.filter(
    (item) => item.area === "valuation depth" || item.area === "valuation anchors" || item.area === "valuation artifact"
  ).map((item) => item.key === VALUATION_WITHHELD_KEY ? { ...item, requiredForCompletion: false } : item);

  return {
    valid: valuationItems.filter((item) => item.requiredForCompletion).length === 0,
    errors: valuationItems
      .filter((item) => item.requiredForCompletion)
      .map((item) => item.description),
    warnings: [
      ...quality.warnings.filter((warning) => /valuation|scenario/i.test(warning)),
      ...valuationItems
        .filter((item) => !item.requiredForCompletion)
        .map((item) => item.description),
    ],
    checkedAt: new Date().toISOString(),
  };
}

export async function validateReviewOutcome(
  runId: string,
  loaded?: ResearchQualityGateResult
): Promise<ValidationResult> {
  const quality = loaded ?? await evaluateResearchQuality(runId);
  const reviewItems = reviewCoverageItems(quality.missingCoverage, "AI review");

  return {
    valid: reviewItems.filter((item) => item.requiredForCompletion).length === 0,
    errors: reviewItems
      .filter((item) => item.requiredForCompletion)
      .map((item) => item.description),
    warnings: [...new Set([
      ...quality.warnings.filter((warning) => /review/i.test(warning)),
      ...reviewItems
        .filter((item) => !item.requiredForCompletion)
        .map((item) => item.description),
    ])],
    checkedAt: new Date().toISOString(),
  };
}

export async function validateHumanReviewOutcome(runId: string, loaded?: ResearchQualityGateResult): Promise<ValidationResult> {
  const quality = loaded ?? await evaluateResearchQuality(runId);
  const reviewItems = reviewCoverageItems(quality.missingCoverage, "human review");
  return {
    valid: reviewItems.filter((item) => item.requiredForCompletion).length === 0,
    errors: reviewItems.filter((item) => item.requiredForCompletion).map((item) => item.description),
    warnings: reviewItems.filter((item) => !item.requiredForCompletion).map((item) => item.description),
    checkedAt: new Date().toISOString(),
  };
}

export function reviewCoverageItems<T extends { area: string }>(items: T[], area: "AI review" | "human review") {
  return items.filter((item) => item.area === area);
}

export async function validateAssetProfile(
  runId: string
): Promise<ValidationResult> {
  const sql = pipelineSql();
  const errors: string[] = [];
  const warnings: string[] = [];

  const runs = await sql`
    SELECT rr.asset_id, rr.profile_id, rr.pipeline_version
    FROM research_runs rr
    WHERE rr.id = ${runId}
  `;
  if (runs.length === 0 || !runs[0].profile_id) {
    return {
      valid: false,
      errors: ["Run not found or no profile assigned"],
      warnings: [],
      checkedAt: new Date().toISOString(),
    };
  }
  const { profile_id, pipeline_version } = runs[0];

  const profiles = await sql`
    SELECT
      required_modules_json,
      forbidden_methods_json,
      required_valuation_lenses_json
    FROM research_profiles
    WHERE id = ${profile_id}
  `;
  if (profiles.length === 0) {
    return {
      valid: false,
      errors: [`Profile not found: ${profile_id}`],
      warnings: [],
      checkedAt: new Date().toISOString(),
    };
  }

  const profile = profiles[0];
  const requiredModules: string[] =
    (profile.required_modules_json as string[]) || [];
  const forbiddenMethods: string[] =
    (profile.forbidden_methods_json as string[]) || [];
  const requiredLenses: string[] =
    (profile.required_valuation_lenses_json as string[]) || [];

  if (forbiddenMethods.length > 0) {
    const methodRows = await sql`
      SELECT DISTINCT vm.method_key, vs.signal
      FROM valuation_signals vs
      JOIN valuation_methods vm ON vs.valuation_method_id = vm.id
      WHERE vs.research_run_id = ${runId}
        AND vs.signal != 'not_applicable'
    `;
    const usedMethods = new Set(methodRows.map((r) => r.method_key));
    for (const forbidden of forbiddenMethods) {
      if (usedMethods.has(forbidden)) {
        errors.push(
          `Forbidden valuation method "${forbidden}" was actually used (not marked not_applicable) in this run`
        );
      }
    }
  }

  if (requiredModules.length > 0) {
    const taskRows = await sql`
      SELECT DISTINCT task_key
      FROM research_tasks
      WHERE research_run_id = ${runId}
    `;
    const attemptedModules = new Set(taskRows.map((r) => r.task_key));
    const v3ModuleTaskTypes: Record<string, string[]> = {
      business_segments: ["business_process_analysis"],
      revenue_drivers: ["business_process_analysis", "operating_model"],
      unit_economics: ["business_process_analysis"],
      margins: ["historical_record", "operating_model"],
      roic: ["historical_record", "operating_model"],
      fcf: ["historical_record", "operating_model"],
      capex: ["historical_record", "operating_model"],
      working_capital: ["historical_record", "operating_model"],
      net_debt: ["historical_record", "asset_valuation"],
      share_count: ["historical_record", "asset_valuation"],
      driver_based_dcf: ["asset_valuation"],
      exit_multiple_dcf: ["asset_valuation"],
      reverse_dcf: ["asset_valuation"],
    };
    const taskTypeRows = Number(pipeline_version || 1) >= 3
      ? await sql`
          SELECT DISTINCT task_type
          FROM research_tasks
          WHERE research_run_id = ${runId} AND status = 'completed'
        `
      : [];
    const attemptedTaskTypes = new Set(taskTypeRows.map((row) => String(row.task_type)));
    for (const mod of requiredModules) {
      const v3Covered = (v3ModuleTaskTypes[mod] || []).some((taskType) => attemptedTaskTypes.has(taskType));
      if (!attemptedModules.has(mod) && !v3Covered) {
        errors.push(`Required module "${mod}" has no task created for this run`);
      }
    }
  }

  if (requiredLenses.length > 0) {
    const lensRows = await sql`
      SELECT lens_family, signal, current_value_text
      FROM valuation_signals
      WHERE research_run_id = ${runId}
    `;
    const coveredLenses = new Set(lensRows.map((r) => r.lens_family));
    for (const lens of requiredLenses) {
      if (!coveredLenses.has(lens)) {
        errors.push(
          `Required valuation lens "${lens}" has no valuation signals for this run`
        );
      } else if (lensRows.filter((r) => r.lens_family === lens).every((r) => r.signal === "not_applicable")) {
        const reason = lensRows.find((r) => r.lens_family === lens)?.current_value_text;
        warnings.push(`Required valuation lens "${lens}" was not computed${reason ? `: ${reason}` : ""}`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

export async function validateCompletionCriteria(
  runId: string
): Promise<ValidationResult> {
  const sql = pipelineSql();
  const errors: string[] = [];
  const warnings: string[] = [];

  const runs = await sql`
    SELECT run_type FROM research_runs WHERE id = ${runId}
  `;
  if (runs.length === 0) {
    return {
      valid: false,
      errors: [`Run not found: ${runId}`],
      warnings: [],
      checkedAt: new Date().toISOString(),
    };
  }

  const incompleteStages = await sql`
    SELECT stage_key, status
    FROM research_stages
    WHERE research_run_id = ${runId}
      AND status NOT IN ('completed', 'skipped')
    ORDER BY stage_order
  `;

  for (const stage of incompleteStages) {
    errors.push(
      `Stage "${stage.stage_key}" is not complete (status: ${stage.status})`
    );
  }

  const claimCount = await sql`
    SELECT COUNT(*) as cnt FROM evidence_claims
    WHERE research_run_id = ${runId}
  `;
  if (Number(claimCount[0].cnt) === 0) {
    errors.push("No evidence claims exist for this run");
  }

  const metricCount = await sql`
    SELECT COUNT(*) as cnt FROM metric_observations
    WHERE research_run_id = ${runId}
  `;
  if (Number(metricCount[0].cnt) === 0) {
    warnings.push("No metric observations exist for this run");
  }

  const thesisCount = await sql`
    SELECT COUNT(*) as cnt FROM theses
    WHERE research_run_id = ${runId}
  `;
  if (Number(thesisCount[0].cnt) === 0) {
    errors.push("No thesis exists for this run");
  }

  const gapCount = await sql`
    SELECT COUNT(*) as cnt FROM source_gaps
    WHERE research_run_id = ${runId}
  `;
  if (Number(gapCount[0].cnt) === 0) {
    warnings.push(
      "No source gaps recorded — source gap assessment may not have been performed"
    );
  }

  const exportCount = await sql`
    SELECT COUNT(*) as cnt FROM exports
    WHERE research_run_id = ${runId}
  `;
  if (Number(exportCount[0].cnt) === 0) {
    errors.push("No export artifact exists for this run");
  }

  const terminalStages = await sql`
    SELECT stage_key FROM research_stages WHERE research_run_id = ${runId}
      AND stage_key IN ('export', 'refresh_schedule') AND status = 'completed'
  `;
  if (terminalStages.length !== 2) errors.push("Export and refresh scheduling must complete before the run");
  const refresh = await sql`
    SELECT id FROM research_artifacts WHERE research_run_id = ${runId}
      AND artifact_type = 'refresh_schedule' AND status IN ('validated', 'accepted') LIMIT 1
  `;
  if (!refresh.length) errors.push("No validated refresh schedule exists for this run");

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

export async function validatePointInTime(
  runId: string
): Promise<ValidationResult> {
  const sql = pipelineSql();
  const errors: string[] = [];
  const warnings: string[] = [];

  const runs = await sql`
    SELECT market_data_cutoff_at, source_cutoff_at
    FROM research_runs WHERE id = ${runId}
  `;
  if (runs.length === 0) {
    return {
      valid: false,
      errors: [`Run not found: ${runId}`],
      warnings: [],
      checkedAt: new Date().toISOString(),
    };
  }

  const run = runs[0];

  if (!run.market_data_cutoff_at) {
    warnings.push(
      "market_data_cutoff_at is not set — point-in-time compliance cannot be fully verified"
    );
  }

  if (run.market_data_cutoff_at) {
    const futureData = await sql`
      SELECT id, metric_definition_id, available_at, as_of_date
      FROM metric_observations
      WHERE research_run_id = ${runId}
        AND review_status != 'rejected'
        AND available_at IS NOT NULL
        AND available_at > ${run.market_data_cutoff_at}
    `;

    for (const obs of futureData) {
      errors.push(
        `Metric observation ${obs.id} has available_at (${obs.available_at}) after market_data_cutoff_at (${run.market_data_cutoff_at})`
      );
    }

    const futureBacktests = await sql`
      SELECT id, symbol, end_date
      FROM backtest_runs
      WHERE research_run_id = ${runId}
        AND end_date IS NOT NULL
        AND end_date::timestamp > ${run.market_data_cutoff_at}
    `;

    for (const backtest of futureBacktests) {
      errors.push(
        `Backtest ${backtest.id} (${backtest.symbol}) ends at ${backtest.end_date}, after market_data_cutoff_at (${run.market_data_cutoff_at})`
      );
    }
  }

  const noProvider = await sql`
    SELECT id, metric_definition_id
    FROM metric_observations
    WHERE research_run_id = ${runId}
      AND available_at IS NOT NULL
      AND (data_provider IS NULL OR data_provider = '')
  `;

  for (const obs of noProvider) {
    warnings.push(
      `Metric observation ${obs.id} has available_at but no data_provider — lineage is incomplete`
    );
  }

  const backtestsWithoutProvider = await sql`
    SELECT id, symbol
    FROM backtest_runs
    WHERE research_run_id = ${runId}
      AND (data_provider IS NULL OR data_provider = '')
  `;

  for (const backtest of backtestsWithoutProvider) {
    warnings.push(
      `Backtest ${backtest.id} (${backtest.symbol}) has no data_provider — lineage is incomplete`
    );
  }

  const revisedObs = await sql`
    SELECT id, metric_definition_id, is_revised, revision_number, supersedes_id
    FROM metric_observations
    WHERE research_run_id = ${runId}
      AND is_revised = true
      AND supersedes_id IS NULL
  `;

  for (const obs of revisedObs) {
    warnings.push(
      `Metric observation ${obs.id} is marked as revised but has no supersedes_id — revision lineage is broken`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

export async function validateStageArtifacts(runId: string, stageKey: string): Promise<ValidationResult> {
  const contract = getStageOutputContract(stageKey);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!contract) return { valid: false, errors: [`Unknown artifact stage: ${stageKey}`], warnings, checkedAt: new Date().toISOString() };
  const sql = pipelineSql();
  const rows = await sql`
    SELECT artifact_type, content_json FROM research_artifacts
    WHERE research_run_id = ${runId} AND status IN ('validated', 'accepted')
      AND artifact_type = ANY(${contract.requiredKeys}::text[])
  `;
  for (const key of contract.requiredKeys) {
    const artifacts = rows.filter((row) => row.artifact_type === key);
    if (!artifacts.length) errors.push(`Missing validated artifact: ${key}`);
    for (const artifact of artifacts) {
      const validation = validateArtifactContent(key, artifact.content_json);
      errors.push(...validation.errors.map((error) => `${key}: ${error}`));
      warnings.push(...validation.warnings);
    }
  }

  return { valid: errors.length === 0, errors, warnings, checkedAt: new Date().toISOString() };
}
