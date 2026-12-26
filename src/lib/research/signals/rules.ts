import type { CompanySignal, SignalPlan } from "./contracts";
import { ECONOMIC_SERIES_BY_ID } from "./economic-series";
import type { CompanyMetric } from "./company-metrics";

export const SIGNAL_RULES = [
  "Propose three to eight signals for this company: observable conditions outside its share price that should show up in its own results or value some quarters later. Work from how the company makes money, what its statements depend on and what could hurt it. Code tests each signal on past quarters after you answer, so choose signals for their reasoning, not for a history you remember.",
  "Never use share prices, trading volume, trends, moving averages, overbought or oversold readings, valuation multiples, market indices or analyst ratings. A signal is something that happens to the business or its customers: for example interest rates starting to rise or fall, customers falling behind on loans, a change in law that stops or restarts demand, or capital falling while loans grow.",
  "reason explains the mechanism step by step, from the condition to the line of the statements it moves. why_this_company says why it affects this company more, or differently, than others in its sector, naming the product, funding or customer that makes the difference. Prefer signals tied to this company; include at most two that would apply equally to its whole industry, and say so.",
  "conditions holds one or two tests that must both be true. source economic: input is an id from economic_series. source company: input is a key from company_metrics. source event: input is a short name, and events lists each time it applied, with a start date, an end date (null while it continues) and the evidence_claims id that states it; the claim must contain the year of the start date. Leave events empty when no condition uses an event.",
  "measure level compares the value itself; change compares it with over_quarters earlier, in the same unit; growth is the relative change as a fraction (0.1 is 10%). Company metrics of kind ratio are fractions (0.02 is two percentage points). Use change above 0 or below 0 for rising or falling. Use over_quarters 4 for company amounts, which are seasonal. A level needs a threshold inside the range the series has covered.",
  "own_result names the company metric the signal should move, from company_metrics, whether it goes up or down, and after how many quarters (1 to 4). For a metric of kind amount, up means its yearly growth speeds up. Do not pick a metric that contains the condition itself. shares says whether the shares should then beat or lag the sector, and why. disproved_by names the observation that would show the mechanism is wrong.",
  "Copy supporting_claim_ids exactly from evidence_claims. Give each signal a different mechanism; a different threshold is not a different signal. Avoid conditions that would have started fewer than three times in the last six years unless the mechanism is central to this company.",
];

export const SIGNAL_RESULTS_RULE = "signal_plan and signal_results hold this company's own signals: what should happen when each occurs, and what code found when it tested them on past quarters. own_results says whether the company's results then moved as expected; shares says whether its shares then beat its sector. supported and contradicted are evidence about a mechanism, not proof; no_clear_link, too_few_to_judge and not_tested support nothing. Always give the number of occurrences with a result. Signals may inform timing, risks and what to monitor. They never prove the thesis or change the calculated value.";

type Row = Record<string, any>;
export function normalizeSignalPlan(value: Row, claimIds: ReadonlySet<string>): Row {
  const plan = value.signal_plan;
  if (!Array.isArray(plan?.signals)) return value;
  return { ...value, signal_plan: { ...plan, signals: plan.signals.map((signal: Row) => ({ ...signal,
    ...(Array.isArray(signal.supporting_claim_ids) ? { supporting_claim_ids: signal.supporting_claim_ids.filter((id: string) => claimIds.has(id)) } : {}),
    ...(Array.isArray(signal.conditions) && !signal.conditions.some((condition: Row) => condition?.source === "event") ? { events: [] } : {}) })) } };
}

export function signalPlanErrors(plan: SignalPlan, context: { metrics: ReadonlyMap<string, CompanyMetric>; claims: ReadonlyMap<string, string>; cutoff: string }) {
  const errors: { path: string; message: string }[] = [];
  const seen = new Set<string>();
  if (plan.signals.length < 3) errors.push({ path: "signal_plan.signals", message: `Propose three to eight signals (got ${plan.signals.length}).` });
  plan.signals.forEach((signal: CompanySignal, i) => {
    const add = (path: string, message: string) => errors.push({ path: `signal_plan.signals.${i}.${path}`, message });
    if (seen.has(signal.key)) add("key", `Two signals use the key ${signal.key}.`);
    seen.add(signal.key);
    if (!signal.supporting_claim_ids.length && !signal.conditions.some((condition) => condition.source === "company")) add("supporting_claim_ids", "Cite at least one evidence_claims id for the mechanism.");
    if (!context.metrics.has(signal.own_result.metric)) add("own_result.metric", `${signal.own_result.metric} is not in company_metrics.`);
    signal.conditions.forEach((condition, j) => {
      if (condition.source === "economic" && !ECONOMIC_SERIES_BY_ID.has(condition.input)) add(`conditions.${j}.input`, `${condition.input} is not in economic_series.`);
      if (condition.source === "company" && !context.metrics.has(condition.input)) add(`conditions.${j}.input`, `${condition.input} is not in company_metrics.`);
      if (condition.source === "company" && condition.input === signal.own_result.metric) add("own_result.metric", "The expected result is the condition itself. Name a different metric that should follow.");
      if (condition.source !== "event" && condition.measure === "level" && condition.threshold === null) add(`conditions.${j}.threshold`, "A level needs a threshold.");
      if (condition.source === "event" && !signal.events.length) add("events", "List each time the event applied.");
    });
    signal.events.forEach((event, j) => {
      const claim = context.claims.get(event.supporting_claim_id);
      if (claim === undefined) add(`events.${j}.supporting_claim_id`, "This id is not in evidence_claims.");
      else if (!claim.includes(event.start.slice(0, 4))) add(`events.${j}.supporting_claim_id`, `The cited claim does not mention ${event.start.slice(0, 4)}.`);
      if (!Number.isFinite(Date.parse(event.start)) || event.start > context.cutoff) add(`events.${j}.start`, "The start must be a real date on or before the research cutoff.");
      if (event.end !== null && !(event.end >= event.start)) add(`events.${j}.end`, "The end is before the start.");
    });
  });
  return errors;
}
