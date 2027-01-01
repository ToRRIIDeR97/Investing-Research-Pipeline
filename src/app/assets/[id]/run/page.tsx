"use client";

import { useState, useEffect, useRef } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import ui from "@/components/research-ui.module.css";
import { plainLabel } from "@/lib/research/reporting/plain-english";
import { plainFailure, plainProse, stopReason, testName } from "@/lib/research/reporting/display";
import { AssetHero } from "@/components/company/company";
import styles from "./page.module.css";
import { STAGE_CONFIG_MAP } from "@/lib/workflow/stages";
import type { SourceCoverage } from "@/lib/research/sources/reading-coverage";
import { FramingEditor, type FramingEdits } from "@/components/framing-editor";
import { pollTick, qualityNeedsRefresh, qualityRefreshKey, runProgressIsLive } from "@/lib/research/run-polling";
import { listRows } from "@/lib/research/reporting/data-views";
import { safeUrl } from "@/lib/research/reporting/presentation.mjs";
import { Card, Tag } from "@/components/ui/primitives";
import { outcomeOf, type RunOutcome } from "@/lib/research/reporting/outcome";
import { runStatusWord, stateTone, statusTone } from "@/lib/research/run-status";
import { flowStep, formatEstimate, phaseProgress, runFeed, runNow, type RunEstimate } from "@/lib/research/run-flow";
import { DepthPicker, FlowStepper, PhaseTrack, RunFeed } from "@/components/run-flow";
import { PageLoading } from "@/components/ui/loading";
import { readApi, warmApi, type ApiReply } from "@/lib/ui/api-read";
import { assetReads } from "@/lib/ui/page-data";
import { preloadReads } from "@/lib/ui/preload-reads";

interface Message {
  role: "user" | "assistant" | "system";
  content: string;
}

interface RunProgress {
  runId: string;
  outcome: RunOutcome | null;
  pipelineVersion: number;
  status: string;
  latestJob: {
    id: string;
    status: string;
    attempt_count: number;
    failure_reason: string | null;
    result_json: Record<string, unknown> | null;
  } | null;
  workerHealthy: boolean;
  sourceRoleCount: number;
  sourceCoverage: SourceCoverage | null;
  budgetLimit: number | null;
  currentStage: string | null;
  stages: {
    id: string;
    key: string;
    order: number;
    status: string;
    started_at?: string | null;
    completed_at?: string | null;
    failure_reason?: string | null;
    validation_result_json?: Record<string, unknown> | null;
  }[];
  tasks: {
    id: string;
    stage_id: string;
    agent_name: string | null;
    task_key: string;
    task_type: string;
    status: string;
    priority: number;
    retry_count: number;
    failure_reason: string | null;
    started_at: string | null;
    completed_at: string | null;
  }[];
  sourceCount: number;
  exportCount: number;
  totalCost: number;
  createdAt?: string;
  marketDataCutoffAt?: string | null;
  requestReset: { stages: string[]; request_ids: string[]; estimated_cost_usd: number } | null;
}

interface SourceDocument {
  id: string;
  title: string;
  source_type: string;
  publisher: string | null;
  url: string | null;
  created_at: string;
}

interface AgentTrace {
  id: string;
  task_id: string | null;
  agent_name: string;
  tool_name: string | null;
  status: string;
  created_at: string;
}

interface ModelCall {
  id: string;
  agent_name: string | null;
  model_provider: string;
  model_name: string;
  model_tier: string;
  status: string;
  cost_usd: string | null;
  latency_ms: number | null;
  created_at: string;
  error_message: string | null;
}

interface BacktestRun {
  id: string;
  status: string;
  strategy_name: string | null;
  strategy_prompt: string;
  symbol: string;
  benchmark_symbol: string | null;
  error_message: string | null;
  created_at: string;
}

interface ResearchQuality {
  status: "pass" | "needs_more_work" | "fail";
  actionReadiness: "triage_only" | "research_scaffold" | "review_ready" | "investment_ready";
  errors: string[];
  warnings: string[];
  missingCoverage: {
    key: string;
    severity: "low" | "medium" | "high" | "critical";
    area: string;
    description: string;
    requiredForCompletion: boolean;
  }[];
  counts: {
    sources: number;
    evidence: number;
    metrics: number;
    valuationSignals: number;
    scenarios: number;
    scenariosWithValueAnchors: number;
    openSourceGaps: number;
    reviewDecisions: number;
  };
}

interface TheaterData {
  sources: SourceDocument[];
  traces: AgentTrace[];
  modelCalls: ModelCall[];
  backtests: BacktestRun[];
}

interface TimelineEvent {
  id: string;
  time: string;
  type: "stage" | "task" | "source" | "trace" | "model" | "backtest" | "message";
  title: string;
  detail: string;
  status: string;
}

const THEATER_ROW_LIMIT = 200;

const progressReads = (id: string) => {
  const run = `/api/research-runs/${encodeURIComponent(id)}`;
  return [run, `${run}/sources?summary=1`, `${run}/agent-traces?summary=1&limit=${THEATER_ROW_LIMIT}`, `${run}/model-calls?summary=1&limit=${THEATER_ROW_LIMIT}`, `${run}/backtests?summary=1`];
};
const qualityRead = (id: string) => `/api/research-runs/${encodeURIComponent(id)}/quality`;
/** Always asks the server: what a poll or an action shows is never an answer from before it. */
const askNow = async (url: string): Promise<ApiReply> => {
  const res = await fetch(url);
  return { ok: res.ok, status: res.status, body: res.ok ? await res.json() : null };
};

function humanize(value: string | null | undefined) {
  return value ? plainLabel(value) : "Not known";
}

function formatMoney(value: string | number | null | undefined) {
  const numeric = Number(value || 0);
  return `$${numeric.toFixed(4)}`;
}

function formatTime(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildTimeline(
  progress: RunProgress | null,
  theater: TheaterData,
  messages: Message[]
): TimelineEvent[] {
  const events: TimelineEvent[] = [];

  for (const stage of progress?.stages || []) {
    events.push({
      id: `stage-${stage.id}`,
      time: stage.completed_at || stage.started_at || progress?.createdAt || new Date().toISOString(),
      type: "stage",
      title: stageLabel(stage.key),
      detail: stage.failure_reason ? stopReason(stage.failure_reason) : humanize(stage.status),
      status: stage.status,
    });
  }

  for (const task of progress?.tasks || []) {
    events.push({
      id: `task-${task.id}`,
      time: task.completed_at || task.started_at || progress?.createdAt || new Date().toISOString(),
      type: "task",
      title: task.agent_name || humanize(task.task_type),
      detail: task.failure_reason ? stopReason(task.failure_reason) : humanize(task.task_key),
      status: task.status,
    });
  }

  for (const source of theater.sources) {
    events.push({
      id: `source-${source.id}`,
      time: source.created_at,
      type: "source",
      title: source.title,
      detail: humanize(source.source_type),
      status: "completed",
    });
  }

  for (const trace of theater.traces) {
    events.push({
      id: `trace-${trace.id}`,
      time: trace.created_at,
      type: "trace",
      title: trace.agent_name,
      detail: trace.tool_name || "agent trace",
      status: trace.status,
    });
  }

  for (const call of theater.modelCalls) {
    events.push({
      id: `model-${call.id}`,
      time: call.created_at,
      type: "model",
      title: call.agent_name || call.model_tier,
      detail: `${call.model_provider}/${call.model_name}`,
      status: call.status,
    });
  }

  for (const backtest of theater.backtests) {
    events.push({
      id: `backtest-${backtest.id}`,
      time: backtest.created_at,
      type: "backtest",
      title: testName(backtest.strategy_name),
      detail: plainProse(backtest.error_message || backtest.strategy_prompt),
      status: backtest.status,
    });
  }

  messages.forEach((message, index) => {
    if (message.role !== "system") return;
    events.push({
      id: `message-${index}`,
      time: new Date().toISOString(),
      type: "message",
      title: "Note",
      detail: message.content,
      status: "completed",
    });
  });

  return events
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 36);
}

function stageLabel(key: string) {
  const name = STAGE_CONFIG_MAP[key]?.name ?? humanize(key);
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

function RunStatusTag({ status, waiting, outcome }: { status: string; waiting?: string | null; outcome?: RunOutcome | null }) {
  const word = runStatusWord(status, waiting, null, outcome);
  return <Tag tone={statusTone(word)}>{word}</Tag>;
}

function StatusBadge({ status }: { status: string }) {
  return <Tag tone={stateTone(status)}>{humanize(status).replace(/^./, (letter) => letter.toUpperCase())}</Tag>;
}

function ForecastYearsField({ value, onChange, disabled }: { value: number; onChange: (years: number) => void; disabled: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (text: string) => Math.max(3, Math.min(10, Math.round(Number(text) || 5)));
  return <label className={ui.field}>Forecast years<input type="number" min={3} max={10} step={1} value={draft ?? value} disabled={disabled}
    onChange={(event) => { setDraft(event.target.value); const years = Number(event.target.value); if (Number.isInteger(years) && years >= 3 && years <= 10) onChange(years); }}
    onBlur={() => { if (draft !== null) { onChange(clamp(draft)); setDraft(null); } }} /></label>;
}

function ResearchPlanCard({ plan }: { plan: Record<string, any> | null }) {
  if (!plan) return <p className={ui.notice}>Preparing the research plan…</p>;
  const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
  return <>
    <div className={ui.tileBody}><p className={ui.lead}>{plan.research_question || "No research question recorded."}</p></div>
    <dl className={`${ui.metadata} px-[22px]`}>
      <div><dt>Spending cap</dt><dd>{plan.budget?.limit_usd != null ? `$${plan.budget.limit_usd}` : "Not set"}</dd></div>
      <div><dt>Forecast years</dt><dd>{plan.forecast_years ?? "Not set"}</dd></div>
      <div><dt>Kind of business</dt><dd>{[...list(plan.composed_archetypes), ...list(plan.overlays)].map(humanize).join(" · ") || "Not set"}</dd></div>
      <div><dt>Sources up to</dt><dd>{plan.cutoffs?.source_cutoff_at ? new Date(plan.cutoffs.source_cutoff_at).toLocaleString() : "Not set"}</dd></div>
      <div><dt>Prices up to</dt><dd>{plan.cutoffs?.market_data_cutoff_at ? new Date(plan.cutoffs.market_data_cutoff_at).toLocaleString() : "Not set"}</dd></div>
    </dl>
    <div className="mt-3">
    {[
      ["Valuation methods", list(plan.valuation_methods).map((item) => `${humanize(item.method || item.method_key)}: ${item.allowed === false ? "excluded" : "included"}`)],
      ["Sources needed", list(plan.required_source_roles).map((item) => `${humanize(item.role)}: ${item.required === false ? "optional" : "required"}`)],
      ["What gets analysed", list(plan.required_analysis_modules).map((item) => `${humanize(item.artifact_type)}: ${item.required === false ? "optional" : "required"}`)],
      ["Steps", list(plan.applicable_stages).map((item) => `${item.order}. ${item.name || humanize(item.key)}`)],
    ].map(([title, values]) => <details key={String(title)} className={styles.fold}><summary>{title}<span className={ui.muted}>{(values as string[]).length}</span></summary><ul>{(values as string[]).map((value, index) => <li key={index}>{value}</li>)}</ul></details>)}
    </div>
  </>;
}

function SourceCoverageCard({ coverage }: { coverage: SourceCoverage }) {
  return <Card flush className={ui.s12} title="Source coverage" action={<span className={styles.count}>{(coverage.passages_read + (coverage.passages_reused ?? 0)).toLocaleString()} of {coverage.passages.toLocaleString()} passages</span>}>
    <div className={styles.inset}><p className={ui.muted}>{coverage.claims} facts from {coverage.documents_read + (coverage.documents_reused ?? 0)} of {coverage.documents} documents.{(coverage.passages_reused ?? 0) > 0 && ` This run read ${coverage.passages_read.toLocaleString()} passages and reused ${(coverage.claims_reused ?? 0).toLocaleString()} facts from ${coverage.passages_reused!.toLocaleString()} unchanged passages an earlier run had read.`}{coverage.core.length ? " Key documents are read in full or by section; the rest are sampled." : " Documents were sampled."}</p></div>
    {coverage.core.length > 0 && <div className={ui.table}><table><thead><tr><th>Key document</th><th>Reading</th><th className={ui.num}>Passages read</th></tr></thead><tbody>
      {coverage.core.map((doc) => <tr key={doc.source_id}><td>{doc.title}</td><td>{doc.mode === "full" ? "In full" : "Main sections"}</td><td className={ui.num}>{doc.read} of {doc.eligible}</td></tr>)}
    </tbody></table></div>}
    {coverage.questions.length > 0 && <div className={ui.table}><table><thead><tr><th>Plan question</th><th>Search</th><th className={ui.num}>Facts</th></tr></thead><tbody>
      {coverage.questions.map((question) => <tr key={question.id}><td>{question.question}</td><td>{question.searched_again ? "Searched again" : "Searched once"}</td><td className={ui.num}>{question.claims}</td></tr>)}
    </tbody></table></div>}
  </Card>;
}

function RunDetails({ progress, theater, quality, messages }: { progress: RunProgress; theater: TheaterData; quality: ResearchQuality | null; messages: Message[] }) {
  const completed = progress.stages.filter((stage) => stage.status === "completed").length;
  const running = progress.stages.filter((stage) => ["running", "waiting_for_human", "failed"].includes(stage.status));
  const blockers = quality?.missingCoverage.filter((item) => item.requiredForCompletion) || [];
  const events = buildTimeline(progress, theater, messages);
  return <>
    <Card flush className={ui.s8} title="Steps" action={<span className={styles.count}>{completed} of {progress.stages.length}</span>}>
      <div className={styles.inset}>
        <progress className={ui.progress} max={progress.stages.length || 1} value={completed} aria-label="Research progress" />
        {running.length > 0 && <p className={ui.muted}>Now: {running.map((stage) => `${stageLabel(stage.key)} (${humanize(stage.status)})`).join(" · ")}</p>}
        {progress.latestJob?.failure_reason && <><p className={ui.error} role="alert">{stopReason(progress.latestJob.failure_reason)}</p><details className={styles.fold}><summary>Technical details</summary><p className={`${ui.muted} ${ui.mono}`}>{progress.latestJob.failure_reason}</p></details></>}
        {!progress.workerHealthy && progress.latestJob?.status === "queued" && <p className={ui.notice}>Waiting for an available worker.</p>}
      </div>
      <ol className={styles.stages}>
        {progress.stages.map((stage) => <li key={stage.id} data-status={stage.status} data-gate={stage.key === "research_plan" ? "" : undefined} title={stage.failure_reason ? stopReason(stage.failure_reason) : undefined}>
          <span className={styles.stageName}>{stageLabel(stage.key)}{stage.key === "research_plan" && <span className={styles.gate}> · gate</span>}</span>
          <StatusBadge status={stage.status} />
        </li>)}
      </ol>
    </Card>
    <Card flush className={ui.s4} title="Run details">
      <dl className={ui.kv}>
        <dt>Run</dt><dd className={ui.mono}>{progress.runId.slice(0, 8)}</dd>
        <dt>Created</dt><dd>{progress.createdAt ? new Date(progress.createdAt).toLocaleString() : "Not set"}</dd>
        <dt>Job</dt><dd>{humanize(progress.latestJob?.status)}</dd>
        <dt>Use prices up to</dt><dd>{progress.marketDataCutoffAt ? new Date(progress.marketDataCutoffAt).toLocaleDateString() : "Not set"}</dd>
        <dt>Cost</dt><dd>{formatMoney(progress.totalCost)}{progress.budgetLimit != null ? ` of $${progress.budgetLimit}` : ""}</dd>
        <dt>Model calls</dt><dd>{theater.modelCalls.length}</dd>
        <dt>Sources</dt><dd>{progress.sourceCount}</dd>
        <dt>Exports</dt><dd>{progress.exportCount}</dd>
      </dl>
    </Card>
    <Card flush className={ui.s6} title="Quality checks" action={quality ? <StatusBadge status={quality.status} /> : undefined}>
      {quality ? <div className={styles.inset}>
        <dl className={ui.metadata}>{[["Evidence", quality.counts.evidence], ["Sources", quality.counts.sources], ["Valuation anchors", quality.counts.scenariosWithValueAnchors], ["Open gaps", quality.counts.openSourceGaps]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <p className={`${ui.muted} mt-2`}>Readiness: {humanize(quality.actionReadiness)}</p>
        {blockers.length > 0 && <ul className="mt-2 list-disc pl-[18px]">{blockers.map((item, index) => <li key={index}>{plainFailure(item.description) ?? plainProse(item.description)}</li>)}</ul>}
        {quality.errors.filter((error) => !blockers.some((item) => item.description === error)).map((error, index) => <p key={index} className={ui.error}>{plainFailure(error) ?? plainProse(error)}</p>)}
        {quality.warnings.length > 0 && <details className={`${styles.fold} mt-2`}><summary>Warnings<span className={ui.muted}>{quality.warnings.length}</span></summary><ul>{quality.warnings.map((warning, index) => <li key={index}>{plainFailure(warning) ?? plainProse(warning)}</li>)}</ul></details>}
      </div> : <p className={ui.empty}>Quality checks are not available yet.</p>}
    </Card>
    <Card flush className={ui.s6} title="Activity" action={<span className={styles.count}>{events.length}</span>}>
      <div className={styles.scroll}>
        {events.length ? events.map((event) => <div key={event.id} className={ui.row}><div><div className={ui.rowTitle}>{event.title}</div><p className={ui.rowMeta}>{event.detail} · {formatTime(event.time)}</p></div><StatusBadge status={event.status} /></div>) : <p className={ui.empty}>No activity yet.</p>}
      </div>
      <details className={styles.fold}><summary>Tasks<span className={ui.muted}>{progress.tasks.length}</span></summary>{progress.tasks.map((task) => <div key={task.id} className={ui.row}><div><div className={ui.rowTitle}>{task.agent_name || humanize(task.task_type)}</div><p className={ui.rowMeta}>{task.failure_reason ? stopReason(task.failure_reason) : humanize(task.task_key)}</p></div><StatusBadge status={task.status} /></div>)}</details>
    </Card>
    {progress.sourceCoverage && <SourceCoverageCard coverage={progress.sourceCoverage} />}
    <Card flush className={ui.s12} title="Model calls" action={<span className={styles.count}>{theater.modelCalls.length}</span>}>
      {theater.modelCalls.length ? <div className={`${ui.table} ${styles.scroll}`}><table><thead><tr><th>Agent</th><th>Model</th><th>Tier</th><th>Status</th><th className={ui.num}>Cost</th></tr></thead><tbody>
        {theater.modelCalls.map((call) => <tr key={call.id}><td>{call.agent_name || call.model_tier}{call.error_message && <div className={ui.error}>{stopReason(call.error_message)}</div>}</td><td className={ui.mono}>{call.model_provider}/{call.model_name}</td><td>{call.model_tier}</td><td><StatusBadge status={call.status} /></td><td className={ui.num}>{formatMoney(call.cost_usd)}</td></tr>)}
      </tbody></table></div> : <p className={ui.empty}>No model calls yet.</p>}
    </Card>
  </>;
}

export default function RunResearchPage() {
  const params = useParams();
  const assetId = params.id as string;
  const query = useSearchParams(), namedRun = query.has("new") ? null : query.get("run");
  preloadReads([...assetReads(assetId), ...(namedRun ? [...progressReads(namedRun), qualityRead(namedRun)] : [])]);

  const [phase, setPhase] = useState<"intake" | "plan" | "pipeline">("intake");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [assetName, setAssetName] = useState("");
  const [researchPlan, setResearchPlan] = useState<Record<string, any> | null>(null);
  const [planChangeNotes, setPlanChangeNotes] = useState("");
  const [planForecastYears, setPlanForecastYears] = useState(5);
  const [planEdits, setPlanEdits] = useState<FramingEdits>({});
  const [sourceCutoffAt, setSourceCutoffAt] = useState("");
  const [marketDataCutoffAt, setMarketDataCutoffAt] = useState("");
  const [budgetLimitUsd, setBudgetLimitUsd] = useState("");
  const [runType, setRunType] = useState("deep_dive");
  const [freshRead, setFreshRead] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const activeRunRef = useRef<string | null>(null);
  const progressRequest = useRef(0);
  const qualityShown = useRef<{ runId: string; key: string; at: number } | null>(null);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [quality, setQuality] = useState<ResearchQuality | null>(null);
  const [theater, setTheater] = useState<TheaterData>({
    sources: [],
    traces: [],
    modelCalls: [],
    backtests: [],
  });
  const [isProcessing, setIsProcessing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isBacktestSubmitting, setIsBacktestSubmitting] = useState(false);
  const [backtestPrompt, setBacktestPrompt] = useState("");
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [planFailed, setPlanFailed] = useState(false);
  const [actionError, setActionError] = useState<{ text: string; retryStart?: string } | null>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const [estimates, setEstimates] = useState<Record<string, RunEstimate>>({});
  const [estimatesFailed, setEstimatesFailed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feedAll, setFeedAll] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/research-runs/estimates").then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((data) => setEstimates(data && typeof data === "object" ? data : {})).catch(() => setEstimatesFailed(true));
  }, []);

  useEffect(() => {
    async function loadAssetContext() {
      setLoadError("");
      const named = new URLSearchParams(window.location.search);
      // The address names the run, so its progress needn't wait for the list that confirms it.
      const opening = named.has("new") ? null : named.get("run");
      if (opening) warmApi([...progressReads(opening), qualityRead(opening)]);
      try {
        const [assetRes, runsRes] = await Promise.all(assetReads(assetId).map(readApi));
        if (!assetRes.ok || !runsRes.ok) throw new Error("Unable to load research.");
        if (assetRes.ok) {
          const data = assetRes.body;
          setAssetName(data.canonical_name);
        }
        if (runsRes.ok) {
          const runs = runsRes.body;
          const requestedRunId = new URLSearchParams(window.location.search).get("run");
          const latestRun = !new URLSearchParams(window.location.search).has("new") && Array.isArray(runs)
            ? requestedRunId
              ? runs.find((run) => run.id === requestedRunId)
              : [...runs]
                .sort(
                  (a, b) =>
                    new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                )[0]
            : null;
          if (requestedRunId && !latestRun) throw new Error("Research run not found.");
          if (latestRun) {
            activeRunRef.current = latestRun.id;
            setRunId(latestRun.id);
            setPhase("pipeline");
            await fetchProgress(latestRun.id, opening === latestRun.id);
          }
        }
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : "Unable to load research.");
      } finally {
        setLoading(false);
      }
    }
    loadAssetContext();
  }, [assetId, loadAttempt]);

  useEffect(() => {
    if (!showLinkInput || !detailsOpen) return;
    const frame = requestAnimationFrame(() => { linkInput.current?.scrollIntoView({ block: "center" }); linkInput.current?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(frame);
  }, [showLinkInput, detailsOpen]);

  const runLive = runProgressIsLive(progress?.status, progress?.latestJob?.status);
  useEffect(() => {
    if (!runId || phase !== "pipeline" || !runLive) return;
    const interval = window.setInterval(pollTick(() => fetchProgress(runId), () => document.visibilityState !== "visible"), 5000);
    return () => window.clearInterval(interval);
  }, [runId, phase, runLive]);

  async function handleSend() {
    if (phase !== "intake" || !input.trim() || isProcessing) return;

    const userMessage = input.trim();
    setMessages((prev) => [...prev, { role: "user", content: userMessage }]);
    setIsProcessing(true);

    if (phase === "intake") await createAndStartRun(userMessage);

    setIsProcessing(false);
  }

  async function createAndStartRun(userMessage: string) {
    setIsProcessing(true);
    setActionError(null);
    let createdId: string | null = null;
    setMessages((prev) => [
      ...prev,
      { role: "system", content: "Creating the research…" },
    ]);

    try {
      const res = await fetch(`/api/assets/${assetId}/research-runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          run_type: runType,
          research_question: userMessage,
          requested_by: "user",
          ...(sourceCutoffAt ? { source_cutoff_at: new Date(sourceCutoffAt).toISOString() } : {}),
          ...(marketDataCutoffAt ? { market_data_cutoff_at: new Date(marketDataCutoffAt).toISOString() } : {}),
          ...(budgetLimitUsd ? { budget_limit_usd: Number(budgetLimitUsd) } : {}),
          ...(freshRead ? { fresh_read: true } : {}),
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Unable to create run");
      const run = await res.json();
      createdId = run.id;
      setInput("");
      activeRunRef.current = run.id;
      setRunId(run.id);
      window.history.replaceState(null, "", `/assets/${assetId}/run?run=${run.id}`);
      setPhase("pipeline");

      await startRun(run.id);
    } catch (error) {
      setMessages([]);
      setActionError(createdId
        ? { text: `The research was created but didn’t start.${reason(error)}`, retryStart: createdId }
        : { text: `The research couldn’t be created. Your question is still here, so you can try again.${reason(error)}` });
      if (createdId) void fetchProgress(createdId);
    } finally {
      setIsProcessing(false);
    }
  }

  function reason(error: unknown) {
    const known = plainFailure(error instanceof Error ? error.message : String(error));
    return known ? ` ${known}` : "";
  }

  async function startRun(id: string) {
    const startRes = await fetch(`/api/research-runs/${id}/run-system-pipeline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requested_by: "user" }),
    });
    if (!startRes.ok) throw new Error((await startRes.json().catch(() => ({}))).error || "Unable to queue run");
    setActionError(null);
    setMessages((prev) => [...prev, { role: "system", content: "Research started." }]);
    fetchProgress(id);
  }

  async function retryStart(id: string) {
    setIsProcessing(true);
    try { await startRun(id); }
    catch (error) { setActionError({ text: `The research still didn’t start.${reason(error)}`, retryStart: id }); }
    finally { setIsProcessing(false); }
  }

  async function handleApprovePlan() {
    if (!runId) return;
    setIsProcessing(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/research-runs/${runId}/approve-plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved_by: "user", forecast_years: planForecastYears, ...planEdits }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Unable to approve plan");
      setPhase("pipeline");
      setMessages((prev) => [...prev, { role: "system", content: "Plan approved. The research is carrying on." }]);
      fetchProgress(runId);
    } catch (error) {
      setActionError({ text: `The plan couldn’t be approved. Try again.${reason(error)}` });
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleRequestPlanChanges() {
    if (!runId || !planChangeNotes.trim()) return;
    if (Object.keys(planEdits).length && !window.confirm("Redrafting replaces the plan, so your edits to it are lost. Redraft anyway?")) return;
    setIsProcessing(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/research-runs/${runId}/request-plan-changes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: planChangeNotes.trim(), requested_by: "user" }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Unable to save plan changes");
      setMessages((prev) => [...prev, { role: "system", content: "Redrafting the plan with your feedback. The plan gate reopens when the new draft is ready." }]);
      setPlanChangeNotes("");
      setPhase("pipeline");
      fetchProgress(runId);
    } catch (error) {
      setActionError({ text: `The redraft couldn’t be requested. Your notes are still here.${reason(error)}` });
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleRequestReset(decision: "rerun" | "skip") {
    if (!runId) return;
    setIsProcessing(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/research-runs/${runId}/request-reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, actor: "user" }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Unable to record the decision");
      setMessages((prev) => [...prev, { role: "system", content: decision === "rerun" ? "Redoing those steps." : "Keeping the analysis as it is." }]);
      fetchProgress(runId);
    } catch (error) {
      setActionError({ text: `Your choice couldn’t be saved. Try again.${reason(error)}` });
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleCancelRun() {
    if (!runId || !window.confirm("Cancel this run? A cancelled run stops its current model call and cannot be resumed.")) return;
    setIsProcessing(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/research-runs/${runId}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actor: "user" }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Unable to cancel the run");
      setMessages((prev) => [...prev, { role: "system", content: "Run cancelled. A model call in progress stops within a few seconds." }]);
      fetchProgress(runId);
    } catch (error) {
      setActionError({ text: `The research couldn’t be stopped. Try again.${reason(error)}` });
    } finally {
      setIsProcessing(false);
    }
  }

  async function fetchProgress(id: string, opening = false) {
    const request = ++progressRequest.current;
    const current = () => activeRunRef.current === id && progressRequest.current === request;
    try {
      const ask = opening ? readApi : askNow;
      const [runRes, sourcesRes, tracesRes, modelCallsRes, backtestsRes] = await Promise.all(progressReads(id).map(ask));

      if (!runRes.ok) throw new Error("Unable to refresh this run.");
      const data = runRes.body;
      const sourceRows = listRows<SourceDocument>(sourcesRes.ok ? sourcesRes.body : []);
      const traceRows = listRows<AgentTrace>(tracesRes.ok ? tracesRes.body : []);
      const modelCallRows = listRows<ModelCall>(modelCallsRes.ok ? modelCallsRes.body : []);
      const backtestRows = listRows<BacktestRun>(backtestsRes.ok ? backtestsRes.body : []);
      const qualityKey = qualityRefreshKey(data, { sources: sourceRows.length,
        modelCalls: modelCallRows.length, backtests: backtestRows.length });
      const lastQuality = qualityShown.current?.runId === id ? qualityShown.current : null;
      const planWaiting = data.stages?.some((stage: any) => stage.stage_key === "research_plan" && stage.status === "waiting_for_human");
      const [qualityRes, planRes] = await Promise.all([
        qualityNeedsRefresh(lastQuality, qualityKey) ? ask(qualityRead(id)) : null,
        planWaiting ? askNow(`/api/research-runs/${id}/artifacts?type=research_plan`) : null,
      ]);
      const qualityData = qualityRes?.ok ? qualityRes.body : undefined;
      const artifactsData = planRes?.ok ? planRes.body : { artifacts: [] };
      if (planRes) setPlanFailed(!planRes.ok);
      if (!current()) return;
      const planArtifact = (artifactsData.artifacts || []).find((artifact: any) => artifact.type === "research_plan");
      if (planArtifact) {
        setResearchPlan(planArtifact.content_json || null);
        if (Number(planArtifact.content_json?.forecast_years) > 0) setPlanForecastYears(Number(planArtifact.content_json.forecast_years));
      }
      if (planWaiting) setPhase("plan");
      else if (phase === "plan") setPhase("pipeline");

      setProgress({
        runId: data.id,
        pipelineVersion: Number(data.pipeline_version || 0),
        status: data.status,
        outcome: outcomeOf(data.metadata_json),
        latestJob: data.latest_job || null,
        workerHealthy: Boolean(data.worker_health?.healthy),
        sourceRoleCount: Number(data.source_role_count || new Set((data.source_role_coverage || []).map((row: any) => row.source_role)).size),
        sourceCoverage: data.metadata_json?.source_coverage ?? null,
        budgetLimit: data.budget_limit_usd ? Number(data.budget_limit_usd) : null,
        currentStage: data.stages?.find((s: any) => s.status === "running")?.stage_key || null,
        stages: data.stages?.map((s: any) => ({
          id: s.id,
          key: s.stage_key,
          order: s.stage_order,
          status: s.status,
          started_at: s.started_at,
          completed_at: s.completed_at,
          failure_reason: s.failure_reason,
          validation_result_json: s.validation_result_json,
        })) || [],
        tasks: (data.tasks || []).map((t: any) => ({
          id: t.id,
          stage_id: t.stage_id,
          agent_name: t.agent_name,
          task_key: t.task_key,
          task_type: t.task_type,
          status: t.status,
          priority: t.priority,
          retry_count: t.retry_count,
          failure_reason: t.failure_reason,
          started_at: t.started_at,
          completed_at: t.completed_at,
        })),
        sourceCount: sourceRows.length,
        exportCount: data.metadata_json?.export_count || 0,
        totalCost: parseFloat(data.actual_cost_usd || "0"),
        createdAt: data.created_at,
        marketDataCutoffAt: data.market_data_cutoff_at,
        requestReset: data.request_reset ?? null,
      });

      setTheater({
        sources: sourceRows,
        traces: traceRows,
        modelCalls: modelCallRows,
        backtests: backtestRows,
      });
      if (qualityRes) {
        setQuality(qualityData ?? null);
        qualityShown.current = qualityData ? { runId: id, key: qualityKey, at: Date.now() } : null;
      }
      setLoadError("");
    } catch (error) {
      if (current()) setLoadError("This run couldn’t be refreshed. What you see may be out of date.");
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !runId) return;

    setIsUploading(true);
    setMessages((prev) => [
      ...prev,
      { role: "system", content: `Uploading ${file.name}…` },
    ]);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("source_type", "upload");
      formData.append("title", file.name);

      const res = await fetch(`/api/research-runs/${runId}/sources/ingest`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error?.message || "Upload failed");
      }

      const doc = await res.json();
      setMessages((prev) => [
        ...prev,
        {
          role: "system",
          content: `Added ${doc.title || file.name}.`,
        },
      ]);
      fetchProgress(runId);
    } catch (error: any) {
      setMessages((prev) => [
        ...prev,
        { role: "system", content: `${file.name} couldn’t be added.${reason(error)}` },
      ]);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleLinkAttach() {
    if (!linkUrl.trim() || !runId) return;

    setIsUploading(true);
    setMessages((prev) => [
      ...prev,
      { role: "system", content: "Reading the link…" },
    ]);

    try {
      const formData = new FormData();
      formData.append("source_type", "url");
      formData.append("url", linkUrl);
      formData.append("title", linkUrl);

      const res = await fetch(`/api/research-runs/${runId}/sources/ingest`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error?.message || "Ingest failed");
      }

      const doc = await res.json();
      setMessages((prev) => [
        ...prev,
        {
          role: "system",
          content: `Added ${doc.title || linkUrl}.`,
        },
      ]);
      setLinkUrl("");
      setShowLinkInput(false);
      fetchProgress(runId);
    } catch (error: any) {
      setMessages((prev) => [
        ...prev,
        { role: "system", content: `That link couldn’t be added. Check the address and try again.${reason(error)}` },
      ]);
    } finally {
      setIsUploading(false);
    }
  }

  async function handleBacktestRequest() {
    if (!runId || !backtestPrompt.trim()) return;

    setIsBacktestSubmitting(true);
    try {
      const res = await fetch(`/api/research-runs/${runId}/backtests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strategy_prompt: backtestPrompt.trim(),
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Backtest request failed");
      }

      const backtest = await res.json();
      setMessages((prev) => [
        ...prev,
        {
          role: "system",
          content: `The trading rule test for ${backtest.symbol} is queued.`,
        },
      ]);
      setBacktestPrompt("");
      fetchProgress(runId);
    } catch (error: any) {
      setMessages((prev) => [
        ...prev,
        { role: "system", content: `The trading rule couldn’t be tested.${reason(error)}` },
      ]);
    } finally {
      setIsBacktestSubmitting(false);
    }
  }

  if (loading) return <div className={ui.page}><PageLoading shape="detail" label="Loading the research run" /></div>;
  const finalReviewWaiting = progress?.stages.some((stage) => stage.key === "human_review" && stage.status === "waiting_for_human");
  const lastMessage = messages[messages.length - 1];
  const startNew = () => { activeRunRef.current = null; window.history.replaceState(null, "", `/assets/${assetId}/run?new=1`); setRunId(null); setProgress(null); setQuality(null); qualityShown.current = null; setResearchPlan(null); setPhase("intake"); setActionError(null); setMessages([]); setTheater({ sources: [], traces: [], modelCalls: [], backtests: [] }); setLoadError(""); };
  const step = phase === "intake" ? 1 : phase === "plan" ? 2 : flowStep({ hasRun: !!runId, status: progress?.status, stages: progress?.stages ?? [] }).index;
  const stagesDone = progress?.stages.filter((stage) => stage.status === "completed" || stage.status === "skipped").length ?? 0;
  const stopped = !!progress && ["failed", "cancelled", "needs_more_work"].includes(progress.status);
  const decided = !!progress && ["completed", "approved"].includes(progress.status);
  const now = progress ? runNow(progress.stages) : null;
  const feed = progress ? runFeed(progress.stages) : [];
  const advancedSummary = [budgetLimitUsd ? `Cap $${budgetLimitUsd}` : "No spending cap", sourceCutoffAt || marketDataCutoffAt ? "custom dates" : "sources and prices up to now"].join(" · ");
  const planRunType = String(researchPlan?.run_type || runType);

  const actionAlert = actionError && <p className={ui.error} role="alert">{actionError.text}{actionError.retryStart && <button type="button" onClick={() => void retryStart(actionError.retryStart!)} disabled={isProcessing}>Try again</button>}</p>;

  return <div className={`${ui.page} ${ui.withBack}`}>
    <Link href={`/assets/${assetId}/view${runId ? `?run=${runId}` : ""}`} className={ui.back}><ArrowLeft size={14} />{assetName || "Back"}</Link>
    <AssetHero assetId={assetId} name={assetName || "Research"}
      meta={[phase === "intake" ? "New research" : progress?.createdAt ? `Started ${new Date(progress.createdAt).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" })}` : null]}
      status={phase !== "intake" && progress ? <RunStatusTag status={progress.status} waiting={progress.stages.find((s) => s.status === "waiting_for_human")?.key} outcome={progress.outcome} /> : undefined}
      actions={runId && progress && phase === "pipeline" ? <>
        <Link href={`/assets/${assetId}/view?view=memo&run=${runId}`} className={ui.secondary}>Read research</Link>
        {!stopped && !decided && <button className={ui.secondary} onClick={handleCancelRun} disabled={isProcessing}>Stop research</button>}
        {(stopped || decided) && <button type="button" className={stopped ? ui.primary : ui.secondary} onClick={startNew}>Refresh research</button>}
      </> : undefined} />
    <FlowStepper current={step} />
    {loadError && <p className={ui.error} role="alert">{loadError}<button type="button" onClick={() => runId ? void fetchProgress(runId) : setLoadAttempt((n) => n + 1)}>Try again</button></p>}
    {phase === "pipeline" && actionAlert}
    {lastMessage && lastMessage.role === "system" && <p className={`${ui.banner} ${ui.notes} ${ui.muted}`} role="status">{lastMessage.content}</p>}

    {phase === "intake" && !loadError ? <form className={styles.narrow} onSubmit={(event) => { event.preventDefault(); handleSend(); }}>
      <Card flush title="Your question" action={<Link href="/research/new" className={ui.textLink}>Change company</Link>}>
        <div className={`${ui.form} ${ui.tileBody}`}>
          <label className={ui.field}><span className="sr-only">Research question</span><textarea rows={4} value={input} onChange={(event) => setInput(event.target.value)} placeholder={`What would you like to understand about ${assetName}?`} disabled={isProcessing} required /></label>
          <div className="flex flex-wrap gap-x-5 gap-y-1">{["Long-term investment thesis", "Update valuation"].map((label, index) => <button key={label} type="button" className={ui.textLink} onClick={() => setInput(index === 0 ? `Research ${assetName} as a long-term compounder` : "Update valuation with latest data")}>{label}</button>)}</div>
          <DepthPicker value={runType} onChange={setRunType} estimates={estimates} disabled={isProcessing} />
          {estimatesFailed && <p className={ui.muted}>Past-run estimates are unavailable right now.</p>}
        </div>
        <details className={styles.fold}>
          <summary>Advanced<span className={ui.muted}>{advancedSummary}</span></summary>
          <div className={`${ui.form} ${ui.tileBody}`}>
            <label className={ui.field}>Spending cap (USD)<input type="number" min="0" step="0.01" value={budgetLimitUsd} onChange={(event) => setBudgetLimitUsd(event.target.value)} disabled={isProcessing} placeholder="No cap" /></label>
            <label className={ui.field}>Use sources up to<input type="datetime-local" value={sourceCutoffAt} onChange={(event) => setSourceCutoffAt(event.target.value)} disabled={isProcessing} /></label>
            <label className={ui.field}>Use prices up to<input type="datetime-local" value={marketDataCutoffAt} onChange={(event) => setMarketDataCutoffAt(event.target.value)} disabled={isProcessing} /></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={freshRead} onChange={(event) => setFreshRead(event.target.checked)} disabled={isProcessing} />Read every document again (slower, costs more)</label>
          </div>
        </details>
        {actionAlert && <div className={ui.tileBody}>{actionAlert}</div>}
        <div className={ui.actions}><span className={ui.muted}>Next we draft a plan. The run stops there for your approval.</span><button className={ui.primary} disabled={isProcessing || !input.trim()}>{isProcessing ? "Creating…" : "Draft the plan"}</button></div>
      </Card>
    </form> : phase === "plan" ? <div className={ui.grid}>
      <Card flush className={ui.s8} title="Here's the plan" action={<Tag tone="waiting">Needs plan approval</Tag>}>
        {researchPlan && <div className="border-b border-[var(--line-soft)] [&>section]:m-0 [&>section]:rounded-none [&>section]:border-0"><FramingEditor key={`${researchPlan.generated_at}`} plan={researchPlan} disabled={isProcessing} onChange={setPlanEdits} /></div>}
        {!researchPlan && planFailed ? <div className={ui.tileBody}><p className={ui.error} role="alert">The plan couldn’t be loaded.<button type="button" onClick={() => runId && void fetchProgress(runId)}>Try again</button></p></div> : <ResearchPlanCard plan={researchPlan} />}
      </Card>
      <Card flush className={ui.s4} title="Your decision">
        <dl className={ui.kv}>
          <dt>Past runs like this</dt><dd>{formatEstimate(estimates[planRunType])}</dd>
          <dt>Stops again</dt><dd>When the report is ready</dd>
        </dl>
        <div className={`${ui.form} ${ui.tileBody}`}>
          <ForecastYearsField value={planForecastYears} onChange={setPlanForecastYears} disabled={isProcessing} />
          <label className={ui.field}>Anything to change?<textarea rows={4} value={planChangeNotes} onChange={(event) => setPlanChangeNotes(event.target.value)} disabled={isProcessing} placeholder="Say it in your words and the plan is redrafted" /></label>
        </div>
        {planChangeNotes.trim() && <p className={`${ui.muted} px-[22px]`}>Redraft with your notes, or clear the box to approve the plan as it is.</p>}
        {actionAlert && <div className={ui.tileBody}>{actionAlert}</div>}
        <div className={ui.actions}>
          <button className={ui.secondary} onClick={handleRequestPlanChanges} disabled={isProcessing || !planChangeNotes.trim()}>Redraft</button>
          <button className={ui.primary} onClick={handleApprovePlan} disabled={isProcessing || !researchPlan || !!planChangeNotes.trim()}>{isProcessing ? "Saving…" : "Approve and start"}</button>
        </div>
      </Card>
    </div> : progress ? <div className={styles.flow}>
      {finalReviewWaiting && <Card flush title="Ready for your review" action={<Tag tone="waiting">Needs your decision</Tag>}>
        <div className={`${ui.tileBody} flex flex-wrap items-center justify-between gap-3`}>
          <p className={ui.muted}>The report and its AI review are ready{quality ? `; readiness: ${humanize(quality.actionReadiness)}` : ""}. Your decision saves the report and sets when to check it again.</p>
          <span className="flex gap-2"><Link className={ui.secondary} href={`/assets/${assetId}/view?view=memo&run=${runId}`}>Read the report</Link><Link className={ui.primary} href={`/review?run=${runId}`}>Review research</Link></span>
        </div>
      </Card>}
      {decided && <Card flush title="Finished">
        <div className={`${ui.tileBody} flex flex-wrap items-center justify-between gap-3`}><p className={ui.muted}>{progress.outcome === "open_problems" ? "The report is written. The automatic review left open problems, listed at the top of it." : progress.outcome === "passed" ? "The report is written and passed the automatic review." : "The report is written and your decision is saved."}</p><Link className={ui.primary} href={`/assets/${assetId}/view?view=memo&run=${runId}`}>Read research</Link></div>
      </Card>}
      {progress.requestReset && <Card flush aria-label="Re-run approval" title="Redo part of the analysis?" action={<Tag tone="waiting">Needs your decision</Tag>}>
        <div className={ui.tileBody}>
          <p className={ui.muted}>The team wants to redo part of the analysis to answer {progress.requestReset.request_ids.length === 1 ? "one report question" : `${progress.requestReset.request_ids.length} report questions`}. That repeats {progress.requestReset.stages.length} steps, which cost {formatMoney(progress.requestReset.estimated_cost_usd)}. Skipping keeps the current analysis and lists the requests as open questions.</p>
          <ul className="mt-2">{progress.requestReset.stages.map((stage) => <li key={stage}>{stageLabel(stage)}</li>)}</ul>
        </div>
        <div className={ui.actions}>
          <button className={ui.secondary} onClick={() => handleRequestReset("skip")} disabled={isProcessing}>Keep it as it is</button>
          <button className={ui.primary} onClick={() => handleRequestReset("rerun")} disabled={isProcessing}>{isProcessing ? "Saving…" : "Redo those steps"}</button>
        </div>
      </Card>}
      <Card flush title="Progress">
        <div className={styles.progress}>
          <div className={styles.bigCount}><strong>{stagesDone}</strong><span>of {progress.stages.length} steps</span></div>
          <progress className={ui.progress} max={progress.stages.length || 1} value={stagesDone} aria-label="Research progress" />
          {stopped ? <p className={ui.error} role="alert">{stopReason(progress.latestJob?.failure_reason || progress.stages.find((s) => s.status === "failed")?.failure_reason)} The full message is under Behind the scenes.</p>
            : now ? <p className={ui.lead}>Now: {now.charAt(0).toLowerCase() + now.slice(1)}.</p>
            : !progress.workerHealthy && progress.latestJob?.status === "queued" ? <p className={ui.notice}>Waiting for an available worker.</p> : null}
          <PhaseTrack phases={phaseProgress(progress.stages)} />
          <dl className={styles.facts}>
            <div><dt>Sources read</dt><dd>{progress.sourceCount}</dd></div>
            <div><dt>Facts found</dt><dd>{quality?.counts.evidence ?? "—"}</dd></div>
            <div><dt>Spent</dt><dd>${progress.totalCost.toFixed(2)}{progress.budgetLimit != null ? ` of $${progress.budgetLimit}` : ""}</dd></div>
          </dl>
        </div>
        <div className={ui.actions}>
          <span className={ui.muted}>{decided || stopped ? "Found something new? Add it and it’s used next time." : "You can leave this page. Home shows it when it needs you."}</span>
          <button className={ui.secondary} onClick={() => { setDetailsOpen(true); setShowLinkInput(true); }} disabled={isUploading}>Add a source</button>
        </div>
      </Card>
      <Card title="What's happening" action={feed.length > 8 ? <button className={ui.textLink} onClick={() => setFeedAll(!feedAll)}>{feedAll ? "Show latest" : `Show all ${feed.length}`}</button> : undefined}>
        <RunFeed items={feedAll ? feed : feed.slice(0, 8)} />
      </Card>
      <details className={styles.details} open={detailsOpen} onToggle={(event) => { if (event.target === event.currentTarget) setDetailsOpen(event.currentTarget.open); }}>
        <summary>Behind the scenes<span className={ui.muted}>every step, check, source and cost</span></summary>
        <div className={ui.grid}>
          <RunDetails progress={progress} theater={theater} quality={quality} messages={messages} />
          <Card flush className={ui.s6} title="Sources" action={<span className={styles.count}>{theater.sources.length}</span>}>
            <div className={styles.scroll}>{theater.sources.length ? theater.sources.map((source) => <div key={source.id} className={ui.row}><div><div className={ui.rowTitle}>{safeUrl(source.url) ? <a href={safeUrl(source.url)!} target="_blank" rel="noreferrer" className="hover:underline">{source.title}</a> : source.title}</div><p className={ui.rowMeta}>{[humanize(source.source_type), source.publisher].filter(Boolean).join(" · ")}</p></div></div>) : <p className={ui.empty}>No sources attached.</p>}</div>
            <input type="file" ref={fileInputRef} onChange={handleFileUpload} className="hidden" aria-label="Upload source file" />
            {showLinkInput && <form className={`${ui.form} ${ui.tileBody}`} onSubmit={(event) => { event.preventDefault(); handleLinkAttach(); }}><label className={ui.field}>Source URL<input ref={linkInput} type="url" value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} required disabled={isUploading} /></label><div className="flex gap-3"><button className={ui.primary} disabled={isUploading || !linkUrl.trim()}>Attach source</button><button type="button" className={ui.secondary} onClick={() => { setShowLinkInput(false); setLinkUrl(""); }}>Cancel</button></div></form>}
            <div className={ui.actions}><button className={ui.textLink} onClick={() => setShowLinkInput(!showLinkInput)} disabled={isUploading}>Attach link</button><button className={ui.secondary} onClick={() => fileInputRef.current?.click()} disabled={isUploading}>{isUploading ? "Attaching…" : "Attach file"}</button></div>
          </Card>
          <Card flush className={ui.s6} title="Trading-rule tests" action={<span className={styles.count}>{theater.backtests.length}</span>}>
            {theater.backtests.length ? theater.backtests.map((test) => <div key={test.id} className={ui.row}><div><div className={ui.rowTitle}>{testName(test.strategy_name)}</div><p className={ui.rowMeta}>{plainProse(test.error_message || test.strategy_prompt)}</p></div><StatusBadge status={test.status} /></div>) : <p className={ui.empty}>No trading rules were tested.</p>}
            <form className={`${ui.form} ${ui.tileBody}`} onSubmit={(event) => { event.preventDefault(); handleBacktestRequest(); }}><label className={ui.field}>Strategy<textarea rows={3} value={backtestPrompt} onChange={(event) => setBacktestPrompt(event.target.value)} disabled={isBacktestSubmitting} placeholder="Describe the strategy to test" required /></label><div><button className={ui.primary} disabled={isBacktestSubmitting || !backtestPrompt.trim()}>{isBacktestSubmitting ? "Queueing…" : "Queue backtest"}</button></div></form>
          </Card>
        </div>
      </details>
    </div> : null}
  </div>;
}
