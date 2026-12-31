import { outcomeOf, type RunOutcome } from "./reporting/outcome";
import { sqlClient } from "@/db";
import { assetSnapshot, type AssetSnapshot } from "./asset-snapshot";
import { primaryRunChoice } from "./primary-run";
import { isTestAsset } from "./test-assets";

export { isTestAsset } from "./test-assets";

interface OverviewRun {
  id: string; status: string; created_at: string;
  waiting_stage_key: string | null;
  latest_decision: string | null;
  outcome: RunOutcome | null;
}

export interface AssetOverview {
  id: string; canonical_name: string; slug: string; asset_kind: string; sector: string | null; status: string | null;
  ticker: string | null;
  latest_run: (OverviewRun & { run_type: string }) | null;
  snapshot: AssetSnapshot | null;
  snapshot_run: OverviewRun | null;
}

const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value);
const textOrNull = (value: unknown) => value == null ? null : String(value);

export async function listAssetOverviews(): Promise<AssetOverview[]> {
  // Lookups that would repeat per company or run are read as one set. ctid settles exact ties by stored order, as the repeated lookups did.
  const rows = await sqlClient`
    WITH ticker AS (
      SELECT DISTINCT ON (i.asset_id) i.asset_id, l.symbol FROM listings l JOIN instruments i ON i.id = l.instrument_id
      ORDER BY i.asset_id, l.is_primary DESC, l.created_at ASC, l.ctid
    )
    SELECT a.id, a.canonical_name, a.slug, a.asset_kind, a.sector, a.status,
      ticker.symbol AS ticker,
      latest.id AS run_id, latest.status AS run_status, latest.run_type, latest.created_at AS run_created_at,
      (SELECT s.stage_key FROM research_stages s WHERE s.research_run_id = latest.id AND s.status = 'waiting_for_human'
       ORDER BY (s.stage_key IN ('research_plan', 'human_review')) DESC, s.stage_order ASC LIMIT 1) AS waiting_stage_key,
      (SELECT rd.status FROM review_decisions rd WHERE rd.research_run_id = latest.id
       ORDER BY rd.reviewed_at DESC, rd.created_at DESC LIMIT 1) AS latest_decision, latest.metadata_json->'report_settlement' AS settlement
    FROM assets a
    LEFT JOIN ticker ON ticker.asset_id = a.id
    LEFT JOIN LATERAL (SELECT rr.id, rr.status, rr.run_type, rr.created_at, rr.metadata_json FROM research_runs rr WHERE rr.asset_id = a.id
      ORDER BY rr.created_at DESC LIMIT 1) latest ON true
    WHERE a.status IS DISTINCT FROM 'reference'
    ORDER BY a.canonical_name ASC`;
  const assets = rows.filter((a) => !isTestAsset({ slug: String(a.slug), canonical_name: String(a.canonical_name), status: textOrNull(a.status) }));
  const assetIds = assets.map((a) => String(a.id));
  const valued = assetIds.length ? await sqlClient`
    WITH waiting AS (
      SELECT DISTINCT ON (research_run_id) research_run_id, stage_key FROM research_stages WHERE status = 'waiting_for_human'
      ORDER BY research_run_id, (stage_key IN ('research_plan', 'human_review')) DESC, stage_order ASC
    ), decided AS (
      SELECT DISTINCT ON (research_run_id) research_run_id, status FROM review_decisions
      ORDER BY research_run_id, reviewed_at DESC, created_at DESC, ctid
    )
    SELECT rr.id, rr.asset_id, rr.status, rr.created_at, waiting.stage_key AS waiting_stage_key,
      decided.status AS latest_decision, rr.metadata_json->'report_settlement' AS settlement
    FROM research_runs rr
    LEFT JOIN waiting ON waiting.research_run_id = rr.id
    LEFT JOIN decided ON decided.research_run_id = rr.id
    WHERE rr.asset_id = ANY(${assetIds}::uuid[])
      AND EXISTS (SELECT 1 FROM research_artifacts ra WHERE ra.research_run_id = rr.id AND ra.artifact_type = 'report_facts' AND ra.status <> 'superseded')` : [];
  const candidates = new Map<string, OverviewRun[]>();
  for (const r of valued) {
    const list = candidates.get(String(r.asset_id)) ?? [];
    list.push({ id: String(r.id), status: String(r.status), created_at: iso(r.created_at), waiting_stage_key: textOrNull(r.waiting_stage_key), latest_decision: textOrNull(r.latest_decision), outcome: outcomeOf({ report_settlement: r.settlement }) });
    candidates.set(String(r.asset_id), list);
  }
  const shown = new Map<string, OverviewRun>();
  for (const [assetId, list] of candidates) { const choice = primaryRunChoice(list); if (choice) shown.set(assetId, choice.run); }

  const runIds = [...shown.values()].map((r) => r.id);
  const artifacts = runIds.length ? await sqlClient`
    SELECT DISTINCT ON (research_run_id, artifact_type) research_run_id, artifact_type,
      CASE WHEN artifact_type = 'valuation_scenario_set'
        THEN jsonb_build_object('current_market_price', content_json->'current_market_price',
          'current_market_price_source', jsonb_build_object('verified', content_json->'current_market_price_source'->'verified'))
        ELSE content_json END AS content_json
    FROM research_artifacts
    WHERE research_run_id = ANY(${runIds}::uuid[]) AND status <> 'superseded'
      AND artifact_type IN ('report_facts', 'annual_price_target_path', 'monitoring_dashboard', 'valuation_scenario_set')
    ORDER BY research_run_id, artifact_type, artifact_version DESC, created_at DESC` : [];
  const byRun = new Map<string, { type: string; content_json: unknown }[]>();
  for (const row of artifacts) {
    const list = byRun.get(String(row.research_run_id)) ?? [];
    list.push({ type: String(row.artifact_type), content_json: row.content_json });
    byRun.set(String(row.research_run_id), list);
  }
  return assets.map((a) => {
    const snapshotRun = shown.get(String(a.id)) ?? null;
    return {
      id: String(a.id), canonical_name: String(a.canonical_name), slug: String(a.slug), asset_kind: String(a.asset_kind),
      sector: (a.sector as string | null) ?? null, status: (a.status as string | null) ?? null,
      ticker: a.asset_kind === "equity" && a.ticker ? String(a.ticker) : null,
      latest_run: a.run_id ? { id: String(a.run_id), status: String(a.run_status), run_type: String(a.run_type), created_at: iso(a.run_created_at),
        waiting_stage_key: textOrNull(a.waiting_stage_key), latest_decision: textOrNull(a.latest_decision), outcome: outcomeOf({ report_settlement: a.settlement }) } : null,
      snapshot: snapshotRun ? assetSnapshot(byRun.get(snapshotRun.id) ?? []) : null,
      snapshot_run: snapshotRun,
    };
  });
}
