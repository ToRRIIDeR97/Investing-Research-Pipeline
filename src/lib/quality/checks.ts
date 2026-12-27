// Accounting-quality checks over annual statements. A higher score means more red flags.
import { value, type CanonicalCode, type FundamentalPeriod } from "@/lib/fundamentals/contracts";
import type { Kind } from "./sector";

export type Level = "Low" | "Medium" | "High" | "Severe";
export const LEVEL_SCORE: Record<Level, number> = { Low: 15, Medium: 45, High: 70, Severe: 90 };

export type Check = {
  key: string;
  name: string;
  value: string | null;
  level: Level | null;
  /** 0–100 red-flag points; null when the check couldn't be made. */
  score: number | null;
  why: string;
  /** Said at the top of the page when this is the worst finding. */
  concern: string | null;
};

type Periods = FundamentalPeriod[];
const at = (p: Periods, i: number, code: CanonicalCode) => (p[i] ? value(p[i], code) : null);
export const growth = (now: number | null, before: number | null) => (now === null || before === null || before <= 0 ? null : now / before - 1);
const ratio = (top: number | null, bottom: number | null) => (top === null || bottom === null || bottom <= 0 ? null : top / bottom);

/** Levels for "lower is better": below each limit in turn. */
const under = (v: number, [low, medium, high]: [number, number, number]): Level => (v < low ? "Low" : v < medium ? "Medium" : v < high ? "High" : "Severe");
/** Levels for "higher is better": at or above each limit in turn. */
const over = (v: number, [low, medium, high]: [number, number, number]): Level => (v >= low ? "Low" : v >= medium ? "Medium" : v >= high ? "High" : "Severe");

const times = (v: number) => v.toFixed(2);
const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
const points = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)} pts`;
const flagged = (level: Level) => level === "High" || level === "Severe";

function graded(key: string, name: string, v: number, format: (v: number) => string, level: Level, why: string, concern: string): Check {
  return { key, name, value: format(v), level, score: LEVEL_SCORE[level], why, concern: flagged(level) ? concern : null };
}
const unchecked = (key: string, name: string, why: string): Check => ({ key, name, value: null, level: null, score: null, why, concern: null });
/** A check with its own two or three fixed scores, as the sector rules have. */
function ruled(key: string, name: string, shown: string, score: number, why: string, concern: string): Check {
  const level: Level = score >= 70 ? "High" : score >= 45 ? "Medium" : "Low";
  return { key, name, value: shown, level, score, why, concern: score >= 55 ? concern : null };
}

function conversion(p: Periods, key: string, name: string, code: CanonicalCode, limits: [number, number, number], label: string): Check {
  const cash = at(p, 0, code), profit = at(p, 0, "net_income");
  if (cash === null || profit === null) return unchecked(key, name, `${label} or net income isn’t reported.`);
  if (profit <= 0) return unchecked(key, name, "Not meaningful: the company made no profit last year.");
  const v = cash / profit;
  return graded(key, name, v, times, over(v, limits), `${label} divided by net income. Below ${limits[1]} deserves a look.`,
    `${label} was only ${times(v)} times net income, so much of the profit hasn’t arrived as cash.`);
}

function gapCheck(p: Periods, key: string, name: string, code: CanonicalCode, against: CanonicalCode, limits: [number, number, number], why: string, concern: (gap: string) => string): Check {
  const current = at(p, 0, against);
  if (against === "operating_cash_flow" && current !== null && current <= 0) return unchecked(key, name, "Not meaningful: operating cash flow was negative.");
  const own = growth(at(p, 0, code), at(p, 1, code)), other = growth(at(p, 0, against), at(p, 1, against));
  if (own === null || other === null) return unchecked(key, name, "Needs two years of both figures, with a positive earlier year.");
  const gap = (own - other) * 100;
  return graded(key, name, gap, points, under(gap, limits), why, concern(Math.abs(gap).toFixed(0)));
}

function marginCheck(p: Periods): Check {
  const key = "gross_margin", name = "Margin against earnings";
  const now = ratio(at(p, 0, "gross_profit"), at(p, 0, "revenue")), before = ratio(at(p, 1, "gross_profit"), at(p, 1, "revenue"));
  const hasEps = at(p, 0, "diluted_eps") !== null && at(p, 1, "diluted_eps") !== null;
  const measure: CanonicalCode = hasEps ? "diluted_eps" : "net_income";
  const earnings = at(p, 0, measure), earlier = at(p, 1, measure);
  if (now === null || before === null || earnings === null || earlier === null) return unchecked(key, name, "Needs two years of gross profit, revenue and earnings.");
  const change = (now - before) * 100, word = hasEps ? "earnings per share" : "net income";
  const bad = change <= -0.5 && earnings > earlier;
  return ruled(key, name, points(change), bad ? 70 : 15, `Change in gross margin. A fall of half a point or more while ${word} rose is a flag.`,
    `${word[0].toUpperCase()}${word.slice(1)} rose while gross margin fell ${Math.abs(change).toFixed(1)} points.`);
}

export function universalChecks(p: Periods, financial: boolean): Check[] {
  const checks: Check[] = [];
  const ocf = at(p, 0, "operating_cash_flow");
  // Lenders' operating cash flow swings with deposits and loans, so its sign says little about them.
  if (!financial && ocf !== null && ocf <= 0) checks.push({ key: "cash_from_operations", name: "Cash from operations", value: "Negative", level: "High", score: LEVEL_SCORE.High,
    why: "The business used more cash than it brought in last year.", concern: "Running the business used up cash last year." });
  if (!financial) {
    checks.push(conversion(p, "cash_conversion", "Cash behind profit", "operating_cash_flow", [1, 0.8, 0.5], "Operating cash flow"));
    checks.push(conversion(p, "free_cash_conversion", "Free cash behind profit", "free_cash_flow", [0.8, 0.6, 0.3], "Free cash flow"));
  }
  const profit = at(p, 0, "net_income"), assets = at(p, 0, "total_assets"), prior = at(p, 1, "total_assets");
  if (profit === null || ocf === null || assets === null || prior === null) checks.push(unchecked("accruals", "Profit not yet in cash", "Needs net income, operating cash flow and two years of total assets."));
  else {
    const v = ratio(profit - ocf, (assets + prior) / 2);
    checks.push(v === null ? unchecked("accruals", "Profit not yet in cash", "Total assets aren’t positive.")
      : graded("accruals", "Profit not yet in cash", v, percent, under(v, [0, 0.05, 0.1]), "Net income less operating cash flow, over average total assets (accruals).",
        `Accruals are ${percent(v)} of assets, so reported profit leans on estimates.`));
  }
  checks.push(gapCheck(p, "receivables", "Receivables against sales", "accounts_receivable", "revenue", [5, 10, 20], "How much faster money owed by customers grew than sales.",
    (gap) => `Receivables grew ${gap} points faster than sales last year. That can mean sales were booked early.`));
  if (!financial) {
    checks.push(gapCheck(p, "inventory", "Inventory against sales", "inventory", "revenue", [5, 10, 20], "How much faster stock on hand grew than sales.",
      (gap) => `Inventory grew ${gap} points faster than sales, which can end in markdowns.`));
    checks.push(marginCheck(p));
    const capex = at(p, 0, "capital_expenditures"), worn = at(p, 0, "depreciation_amortization");
    const v = capex === null ? null : ratio(Math.abs(capex), worn);
    checks.push(v === null ? unchecked("capex", "Reinvestment", "Needs capital spending and depreciation.")
      : graded("capex", "Reinvestment", v, times, over(v, [1, 0.7, 0.4]), "Capital spending over depreciation. Below 0.7 the asset base may be wearing out.",
        `Capital spending was only ${times(v)} times depreciation.`));
  }
  checks.push(gapCheck(p, "debt", "Debt against cash flow", "total_debt", "operating_cash_flow", [5, 15, 30], "How much faster debt grew than operating cash flow.",
    (gap) => `Debt grew ${gap} points faster than the cash that has to repay it.`));
  return checks;
}

const share = (v: number) => `${(v * 100).toFixed(0)}%`;

function capexCheck(p: Periods, high: number): Check {
  const capex = at(p, 0, "capital_expenditures"), worn = at(p, 0, "depreciation_amortization");
  const v = capex === null ? null : ratio(Math.abs(capex), worn);
  return v === null ? unchecked("sector_capex", "Spending against wear", "Needs capital spending and depreciation.")
    : ruled("sector_capex", "Spending against wear", times(v), v < 0.7 ? high : 20, "Capital spending over depreciation, with 0.7 as the line.", "Capital spending is low against depreciation.");
}
function debtCheck(p: Periods, limit: number): Check {
  const v = ratio(at(p, 0, "total_debt"), at(p, 0, "operating_cash_flow"));
  return v === null ? unchecked("debt_cover", "Years of cash to repay debt", "Needs debt and positive operating cash flow.")
    : ruled("debt_cover", "Years of cash to repay debt", times(v), v > limit ? 70 : 25, `Debt over operating cash flow. Above ${limit} is heavy.`, `Debt is ${times(v)} times a year’s operating cash flow.`);
}
function days(p: Periods, key: string, name: string, code: CanonicalCode, against: CanonicalCode, limit: number): Check {
  const v = ratio(at(p, 0, code), at(p, 0, against));
  return v === null ? unchecked(key, name, "The figures for this aren’t reported.")
    : ruled(key, name, `${Math.round(v * 365)} days`, v * 365 > limit ? 60 : 25, `Above ${limit} days is slow.`, `${name} are ${Math.round(v * 365)}, above ${limit}.`);
}
/** `[a's growth] − [b's growth]` in points, or null. */
function gapPoints(p: Periods, a: CanonicalCode, b: CanonicalCode) {
  const x = growth(at(p, 0, a), at(p, 1, a)), y = growth(at(p, 0, b), at(p, 1, b));
  return x === null || y === null ? null : (x - y) * 100;
}
function faster(p: Periods, key: string, name: string, a: CanonicalCode, b: CanonicalCode, score: (gap: number) => number, why: string, concern: string): Check {
  const gap = gapPoints(p, a, b);
  return gap === null ? unchecked(key, name, "Needs two years of both figures.") : ruled(key, name, points(gap), score(gap), why, concern);
}

export function sectorChecks(p: Periods, kind: Kind): Check[] {
  if (kind === "bank") {
    const leverage = ratio(at(p, 0, "total_liabilities"), at(p, 0, "total_assets")), cost = growth(at(p, 0, "interest_expense"), at(p, 1, "interest_expense"));
    return [
      faster(p, "profit_vs_revenue", "Profit against revenue", "net_income", "revenue", (g) => (g > 10 ? 70 : 25), "How much faster net income grew than revenue.", "Net income is growing much faster than revenue."),
      leverage === null ? unchecked("leverage", "Leverage", "Needs total liabilities and assets.")
        : ruled("leverage", "Leverage", share(leverage), leverage > 0.92 ? 65 : 25, "Liabilities over assets. Above 92% is high for a bank.", "The bank is highly leveraged."),
      cost === null ? unchecked("funding_cost", "Funding costs", "Needs two years of interest expense.")
        : ruled("funding_cost", "Funding costs", percent(cost), cost > 0.2 ? 60 : 20, "Growth in interest expense. Above 20% squeezes margins.", "Funding costs are rising quickly."),
    ];
  }
  if (kind === "oil_gas") {
    const intensity = ratio(at(p, 0, "ppe_net"), at(p, 0, "revenue"));
    return [capexCheck(p, 70),
      intensity === null ? unchecked("asset_intensity", "Assets per dollar of sales", "Needs property and equipment and revenue.")
        : ruled("asset_intensity", "Assets per dollar of sales", times(intensity), intensity > 1.5 ? 55 : 25, "Property and equipment over revenue.", "The asset base is large against revenue."),
      debtCheck(p, 3)];
  }
  if (kind === "software") {
    const sbc = ratio(at(p, 0, "share_based_compensation"), at(p, 0, "operating_cash_flow"));
    return [
      sbc === null ? unchecked("stock_pay", "Pay in shares", "Needs share-based pay and positive operating cash flow.")
        : ruled("stock_pay", "Pay in shares", share(sbc), sbc > 0.3 ? 75 : sbc > 0.2 ? 55 : 20, "Share-based pay over operating cash flow. Above 20% flatters cash flow.",
          `Share-based pay is ${share(sbc)} of operating cash flow.`),
      faster(p, "deferred_revenue", "Money paid in advance", "deferred_revenue", "revenue", (g) => (g < -10 ? 60 : 25), "Growth of deferred revenue against revenue.", "Advance payments are growing much more slowly than revenue."),
      faster(p, "selling_costs", "Selling and admin costs", "selling_general_administrative", "revenue", (g) => (g > 10 ? 60 : 25), "How much faster these costs grew than revenue.", "Selling and admin costs are growing much faster than revenue."),
    ];
  }
  if (kind === "retail") {
    const inventory = gapPoints(p, "inventory", "revenue"), margin = ratio(at(p, 0, "gross_profit"), at(p, 0, "revenue"));
    return [
      faster(p, "retail_inventory", "Stock building up", "inventory", "revenue", (g) => (g > 10 ? 70 : g > 5 ? 45 : 20), "How much faster inventory grew than sales.", "Inventory is growing faster than sales."),
      faster(p, "retail_receivables", "Money owed building up", "accounts_receivable", "revenue", (g) => (g > 10 ? 70 : 25), "How much faster receivables grew than sales.", "Receivables are growing faster than sales."),
      inventory === null || margin === null ? unchecked("markdowns", "Delayed markdowns", "Needs gross margin and two years of inventory.")
        : ruled("markdowns", "Delayed markdowns", share(margin), margin > 0.4 && inventory > 10 ? 65 : 20, "A high gross margin while stock piles up.", "Margins look strong while stock piles up, so markdowns may be coming."),
    ];
  }
  if (kind === "industrial") return [days(p, "inventory_days", "Inventory days", "inventory", "cost_of_revenue", 120), days(p, "receivable_days", "Receivable days", "accounts_receivable", "revenue", 90), capexCheck(p, 65)];
  if (kind === "reit") {
    const ocf = at(p, 0, "operating_cash_flow"), paid = at(p, 0, "dividends_paid"), capex = at(p, 0, "capital_expenditures");
    const cover = ocf === null || paid === null || paid === 0 ? null : ocf / Math.abs(paid);
    const left = ocf === null || capex === null ? null : ocf - Math.abs(capex);
    return [
      cover === null ? unchecked("dividend_cover", "Dividend cover", "Needs operating cash flow and dividends paid.")
        : ruled("dividend_cover", "Dividend cover", times(cover), cover < 1 ? 75 : 20, "Operating cash flow over dividends paid.", "Operating cash flow doesn’t cover the dividend."),
      left === null ? unchecked("cash_after_capex", "Cash after spending", "Needs operating cash flow and capital spending.")
        : ruled("cash_after_capex", "Cash after spending", left < 0 ? "Negative" : "Positive", left < 0 ? 70 : 20, "Operating cash flow less capital spending.", "Nothing is left after capital spending."),
      debtCheck(p, 5),
    ];
  }
  return [];
}
