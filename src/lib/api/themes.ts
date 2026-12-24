import type { NextRequest } from "next/server";
import { pipelineSql } from "@/db/pipeline-sql";
import { ApiError, requireSameOrigin } from "@/lib/api/errors";
import { ThemeRequest } from "@/lib/research/themes";
import { runThemeResearch, themeBudgetUsd, type ThemeBudget, type ThemeDeps } from "@/lib/research/themes/pipeline";

export const MAX_THEMES = 200;
export const MAX_THEME_BODY_BYTES = 16_384;
const STALE_RUN_MS = 15 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const themeModelCallsEnabled = () => process.env.RUN_PAID_RESEARCH === "1" || process.env.RESEARCH_MODEL_PROVIDER === "mock";

export function themeId(id: string) {
  if (!UUID.test(id)) throw new ApiError("Theme not found", 404, "NOT_FOUND");
  return id;
}

export const sameOrigin = (request: NextRequest) => requireSameOrigin(request);

export async function readThemeBody(request: NextRequest): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_THEME_BODY_BYTES) throw new ApiError("Request body is too large", 413, "BODY_TOO_LARGE");
  try { return JSON.parse(text); } catch { throw new ApiError("Request body must be JSON", 400, "INVALID_JSON"); }
}

const iso = (v: unknown) => v instanceof Date ? v.toISOString() : v ? new Date(String(v)).toISOString() : null;
type Row = Record<string, any>;
const summary = (r: Row) => ({ id: String(r.id), theme: String(r.theme), request: r.request_json, status: String(r.status),
  error: r.error ?? null, cost_usd: Number(r.cost_usd ?? 0), created_at: iso(r.created_at), started_at: iso(r.started_at), completed_at: iso(r.completed_at) });
const toTheme = (r: Row) => ({ ...summary(r), result: r.result_json ?? null });
const toListed = (r: Row) => ({ ...summary(r), shortlist: Array.isArray(r.result_json?.shortlist) ? r.result_json.shortlist : [] });

export async function createTheme(body: unknown) {
  const request = ThemeRequest.parse(body);
  const sql = pipelineSql();
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM theme_research`;
  if (n >= MAX_THEMES) throw new ApiError(`At most ${MAX_THEMES} themes are kept. Delete old ones first.`, 409, "TOO_MANY_THEMES");
  const [row] = await sql`INSERT INTO theme_research (theme, request_json) VALUES (${request.theme}, ${sql.json(request as never)}) RETURNING *`;
  return toTheme(row);
}

export async function listThemes() {
  const rows = await pipelineSql()`SELECT id, theme, request_json, status, error, cost_usd, created_at, started_at, completed_at,
      jsonb_build_object('shortlist', result_json->'shortlist') AS result_json FROM theme_research ORDER BY created_at DESC LIMIT ${MAX_THEMES}`;
  return rows.map(toListed);
}

export async function getTheme(id: string) {
  const [row] = await pipelineSql()`SELECT * FROM theme_research WHERE id = ${themeId(id)}`;
  if (!row) throw new ApiError("Theme not found", 404, "NOT_FOUND");
  return toTheme(row);
}

export async function runTheme(id: string, deps: ThemeDeps = {}) {
  themeId(id);
  if (!themeModelCallsEnabled()) throw new ApiError("Theme research makes model calls, which are off for this workspace. Enable paid research with a budget, or use the mock provider for testing.", 503);
  const sql = pipelineSql();
  const cap = themeBudgetUsd();
  const [claimed] = await sql`UPDATE theme_research SET status = 'running', started_at = clock_timestamp(), updated_at = NOW(), error = NULL
    WHERE id = ${id} AND cost_usd < ${cap} AND (status <> 'running' OR started_at < NOW() - ${`${STALE_RUN_MS / 1000} seconds`}::interval)
    RETURNING *, started_at::text AS claim`;
  if (!claimed) {
    const [exists] = await sql`SELECT status, cost_usd FROM theme_research WHERE id = ${id}`;
    if (!exists) throw new ApiError("Theme not found", 404, "NOT_FOUND");
    if (Number(exists.cost_usd) >= cap)
      throw new ApiError(`This theme has used its model budget ($${Number(exists.cost_usd).toFixed(2)} of $${cap.toFixed(2)}). Raise THEME_RESEARCH_BUDGET_USD or start a new theme.`, 409, "BUDGET_SPENT");
    throw new ApiError("This theme is already being researched. Wait for it to finish.", 409, "ALREADY_RUNNING");
  }
  const request = ThemeRequest.parse(claimed.request_json);
  const budget: ThemeBudget = { limit: Math.max(0, cap - Number(claimed.cost_usd)), spent: 0 };
  let outcome: { status: "completed"; result: unknown } | { status: "failed"; error: string };
  try {
    const { result } = await runThemeResearch(id, request, { ...deps, budget });
    outcome = { status: "completed", result };
  } catch (error) {
    outcome = { status: "failed", error: `Theme research failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500) };
  }
  const spent = Number(budget.spent.toFixed(6));
  const [row] = outcome.status === "completed"
    ? await sql`UPDATE theme_research SET status = 'completed', result_json = ${sql.json(outcome.result as never)}, cost_usd = cost_usd + ${spent},
        completed_at = NOW(), updated_at = NOW() WHERE id = ${id} AND started_at::text = ${claimed.claim} RETURNING *`
    : await sql`UPDATE theme_research SET status = 'failed', error = ${outcome.error}, cost_usd = cost_usd + ${spent},
        completed_at = NOW(), updated_at = NOW() WHERE id = ${id} AND started_at::text = ${claimed.claim} RETURNING *`;
  if (row) return toTheme(row);
  const [kept] = await sql`UPDATE theme_research SET cost_usd = cost_usd + ${spent}, updated_at = NOW() WHERE id = ${id} RETURNING *`;
  if (!kept) throw new ApiError("Theme not found", 404, "NOT_FOUND");
  return toTheme(kept);
}
