export function runProgressIsLive(runStatus?: string | null, jobStatus?: string | null): boolean {
  return runStatus === "running" || jobStatus === "queued" || jobStatus === "running";
}

export function pollTick(task: () => Promise<unknown>, paused: () => boolean): () => void {
  let inFlight = false;
  return () => {
    if (inFlight || paused()) return;
    inFlight = true;
    void task().finally(() => { inFlight = false; });
  };
}

export const QUALITY_REFRESH_MS = 30_000;

type RunShape = { status?: unknown; updated_at?: unknown; actual_cost_usd?: unknown;
  stages?: { stage_key?: unknown; status?: unknown }[]; tasks?: { id?: unknown; status?: unknown }[] };

export function qualityRefreshKey(run: RunShape, counts: { sources: number; modelCalls: number; backtests: number }): string {
  const stages = (run.stages ?? []).map((stage) => `${stage.stage_key}:${stage.status}`).join(",");
  const tasks = (run.tasks ?? []).map((task) => `${task.id}:${task.status}`).join(",");
  return [run.status, run.updated_at, run.actual_cost_usd, stages, tasks, counts.sources, counts.modelCalls, counts.backtests].join("|");
}

export function qualityNeedsRefresh(last: { key: string; at: number } | null, key: string, now = Date.now()): boolean {
  return !last || last.key !== key || now - last.at >= QUALITY_REFRESH_MS;
}
