type Row = Record<string, any>;

export interface ReportProblem { section_id: string | null; issue: string; severity: string }
export interface ReportSettlement {
  status: "passed" | "open_problems"; problems: ReportProblem[];
  report_hash: string | null; input_hash: string | null; repaired: boolean; settled_at: string;
}
export const findingText = (finding: Row): string => String(finding.issue ?? finding.finding ?? finding.message ?? finding.description ?? "").trim();

export type RunOutcome = ReportSettlement["status"];

const metadataOf = (metadata: unknown): Row => {
  if (typeof metadata !== "string") return (metadata ?? {}) as Row;
  try { return JSON.parse(metadata) as Row; } catch { return {}; }
};
export function settlementOf(metadata: unknown): ReportSettlement | null {
  const settlement = metadataOf(metadata).report_settlement;
  return settlement && ["passed", "open_problems"].includes(settlement.status) && Array.isArray(settlement.problems) ? settlement as ReportSettlement : null;
}

export const outcomeOf = (metadata: unknown): RunOutcome | null => settlementOf(metadata)?.status ?? null;

export function problemsMarkdown(settlement: ReportSettlement, document: { sections: { id: string; title: string }[] } | null): string {
  if (settlement.status === "passed") return "";
  const title = (id: string | null) => document?.sections.find((section) => section.id === id)?.title;
  return ["## Open problems", "", `This report finished with ${settlement.problems.length} open problem${settlement.problems.length === 1 ? "" : "s"}${settlement.repaired ? " after one automatic repair" : ""}. Read it with these in mind.`, "",
    ...settlement.problems.map((problem) => `- ${title(problem.section_id) ? `**${title(problem.section_id)}:** ` : ""}${problem.issue.replace(/\s+/g, " ")}`), "", ""].join("\n");
}
