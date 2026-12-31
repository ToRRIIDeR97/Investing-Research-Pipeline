import { z } from "zod/v4";

export const SignalCondition = z.object({
  source: z.enum(["economic", "company", "event"]),
  input: z.string().min(1),
  measure: z.enum(["level", "change", "growth"]),
  over_quarters: z.number().int().min(1).max(4),
  trigger: z.enum(["above", "below"]),
  threshold: z.number().nullable(),
});
export type SignalCondition = z.infer<typeof SignalCondition>;

export const SignalEvent = z.object({
  label: z.string().min(1),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  supporting_claim_id: z.guid(),
});

export const CompanySignal = z.object({
  key: z.string().regex(/^[a-z0-9_]{3,60}$/),
  name: z.string().min(1).max(120),
  reason: z.string().min(1),
  why_this_company: z.string().min(1),
  supporting_claim_ids: z.array(z.guid()),
  conditions: z.array(SignalCondition).min(1).max(2),
  events: z.array(SignalEvent),
  own_result: z.object({ metric: z.string().min(1), direction: z.enum(["up", "down"]), lead_quarters: z.number().int().min(1).max(4) }),
  shares: z.object({ direction: z.enum(["beat", "lag"]), reason: z.string().min(1) }),
  disproved_by: z.string().min(1),
});
export type CompanySignal = z.infer<typeof CompanySignal>;

export const SignalPlan = z.object({
  artifact_type: z.literal("signal_plan"),
  signals: z.array(CompanySignal).max(8),
  source_gaps: z.array(z.string()),
});
export type SignalPlan = z.infer<typeof SignalPlan>;

export const SIGNAL_VERDICTS = ["supported", "contradicted", "no_clear_link", "too_few_to_judge", "not_tested"] as const;
export type SignalVerdict = typeof SIGNAL_VERDICTS[number];

const num = z.number().nullable();
const Test = z.object({
  verdict: z.enum(SIGNAL_VERDICTS), hits: z.number().int(), tested: z.number().int(), hit_rate: num,
  other_quarters: z.number().int(), other_rate: num, average: num, other_average: num,
});
export type SignalTest = z.infer<typeof Test>;

export const SignalResult = z.object({
  key: z.string(), name: z.string(), rule: z.string(), reason: z.string(),
  state: z.enum(["on", "off", "unknown"]), as_of: z.string().nullable(),
  occurrences: z.number().int(), started: z.array(z.string()),
  own_results: Test.extend({ metric: z.string(), label: z.string(), expected: z.string(), unit: z.enum(["percentage_points", "level"]), lead_quarters: z.number().int() }),
  shares: Test.extend({ expected: z.string(), benchmark: z.string().nullable(), sector_minus_market: num }),
  note: z.string().nullable(),
});
export type SignalResult = z.infer<typeof SignalResult>;

export const SignalResults = z.object({
  artifact_type: z.literal("signal_results"),
  status: z.enum(["complete", "withheld"]),
  withheld_reason: z.string().nullable(),
  window: z.object({ start: z.string(), end: z.string(), quarters: z.number().int() }).nullable(),
  signals: z.array(SignalResult),
  limitations: z.array(z.string()),
});
export type SignalResults = z.infer<typeof SignalResults>;
