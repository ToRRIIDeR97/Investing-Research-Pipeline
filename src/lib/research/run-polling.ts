/** A run page polls only while the run, or a job queued for it, can still change. */
export function runProgressIsLive(runStatus?: string | null, jobStatus?: string | null): boolean {
  return runStatus === "running" || jobStatus === "queued" || jobStatus === "running";
}

/** An interval callback that skips a tick while the previous one is in flight or while `paused()` is true. */
export function pollTick(task: () => Promise<unknown>, paused: () => boolean): () => void {
  let inFlight = false;
  return () => {
    if (inFlight || paused()) return;
    inFlight = true;
    void task().finally(() => { inFlight = false; });
  };
}

/** How long the run page reuses quality gates while nothing about the run has visibly moved. */
export const QUALITY_REFRESH_MS = 30_000;

type RunShape = { status?: unknown; updated_at?: unknown; actual_cost_usd?: unknown;
  stages?: { stage_key?: unknown; status?: unknown }[]; tasks?: { id?: unknown; status?: unknown }[] };

/**
 * What the quality gates read changes only as stages, tasks, model calls and sources move, so the run page
 * re-evaluates them (about twenty queries) when this key changes, not on every 5 s poll.
 */
export function qualityRefreshKey(run: RunShape, counts: { sources: number; modelCalls: number; backtests: number }): string {
  const stages = (run.stages ?? []).map((stage) => `${stage.stage_key}:${stage.status}`).join(",");
  const tasks = (run.tasks ?? []).map((task) => `${task.id}:${task.status}`).join(",");
  return [run.status, run.updated_at, run.actual_cost_usd, stages, tasks, counts.sources, counts.modelCalls, counts.backtests].join("|");
}

/** True when the gates must be fetched again: none shown yet, the run moved, or QUALITY_REFRESH_MS passed. */
export function qualityNeedsRefresh(last: { key: string; at: number } | null, key: string, now = Date.now()): boolean {
  return !last || last.key !== key || now - last.at >= QUALITY_REFRESH_MS;
}
