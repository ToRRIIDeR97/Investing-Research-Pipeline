export type FinancialKind = "lender" | "insurer" | "operating";

export function financialKind(archetypes: readonly string[]): FinancialKind {
  if (archetypes.some((key) => /bank|lender/.test(key))) return "lender";
  if (archetypes.some((key) => /insur/.test(key))) return "insurer";
  return "operating";
}

export const FINANCIAL_SHARED_RULES = [
  "You are the financial analyst. Judge the company only from its reported statements and the evidence that explains them. Another analyst covers products, competitors and management: do not describe the business beyond what a number needs.",
  "statement_lines holds the reported income statement, balance sheet and cash flow statement: each row is one reported line, with its key, its label, the last fiscal years and the last quarters. financial_analytics holds ratios and statistics code computed from the same filings. Use their figures exactly and never calculate a figure that neither holds; describe the direction instead.",
  "Each finding states one thing the numbers show, with figures and periods; its cause, meaning price, volume, mix, cost, accounting or a one-off event, taken from evidence_claims where they explain it; whether it will recur; and its consequence for future earnings, cash or capital. When the evidence does not explain a change, say the cause is not disclosed and set recurring to unclear.",
  "Support every finding. data_paths names stored data: statement_lines.income.<key>, statement_lines.balance.<key>, statement_lines.cashflow.<key> or a financial_analytics path such as financial_analytics.quarterly.operating_margin. supporting_claim_ids holds ids copied exactly from evidence_claims. A finding needs at least one of the two.",
  "Put the most important findings first and write three to eight. Compare each level with the company's own history, and say when the history is too short to judge. rating.level is cannot_tell when the statements cannot support a judgment.",
];

const INCOME: Record<FinancialKind, string> = {
  lender: "For this lender cover: net interest income as earning balances times margin; fee and sale income, including gains from selling loans and fair-value changes; the provision and loan losses; operating costs against revenue; tax, including any release of deferred tax; and earnings per share after new shares. Separate income that repeats from gains that depend on loan sales or valuation marks.",
  insurer: "For this insurer cover: premiums earned; claims and the change in reserves for earlier years; expenses against premiums; investment income and realised gains; tax; and earnings per share. Separate the underwriting result from investment results.",
  operating: "Cover: revenue as price, volume and mix; gross margin; operating costs and operating margin; stock compensation; interest and tax; and earnings per share after changes in the share count. Separate profit that repeats from one-off gains and charges.",
};
const BALANCE: Record<FinancialKind, string> = {
  lender: "For this lender cover: what funds it (deposits by type, warehouse lines, securitisations and debt), its cost and how quickly it could leave; loans held for investment against loans held for sale and how they are valued; loan quality, meaning late payments, charge-offs and the loss allowance; regulatory capital against the requirement and against loan growth; and tangible book value per share.",
  insurer: "For this insurer cover: reserves and how earlier estimates turned out; the investment portfolio's risk and length; regulatory capital; debt; and book value per share.",
  operating: "Cover: cash against debt and when the debt falls due; leases and other obligations; working capital; goodwill and intangible assets against equity; and any commitment or contingency that could take cash.",
};
const CASH: Record<FinancialKind, string> = {
  lender: "For this lender operating cash flow mostly records loans originated for sale and is not a measure of earning power: say so where it applies. Cover instead: what loan growth consumed; how the growth was funded (deposits, borrowing, loan sales or new shares); how much capital the business generated from its own earnings; shares issued and stock compensation; and what is left for shareholders after the capital that growth requires.",
  insurer: "For this insurer cover: cash from premiums against claims paid; cash moved into investments; dividends from the operating insurers to the parent; and what is left for shareholders.",
  operating: "Cover: operating cash flow against net income and what explains the gap; working-capital movements; maintenance and growth investment where disclosed; free cash flow; and how it was used, including acquisitions, debt, buybacks, dividends and the shares issued to staff.",
};

export const statementRules = (kind: FinancialKind) => ({
  income: ["Analyse the income statement. rating judges how far reported profit is repeatable.", INCOME[kind],
    "one_offs lists each item that should be removed to see normal earnings, with its period and effect. Return an empty array when the filings show none."],
  balance: ["Analyse the balance sheet. rating judges whether the company could take a bad year without new capital.", BALANCE[kind]],
  cash: ["Analyse the cash flow statement. rating judges whether the business pays for itself.", CASH[kind]],
});

export const CROSS_CHECK_RULES = [
  "accepted_artifacts holds the three statement analyses. Test whether they agree and name what does not add up. Do not repeat their findings.",
  "Each check asks one question that needs at least two statements: for example whether profit turned into cash or capital, whether loans or sales grew faster than what funds them, whether the loss allowance or inventory kept pace with growth, whether the share count offset profit growth, and whether a balance-sheet change explains an income gain. Use conflicts when the statements or the analyses disagree, and say what would settle it.",
  "forecast_inputs are the figures the forecast should start from, with one-offs removed: for each driver give the normal level, the range seen in the company's own history and the basis for it. Choose the drivers that decide this company's value, such as growth, margin, loan losses, funding cost, tax rate, reinvestment and share count. State the unit and period with each level.",
  "open_questions are the questions the statements cannot answer and that would change the value.",
];

export const FINANCIAL_ANALYSIS_RULE = "income_statement_analysis, balance_sheet_analysis, cash_flow_analysis and financial_cross_check are the financial analyst's reading of the statements. Start from forecast_inputs, the normal levels with one-offs removed, and explain any assumption outside the range given there. Where a check says conflicts, carry that doubt into your own confidence instead of choosing the more favourable figure.";
