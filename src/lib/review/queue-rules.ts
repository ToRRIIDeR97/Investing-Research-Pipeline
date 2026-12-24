import { isFinalDecision } from "@/lib/research/run-status";

export interface ReviewQueueRow {
  run_id: string; asset_id: string; run_type: string; research_question: string | null;
  asset_name: string; asset_slug: string; asset_kind: string; priority: string | null;
  created_at: string; completed_at: string | null;
  latest_decision?: string | null;
}

export function groupReviewQueue<T extends ReviewQueueRow>(rows: T[]): (T & { replaced_by: string | null })[] {
  const unique = [...new Map(rows.map((r) => [r.run_id, r])).values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.run_id.localeCompare(a.run_id));
  const settled = new Set<string>();
  const seen = new Set<string>();
  for (const row of unique) {
    if (seen.has(row.asset_id)) continue;
    seen.add(row.asset_id);
    if (isFinalDecision(row.latest_decision)) settled.add(row.asset_id);
  }
  const newest = new Map<string, string>();
  return unique.filter((row) => !settled.has(row.asset_id) && !isFinalDecision(row.latest_decision)).map((row) => {
    const current = newest.get(row.asset_id);
    if (!current) newest.set(row.asset_id, row.run_id);
    return { ...row, replaced_by: current ?? null };
  });
}

export const currentReviews = <T extends { replaced_by?: string | null }>(items: T[]) => items.filter((item) => !item.replaced_by);

export function reviewCount(queue: unknown): number {
  if (!Array.isArray(queue)) return 0;
  return queue.filter((item) => item && typeof item === "object" && (item as { replaced_by?: unknown }).replaced_by == null).length;
}
