import { filedInputs, filedObservations, SHARES, type FiledFacts } from "@/lib/research/scoring/filed-facts";
import { buildScenarioStatements, equityBridge, historyRatios, solve } from "@/lib/research/valuation/engine";
import { driverSchedule, ronicDefault } from "@/lib/research/valuation/v2";
import { calculateValuationSchedule } from "@/lib/research/valuation/schedules";
import { equityRiskPremiumAt } from "@/lib/research/valuation/cost-of-capital";
import type { SplitEvent } from "@/lib/market-data/price-history";
import type { SectorInfo } from "./sic";
import { totalDebt, yearlyInterest, type BriefFacts } from "./brief-facts";

type Num = number | null;
export type BriefPeriod = { label: string; revenue: Num; growth: Num; margin: Num; net_income: Num; free_cash_flow: Num };
export type BriefSignal = { tone: "good" | "bad"; text: string };
export type BriefRange = { low: number; base: number; high: number; capped: "above" | "below" | null; text: string };
export type BriefVerdict = "demanding" | "in_line" | "undemanding" | "unknown";
export type QuantBrief = {
  status: "complete" | "partial" | "unavailable";
  reason: string | null;
  through: string | null;
  verdict: { key: BriefVerdict; title: string; line: string };
  implied: { kind: "growth" | "margin" | "return"; range: BriefRange; actual: { label: string; value: number }[] } | null;
  discount_rate: number;
  rate_basis?: string;
  margin_label: "Operating margin" | "Pretax margin";
  periods: BriefPeriod[];
  net_cash: Num;
  market_cap: Num;
  signals: BriefSignal[];
  gaps: string[];
};

export const DEFAULT_DISCOUNT_RATE = 0.1;
export const RATE_STEP = 0.01;
const TERMINAL_GROWTH = 0.025, FADE_YEARS = 5, YEARS = 5;
const GROWTH_RANGE = [-0.3, 0.6] as const, MARGIN_RANGE = [0.001, 0.6] as const;
const STALE_DAYS = 200, MIN_CAP_TO_BOOK = 0.05, MIN_INTEREST_SHARE = 0.003;
const DAY = 86_400_000;

const LOAN_SPREAD = 0.015, LOAN_TAX_RELIEF = 0.21, MAX_DEBT_WEIGHT = 0.5, MIN_MARKET_RATE = 0.06, TREASURY_RANGE = [0.001, 0.2] as const;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const pct = (value: number) => `${value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(1)}%`;

const aYearApart = (before: string, after: string) => Math.abs((Date.parse(after) - Date.parse(before)) / DAY - 365) <= 12;
const fiscalLabel = (end: string) => `FY${new Date(Date.parse(end) - 10 * DAY).getUTCFullYear()}`;
const REVENUES = ["us-gaap:Revenues", "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax"];
const NET_REVENUE = "us-gaap:RevenuesNetOfInterestExpense";

function lenderRevenue(filed: FiledFacts): FiledFacts {
  const newest = (name: string) => filed.facts[name]?.at(-1)?.[1] ?? "";
  if (!newest(NET_REVENUE) || REVENUES.some((name) => newest(name) > newest(NET_REVENUE))) return filed;
  return { ...filed, facts: Object.fromEntries(Object.entries(filed.facts).filter(([name]) => !REVENUES.includes(name))) };
}

export function marketRate(input: { treasury: Num; day: string; marketCap: number; debt: number; companySpread: number }): { rate: number; basis: string } | null {
  const { treasury, marketCap, debt } = input, premium = equityRiskPremiumAt(new Date(`${input.day}T23:59:59Z`));
  if (treasury === null || !(treasury >= TREASURY_RANGE[0] && treasury <= TREASURY_RANGE[1]) || !premium || !(marketCap > 0)) return null;
  const equity = treasury + premium.rate + input.companySpread, weight = Math.min(MAX_DEBT_WEIGHT, Math.max(0, debt) / (Math.max(0, debt) + marketCap));
  const loans = Math.min(equity, treasury + LOAN_SPREAD) * (1 - LOAN_TAX_RELIEF);
  const rate = Number(Math.max(MIN_MARKET_RATE, equity * (1 - weight) + loans * weight).toFixed(4));
  return { rate, basis: `The ${pct(rate)} rate is the 10-year Treasury yield (${pct(treasury)}) plus the extra return the stock market pays for risk (${pct(premium.rate)}, end of ${premium.as_of.slice(0, 4)})${
    Math.abs(input.companySpread) >= 0.0005 ? `, ${input.companySpread > 0 ? "plus" : "minus"} ${pct(Math.abs(input.companySpread))} for this company's quality` : ""}${weight >= 0.005 ? `, with ${pct(weight)} of the business funded by cheaper debt` : ""}.` };
}

function periodTable(filed: FiledFacts) {
  const inputs = filedInputs(filed);
  if (!inputs) return null;
  const profits = new Map(filedObservations(filed).filter((row) => ["us_gaap_NetIncomeLoss", "ifrs_full_ProfitLoss"].includes(row.metric_key))
    .map((row) => [`${row.periodicity}|${row.period_end}`, Number((row.value_numeric / 1e6).toFixed(1))]));
  const cell = (row: unknown[] | undefined, key: string): Num => {
    if (key === "net_income") return row ? profits.get(`${row[2] === null ? "annual" : "quarterly"}|${row[0]}`) ?? null : null;
    const value = row?.[inputs.columns.indexOf(key)];
    return finite(value) ? value : null;
  };
  const annual = inputs.annual.filter((row) => cell(row, "revenue") !== null);
  const last = annual.at(-1);
  if (!last) return null;
  const since = inputs.quarterly.filter((row) => String(row[0]) > String(last[0]) && cell(row, "revenue") !== null);
  const before = since.map((row) => inputs.quarterly.find((prior) => aYearApart(String(prior[0]), String(row[0]))));
  const sum = (rows: (unknown[] | undefined)[], key: string): Num => {
    const values = rows.map((row) => cell(row, key));
    return values.every(finite) ? values.reduce((total: number, value) => total + value!, 0) : null;
  };
  const trailing = (key: string): Num => {
    const year = cell(last, key), now = sum(since, key), then = sum(before, key);
    return year === null || now === null || then === null ? null : year + now - then;
  };
  const now = sum(since, "revenue"), then = sum(before, "revenue");
  return { inputs, cell, annual, last, since, trailing, yearToDate: since.length && now !== null && then !== null && then > 0 ? now / then - 1 : null,
    through: String((since.at(-1) ?? last)[0]) };
}

function splitAdjusted(filed: FiledFacts, splits: SplitEvent[]) {
  const cells = (filed.facts[SHARES] ?? []).map(([start, end, value, filedOn]) => ({ end, days: start ? (Date.parse(end) - Date.parse(start)) / DAY : 0,
    shares: splits.filter((split) => split.ex_day > filedOn && split.ratio > 0).reduce((total, split) => total * split.ratio, value) / 1e6 })).filter((cell) => cell.shares > 0);
  const years = cells.filter((cell) => cell.days > 340);
  const newest = [...cells].sort((a, b) => a.end.localeCompare(b.end) || b.days - a.days).at(-1) ?? null;
  const first = years[0], last = years.at(-1);
  const gap = first && last ? (Date.parse(last.end) - Date.parse(first.end)) / (365.25 * DAY) : 0;
  return { shares: newest?.shares ?? null, yearly_change: gap >= 1.5 ? (last!.shares / first!.shares) ** (1 / gap) - 1 : null };
}

function tangibleBook(filed: FiledFacts): { value: number; equity: number; deposits: Num; assets: Num } | null {
  const equity = filed.facts["us-gaap:StockholdersEquity"]?.at(-1);
  if (!equity) return null;
  const near = (name: string): Num => {
    const found = (filed.facts[name] ?? []).filter(([, end]) => end <= equity[1] && Date.parse(equity[1]) - Date.parse(end) < 400 * DAY).at(-1);
    return found ? found[2] / 1e6 : null;
  };
  const value = equity[2] / 1e6;
  return { value: value - (near("us-gaap:Goodwill") ?? 0) - (near("us-gaap:IntangibleAssetsNetExcludingGoodwill") ?? 0) - (near("us-gaap:PreferredStockValue") ?? 0),
    equity: value, deposits: near("us-gaap:Deposits"), assets: near("us-gaap:Assets") };
}

function rangeOf(at: (rate: number) => { value: Num; capped: BriefRange["capped"] }, rate: number, limits: readonly [number, number]): BriefRange | null {
  const [low, base, high] = [rate - RATE_STEP, rate, rate + RATE_STEP].map(at);
  if (base.value === null && base.capped === null) return null;
  const fill = (point: typeof base) => point.value ?? (point.capped === "above" ? limits[1] : limits[0]);
  const ends = [low, high].sort((a, b) => fill(a) - fill(b)), said = (point: typeof base) => point.capped === "above" ? `over ${pct(fill(point))}` : point.capped === "below" ? `under ${pct(fill(point))}` : pct(fill(point));
  const text = said(ends[0]) === said(ends[1]) ? said(ends[0]) : `${said(ends[0])} to ${said(ends[1])}`;
  return { low: fill(low), base: fill(base), high: fill(high), capped: base.capped, text };
}

function compare(range: BriefRange, actual: number[]): BriefVerdict {
  if (!actual.length) return "unknown";
  if (range.capped === "above") return "demanding";
  if (range.capped === "below") return "undemanding";
  const low = Math.min(range.low, range.high), high = Math.max(range.low, range.high);
  return low > Math.max(...actual) ? "demanding" : high < Math.min(...actual) ? "undemanding" : "in_line";
}

export type BriefInput = {
  facts: BriefFacts | null; price: number; priceDay: string; currency: string; sector: SectorInfo; splits: SplitEvent[];
  discountRate: Num; stage: Num; reason: string | null; modelValue?: Num; treasuryYield?: Num;
};
export type BriefValuer = {
  kind: "cash_flow"; start: { growth: number[]; margin: number; margins: number[] };
  value: (growth: number, marginInYearFive: number) => number;
} | { kind: "return"; start: { returns: number[] }; value: (returnOnEquity: number) => number };

export const buildQuantBrief = (input: BriefInput): QuantBrief => buildBriefModel(input).brief;

export function buildBriefModel(input: BriefInput): { brief: QuantBrief; valuer: BriefValuer | null } {
  let rate = input.discountRate ?? DEFAULT_DISCOUNT_RATE;
  let rateBasis: string | null = null;
  const empty = (reason: string) => ({ valuer: null, brief: {
    status: "unavailable", reason, through: null, verdict: { key: "unknown", title: "No brief for this company", line: reason }, implied: null,
    discount_rate: rate, margin_label: "Operating margin", periods: [], net_cash: null, market_cap: null, signals: [], gaps: [],
  } satisfies QuantBrief });
  if (!input.facts) return empty(input.reason ?? "The company's filed figures could not be read; try Refresh later.");
  const { annual_form } = input.facts, filed = lenderRevenue(input.facts.filed);
  if (filed.currency !== input.currency) return empty(`Statements are in ${filed.currency} but the listing trades in ${input.currency}.`);
  const table = periodTable(filed);
  if (!table) return empty("The filings hold no annual revenue figure that code can read.");

  const { inputs, cell, annual, last, trailing } = table;
  const profitKey = trailing("operating_income") !== null ? "operating_income" as const : "pretax_income" as const;
  const marginOf = (profit: Num, revenue: Num) => profit !== null && revenue !== null && revenue > 0 ? profit / revenue : null;
  const cashFlow = (operating: Num, capex: Num) => operating !== null && capex !== null ? operating - Math.abs(capex) : null;
  const periods: BriefPeriod[] = annual.slice(-4).map((row) => {
    const prior = annual.find((other) => aYearApart(String(other[0]), String(row[0]))), revenue = cell(row, "revenue"), was = cell(prior, "revenue");
    return { label: fiscalLabel(String(row[0])), revenue, growth: revenue !== null && was !== null && was > 0 ? revenue / was - 1 : null, margin: marginOf(cell(row, profitKey), revenue),
      net_income: cell(row, "net_income"), free_cash_flow: cashFlow(cell(row, "operating_cash_flow"), cell(row, "capital_expenditures")) };
  });
  const revenue = trailing("revenue"), profit = trailing(profitKey), trailingMargin = marginOf(profit, revenue);
  const margin = trailingMargin !== null && trailingMargin <= 1 ? trailingMargin : null;
  const netIncome = trailing("net_income"), freeCash = cashFlow(trailing("operating_cash_flow"), trailing("capital_expenditures"));
  if (table.since.length) periods.push({ label: "Last 12 months", revenue, growth: null, margin, net_income: netIncome, free_cash_flow: freeCash });

  const lastYear = periods.findLast((period) => period.label.startsWith("FY"))!;
  const recent = table.yearToDate ?? lastYear.growth;
  const oldest = annual.slice(-4)[0], years = Math.round((Date.parse(String(last[0])) - Date.parse(String(oldest[0]))) / (365.25 * DAY));
  const average = years >= 2 && cell(oldest, "revenue")! > 0 && cell(last, "revenue")! > 0 ? (cell(last, "revenue")! / cell(oldest, "revenue")!) ** (1 / years) - 1 : null;
  const { shares, yearly_change: shareChange } = splitAdjusted(filed, input.splits);
  const marketCap = shares === null ? null : shares * input.price;
  const book = tangibleBook(filed), bridge = equityBridge(inputs);
  const owed = totalDebt(filed), debt = owed?.value ?? 0;
  const bridgeDebt = bridge ? ["long_term_debt", "current_debt", "other_borrowings", ...(owed?.includes_leases ? ["finance_lease_liabilities"] : [])]
    .reduce((total, key) => total + (bridge.components[key] ?? 0), 0) : 0;
  const cash = bridge ? (bridge.components.cash_and_equivalents ?? 0) + (bridge.components.marketable_securities ?? 0) : null;
  const financial = input.sector.sector === "Financial Services" || (book?.deposits && book.assets ? book.deposits / book.assets >= 0.3 : false);
  const hiddenDebt = !owed && (yearlyInterest(filed) ?? 0) > Math.max(cell(last, "revenue")!, 0) * MIN_INTEREST_SHARE;
  const market = financial || marketCap === null ? null : marketRate({ treasury: input.treasuryYield ?? null, day: input.priceDay, marketCap,
    debt: profitKey === "operating_income" ? debt : 0, companySpread: rate - DEFAULT_DISCOUNT_RATE });
  if (market) ({ rate, basis: rateBasis } = market);
  const netCash = financial || cash === null || hiddenDebt ? null : cash - debt;

  const gaps: string[] = [];
  let valuer: BriefValuer | null = null;
  let implied: QuantBrief["implied"] = null, withheld: string | null = null;
  const growthActual = [...(recent !== null ? [{ label: table.yearToDate !== null ? "This year so far" : "Last fiscal year", value: recent }] : []),
    ...(average !== null ? [{ label: `Average of the last ${years} years`, value: average }] : [])];

  if (annual_form === "20-F") withheld = "This is a foreign filer, and code can't tell how many ordinary shares one listed share stands for.";
  else if (shares === null || marketCap === null) withheld = "The filings hold no diluted share count that code can read.";
  else if (book && book.equity > 0 && marketCap < book.equity * MIN_CAP_TO_BOOK) withheld = "The filed share count doesn't fit this listing; it may count another share class.";
  else if (/REIT/.test(input.sector.industry)) withheld = "Property trusts are priced on funds from operations, which this brief doesn't calculate.";
  else if (financial) {
    if (!book || book.value <= 0) withheld = "Tangible book value is zero or negative, so the return the price needs can't be calculated.";
    else {
      const need = (r: number) => ({ value: TERMINAL_GROWTH + (marketCap / book.value) * (r - TERMINAL_GROWTH), capped: null });
      const tangible = book.value;
      valuer = { kind: "return", start: { returns: netIncome !== null ? [netIncome / tangible] : [] },
        value: (earned) => tangible * (earned - TERMINAL_GROWTH) / (rate - TERMINAL_GROWTH) / shares };
      implied = { kind: "return", range: rangeOf(need, rate, [0, 1])!, actual: netIncome !== null ? [{ label: "Last 12 months", value: netIncome / book.value }] : [] };
    }
  } else {
    const ratios = historyRatios(inputs);
    if (revenue === null || revenue <= 0 || margin === null) withheld = "The filings hold no profit figure for the last 12 months that code can read.";
    else if (ratios.capex_to_revenue === null || ratios.da_to_revenue === null) withheld = "Capital spending or depreciation isn't tagged in the filings, so cash flow can't be calculated.";
    else if (hiddenDebt && profitKey === "operating_income") withheld = "The company pays interest, but its total debt isn't tagged in the filings, so the value left for shareholders can't be calculated.";
    else if (!bridge) withheld = "The filings hold no balance sheet that code can read.";
    else {
      const start = Number(last[1]);
      const statements = (growth: number, at: number, from = at) => buildScenarioStatements({ baseRevenue: revenue, baseYear: start, ratios,
        drivers: Array.from({ length: YEARS }, (_, i) => ({ fiscal_year: start + 1 + i, revenue_growth: growth, operating_margin: from + (at - from) * (i + 1) / YEARS })) });
      const pace = Math.max(0.03, Math.min(0.25, recent ?? average ?? 0.05));
      const ronic = Math.max(TERMINAL_GROWTH + 0.02, ronicDefault({ historyRoic: null, baseStatements: statements(pace, Math.max(margin, 0.02)), discountRate: rate }).ronic);
      const net = bridge.amount + bridgeDebt - (profitKey === "pretax_income" ? 0 : debt);
      const perShare = (growth: number, at: number, r: number, from = at) => calculateValuationSchedule(driverSchedule(statements(growth, at, from), "base",
        { set: "base", discount_rate: r, terminal_growth: TERMINAL_GROWTH, ronic, fade_years: FADE_YEARS, rationale: "Price-implied expectations" },
        { bridge: net, shares, currency: filed.currency, timing: { valuation_date: input.priceDay, first_year_fraction: 0.5, first_year_reported_cash_flow: 0, reported_basis: "none" }, sourceNotes: ["Filed facts only."], bridgeExplanation: "Latest filed balance sheet." })).value_per_share;
      valuer = { kind: "cash_flow", start: { growth: growthActual.map((item) => item.value), margin, margins: periods.map((period) => period.margin).filter(finite) },
        value: (growth, at) => perShare(growth, at, rate, margin) };
      const find = (value: (x: number, r: number) => number, [low, high]: readonly [number, number]) => (r: number) => {
        const x = solve((guess) => value(guess, r), low, high, input.price);
        return { value: x, capped: x !== null ? null : value(high, r) < input.price ? "above" as const : value(low, r) > input.price ? "below" as const : null };
      };
      if (margin > 0) {
        const range = rangeOf(find((growth, r) => perShare(growth, margin, r), GROWTH_RANGE), rate, GROWTH_RANGE);
        if (range) implied = { kind: "growth", range, actual: growthActual };
      } else {
        const range = rangeOf(find((at, r) => perShare(pace, at, r), MARGIN_RANGE), rate, MARGIN_RANGE);
        if (range) implied = { kind: "margin", range, actual: [{ label: "Last 12 months", value: margin }] };
      }
      if (!implied) withheld = "No single growth or margin figure explains today's price.";
      if (profitKey === "pretax_income") gaps.push("Operating income isn't tagged, so pretax income is used; it is already after interest, so debt isn't subtracted again.");
    }
  }

  const key = implied ? compare(implied.range, implied.actual.map((item) => item.value)) : "unknown";
  const what = implied?.kind === "growth" ? "revenue growth" : implied?.kind === "margin" ? `${profitKey === "operating_income" ? "an operating" : "a pretax"} margin` : "a return on tangible equity";
  const limit = implied?.range.capped === "above" ? `more than ${pct(implied.range.base)}` : implied?.range.capped === "below" ? `less than ${pct(implied.range.base)}` : `about ${pct(implied?.range.base ?? 0)}`;
  const facts = implied?.actual.map((item) => `${pct(item.value)} ${item.label[0].toLowerCase()}${item.label.slice(1)}`).join(" and ");
  const verdict: QuantBrief["verdict"] = {
    key,
    title: { demanding: "The price needs more than the company has delivered", in_line: "The price is roughly in line with what the company has delivered",
      undemanding: "The price needs less than the company has delivered", unknown: "What the price needs isn't known" }[key],
    line: implied ? `To return ${pct(rate)} a year from today's price, the company needs ${what} of ${limit}${implied.kind === "growth" ? ` for ${YEARS} years at today's margin` : implied.kind === "margin" ? ` from next year on, at recent growth` : " over the long run"}${facts ? `, against ${facts}` : ""}.`
      : withheld ?? "The filings don't hold enough to work this out.",
  };

  const signals: BriefSignal[] = [];
  const say = (tone: BriefSignal["tone"], text: string) => signals.push({ tone, text });
  if (table.yearToDate !== null && lastYear.growth !== null && Math.abs(table.yearToDate - lastYear.growth) >= 0.03) {
    const faster = table.yearToDate > lastYear.growth;
    say(faster ? "good" : "bad", `Revenue growth has ${faster ? "picked up to" : "slowed to"} ${pct(table.yearToDate)} this year, from ${pct(lastYear.growth)} in ${lastYear.label}.`);
  } else if (recent !== null && recent < 0) say("bad", `Revenue is falling: ${pct(recent)} ${table.yearToDate !== null ? "this year so far" : `in ${lastYear.label}`}.`);
  const marginName = profitKey === "operating_income" ? "Operating margin" : "Pretax margin";
  const earlier = table.since.length ? lastYear.margin : periods.at(-2)?.margin ?? null;
  if (margin !== null && margin <= 0) say("bad", `The company is losing money: ${marginName.toLowerCase()} is ${pct(margin)}.`);
  else if (margin !== null && earlier !== null && Math.abs(margin - earlier) >= 0.01) {
    say(margin > earlier ? "good" : "bad", `${marginName} has ${margin > earlier ? "risen" : "fallen"} to ${pct(margin)}, from ${pct(earlier)} in ${table.since.length ? lastYear.label : periods.at(-2)!.label}.`);
  }
  if (!financial && freeCash !== null && netIncome !== null) {
    if (freeCash < 0) say("bad", "The business used more cash than it brought in over the last 12 months.");
    else if (netIncome > 0 && freeCash < netIncome * 0.05) say("bad", "Almost none of the profit turned into free cash flow over the last 12 months.");
    else if (netIncome > 0 && freeCash < netIncome * 0.6) say("bad", `Only ${Math.round((freeCash / netIncome) * 100)}% of profit turned into free cash flow over the last 12 months.`);
    else if (netIncome > 0 && freeCash >= netIncome * 0.9) say("good", freeCash > netIncome * 2 ? "Free cash flow is more than twice net income." : `Profit is backed by cash: free cash flow is ${Math.round((freeCash / netIncome) * 100)}% of net income.`);
  }
  const depreciation = trailing("depreciation_amortization");
  if (netCash !== null && netCash > 0 && owed) say("good", "It holds more cash and short-term investments than debt.");
  else if (netCash !== null && netCash < 0 && profitKey === "operating_income" && profit !== null && depreciation !== null) {
    const earnings = profit + Math.abs(depreciation);
    if (earnings <= 0) say("bad", "It has net debt and no operating earnings to cover it.");
    else if (-netCash / earnings > 3) say("bad", `Net debt is ${(-netCash / earnings).toFixed(1)} times yearly earnings before interest, tax and depreciation.`);
  }
  if (shareChange !== null && shareChange >= 0.02) say("bad", `The share count has grown ${pct(shareChange)} a year, which dilutes holders.`);
  else if (shareChange !== null && shareChange <= -0.01) say("good", `The share count has shrunk ${pct(-shareChange)} a year.`);
  if (input.stage === 2) say("good", "The share price is in an advancing stage.");
  if (input.stage === 4) say("bad", "The share price is in a declining stage.");

  const age = Math.round((Date.parse(input.priceDay) - Date.parse(table.through)) / DAY);
  if (age > STALE_DAYS) gaps.push(`The newest figures are ${age} days old, so recent results are missing.`);
  if (withheld) gaps.push(withheld);
  const usual = periods.filter((period) => period.label.startsWith("FY")).map((period) => period.margin).filter(finite);
  if (implied?.kind === "growth" && margin !== null && usual.length >= 2 && Math.abs(margin - usual.reduce((a, b) => a + b, 0) / usual.length) > Math.max(0.05, margin * 0.25)) {
    gaps.push(`Today's margin of ${pct(margin)} is far from the ${pct(usual.reduce((a, b) => a + b, 0) / usual.length)} average of recent fiscal years. If one-off items explain it, the growth figure is misleading.`);
  }
  const model = finite(input.modelValue) && input.modelValue > 0 ? input.modelValue / input.price - 1 : null;
  if (model !== null && ((key === "demanding" && model > 0.2) || (key === "undemanding" && model < -0.2))) {
    gaps.push(`PragValue on the Value tab points the other way: its base value is ${Math.abs(model * 100).toFixed(0)}% ${model > 0 ? "above" : "below"} the price. It uses different cash-flow measures and exit multiples.`);
  }
  if (!financial && freeCash === null) gaps.push("Free cash flow for the last 12 months isn't available from the tagged figures.");
  if (!financial && bridge && !owed && !hiddenDebt) gaps.push("No debt is tagged in the filings, so none is counted.");
  if (!financial && !market && implied) gaps.push(`Today's market rates weren't available, so a ${pct(rate)} discount rate is used.`);
  else if (!market && input.discountRate === null && implied) gaps.push(`No company-specific discount rate was available, so ${pct(DEFAULT_DISCOUNT_RATE)} is used.`);

  const tidy = (value: Num): Num => value === null ? null : Number(value.toFixed(1));
  return { valuer, brief: {
    status: implied ? "complete" : "partial", reason: withheld, through: table.through, verdict, implied, discount_rate: rate, ...(rateBasis ? { rate_basis: rateBasis } : {}),
    margin_label: marginName, net_cash: tidy(netCash), market_cap: tidy(marketCap),
    periods: periods.map((period) => ({ ...period, revenue: tidy(period.revenue), net_income: tidy(period.net_income), free_cash_flow: financial ? null : tidy(period.free_cash_flow) })), signals, gaps,
  } };
}
