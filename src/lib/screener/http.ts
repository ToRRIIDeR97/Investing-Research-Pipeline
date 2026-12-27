import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import { METRIC_KEYS, type MetricKey } from "./fields";
import { rulesSchema, type Rule } from "./rules";
import type { Sort } from "./results";

export const symbolSchema = z.string().transform((s) => s.trim().toUpperCase()).pipe(z.string().regex(TICKER_PATTERN));
export const screenName = z.string().trim().min(1).max(60);

export function readQuery(params: URLSearchParams): { rules: Rule[]; sort: Sort; page: number } {
  let raw: unknown = [];
  const text = params.get("rules");
  if (text) {
    if (text.length > 4000) throw new ApiError("The screen has too many rules.", 400, "INVALID_RULES");
    try { raw = JSON.parse(text); } catch { throw new ApiError("The screen's rules couldn't be read.", 400, "INVALID_RULES"); }
  }
  const rules = rulesSchema.safeParse(raw);
  if (!rules.success) throw new ApiError("The screen's rules aren't valid.", 400, "INVALID_RULES");
  const key = params.get("sort") ?? "score";
  const known = key === "company" || (METRIC_KEYS as string[]).includes(key);
  return {
    rules: rules.data,
    sort: { key: known ? (key as MetricKey | "company") : "score", dir: params.get("dir") === "asc" ? "asc" : "desc" },
    page: Math.min(100, Math.max(1, Math.floor(Number(params.get("page")) || 1))),
  };
}
