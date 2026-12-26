type Claim = { id: string; claim_text?: unknown; claim_type?: unknown; period_end?: unknown; as_of_date?: unknown };
export type ReportedMeasure = { group: "operating" | "segment_profit"; claim_id: string; period_end: string | null; statement: string };

const MAX_PER_GROUP = 12;
const SEGMENT_PROFIT = /\b(?:segment|division|contribution)\b[^.]*\b(?:profit|income|loss|margin|EBITDA)\b|\b(?:profit|income|loss|margin|EBITDA)\b[^.]*\b(?:segment|division)\b/i;
const OPERATING_TYPE = /kpi|member|customer|subscriber|user|origination|volume|unit|shipment|deliver|backlog|store|traffic|cross_buy|occupancy|production/i;

const day = (value: unknown) => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
};
const figures = (text: string) => new Set((text.replace(/\b(?:19|20)\d{2}\b|\bQ[1-4]\b/g, "").match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((raw) => raw.replace(/,/g, "")));

export function buildReportedMeasures(claims: Claim[], cutoff: string): { artifact_type: "reported_measures"; measures: ReportedMeasure[] } {
  const kept: ReportedMeasure[] = [];
  const rows = claims.flatMap((claim) => {
    const statement = String(claim.claim_text ?? "").trim(), type = String(claim.claim_type ?? "");
    const group = SEGMENT_PROFIT.test(statement) ? "segment_profit" as const : OPERATING_TYPE.test(type) ? "operating" as const : null;
    const period_end = day(claim.period_end) ?? day(claim.as_of_date);
    const values = figures(statement);
    return group && values.size && statement.length <= 320 && (!period_end || period_end <= cutoff) ? [{ group, claim_id: String(claim.id), period_end, statement, values }] : [];
  }).sort((a, b) => (b.period_end ?? "").localeCompare(a.period_end ?? "") || b.values.size - a.values.size);
  for (const group of ["operating", "segment_profit"] as const) {
    const seen = new Map<string, Set<string>>();
    let count = 0;
    for (const { values, ...row } of rows) {
      if (row.group !== group || count >= MAX_PER_GROUP) continue;
      const known = seen.get(row.period_end ?? "") ?? new Set<string>();
      if ([...values].every((value) => known.has(value))) continue;
      seen.set(row.period_end ?? "", new Set([...known, ...values]));
      kept.push(row);
      count += 1;
    }
  }
  return { artifact_type: "reported_measures", measures: kept };
}
