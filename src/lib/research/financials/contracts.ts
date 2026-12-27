import { z } from "zod/v4";

export const FINANCIAL_STATEMENTS = ["income", "balance", "cashflow"] as const;
export type FinancialStatement = typeof FINANCIAL_STATEMENTS[number];

const Support = {
  data_paths: z.array(z.string().min(1)),
  supporting_claim_ids: z.array(z.guid()),
};

export const StatementFinding = z.object({
  topic: z.string().min(1),
  finding: z.string().min(1),
  cause: z.string().min(1),
  recurring: z.enum(["recurring", "one_off", "unclear"]),
  consequence: z.string().min(1),
  ...Support,
});
export type StatementFinding = z.infer<typeof StatementFinding>;

const Rating = z.object({ level: z.enum(["strong", "adequate", "weak", "cannot_tell"]), reason: z.string().min(1) });
const statementAnalysis = <T extends string>(type: T) => z.object({
  artifact_type: z.literal(type),
  conclusion: z.string().min(1),
  rating: Rating,
  findings: z.array(StatementFinding).min(3).max(8),
  source_gaps: z.array(z.string()),
});

export const IncomeStatementAnalysis = statementAnalysis("income_statement_analysis").extend({
  one_offs: z.array(z.object({ item: z.string().min(1), period: z.string().min(1), effect: z.string().min(1), ...Support })),
});
export const BalanceSheetAnalysis = statementAnalysis("balance_sheet_analysis");
export const CashFlowAnalysis = statementAnalysis("cash_flow_analysis");

export const FinancialCrossCheck = z.object({
  artifact_type: z.literal("financial_cross_check"),
  conclusion: z.string().min(1),
  checks: z.array(z.object({
    question: z.string().min(1),
    statements: z.array(z.enum(FINANCIAL_STATEMENTS)).min(2),
    result: z.enum(["agrees", "conflicts", "cannot_tell"]),
    explanation: z.string().min(1),
    ...Support,
  })).min(3).max(8),
  forecast_inputs: z.array(z.object({
    driver: z.string().min(1),
    normal_level: z.string().min(1),
    range: z.string().min(1),
    basis: z.string().min(1),
    ...Support,
  })).min(3).max(10),
  open_questions: z.array(z.string()),
  source_gaps: z.array(z.string()),
});
export type FinancialCrossCheck = z.infer<typeof FinancialCrossCheck>;

export const FINANCIAL_ANALYSIS_TYPES = ["income_statement_analysis", "balance_sheet_analysis", "cash_flow_analysis", "financial_cross_check"] as const;
