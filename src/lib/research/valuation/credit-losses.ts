import type { Sql } from "../run-context";
import { runDocuments } from "../memory";

type Row = Record<string, any>;
export type ReportedLossRate = { rate: number; claim_id: string; claim: string };
export type LossHistory = { lowest: ReportedLossRate; highest: ReportedLossRate; rates: ReportedLossRate[] };

const ISSUER_ROLES = ["regulatory_filing", "company_investor_relations", "earnings_release", "earnings_presentation"];
const LOSSES = /\bnet charge[- ]?offs?\b/i;
const ONE_PRODUCT = /\b(?:personal|student|home|mortgage|auto|card|cards|consumer|commercial|small business|transferred|vintage|securiti[sz]\w*)\b/i;
const RATE = /(\d+(?:\.\d+)?)\s?%/g;
const MOVE = /\b(?:up|down|rose|fell|increase[ds]?|decrease[ds]?|grew)(?: by| of)?\s*$/i;
export const LOSS_DRIVER = /(?:^|_)(?:credit_cost|credit_loss(?:es)?_rate|net_charge_?offs?(?:_rate|_ratio)?)(?:$|_)/i;

export function reportedLossRates(claims: { id: string; claim_text: string }[]): LossHistory | null {
  const rates = claims.flatMap(({ id, claim_text }) => {
    const at = claim_text.search(LOSSES);
    if (at < 0 || !/\baverage\b[^.]{0,30}\bloans?\b|charge[- ]?off (?:rate|ratio)/i.test(claim_text)) return [];
    const found = [...claim_text.slice(at).matchAll(RATE)].find((match) => !MOVE.test(claim_text.slice(0, at + match.index)));
    if (!found || ONE_PRODUCT.test(claim_text.slice(0, at + found.index))) return [];
    const rate = Number((Number(found[1]) / 100).toFixed(6));
    return rate > 0 && rate < 0.25 ? [{ rate, claim_id: id, claim: claim_text }] : [];
  }).sort((a, b) => a.rate - b.rate);
  return rates.length ? { lowest: rates[0], highest: rates.at(-1)!, rates } : null;
}

export async function loadLossHistory(sql: Sql, runId: string): Promise<LossHistory | null> {
  const issuer = (await runDocuments(sql, runId)).filter((doc) => doc.role && ISSUER_ROLES.includes(doc.role)).map((doc) => doc.id);
  const rows = await sql`SELECT DISTINCT ec.id, ec.claim_text FROM evidence_claims ec
    JOIN evidence_links el ON el.evidence_claim_id = ec.id JOIN source_locations sl ON sl.id = el.source_location_id
    WHERE ec.research_run_id = ${runId} AND ec.review_status = 'accepted' AND ec.claim_text ~* 'net charge[- ]?off'
      AND sl.source_document_id = ANY(${issuer}::uuid[])`;
  return reportedLossRates(rows.map((row) => ({ id: String(row.id), claim_text: String(row.claim_text) })));
}

const asDecimal = (row: Row) => /\b(?:bps|basis points?)\b/i.test(row.unit) ? row.value / 10_000 : /%|percent/i.test(row.unit) && !/decimal/i.test(row.unit) ? row.value / 100 : row.value;
const percent = (rate: number) => `${Number((rate * 100).toFixed(2))}%`;

export function lossAssumptionErrors(scenarioSet: unknown, horizon: number[], history: LossHistory | null): string[] {
  if (!history) return [];
  const scenarios = (scenarioSet as { scenarios?: Row[] })?.scenarios ?? [];
  return scenarios.flatMap((scenario) => {
    const name = String(scenario.scenario_type);
    const rows = (Array.isArray(scenario.numeric_assumptions) ? scenario.numeric_assumptions as Row[] : []).filter((row) => LOSS_DRIVER.test(String(row.driver_key)));
    const keys = [...new Set(rows.map((row) => String(row.driver_key)))];
    if (keys.length > 1) return [`${name} gives the loan loss rate twice (${keys.join(", ")}). Give one driver, credit_cost: company-wide net charge-offs as a decimal of average loans.`];
    const missing = horizon.filter((year) => !rows.some((row) => Number(row.fiscal_year) === year));
    if (missing.length) return [`${name} needs credit_cost (company-wide net charge-offs as a decimal of average loans) for FY${missing.join(", FY")}.`];
    const years = rows.filter((row) => horizon.includes(Number(row.fiscal_year))).map((row) => ({ year: Number(row.fiscal_year), rate: asDecimal(row) }));
    const low = years.filter((row) => row.rate < history.lowest.rate - 1e-6);
    if (name === "base" && low.length) return [`base credit_cost is ${low.map((row) => `${percent(row.rate)} in FY${row.year}`).join(", ")}, below ${percent(history.lowest.rate)}, the lowest company-wide rate the filings report. Raise it to at least that, and lower operating_margin for the extra losses.`];
    if (name === "bear" && Math.max(...years.map((row) => row.rate)) < history.highest.rate - 1e-6) return [`bear credit_cost never reaches ${percent(history.highest.rate)}, the highest company-wide rate the filings report. Its worst year must be at least that, and operating_margin must carry the losses.`];
    return [];
  });
}

export const LOSS_RULE = "credit_loss_history lists the company-wide net charge-off rates its filings report. Give one loan loss driver per scenario, credit_cost: net charge-offs as a decimal of average loans, for every forecast year; never add credit_loss_rate beside it. The base case never goes below credit_loss_history.lowest: a young, fast-growing loan book understates its losses. The bear case's worst year is at least credit_loss_history.highest. operating_margin must already carry these losses; say in its rationale how much of revenue they take.";
