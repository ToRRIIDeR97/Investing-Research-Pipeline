type Row = Record<string, any>;
const MAX_LISTED = 10;

function historyView(record: Row) {
  const observations: Row[] = record.observations;
  const series = new Map<string, { fields: unknown[]; periods: string[] }>();
  for (const o of observations) {
    if (o.periodicity !== 'quarterly' || o.value_numeric === null || o.value_numeric === undefined) continue;
    if (!/^[A-Z]{3}$/.test(o.unit ?? '') && o.unit !== 'shares') continue;
    const fields: unknown[] = [o.metric_key, o.segment ?? null, o.geography ?? null, o.unit ?? null, o.currency ?? null, o.reporting_basis ?? null];
    const key = JSON.stringify(fields);
    const entry = series.get(key) || { fields: [...fields, o.metadata_json?.statement_label ?? null], periods: [] as string[] };
    entry.periods.push(`${o.fiscal_year}Q${o.fiscal_quarter}`);
    series.set(key, entry);
  }
  const coverage = record.coverage ?? {};
  const issues: Row[] = record.reconciliation_issues ?? [];
  return {
    artifact_type: 'historical_record', asset_id: record.asset_id, run_id: record.run_id ?? null,
    note: 'Raw observations are omitted from this view: financial_analytics holds the computed history and financial_statement_summary the statement coverage. chart_series lists the quarterly series captured.',
    coverage: { start: `${coverage.start_fiscal_year}Q${coverage.start_fiscal_quarter}`, end: `${coverage.end_fiscal_year}Q${coverage.end_fiscal_quarter}`,
      quarters_required: coverage.quarters_required, quarters_present: coverage.quarters_present, is_complete: coverage.is_complete,
      gaps: (coverage.gaps ?? []).length, first_gaps: (coverage.gaps ?? []).slice(0, MAX_LISTED).map((g: Row) => g.why_missing) },
    reconciliation_issues: { total: issues.length, blocking: issues.filter((i) => i.severity === 'blocking').length, first: issues.slice(0, MAX_LISTED) },
    observation_count: observations.length,
    chart_series: {
      columns: ['metric_key', 'segment', 'geography', 'unit', 'currency', 'reporting_basis', 'label', 'quarters', 'first', 'last'],
      rows: [...series.values()].filter((s) => s.periods.length >= 8).map((s) => {
        const sorted = [...new Set(s.periods)].sort();
        return [...s.fields, sorted.length, sorted[0], sorted.at(-1)];
      }),
    },
  };
}

export function researchPacketForModel(value: any): any {
  if (Array.isArray(value)) return value.map(researchPacketForModel);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  if (value.artifact_type === 'historical_record' && Array.isArray(value.observations)) return historyView(value);
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, researchPacketForModel(child)]));
}

export const REPORT_PACKET_BYTES = 120_000;
export const KEPT_ARTIFACT_FIELDS = ['valuation_matrix', 'sanity', 'cross_checks', 'terminal_value_share', 'value_beyond_explicit_share'];
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value ?? null));

export function cappedArtifactView<T extends { content_json: any }>(artifact: T, fieldBytes: number) {
  if (!artifact.content_json || typeof artifact.content_json !== 'object' || Array.isArray(artifact.content_json)) return artifact;
  const content = researchPacketForModel(artifact.content_json);
  const omitted = Object.keys(content).filter(key => !KEPT_ARTIFACT_FIELDS.includes(key) && bytes(content[key]) > fieldBytes);
  return { ...artifact, content_json: omitted.length ? Object.fromEntries(Object.entries(content).filter(([key]) => !omitted.includes(key))) : content,
    ...(omitted.length ? { omitted_fields: omitted } : {}) };
}

export const REVIEW_PACKET_BYTES = 160_000;

export function citedIds(document: unknown) {
  const artifactIds = new Set<string>(), evidenceIds = new Set<string>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'artifact_ids' && Array.isArray(child)) child.forEach(id => artifactIds.add(String(id)));
      else if (key === 'evidence_ids' && Array.isArray(child)) child.forEach(id => evidenceIds.add(String(id)));
      else walk(child);
    }
  };
  walk(document);
  return { artifactIds, evidenceIds };
}

export function fitPacket<P extends Record<string, any>>(packet: P, budget = REPORT_PACKET_BYTES, evidenceKey = 'evidence_claims',
  keep?: { artifactIds: Set<string>; evidenceIds: Set<string> }): P {
  let current: Record<string, any> = packet;
  const fits = () => bytes(current) <= budget;
  if (fits()) return packet;
  const omitted: string[] = [];
  const dropArtifacts = (candidates: (a: any) => boolean) => {
    if (!Array.isArray(current.artifacts)) return;
    const list: any[] = current.artifacts;
    const order = list.map((a, i) => ({ i, size: bytes(a) })).filter(({ i }) => candidates(list[i])).sort((a, b) => b.size - a.size);
    const dropped = new Set<number>();
    for (const { i } of order) {
      if (fits()) break;
      dropped.add(i);
      omitted.push(list[i]?.artifact_type ?? list[i]?.id);
      current = { ...current, artifacts: list.filter((_, k) => !dropped.has(k)), omitted_artifacts: [...omitted] };
    }
  };
  if (keep) {
    dropArtifacts(a => !keep.artifactIds.has(String(a?.id)));
    if (fits()) return current as P;
  }
  const artifacts = (map: (list: any[]) => any[]) => { if (Array.isArray(current.artifacts)) current = { ...current, artifacts: map(current.artifacts) }; };
  for (const fieldBytes of [8192, 2048]) {
    artifacts(list => list.map(a => a && typeof a === 'object' && 'content_json' in a ? cappedArtifactView(a, fieldBytes) : a));
    if (fits()) return current as P;
  }
  if (Array.isArray(current[evidenceKey])) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    current = { ...current, [evidenceKey]: current[evidenceKey].map(({ quote, ...claim }: Row) => claim) };
    if (keep && !fits()) {
      const claims: Row[] = current[evidenceKey];
      const uncited = claims.filter(claim => !keep.evidenceIds.has(String(claim.id)));
      while (!fits() && uncited.length) {
        const gone = new Set(uncited.splice(Math.floor(uncited.length / 2)));
        current = { ...current, [evidenceKey]: current[evidenceKey].filter((claim: Row) => !gone.has(claim)) };
      }
    }
    if (fits()) return current as P;
    if (keep) dropArtifacts(() => true);
    const claims: Row[] = current[evidenceKey];
    if (claims.length > 20) {
      let [low, high] = [20, claims.length];
      while (low < high) {
        const count = Math.ceil((low + high) / 2);
        current = { ...current, [evidenceKey]: claims.slice(0, count) };
        if (fits()) low = count; else high = count - 1;
      }
      current = { ...current, [evidenceKey]: claims.slice(0, low) };
    }
    if (fits()) return current as P;
  }
  dropArtifacts(() => true);
  return current as P;
}
