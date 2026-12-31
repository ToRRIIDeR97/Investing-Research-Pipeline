import type { Sql } from "../run-context";
import { companyMetrics, companyQuarters } from "./company-metrics";

export async function loadCompanySeries(sql: Sql, runId: string, cutoff: string) {
  const rows = await sql`SELECT DISTINCT ON (artifact_type) artifact_type,
      CASE WHEN artifact_type = 'financial_analytics' THEN content_json ELSE content_json->'observations' END AS content
    FROM research_artifacts WHERE research_run_id = ${runId} AND status IN ('validated', 'accepted')
      AND artifact_type IN ('financial_statement_set', 'financial_analytics', 'historical_record')
    ORDER BY artifact_type, artifact_version DESC, created_at DESC`;
  const byType = Object.fromEntries(rows.map((row) => [String(row.artifact_type), row.content]));
  const filled = (value: unknown) => Array.isArray(value) && value.length ? value as Record<string, any>[] : null;
  const observations = filled(byType.financial_statement_set) ?? filled(byType.historical_record) ?? [];
  return { quarters: companyQuarters(observations).filter((quarter) => quarter.end <= cutoff), metrics: companyMetrics({ observations, analytics: byType.financial_analytics, cutoff }) };
}
