import type { ResearchRunContext, Sql } from "../run-context";
import { ResearchRequestsPending } from "../team";
import { reviewGate } from "./depth";
import { acceptCurrentArtifacts, getReportState, loadReportInputs } from "./store";
import type { ReportDocument } from "./report";
import type { ReportProblem, ReportSettlement } from "./outcome";

export { settlementOf, problemsMarkdown } from "./outcome";

type Row = Record<string, any>;

export interface AutoRepair { report_hash: string; findings: Row[]; requested_at: string }

export class ReportRepairQueued extends ResearchRequestsPending {
  constructor() {
    super();
    this.message = "The review found serious problems; the report is being repaired once";
  }
}
export class ReportStale extends ResearchRequestsPending {
  constructor() {
    super();
    this.message = "The research changed after the review; the report is being written again";
  }
}

const TAIL = ["report_draft", "ai_reviewer", "human_review"];
const severe = (finding: Row) => ["high", "critical"].includes(String(finding.severity ?? "").toLowerCase());
const issueOf = (finding: Row) => String(finding.issue ?? finding.message ?? finding.description ?? finding.repair ?? "The reviewer gave no description.").trim();
const sectionOf = (finding: Row) => typeof finding.section_id === "string" && finding.section_id ? finding.section_id : null;

export function reportProblems(review: Row | null, conclusionStatus?: string): ReportProblem[] {
  if (!review) return [{ section_id: null, issue: "The report has no completed review.", severity: "critical" }];
  const findings: Row[] = Array.isArray(review.findings) ? review.findings : [];
  const checks: Row[] = Array.isArray(review.depth_checks) ? review.depth_checks : [];
  const problems: ReportProblem[] = [
    ...findings.filter(severe).map((finding) => ({ section_id: sectionOf(finding), issue: issueOf(finding), severity: String(finding.severity).toLowerCase() })),
    ...checks.filter((check) => check.critical && check.status === "missing").map((check) => ({ section_id: sectionOf(check), issue: `${check.label ?? check.id} is missing. ${check.why ?? ""}`.trim(), severity: "high" })),
    ...(conclusionStatus === "withheld" ? [{ section_id: null, issue: "The report withholds its conclusion because material questions are still open.", severity: "high" }] : []),
  ];
  const gate = reviewGate(review);
  if (!problems.length && !gate.positionable) {
    const reasons = findings.map((finding) => ({ section_id: sectionOf(finding), issue: issueOf(finding), severity: String(finding.severity ?? "medium").toLowerCase() }));
    problems.push(...(reasons.length ? reasons : [{ section_id: null, issue: `The reviewer did not pass the report: ${gate.blocking.join("; ")}.`, severity: "high" }]));
  }
  return [...new Map(problems.map((problem) => [`${problem.section_id}|${problem.issue}`, problem])).values()];
}

export function needsRepair(review: Row | null): boolean {
  if (!review) return false;
  const gate = reviewGate(review);
  return !gate.positionable || gate.open_severe > 0;
}

export function repairFindings(review: Row): Row[] {
  const missing = (Array.isArray(review.depth_checks) ? review.depth_checks as Row[] : []).filter((check) => check.critical && check.status === "missing")
    .map((check) => ({ section_id: check.section_id || undefined, category: "writing", severity: "high", issue: `${check.label ?? check.id} is missing. ${check.why ?? ""}`.trim(), repair: "Add this analysis from the stored data." }));
  return [...(Array.isArray(review.findings) ? review.findings : []), ...missing];
}

async function reopen(sql: Sql, runId: string, repair: AutoRepair | null): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [run] = await tx`SELECT status FROM research_runs WHERE id = ${runId} FOR UPDATE`;
    if (run?.status !== "running") return false;
    await tx`UPDATE research_stages SET status = 'pending', started_at = NULL, completed_at = NULL, validation_result_json = NULL,
        transient_failures = 0, last_transient_error = NULL, failure_reason = NULL, updated_at = NOW()
      WHERE research_run_id = ${runId} AND stage_key = ANY(${TAIL}::text[])`;
    if (repair) await tx`UPDATE research_runs SET metadata_json = COALESCE(metadata_json, '{}'::jsonb) || jsonb_build_object('auto_repair', ${JSON.stringify(repair)}::text::jsonb), updated_at = NOW() WHERE id = ${runId}`;
    return true;
  });
}

async function legacyReview(sql: Sql, runId: string): Promise<Row | null> {
  const rows = await sql`SELECT DISTINCT ON (artifact_type) artifact_type, content_json FROM research_artifacts WHERE research_run_id = ${runId}
    AND status IN ('validated', 'accepted') AND artifact_type IN ('review_verdict', 'findings') ORDER BY artifact_type, artifact_version DESC, created_at DESC`;
  const byType = Object.fromEntries(rows.map((row) => [String(row.artifact_type), row.content_json]));
  return byType.review_verdict ? { review_verdict: byType.review_verdict, findings: byType.findings ?? [] } : null;
}

export async function settleReport(sql: Sql, ctx: Pick<ResearchRunContext, "runId">): Promise<ReportSettlement> {
  const report = await getReportState(sql, ctx.runId);
  const [run] = await sql`SELECT metadata_json->'auto_repair' AS auto_repair FROM research_runs WHERE id = ${ctx.runId}`;
  const document: ReportDocument | null = report.document;
  if (report.required) {
    if (!document) throw new Error("The reviewed report is missing");
    const inputs = await loadReportInputs(sql, ctx.runId, report.cutoff);
    if (inputs.input_hash !== document.input_hash || !report.review) {
      await reopen(sql, ctx.runId, null);
      throw new ReportStale();
    }
    if (!run?.auto_repair && needsRepair(report.review)) {
      if (await reopen(sql, ctx.runId, { report_hash: document.content_hash, findings: repairFindings(report.review), requested_at: new Date().toISOString() })) throw new ReportRepairQueued();
    }
  }
  const review = report.required ? report.review : await legacyReview(sql, ctx.runId);
  const problems = reportProblems(review, document?.conclusion_status);
  const settlement: ReportSettlement = { status: problems.length ? "open_problems" : "passed", problems, report_hash: document?.content_hash ?? null,
    input_hash: document?.input_hash ?? null, repaired: Boolean(run?.auto_repair), settled_at: new Date().toISOString() };
  await sql.begin(async (tx) => {
    await acceptCurrentArtifacts(tx as unknown as Sql, ctx.runId);
    await tx`UPDATE research_runs SET metadata_json = (COALESCE(metadata_json, '{}'::jsonb) - 'report_approval') || jsonb_build_object('report_settlement', ${JSON.stringify(settlement)}::text::jsonb), updated_at = NOW()
      WHERE id = ${ctx.runId}`;
  });
  return settlement;
}
