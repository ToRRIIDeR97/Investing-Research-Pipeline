// Arithmetic checks every filing reader runs. A period is used only when its balance sheet balances and nothing fails.
import { value, type CanonicalCode, type FundamentalPeriod } from "../contracts";
import type { Statements } from "../periods";

export type CheckName = "balance" | "gross_profit" | "subtotals" | "positive" | "scale";
export type Check = { name: CheckName; status: "pass" | "fail" | "not_applicable"; detail: string | null };
export type PeriodChecks = { period_end: string; period: "annual" | "quarterly"; checks: Check[]; accepted: boolean };

/** Totals a reader knows that have no canonical code: equity including minority interests, keyed by period end. */
export type BalanceTotals = Record<string, { total_equity?: number | null } | undefined>;

const TOLERANCE = 0.005;
/** A unit mistake is a factor of a thousand; growth alone doesn't move these lines 500 times in a year. */
const SCALE_JUMP = 500;

const near = (a: number, b: number, scale = Math.max(Math.abs(a), Math.abs(b))) => Math.abs(a - b) <= TOLERANCE * scale;
const result = (name: CheckName, failures: string[], tested: number): Check =>
  ({ name, status: failures.length ? "fail" : tested ? "pass" : "not_applicable", detail: failures.join("; ") || null });

const PARTS: [CanonicalCode, CanonicalCode][] = [
  ["total_current_assets", "total_assets"], ["cash_and_equivalents", "total_assets"], ["accounts_receivable", "total_assets"],
  ["inventory", "total_assets"], ["ppe_net", "total_assets"], ["goodwill", "total_assets"], ["intangible_assets", "total_assets"],
  ["total_current_liabilities", "total_liabilities"], ["total_debt", "total_liabilities"], ["current_debt", "total_liabilities"],
  ["long_term_debt", "total_liabilities"], ["gross_profit", "revenue"],
];

function balance(period: FundamentalPeriod, totalEquity: number | null): Check {
  const assets = value(period, "total_assets"), liabilities = value(period, "total_liabilities");
  const equity = totalEquity ?? value(period, "stockholders_equity");
  if (assets === null || liabilities === null || equity === null) return result("balance", [], 0);
  return result("balance", near(liabilities + equity, assets, Math.abs(assets)) ? [] : ["assets don’t equal liabilities plus equity"], 1);
}

function grossProfit(period: FundamentalPeriod): Check {
  const revenue = value(period, "revenue"), cost = value(period, "cost_of_revenue"), gross = value(period, "gross_profit");
  if (revenue === null || cost === null || gross === null) return result("gross_profit", [], 0);
  return result("gross_profit", near(revenue - cost, gross, Math.abs(revenue)) ? [] : ["revenue less cost of sales isn’t the gross profit"], 1);
}

function subtotals(period: FundamentalPeriod): Check {
  const failures: string[] = [];
  let tested = 0;
  for (const [part, total] of PARTS) {
    const p = value(period, part), t = value(period, total);
    if (p === null || t === null) continue;
    tested++;
    if (p > t + TOLERANCE * Math.abs(t)) failures.push(`${part.replace(/_/g, " ")} is larger than ${total.replace(/_/g, " ")}`);
  }
  return result("subtotals", failures, tested);
}

function positive(period: FundamentalPeriod): Check {
  const failures: string[] = [];
  let tested = 0;
  for (const code of ["revenue", "total_assets"] as const) {
    const v = value(period, code);
    if (v === null) continue;
    tested++;
    if (!(v > 0)) failures.push(`${code.replace("_", " ")} isn’t positive`);
  }
  return result("positive", failures, tested);
}

function scale(period: FundamentalPeriod, neighbours: FundamentalPeriod[]): Check {
  const failures: string[] = [];
  let tested = 0;
  for (const code of ["revenue", "total_assets"] as const) {
    for (const other of neighbours) {
      const a = value(period, code), b = value(other, code);
      if (a === null || b === null || a <= 0 || b <= 0) continue;
      tested++;
      if (a / b >= SCALE_JUMP || b / a >= SCALE_JUMP) failures.push(`${code.replace("_", " ")} is ${SCALE_JUMP} times or more apart from ${other.period_end}, so a unit is probably wrong`);
    }
  }
  return result("scale", failures, tested);
}

export function checkPeriod(period: FundamentalPeriod, neighbours: FundamentalPeriod[], totalEquity: number | null = null): Check[] {
  return [balance(period, totalEquity), grossProfit(period), subtotals(period), positive(period), scale(period, neighbours)];
}

export const passes = (checks: Check[]) => checks.some((c) => c.name === "balance" && c.status === "pass") && checks.every((c) => c.status !== "fail");

/** Drops the periods that fail, and reports what was checked for every period. Lists are newest first, as the contract says. */
export function checkStatements(statements: Statements, totals: BalanceTotals = {}): { statements: Statements; periods: PeriodChecks[] } {
  const periods: PeriodChecks[] = [];
  const keep = (list: FundamentalPeriod[], kind: PeriodChecks["period"]) => list.filter((period, i) => {
    const checks = checkPeriod(period, [list[i - 1], list[i + 1]].filter(Boolean), totals[period.period_end]?.total_equity ?? null);
    const accepted = passes(checks);
    periods.push({ period_end: period.period_end, period: kind, checks, accepted });
    return accepted;
  });
  return { statements: { currency: statements.currency, annual: keep(statements.annual, "annual"), quarterly: keep(statements.quarterly, "quarterly") }, periods };
}
