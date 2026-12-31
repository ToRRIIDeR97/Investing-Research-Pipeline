import type { RunOutcome } from "./reporting/outcome";

export type StatusWord = "Passed" | "Finished with open problems" | "Needs your decision" | "Needs plan approval" | "Researching" | "Decided" | "Completed" | "Stopped" | "Not started";
export type StatusTone = "neutral" | "waiting" | "good" | "bad";

const TONE: Record<StatusWord, StatusTone> = {
  "Needs your decision": "waiting", "Needs plan approval": "waiting", Researching: "neutral",
  Passed: "good", "Finished with open problems": "waiting", Decided: "good", Completed: "good", Stopped: "bad", "Not started": "neutral",
};

export const FINAL_DECISIONS: ReadonlySet<string> = new Set(["approved_for_tracking", "approved_for_position", "watchlist", "reject"]);
export const isFinalDecision = (decision: string | null | undefined) => decision != null && FINAL_DECISIONS.has(String(decision).toLowerCase());

export const STOPPED_STATUSES: ReadonlySet<string> = new Set(["failed", "cancelled", "needs_more_work"]);

export function runStatusWord(status: string | null | undefined, waitingStageKey?: string | null, latestDecision?: string | null, outcome?: RunOutcome | null): StatusWord {
  if (!status) return "Not started";
  if (isFinalDecision(latestDecision)) return "Decided";
  if (waitingStageKey === "research_plan" && status === "waiting_for_human") return "Needs plan approval";
  if (["completed", "approved"].includes(status)) return outcome === "passed" ? "Passed" : outcome === "open_problems" ? "Finished with open problems" : "Decided";
  if (STOPPED_STATUSES.has(status)) return "Stopped";
  if (status === "waiting_for_human") return "Needs your decision";
  return "Researching";
}

interface CompanyRun { status: string; created_at: string | Date; waiting_stage_key?: string | null; latest_decision?: string | null; outcome?: RunOutcome | null }

export function companyStatusWord(runs: readonly CompanyRun[]): StatusWord {
  if (runs.some((r) => r.status === "waiting_for_human" && r.waiting_stage_key === "human_review" && !isFinalDecision(r.latest_decision))) return "Needs your decision";
  const latest = [...runs].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
  return runStatusWord(latest?.status, latest?.waiting_stage_key, latest?.latest_decision, latest?.outcome);
}

export const statusTone = (word: string): StatusTone => TONE[word as StatusWord] ?? "neutral";

const GOOD_STATES = new Set(["completed", "complete", "pass", "success", "approved", "healthy", "met"]);
const BAD_STATES = new Set(["failed", "fail", "error", "cancelled", "canceled", "critical", "danger", "not_met"]);
const WAITING_STATES = new Set(["waiting_for_human", "running", "queued", "pending", "needs_more_work", "caution", "warn", "partially_met"]);

export function stateTone(state: string | null | undefined): StatusTone {
  const s = String(state ?? "").toLowerCase();
  if (GOOD_STATES.has(s)) return "good";
  if (BAD_STATES.has(s)) return "bad";
  if (WAITING_STATES.has(s)) return "waiting";
  return "neutral";
}

export const STAGE_KEY: Record<StatusWord, string> = { Passed: "done", "Finished with open problems": "done", "Not started": "idea", Researching: "running", "Needs your decision": "review", "Needs plan approval": "plan", Decided: "done", Completed: "done", Stopped: "stopped" };

export function stageOf(asset: { id: string; latest_run?: { status: string; waiting_stage_key?: string | null; latest_decision?: string | null; outcome?: RunOutcome | null } | null }, reviewing?: ReadonlySet<string>): { key: string; label: StatusWord; tone: StatusTone } {
  const label: StatusWord = reviewing?.has(asset.id) ? "Needs your decision"
    : runStatusWord(asset.latest_run?.status, asset.latest_run?.waiting_stage_key, asset.latest_run?.latest_decision, asset.latest_run?.outcome);
  return { key: STAGE_KEY[label], label, tone: statusTone(label) };
}
