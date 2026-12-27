import type { FinancialsData, RowUnit, SectionKey, SegmentsData, Series, StatementRow } from "./types";

export type Mode = "a" | "q" | "l";
export type MetricUnit = RowUnit | "pct" | "times" | "times2" | "days" | "score";
export type Metric = { name: string; unit: MetricUnit; formula: string; better: 1 | -1 | 0; compute: (x: Point) => number };
export type MetricGroup = { name: string; metrics: Metric[] };
export type DataSeries = {
  id: string; label: string; unit: MetricUnit; values: Series; better: 1 | -1 | 0; how: string; filed: boolean; total: boolean;
};
type Read = (key: string) => number;
export type Point = { ok: boolean; g: Read; T: Read; z: Read; has: (key: string) => boolean; avg: (f: (g: Read) => number) => number; price: number; back: (years: number) => Point };

const num = (v: number | null | undefined) => (v === null || v === undefined ? NaN : v);
const zero = (v: number) => (Number.isNaN(v) ? 0 : v);
const pos = (a: number, b: number) => (b > 0 ? a / b : NaN);

const DEBT = ["ltd", "std", "cp"];
const debtOf = (x: Point, g: Read) => (DEBT.some(x.has) ? DEBT.reduce((s, k) => s + zero(g(k)), 0) : NaN);
const liquid = (g: Read) => g("cash") + zero(g("sti")) + zero(g("lti"));
const debt = (x: Point) => debtOf(x, x.g);
const netDebt = (x: Point) => debt(x) - liquid(x.g);
const ebitda = (f: Read) => f("oi") + f("da");
const fcf = (f: Read) => f("ocf") + f("capex");
const paid = (x: Point, f: Read) => (x.has("div") || x.has("bb") ? -(zero(f("div")) + zero(f("bb"))) : NaN);
const capital = (x: Point) => (g: Read) => debtOf(x, g) + g("eq");
const taxed = (f: Read) => { const rate = f("tax") / f("pt"); return f("pt") > 0 ? f("oi") * (1 - rate) : NaN; };
const marketValue = (x: Point) => x.price * x.g("so");
const enterprise = (x: Point) => marketValue(x) + netDebt(x);
const tangible = (x: Point) => (g: Read) => g("eq") - (x.has("gw") ? zero(g("gw")) : 0) - (x.has("int") ? zero(g("int")) : 0);
const growth = (f: (x: Point) => number, years: number) => (x: Point) => {
  const before = x.back(years), now = f(x), then = before.ok ? f(before) : NaN;
  return then > 0 && now > 0 ? (now / then) ** (1 / years) - 1 : NaN;
};
const daysOf = (balance: string, flow: string) => (x: Point) => pos(x.g(balance), x.T(flow)) * 365;

function piotroski(x: Point) {
  const b = x.back(1);
  if (!b.ok) return NaN;
  const roa = (y: Point) => y.T("ni") / y.g("ta"), current = (y: Point) => y.g("ca") / y.g("cl"), margin = (y: Point) => y.T("gp") / y.T("rev"), turnover = (y: Point) => y.T("rev") / y.g("ta");
  if ([roa(x), roa(b), current(x), current(b), margin(x), margin(b), turnover(b), x.T("ocf"), debt(x), debt(b), x.g("so"), b.g("so")].some(Number.isNaN)) return NaN;
  return [roa(x) > 0, x.T("ocf") > 0, roa(x) > roa(b), x.T("ocf") > x.T("ni"), debt(x) / x.g("ta") < debt(b) / b.g("ta") || debt(x) === 0,
    current(x) > current(b), x.g("so") <= b.g("so"), margin(x) > margin(b), turnover(x) > turnover(b)].filter(Boolean).length;
}

const m = (name: string, unit: MetricUnit, compute: Metric["compute"], formula: string, better: Metric["better"] = 0): Metric => ({ name, unit, compute, formula, better });
const share = (name: string, key: string, better: Metric["better"] = 0) => m(`${name} share of revenue`, "pct", (x) => (x.g("rev") > 0 ? Math.abs(x.g(key)) / x.g("rev") : NaN), `${name} ÷ revenue`, better);
type Growing = [string, (x: Point) => number, Metric["better"]?];
const growthGroups = (list: Growing[]): MetricGroup[] => ([[1, "Growth on last year"], [3, "Growth a year, over 3 years"], [5, "Growth a year, over 5 years"], [10, "Growth a year, over 10 years"]] as const).map(([years, name]) => ({
  name, metrics: list.map(([label, f, better = 1]) => m(`${label}${years > 1 ? `, ${years}-year` : ""} growth`, "pct", growth(f, years), years > 1 ? `Average yearly change over ${years} years` : "Change on the same period a year earlier", better)),
}));

const COMPANY: MetricGroup[] = [
  { name: "Valuation", metrics: [
    m("Market value", "money", marketValue, "Share price × shares outstanding"),
    m("Enterprise value", "money", enterprise, "Market value + debt − cash and investments"),
    m("Price to earnings", "times", (x) => pos(x.price, x.T("eps")), "Share price ÷ diluted earnings per share, last 12 months"),
    m("Price to sales", "times", (x) => pos(marketValue(x), x.T("rev")), "Market value ÷ revenue, last 12 months"),
    m("Price to gross profit", "times", (x) => pos(marketValue(x), x.T("gp")), "Market value ÷ gross profit, last 12 months"),
    m("Price to operating cash flow", "times", (x) => pos(marketValue(x), x.T("ocf")), "Market value ÷ cash from operations"),
    m("Price to free cash flow", "times", (x) => pos(marketValue(x), fcf(x.T)), "Market value ÷ free cash flow"),
    m("Price to free cash flow after stock pay", "times", (x) => pos(marketValue(x), fcf(x.T) - x.T("sbc")), "Market value ÷ (free cash flow − stock-based pay)"),
    m("Price to book", "times", (x) => pos(marketValue(x), x.g("eq")), "Market value ÷ shareholders' equity"),
    m("Price to tangible book", "times", (x) => pos(marketValue(x), tangible(x)(x.g)), "Market value ÷ (equity − goodwill − intangible assets)"),
    m("EV to EBITDA", "times", (x) => pos(enterprise(x), ebitda(x.T)), "Enterprise value ÷ EBITDA"),
    m("EV to operating income", "times", (x) => pos(enterprise(x), x.T("oi")), "Enterprise value ÷ operating income"),
    m("EV to sales", "times", (x) => pos(enterprise(x), x.T("rev")), "Enterprise value ÷ revenue"),
    m("EV to free cash flow", "times", (x) => pos(enterprise(x), fcf(x.T)), "Enterprise value ÷ free cash flow"),
    m("Price to earnings growth", "times2", (x) => pos(pos(x.price, x.T("eps")), growth((y) => y.T("eps"), 3)(x) * 100), "Price to earnings ÷ yearly earnings growth over 3 years"),
    m("Earnings yield", "pct", (x) => x.T("eps") / x.price, "Earnings per share ÷ share price"),
    m("Free cash flow yield", "pct", (x) => fcf(x.T) / marketValue(x), "Free cash flow ÷ market value"),
  ] },
  { name: "Profitability", metrics: [
    m("Gross margin", "pct", (x) => pos(x.g("gp"), x.g("rev")), "Gross profit ÷ revenue", 1),
    m("EBITDA margin", "pct", (x) => pos(ebitda(x.g), x.g("rev")), "(Operating income + depreciation) ÷ revenue", 1),
    m("Operating margin", "pct", (x) => pos(x.g("oi"), x.g("rev")), "Operating income ÷ revenue", 1),
    m("Pre-tax margin", "pct", (x) => pos(x.g("pt"), x.g("rev")), "Income before tax ÷ revenue", 1),
    m("Net margin", "pct", (x) => pos(x.g("ni"), x.g("rev")), "Net income ÷ revenue", 1),
    m("Operating cash flow margin", "pct", (x) => pos(x.g("ocf"), x.g("rev")), "Cash from operations ÷ revenue", 1),
    m("Free cash flow margin", "pct", (x) => pos(fcf(x.g), x.g("rev")), "(Cash from operations − capital spending) ÷ revenue", 1),
    m("Incremental operating margin", "pct", (x) => { const b = x.back(1); return b.ok ? pos(x.T("oi") - b.T("oi"), x.T("rev") - b.T("rev")) : NaN; }, "Extra operating income ÷ extra revenue, on last year", 1),
    share("Cost of sales", "cogs", -1), share("Research and development", "rd"), share("Selling, general and administrative", "sga", -1), share("Sales and marketing", "sm", -1), share("General and administrative", "ga", -1), share("Operating expenses", "opex", -1),
    m("Effective tax rate", "pct", (x) => pos(x.g("tax"), x.g("pt")), "Income tax ÷ income before tax"),
    m("Cash tax rate", "pct", (x) => pos(x.T("txp"), x.T("pt")), "Income tax paid ÷ income before tax, last 12 months"),
  ] },
  { name: "Returns on capital", metrics: [
    m("Return on equity", "pct", (x) => pos(x.T("ni"), x.avg((g) => g("eq"))), "Net income ÷ average shareholders' equity", 1),
    m("Return on assets", "pct", (x) => pos(x.T("ni"), x.avg((g) => g("ta"))), "Net income ÷ average total assets", 1),
    m("Return on invested capital", "pct", (x) => pos(taxed(x.T), x.avg(capital(x))), "After-tax operating income ÷ average debt and equity", 1),
    m("Return on capital employed", "pct", (x) => pos(x.T("oi"), x.avg((g) => g("ta") - g("cl"))), "Operating income ÷ average (assets − current liabilities)", 1),
    m("Cash return on invested capital", "pct", (x) => pos(fcf(x.T), x.avg(capital(x))), "Free cash flow ÷ average debt and equity", 1),
    m("Reinvestment rate", "pct", (x) => pos((x.has("rd") ? zero(x.T("rd")) : 0) - x.T("capex"), x.T("rev")), "(Research and development + capital spending) ÷ revenue"),
  ] },
  { name: "Financial strength", metrics: [
    m("Current ratio", "times2", (x) => pos(x.g("ca"), x.g("cl")), "Current assets ÷ current liabilities", 1),
    m("Quick ratio", "times2", (x) => pos(x.g("cash") + x.z("sti") + x.g("ar"), x.g("cl")), "(Cash + short-term investments + receivables) ÷ current liabilities", 1),
    m("Cash ratio", "times2", (x) => pos(x.g("cash") + x.z("sti"), x.g("cl")), "(Cash + short-term investments) ÷ current liabilities", 1),
    m("Working capital", "money", (x) => x.g("ca") - x.g("cl"), "Current assets − current liabilities", 1),
    m("Total debt", "money", debt, "Long-term debt + debt due within a year + short-term borrowing", -1),
    m("Cash and investments", "money", (x) => liquid(x.g), "Cash + short-term + long-term investments", 1),
    m("Net debt", "money", netDebt, "Total debt − cash and investments; below zero means net cash", -1),
    m("Debt to equity", "times2", (x) => pos(debt(x), x.g("eq")), "Total debt ÷ shareholders' equity", -1),
    m("Debt to assets", "pct", (x) => pos(debt(x), x.g("ta")), "Total debt ÷ total assets", -1),
    m("Debt to EBITDA", "times2", (x) => pos(debt(x), ebitda(x.T)), "Total debt ÷ EBITDA", -1),
    m("Net debt to EBITDA", "times2", (x) => pos(netDebt(x), ebitda(x.T)), "Net debt ÷ EBITDA; below zero means net cash", -1),
    m("Free cash flow to debt", "pct", (x) => pos(fcf(x.T), debt(x)), "Free cash flow ÷ total debt", 1),
    m("Interest coverage", "times", (x) => pos(x.T("oi"), x.T("ie")), "Operating income ÷ interest expense", 1),
    m("Liabilities to assets", "pct", (x) => pos(x.g("tl"), x.g("ta")), "Total liabilities ÷ total assets", -1),
    m("Goodwill and intangibles to assets", "pct", (x) => (x.has("gw") ? pos(zero(x.g("gw")) + zero(x.g("int")), x.g("ta")) : NaN), "(Goodwill + intangible assets) ÷ total assets", -1),
    m("Altman Z-score", "times2", (x) => (1.2 * (x.g("ca") - x.g("cl")) + 1.4 * x.g("re") + 3.3 * x.T("oi") + x.T("rev")) / x.g("ta") + 0.6 * marketValue(x) / x.g("tl"), "Bankruptcy risk score; above 3 is considered safe", 1),
    m("Piotroski score", "score", piotroski, "Nine yes-or-no tests of profit, debt and efficiency", 1),
  ] },
  { name: "Efficiency", metrics: [
    m("Days to collect from customers", "days", daysOf("ar", "rev"), "Receivables ÷ revenue × 365", -1),
    m("Days of inventory", "days", daysOf("inv", "cogs"), "Inventories ÷ cost of sales × 365", -1),
    m("Days to pay suppliers", "days", daysOf("ap", "cogs"), "Payables ÷ cost of sales × 365"),
    m("Cash conversion cycle", "days", (x) => daysOf("ar", "rev")(x) + daysOf("inv", "cogs")(x) - daysOf("ap", "cogs")(x), "Days to collect + days of inventory − days to pay", -1),
    m("Asset turnover", "times2", (x) => pos(x.T("rev"), x.avg((g) => g("ta"))), "Revenue ÷ average total assets", 1),
    m("Property turnover", "times", (x) => pos(x.T("rev"), x.avg((g) => g("ppe"))), "Revenue ÷ average property and equipment", 1),
    m("Inventory turnover", "times", (x) => pos(x.T("cogs"), x.avg((g) => g("inv"))), "Cost of sales ÷ average inventories", 1),
    m("Receivables turnover", "times", (x) => pos(x.T("rev"), x.avg((g) => g("ar"))), "Revenue ÷ average receivables", 1),
  ] },
  { name: "Cash flow quality", metrics: [
    m("Free cash flow", "money", (x) => fcf(x.g), "Cash from operations − capital spending", 1),
    m("Free cash flow after stock pay", "money", (x) => fcf(x.g) - x.g("sbc"), "Free cash flow − stock-based pay", 1),
    m("EBITDA", "money", (x) => ebitda(x.g), "Operating income + depreciation and amortization", 1),
    m("Free cash flow to net income", "pct", (x) => pos(fcf(x.T), x.T("ni")), "Free cash flow ÷ net income, last 12 months", 1),
    m("Operating cash flow to net income", "pct", (x) => pos(x.T("ocf"), x.T("ni")), "Cash from operations ÷ net income", 1),
    share("Capital spending", "capex"),
    m("Capital spending to depreciation", "pct", (x) => pos(-x.T("capex"), x.T("da")), "Capital spending ÷ depreciation; above 100% means the asset base is growing"),
    m("Capital spending to operating cash flow", "pct", (x) => pos(-x.T("capex"), x.T("ocf")), "Capital spending ÷ cash from operations", -1),
    share("Stock pay", "sbc", -1),
    m("Stock pay to free cash flow", "pct", (x) => pos(x.T("sbc"), fcf(x.T)), "Stock-based pay ÷ free cash flow, last 12 months", -1),
    m("Accruals", "pct", (x) => pos(x.T("ni") - x.T("ocf"), x.avg((g) => g("ta"))), "(Net income − cash from operations) ÷ average assets; high means profit is running ahead of cash", -1),
  ] },
];

const RETURNED: MetricGroup = { name: "Returned to shareholders", metrics: [
  m("Dividends and buybacks", "money", (x) => paid(x, x.g), "Dividends paid + share buybacks", 1),
  m("Dividend yield", "pct", (x) => -x.T("div") / marketValue(x), "Dividends paid ÷ market value", 1),
  m("Buyback yield", "pct", (x) => -x.T("bb") / marketValue(x), "Share buybacks ÷ market value", 1),
  m("Total yield", "pct", (x) => paid(x, x.T) / marketValue(x), "(Dividends + buybacks) ÷ market value", 1),
  m("Payout ratio", "pct", (x) => pos(-x.T("div"), x.T("ni")), "Dividends paid ÷ net income"),
  m("Share of free cash flow returned", "pct", (x) => pos(paid(x, x.T), fcf(x.T)), "(Dividends + buybacks) ÷ free cash flow"),
  m("Change in share count", "pct", (x) => { const b = x.back(1); return b.ok ? x.g("shd") / b.g("shd") - 1 : NaN; }, "Change in diluted shares on last year; below zero means buybacks", -1),
] };
const perShare = (label: string, f: (x: Point) => number, formula: string) => m(label, "perShare", f, formula, 1);
const PRICE = m("Share price at period end", "perShare", (x) => x.price, "Closing price in the last month of the period");

const COMPANY_PER_SHARE: MetricGroup = { name: "Per share", metrics: [
  perShare("Revenue per share", (x) => x.g("rev") / x.g("shd"), "Revenue ÷ diluted shares"),
  perShare("Operating income per share", (x) => x.g("oi") / x.g("shd"), "Operating income ÷ diluted shares"),
  perShare("Earnings per share", (x) => x.g("eps"), "Net income ÷ diluted shares"),
  perShare("Operating cash flow per share", (x) => x.g("ocf") / x.g("shd"), "Cash from operations ÷ diluted shares"),
  perShare("Free cash flow per share", (x) => fcf(x.g) / x.g("shd"), "Free cash flow ÷ diluted shares"),
  perShare("Dividend per share", (x) => x.g("dps"), "Dividends declared per share"),
  perShare("Book value per share", (x) => x.g("eq") / x.g("so"), "Shareholders' equity ÷ shares outstanding"),
  perShare("Tangible book value per share", (x) => tangible(x)(x.g) / x.g("so"), "Tangible equity ÷ shares outstanding"),
  perShare("Cash and investments per share", (x) => liquid(x.g) / x.g("so"), "Cash and investments ÷ shares outstanding"),
  perShare("Net cash per share", (x) => -netDebt(x) / x.g("so"), "(Cash and investments − debt) ÷ shares outstanding"),
  PRICE,
] };

const COMPANY_GROWTH = growthGroups([
  ["Revenue", (x) => x.g("rev")], ["Gross profit", (x) => x.g("gp")], ["EBITDA", (x) => ebitda(x.g)], ["Operating income", (x) => x.g("oi")], ["Net income", (x) => x.g("ni")], ["Earnings per share", (x) => x.g("eps")],
  ["Operating cash flow", (x) => x.g("ocf")], ["Free cash flow", (x) => fcf(x.g)], ["Free cash flow per share", (x) => fcf(x.g) / x.g("shd")], ["Dividend per share", (x) => x.g("dps")],
  ["Research and development", (x) => x.g("rd"), 0], ["Capital spending", (x) => -x.g("capex"), 0], ["Stock pay", (x) => x.g("sbc"), -1], ["Total assets", (x) => x.g("ta"), 0], ["Book value per share", (x) => x.g("eq") / x.g("so")], ["Share price", (x) => x.price, 0],
]);

const BANK: MetricGroup[] = [
  { name: "Valuation", metrics: [
    m("Market value", "money", marketValue, "Share price × shares outstanding"),
    m("Price to earnings", "times", (x) => pos(x.price, x.T("eps")), "Share price ÷ diluted earnings per share, last 12 months"),
    m("Price to sales", "times", (x) => pos(marketValue(x), x.T("rev")), "Market value ÷ total net revenue"),
    m("Price to book", "times2", (x) => pos(marketValue(x), x.g("eq")), "Market value ÷ shareholders' equity"),
    m("Price to tangible book", "times2", (x) => pos(marketValue(x), tangible(x)(x.g)), "Market value ÷ (equity − goodwill − intangible assets)"),
    m("Earnings yield", "pct", (x) => x.T("eps") / x.price, "Earnings per share ÷ share price"),
  ] },
  { name: "Bank profitability", metrics: [
    m("Return on equity", "pct", (x) => pos(x.T("ni"), x.avg((g) => g("eq"))), "Net income ÷ average shareholders' equity", 1),
    m("Return on tangible equity", "pct", (x) => pos(x.T("ni"), x.avg(tangible(x))), "Net income ÷ average tangible equity", 1),
    m("Return on assets", "pct", (x) => pos(x.T("ni"), x.avg((g) => g("ta"))), "Net income ÷ average total assets", 1),
    m("Net interest income to assets", "pct", (x) => pos(x.T("nii"), x.avg((g) => g("ta"))), "Net interest income ÷ average total assets", 1),
    m("Efficiency ratio", "pct", (x) => pos(x.g("nie"), x.g("rev")), "Running costs ÷ total net revenue", -1),
    m("Pre-tax margin", "pct", (x) => pos(x.g("pt"), x.g("rev")), "Income before tax ÷ total net revenue", 1),
    m("Net margin", "pct", (x) => pos(x.g("ni"), x.g("rev")), "Net income ÷ total net revenue", 1),
    m("Effective tax rate", "pct", (x) => pos(x.g("tax"), x.g("pt")), "Income tax ÷ income before tax"),
  ] },
  { name: "Revenue mix", metrics: [
    share("Net interest income", "nii"), share("Noninterest income", "nonii"), share("Customer fees", "fee"),
    m("Interest kept", "pct", (x) => pos(x.g("nii"), x.g("iit")), "Net interest income ÷ interest income", 1),
  ] },
  { name: "Costs", metrics: [
    share("Pay and benefits", "comp", -1), share("Sales and marketing", "sm", -1), share("Technology", "rd", -1), share("Cost of operations", "cor", -1), share("General and administrative", "ga", -1), share("Stock pay", "sbc", -1),
    m("Stock pay to net income", "pct", (x) => pos(x.T("sbc"), x.T("ni")), "Stock-based pay ÷ net income, last 12 months", -1), share("Bad loans", "prov", -1), share("Depreciation", "da", -1),
  ] },
  { name: "Funding and strength", metrics: [
    m("Deposits to assets", "pct", (x) => pos(x.g("dep"), x.g("ta")), "Total deposits ÷ total assets", 1),
    m("Deposits to liabilities", "pct", (x) => pos(x.g("dep"), x.g("tl")), "Total deposits ÷ total liabilities", 1),
    m("Loans to deposits", "pct", (x) => pos(x.g("lhi") + x.z("lhs"), x.g("dep")), "Loans held for investment and for sale ÷ total deposits"),
    m("Cost of deposits", "pct", (x) => pos(x.T("ied"), x.avg((g) => g("dep"))), "Interest paid on deposits ÷ average deposits", -1),
    m("Free deposits share", "pct", (x) => pos(x.g("nbd"), x.g("dep")), "Deposits that don't earn interest ÷ total deposits", 1),
    m("Debt to equity", "times2", (x) => pos(x.g("debt"), x.g("eq")), "Debt ÷ shareholders' equity", -1),
    m("Debt to assets", "pct", (x) => pos(x.g("debt"), x.g("ta")), "Debt ÷ total assets", -1),
    m("Equity to assets", "pct", (x) => pos(x.g("eq"), x.g("ta")), "Shareholders' equity ÷ total assets", 1),
    m("Tangible equity to tangible assets", "pct", (x) => pos(tangible(x)(x.g), x.g("ta") - (x.g("eq") - tangible(x)(x.g))), "(Equity − goodwill − intangibles) ÷ (assets − goodwill − intangibles)", 1),
    m("Assets to equity", "times", (x) => pos(x.g("ta"), x.g("eq")), "Total assets ÷ shareholders' equity", -1),
    m("Cash and securities to deposits", "pct", (x) => pos(x.g("cash") + x.z("sti"), x.g("dep")), "(Cash + investment securities) ÷ deposits", 1),
    m("Tangible book value", "money", (x) => tangible(x)(x.g), "Equity − goodwill − intangible assets", 1),
  ] },
  { ...RETURNED, metrics: RETURNED.metrics.filter((x) => x.name !== "Share of free cash flow returned") },
  { name: "Per share", metrics: [
    perShare("Revenue per share", (x) => x.g("rev") / x.g("shd"), "Total net revenue ÷ diluted shares"),
    perShare("Earnings per share", (x) => x.g("eps"), "Net income ÷ diluted shares"),
    perShare("Dividend per share", (x) => x.g("dps"), "Dividends declared per share"),
    perShare("Book value per share", (x) => x.g("eq") / x.g("so"), "Shareholders' equity ÷ shares outstanding"),
    perShare("Tangible book value per share", (x) => tangible(x)(x.g) / x.g("so"), "Tangible equity ÷ shares outstanding"),
    perShare("Deposits per share", (x) => x.g("dep") / x.g("so"), "Total deposits ÷ shares outstanding"),
    PRICE,
  ] },
  ...growthGroups([
    ["Revenue", (x) => x.g("rev")], ["Net interest income", (x) => x.g("nii")], ["Noninterest income", (x) => x.g("nonii")], ["Running costs", (x) => x.g("nie"), -1], ["Net income", (x) => x.g("ni")], ["Earnings per share", (x) => x.g("eps")],
    ["Deposits", (x) => x.g("dep")], ["Loans", (x) => x.g("lhi") + x.z("lhs"), 0], ["Total assets", (x) => x.g("ta"), 0], ["Tangible book value per share", (x) => tangible(x)(x.g) / x.g("so")], ["Dividend per share", (x) => x.g("dps")], ["Shares outstanding", (x) => x.g("so"), -1], ["Stock pay", (x) => x.g("sbc"), -1], ["Share price", (x) => x.price, 0],
  ]),
];

export const CATALOGUE: Record<FinancialsData["template"], MetricGroup[]> = {
  company: [...COMPANY, RETURNED, COMPANY_PER_SHARE, ...COMPANY_GROWTH],
  bank: BANK,
};

export const lagOf = (mode: Mode) => (mode === "a" ? 1 : 4);
/** The statements with room for a quarter the company has released figures for but not yet filed a report on. */
export function withNewerQuarters(data: FinancialsData, kpis: SegmentsData): FinancialsData {
  const last = data.quarters.at(-1), order = (p: string) => { const [y, q] = p.split("-"); return Number(y) * 4 + Number(q); };
  if (!last) return data;
  const newer = [...new Set(Object.values(kpis.q).flatMap((q) => Object.keys(q)))].filter((p) => order(p) > order(last) && order(p) <= order(last) + 2).sort((a, b) => order(a) - order(b));
  if (!newer.length) return data;
  const longer = (s: Series): Series => [...s, ...newer.map(() => null)];
  return { ...data, quarters: [...data.quarters, ...newer], quarterEnds: [...data.quarterEnds, ...newer.map(() => "")], priceQ: longer(data.priceQ), q: Object.fromEntries(Object.entries(data.q).map(([k, s]) => [k, longer(s)])) };
}

export const isRatio = (unit: MetricUnit) => ["pct", "times", "times2", "days", "score"].includes(unit);
const FULL_YEAR = "; the last quarter of a year is the full year less the first three";

export class FinancialsEngine {
  readonly data: FinancialsData;
  readonly groups: MetricGroup[];
  readonly sections: Record<SectionKey, StatementRow[]>;
  private readonly values: { a: Record<string, Series>; q: Record<string, Series> };
  private readonly rows = new Map<string, StatementRow>();
  private readonly metrics = new Map<string, Metric>();
  private readonly lines = new Map<string, Series>();
  private readonly cache = new Map<string, DataSeries | null>();
  private readonly known = new Map<string, boolean>();

  constructor(data: FinancialsData, segments: SegmentsData | null = null, kpis: SegmentsData | null = null) {
    this.data = data;
    this.groups = CATALOGUE[data.template];
    this.sections = { ...data.sections, segments: segments?.rows ?? [], kpis: kpis?.rows ?? [] };
    const align = (source: Record<string, Record<string, number>> | undefined, periods: string[]) =>
      Object.fromEntries(Object.entries(source ?? {}).map(([key, byPeriod]) => [key, periods.map((p) => byPeriod[p] ?? null)]));
    this.values = { a: { ...data.a, ...align(segments?.a, data.annual), ...align(kpis?.a, data.annual) }, q: { ...data.q, ...align(segments?.q, data.quarters), ...align(kpis?.q, data.quarters) } };
    for (const rows of Object.values(this.sections)) for (const row of rows) this.rows.set(row.key, row);
    for (const group of this.groups) for (const metric of group.metrics) this.metrics.set(metric.name, metric);
  }

  get hasQuarters() { return this.data.quarters.length >= 4; }
  periods(mode: Mode) { return mode === "a" ? this.data.annual : this.data.quarters; }
  label(mode: Mode, period: string) { if (mode === "a") return period; const [year, quarter] = period.split("-"); return `Q${quarter} ${year.slice(2)}`; }

  private additive(key: string) {
    const row = this.rows.get(key);
    return row ? row.flow : !this.data.sections.balance.some((r) => r.key === key) && !["shb", "shd", "so"].includes(key);
  }
  line(mode: Mode, key: string): Series {
    const id = `${mode}|${key}`, hit = this.lines.get(id);
    if (hit) return hit;
    const base = mode === "a" ? this.values.a[key] : this.values.q[key];
    let out: Series = base ?? [];
    if (mode === "l" && this.additive(key)) out = out.map((_, i) => { const w = out.slice(i - 3, i + 1); return i < 3 || w.some((v) => v === null) ? null : w.reduce<number>((s, v) => s + v!, 0); });
    this.lines.set(id, out);
    return out;
  }
  private has(key: string) {
    let known = this.known.get(key);
    if (known === undefined) { known = !!this.values.a[key]?.some((v) => v !== null) || !!this.values.q[key]?.some((v) => v !== null); this.known.set(key, known); }
    return known;
  }

  at(mode: Mode, index: number, price?: number): Point {
    const lag = lagOf(mode);
    const read = (shift: number): Read => (key) => num(this.line(mode, key)[index - shift]);
    const g = read(0), before = read(lag);
    return {
      ok: index >= 0, g, has: (key: string) => this.has(key),
      T: mode === "q" ? (key: string) => num(this.line("l", key)[index]) : g,
      z: (key: string) => zero(g(key)),
      avg: (f: (g: Read) => number) => (f(g) + f(before)) / 2,
      price: price ?? num((mode === "a" ? this.data.priceA : this.data.priceQ)[index]),
      back: (years: number) => this.at(mode, index - lag * years),
    };
  }

  series(mode: Mode, id: string): DataSeries | null {
    const key = `${mode}|${id}`;
    if (this.cache.has(key)) return this.cache.get(key)!;
    let out: DataSeries | null = null;
    if (id.startsWith("l:")) {
      const row = this.rows.get(id.slice(2));
      const how = row?.key.startsWith("kpi:") ? "As given by the company in the tables of its results releases and reports" : `As filed by the company${mode === "q" ? FULL_YEAR : mode === "l" ? "; the last four quarters added together" : ""}`;
      if (row) out = { id, label: row.label, unit: row.unit, values: this.line(mode, row.key), better: 0, how, filed: true, total: row.total };
    } else {
      const metric = this.metrics.get(id.slice(2));
      if (metric) out = { id, label: metric.name, unit: metric.unit, better: metric.better, how: metric.formula, filed: false, total: false,
        values: this.periods(mode).map((_, i) => { const v = metric.compute(this.at(mode, i)); return Number.isFinite(v) ? v : null; }) };
    }
    this.cache.set(key, out);
    return out;
  }

  now(name: string): number | null {
    const metric = this.metrics.get(name);
    if (!metric) return null;
    const mode: Mode = this.hasQuarters ? "l" : "a";
    const v = metric.compute(this.at(mode, this.periods(mode).length - 1, this.data.price?.value));
    return Number.isFinite(v) ? v : null;
  }
  latest(id: string): number | null {
    if (id.startsWith("m:")) return this.now(id.slice(2));
    return this.series(this.hasQuarters ? "l" : "a", id)?.values.at(-1) ?? null;
  }
  available(id: string) { return this.hasValues(this.series("a", id)) || (this.hasQuarters && this.hasValues(this.series("q", id))); }
  hasValues(s: DataSeries | null) { return !!s && s.values.some((v) => v !== null); }
}

export function change(series: DataSeries, mode: Mode): { text: string; tone: "good" | "bad" | null } | null {
  const i = series.values.findLastIndex((v) => v !== null);
  const now = series.values[i], before = series.values[i - lagOf(mode)];
  if (now === null || now === undefined || before === null || before === undefined) return null;
  const points = series.unit === "pct";
  const d = points ? (now - before) * 100 : before > 0 ? (now / before - 1) * 100 : NaN;
  if (!Number.isFinite(d)) return null;
  const flat = Math.abs(d) < 0.05;
  return { text: `${flat ? "" : d < 0 ? "−" : "+"}${Math.abs(d).toFixed(1)}${points ? " pts" : "%"}`, tone: !series.better || flat ? null : (d > 0) === (series.better > 0) ? "good" : "bad" };
}

export function yearlyGrowth(values: Series, mode: Mode, years: number, end = values.length - 1): number | null {
  const now = values[end], then = values[end - years * lagOf(mode)];
  return now && then && now > 0 && then > 0 ? (now / then) ** (1 / years) - 1 : null;
}
