import { z } from "zod/v4";
import { outputContract } from "@/lib/research/reporting/contracts";

const text = (max: number) => z.string().trim().min(1).max(max);
const cites = z.array(z.string()).max(30);
const point = z.object({ text: text(1_200), cites });
export const TOPICS = ["change", "business", "risk", "outlook", "money"] as const;

export const READ_CONTRACT = outputContract({ facts: z.array(z.object({
  passage_id: z.string(), topic: z.enum(TOPICS), statement: text(1_200), quote: text(2_000),
})).max(16) });
export const ANALYSIS_CONTRACT = outputContract({
  business: point, changes: z.array(point).max(12), strengths: z.array(point).max(12), risks: z.array(point).max(12),
});
const cashCase = z.object({ revenue_growth: z.number().min(-0.3).max(0.6), operating_margin: z.number().min(-0.2).max(0.85), why: text(1_200), cites });
const returnCase = z.object({ return_on_tangible_equity: z.number().min(-0.1).max(0.6), why: text(1_200), cites });
export const CASH_CASES_CONTRACT = outputContract({ bear: cashCase, base: cashCase, bull: cashCase });
export const RETURN_CASES_CONTRACT = outputContract({ bear: returnCase, base: returnCase, bull: returnCase });
export const PAGE_CONTRACT = outputContract({
  view: point, reasons: z.array(point).max(12), risks: z.array(point).max(12), would_change: z.array(point).max(12),
});

export type Point = { text: string; cites: string[] };
export type ReadAnswer = { facts: { passage_id: string; topic: typeof TOPICS[number]; statement: string; quote: string }[] };
export type AnalysisAnswer = { business: Point; changes: Point[]; strengths: Point[]; risks: Point[] };
export type CaseAnswer = { revenue_growth?: number; operating_margin?: number; return_on_tangible_equity?: number; why: string; cites: string[] };
export type CasesAnswer = Record<"bear" | "base" | "bull", CaseAnswer>;
export type PageAnswer = { view: Point; reasons: Point[]; risks: Point[]; would_change: Point[] };
