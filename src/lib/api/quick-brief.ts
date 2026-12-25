import { pipelineSql } from "@/db/pipeline-sql";
import { ApiError } from "@/lib/api/errors";
import { loadQuantInputs } from "@/lib/quant/inputs";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import { quickBriefBudgetUsd, runQuickBrief, UnavailableError, type BriefBudget, type BriefStep, type QuickBriefDeps, type QuickBriefResult } from "@/lib/research/quick-brief/pipeline";

const STALE_MS = 8 * 60_000, KEPT_PER_TICKER = 5, MAX_RUNNING = 3, CLAIM_LOCK = "quick-brief-claim";

export const quickBriefCallsEnabled = () => process.env.RUN_PAID_RESEARCH === "1" || process.env.RESEARCH_MODEL_PROVIDER === "mock";

type Row = Record<string, any>;
const iso = (value: unknown) => value ? new Date(value as string).toISOString() : null;
export type QuickBriefRecord = { id: string; status: "running" | "completed" | "failed"; steps: BriefStep[]; result: QuickBriefResult | null; error: string | null; cost_usd: number; started_at: string; completed_at: string | null };
export type QuickBriefState = { enabled: boolean; mock: boolean; budget_usd: number; current: QuickBriefRecord | null; latest: QuickBriefRecord | null };

const record = (row: Row): QuickBriefRecord => ({ id: String(row.id), status: row.status, steps: Array.isArray(row.steps_json) ? row.steps_json : [], result: row.result_json ?? null, error: row.error ?? null,
  cost_usd: Number(row.cost_usd ?? 0), started_at: iso(row.started_at)!, completed_at: iso(row.completed_at) });

export function briefTicker(raw: string): string {
  let ticker: string;
  try { ticker = decodeURIComponent(raw).trim().toUpperCase(); } catch { ticker = ""; }
  if (!TICKER_PATTERN.test(ticker)) throw new ApiError("The ticker in the address is not valid.", 400, "INVALID_TICKER");
  return ticker;
}

async function closeStale() {
  await pipelineSql()`UPDATE quick_briefs SET status = 'failed', error = 'The brief stopped before it finished. Start it again.', completed_at = NOW()
    WHERE status = 'running' AND started_at < NOW() - ${`${STALE_MS / 1000} seconds`}::interval`;
}

export async function quickBriefState(ticker: string): Promise<QuickBriefState> {
  await closeStale();
  const sql = pipelineSql();
  const [newest] = await sql`SELECT * FROM quick_briefs WHERE ticker = ${ticker} ORDER BY started_at DESC LIMIT 1`;
  const [done] = await sql`SELECT * FROM quick_briefs WHERE ticker = ${ticker} AND status = 'completed' ORDER BY started_at DESC LIMIT 1`;
  return { enabled: quickBriefCallsEnabled(), mock: process.env.RESEARCH_MODEL_PROVIDER === "mock", budget_usd: quickBriefBudgetUsd(),
    current: newest && newest.status !== "completed" ? record(newest) : null, latest: done ? record(done) : null };
}

export async function startQuickBrief(ticker: string, overrides: Partial<QuickBriefDeps> = {}): Promise<{ brief: QuickBriefRecord; work: () => Promise<void> }> {
  if (!quickBriefCallsEnabled()) {
    throw new ApiError("The written brief makes model calls, which are off for this workspace. Enable paid research with a budget, or use the mock provider for testing.", 503, "MODEL_CALLS_OFF");
  }
  await closeStale();
  const sql = pipelineSql();
  const claimed = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${CLAIM_LOCK}))`;
    const running = await tx`SELECT ticker FROM quick_briefs WHERE status = 'running'`;
    if (running.some((row) => row.ticker === ticker)) throw new ApiError("This brief is already being written. Wait for it to finish.", 409, "ALREADY_RUNNING");
    if (running.length >= MAX_RUNNING) throw new ApiError(`At most ${MAX_RUNNING} briefs are written at once. Try again in a few minutes.`, 409, "TOO_MANY_RUNNING");
    const [row] = await tx`INSERT INTO quick_briefs (ticker) VALUES (${ticker}) RETURNING *`;
    return row;
  });
  const id = String(claimed.id), budget: BriefBudget = overrides.budget ?? { limit: quickBriefBudgetUsd(), spent: 0, reserved: 0 };
  const work = async () => {
    const save = (steps: BriefStep[]) => sql`UPDATE quick_briefs SET steps_json = ${sql.json(steps as never)}, cost_usd = ${budget.spent.toFixed(6)} WHERE id = ${id} AND status = 'running'`.then(() => undefined);
    try {
      const result = await runQuickBrief(ticker, id, { load: (symbol) => loadQuantInputs(sql, symbol), ...overrides, budget, onStep: save });
      await sql`UPDATE quick_briefs SET status = 'completed', result_json = ${sql.json(JSON.parse(JSON.stringify(result).replaceAll("\\u0000", "")) as never)}, steps_json = ${sql.json(result.steps as never)},
        cost_usd = ${budget.spent.toFixed(6)}, completed_at = NOW() WHERE id = ${id} AND status = 'running'`;
      await sql`DELETE FROM quick_briefs WHERE ticker = ${ticker} AND status <> 'running' AND id NOT IN
        (SELECT id FROM quick_briefs WHERE ticker = ${ticker} ORDER BY started_at DESC LIMIT ${KEPT_PER_TICKER})`;
    } catch (error) {
      if (!(error instanceof UnavailableError)) console.error("Quick brief failed:", error instanceof Error ? error.message : String(error));
      await sql`UPDATE quick_briefs SET status = 'failed', error = ${error instanceof UnavailableError ? error.message : "The brief couldn't be finished. Try again later."},
        cost_usd = ${budget.spent.toFixed(6)}, completed_at = NOW() WHERE id = ${id} AND status = 'running'`;
    }
  };
  return { brief: record(claimed), work };
}
