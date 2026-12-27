// One rule format for presets, saved screens, the page and the CSV. Safe to import in the browser.
import { z } from "zod";
import { METRIC_KEYS, metricInfo, type MetricKey, type Values } from "./fields";

const amount = z.number().finite();
export const ruleSchema = z.strictObject({ metric: z.enum(METRIC_KEYS as [MetricKey, ...MetricKey[]]), op: z.enum(["gte", "lte", "between"]), value: amount, value2: amount.optional() })
  .refine((r) => r.op !== "between" || r.value2 !== undefined, { message: "A range needs two numbers." });
export const rulesSchema = z.array(ruleSchema).max(20);
export const definitionSchema = z.strictObject({ rules: rulesSchema });
export type Rule = z.infer<typeof ruleSchema>;

export function passes(values: Values, rule: Rule): boolean {
  const v = values[rule.metric];
  if (v === null || v === undefined) return false;
  if (rule.op === "gte") return v >= rule.value;
  // A loss or a negative multiple is not "cheap".
  if (metricInfo(rule.metric).negativeWorst && v < 0) return false;
  if (rule.op === "lte") return v <= rule.value;
  return v >= Math.min(rule.value, rule.value2!) && v <= Math.max(rule.value, rule.value2!);
}
export const matches = (values: Values, rules: Rule[]) => rules.every((r) => passes(values, r));

const at = (metric: MetricKey, op: "gte" | "lte", value: number): Rule => ({ metric, op, value });
export const PRESETS: { name: string; rules: Rule[] }[] = [
  { name: "Quality compounders", rules: [at("roe", "gte", 0.15), at("net_margin", "gte", 0.1), at("revenue_growth", "gte", 0.05), at("debt_to_equity", "lte", 1)] },
  { name: "Value picks", rules: [at("pe", "lte", 15), at("pb", "lte", 3), at("dividend_yield", "gte", 0.02)] },
  { name: "Growth leaders", rules: [at("revenue_growth", "gte", 0.15), at("earnings_growth", "gte", 0.1), at("market_cap", "gte", 10e9)] },
  { name: "Dividend champions", rules: [at("dividend_yield", "gte", 0.03), at("payout_ratio", "lte", 0.75), at("debt_to_equity", "lte", 1.5)] },
  { name: "Low debt and profitable", rules: [at("debt_to_equity", "lte", 0.5), at("current_ratio", "gte", 1.5), at("net_margin", "gte", 0.08), at("roe", "gte", 0.1)] },
  { name: "Undervalued large caps", rules: [at("market_cap", "gte", 50e9), at("pe", "lte", 20), at("peg", "lte", 1.5)] },
  { name: "Turnarounds", rules: [at("turnaround", "gte", 70)] },
  { name: "High score", rules: [at("score", "gte", 3.5)] },
];
