import { value, type CanonicalCode, type FilingSource, type Fundamentals, type FundamentalsOrigin, type SourceAttempt } from "@/lib/fundamentals/contracts";
import { sectorChecks, universalChecks, type Check, type Level } from "./checks";
import { companyKind, FINANCIAL_KINDS, KIND_LABELS } from "./sector";

export const MIN_CHECKS = 4;
/** Lenders and trusts skip most universal checks, so fewer are needed and their own checks count. */
export const MIN_FINANCIAL_CHECKS = 3;
export type QualityChart = { title: string; series: { name: string; points: { day: string; value: number | null }[] }[] };
export type QualityReport = {
  symbol: string;
  name: string;
  currency: string;
  score: number | null;
  band: Level | null;
  headline: string;
  detail: string;
  universal: Check[];
  sector: { label: string; checks: Check[] } | null;
  charts: QualityChart[];
  source: { origin: FundamentalsOrigin; filingSource: FilingSource | null; asOf: string | null; attempts: SourceAttempt[] };
};

export const band = (score: number): Level => (score <= 30 ? "Low" : score <= 60 ? "Medium" : score <= 80 ? "High" : "Severe");
const HEADLINES: Record<Level, string> = {
  Low: "Few warning signs in the accounts.", Medium: "A few things in the accounts deserve a look.",
  High: "Several warning signs in the accounts.", Severe: "Many warning signs in the accounts.",
};
const mean = (checks: Check[]) => (checks.length ? checks.reduce((sum, c) => sum + c.score!, 0) / checks.length : null);

export function scoreQuality(f: Fundamentals): QualityReport {
  const periods = f.annual;
  const kind = companyKind(f.sector, f.industry), financial = FINANCIAL_KINDS.includes(kind);
  const universal = universalChecks(periods, financial), extra = sectorChecks(periods, kind);
  const usable = (checks: Check[]) => checks.filter((c) => c.score !== null);
  const first = mean(usable(universal)), second = mean(usable(extra));
  const needed = financial ? MIN_FINANCIAL_CHECKS : MIN_CHECKS;
  const counted = usable(universal).length + (financial ? usable(extra).length : 0);
  const score = counted < needed || first === null ? null : Math.round(second === null ? first : first * 0.4 + second * 0.6);
  const worst = [...usable(universal), ...usable(extra)].filter((c) => c.concern).sort((a, b) => b.score! - a.score!)[0];
  const series = (name: string, code: CanonicalCode) => ({ name, points: [...periods].reverse().map((p) => ({ day: p.period_end, value: value(p, code) })) });
  return {
    symbol: f.symbol, name: f.name, currency: f.currency, score,
    band: score === null ? null : band(score),
    headline: score === null ? "There isn’t enough to score these accounts." : HEADLINES[band(score)],
    detail: score === null ? `Only ${counted} of the checks could be made, and a score needs ${needed}.` : worst?.concern ?? "No single check raised a concern.",
    universal,
    sector: extra.length ? { label: `Checks for ${KIND_LABELS[kind]}`, checks: extra } : null,
    charts: [
      { title: "Revenue and net income", series: [series("Revenue", "revenue"), series("Net income", "net_income")] },
      { title: "Cash flow", series: [series("Operating cash flow", "operating_cash_flow"), series("Free cash flow", "free_cash_flow")] },
      { title: "Receivables and inventory", series: [series("Receivables", "accounts_receivable"), series("Inventory", "inventory")] },
    ],
    source: { origin: f.primary_origin, filingSource: f.identity.filing_source, asOf: periods[0]?.period_end ?? null, attempts: f.attempts },
  };
}
