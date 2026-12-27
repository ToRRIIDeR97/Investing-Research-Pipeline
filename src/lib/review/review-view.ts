import { findingText as reviewerText } from "@/lib/research/reporting/outcome";
import type { ReviewSummary } from "./review-queue";

type Row = Record<string, any>;

export type Severity = "critical" | "high" | "medium" | "low" | "other";
export const SEVERITY_ORDER: Severity[] = ["critical", "high", "medium", "low", "other"];
export const SEVERITY_LABEL: Record<Severity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", other: "Unrated" };

export interface ReaderFinding { severity: Severity; category: string; issue: string; repair: string | null }
export interface FindingGroup { id: string; title: string; findings: ReaderFinding[]; counts: Partial<Record<Severity, number>>; serious: number }

export function plainIdentifiers(text: string): string {
  return text.replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, (match) => match.replace(/_/g, " "));
}

const severityOf = (value: unknown): Severity => {
  const s = String(value ?? "").toLowerCase();
  return (SEVERITY_ORDER as string[]).includes(s) ? s as Severity : "other";
};
const sentence = (value: unknown) => {
  const text = plainIdentifiers(String(value ?? "").trim());
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
};
const findingText = (f: Row) => reviewerText(f) || (f.summary ?? "");

export const verdictWords = (value: unknown) => sentence(String(value ?? "").replace(/[_-]+/g, " ")) || "No verdict";

export function reviewOutcomeLabel(review: { verdict: string | null; trackable: boolean; positionable: boolean } | null | undefined): string {
  if (!review) return "No AI review";
  if (review.positionable) return "AI review: passed";
  const verdict = !review.verdict ? "no verdict" : review.verdict === "fail" ? "failed" : verdictWords(review.verdict).toLowerCase();
  return review.trackable ? `AI review: ${verdict}, open for tracking` : `AI review: ${verdict}`;
}

export function groupFindingsByChapter(review: Row | null | undefined, sections: { id: string; title: string }[]): FindingGroup[] {
  const findings: Row[] = Array.isArray(review?.findings) ? review!.findings : [];
  const titles = new Map(sections.map((s) => [s.id, s.title]));
  const groups = new Map<string, FindingGroup>();
  for (const f of findings) {
    const known = typeof f.section_id === "string" && titles.has(f.section_id);
    const id = known ? f.section_id : "";
    const group: FindingGroup = groups.get(id) ?? { id, title: known ? titles.get(id)! : "The whole report", findings: [], counts: {}, serious: 0 };
    const severity = severityOf(f.severity);
    group.findings.push({ severity, category: sentence(String(f.category ?? "").replace(/[_-]+/g, " ")), issue: sentence(findingText(f)), repair: sentence(f.repair) || null });
    group.counts[severity] = (group.counts[severity] ?? 0) + 1;
    if (severity === "critical" || severity === "high") group.serious += 1;
    groups.set(id, group);
  }
  const order = (id: string) => id ? sections.findIndex((s) => s.id === id) : sections.length;
  return [...groups.values()].sort((a, b) => order(a.id) - order(b.id)).map((g) => ({
    ...g, findings: [...g.findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)),
  }));
}

export type ReviewChoice = "position" | "tracking" | "watch" | "back" | "reject";
export interface DecisionOptions {
  position: { allowed: boolean; reasons: string[] };
  tracking: { allowed: boolean; reason?: string };
  back?: { allowed: boolean; reason?: string };
  ackRequired: boolean;
}

export const REPORT_UNCHECKED = "This report version hasn't passed its checks yet";

export function withReportCheck(options: DecisionOptions, unchecked: boolean): DecisionOptions {
  if (!unchecked) return options;
  return {
    ...options,
    position: { allowed: false, reasons: [REPORT_UNCHECKED, ...options.position.reasons.filter((r) => r !== REPORT_UNCHECKED)] },
    tracking: { allowed: false, reason: REPORT_UNCHECKED },
    back: { allowed: false, reason: REPORT_UNCHECKED },
  };
}

export const NO_REVIEW = "No AI review stored for this report";
export const REVIEW_FAILED = "The AI review didn't pass";
export const CONCLUSION_WITHHELD = "The report withholds a conclusion";

export function decisionOptions(summary: Pick<ReviewSummary, "review" | "conclusion_status"> | null | undefined): DecisionOptions {
  const review = summary?.review ?? null;
  if (!review) return { position: { allowed: false, reasons: [NO_REVIEW] }, tracking: { allowed: false }, ackRequired: false };
  const reasons: string[] = [];
  if (!review.positionable || !review.trackable) {
    reasons.push(REVIEW_FAILED);
    for (const b of review.blocking ?? []) reasons.push(sentence(String(b).replace(/\.$/, "")));
  }
  if (summary?.conclusion_status === "withheld") reasons.push(CONCLUSION_WITHHELD);
  const unique = [...new Set(reasons.filter(Boolean))];
  return { position: { allowed: unique.length === 0, reasons: unique }, tracking: { allowed: Boolean(review.trackable) }, ackRequired: review.open_severe > 0 };
}

const STATUS: Record<ReviewChoice, string> = {
  position: "approved_for_position", tracking: "approved_for_tracking", watch: "watchlist", back: "needs_more_work", reject: "reject",
};

export function reviewBody(choice: ReviewChoice, { ack, reportHash }: { ack: boolean; reportHash: string | null | undefined }) {
  const status = Object.prototype.hasOwnProperty.call(STATUS, choice) ? STATUS[choice] : undefined;
  if (!status) throw new Error(`Unknown review choice: ${String(choice)}`);
  return { status, acknowledgeFindings: ack, reportHash };
}

export function refusalWords(code: unknown, message?: unknown, context: { reportUnchecked?: boolean } = {}): string {
  if (code === "STALE_REPORT" && context.reportUnchecked) return `${REPORT_UNCHECKED}, so it can't be approved or sent back yet. You can still put it on the watchlist or reject it.`;
  switch (code) {
    case "REPORT_REVIEW_FAILED": return "The AI review is missing or hasn't finished, so this report can't be approved yet. Send it back for more work, put it on the watchlist or reject it.";
    case "REVIEW_BLOCKS_POSITION": return "The AI review blocks approval for a position. You can approve it for tracking or send it back for more work.";
    case "RESEARCH_INCOMPLETE": return "The report withholds a conclusion, so it can't be approved for a position. Approve it for tracking or send it back for more work.";
    case "FINDINGS_NOT_ACKNOWLEDGED": return "Tick that you've read the serious findings before approving.";
    case "STALE_REPORT": return "The report changed since this page loaded. Reload the page and read the current report before deciding.";
    case "STALE_REPORT_INPUTS": return "The research changed since this report was written. Send it back so the report is redrafted.";
    case "REPORT_NOT_READY": return "The report isn't ready to approve yet.";
    default: return typeof message === "string" && message.trim() ? sentence(message) : "The decision couldn't be saved. Try again.";
  }
}
