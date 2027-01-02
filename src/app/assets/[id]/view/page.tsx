"use client";

import { ArrowLeft } from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";

import styles from "./page.module.css";
import ui from "@/components/research-ui.module.css";
import { CompanyHeader, PageTabs, useQuote } from "@/components/company/company-header";
import type { MenuItem } from "@/components/company/more-menu";
import { CompanyFinancials } from "@/components/company-financials/company-financials";
import { FinancialStatements } from "@/components/financial-statements";
import { DecideDialog } from "@/components/memo/decide-dialog";
import { ResearchArticle } from "@/components/memo/research-article";
import { SourcesPage } from "@/components/memo/sources-page";
import { ValuationPage } from "@/components/memo/valuation-page";
import { InvestingNotebook } from "@/components/notebook/investing-notebook";
import { NOTEBOOK_OPEN_EVENT, NotebookDrawer } from "@/components/notebook/notebook-drawer";
import { AlertDialog } from "@/components/alerts/alert-dialog";
import { useJson } from "@/components/markets/use-json";
import { useNotebook } from "@/components/notebook/use-notebook";
import { ResearchChat } from "@/components/research-chat";
import { KPIDashboard } from "@/components/research-dashboards";
import { ResearchReport } from "@/components/research-report";
import { Fold } from "@/components/ui/fold";
import { PageLoading } from "@/components/ui/loading";
import { Tag } from "@/components/ui/primitives";
import { isTab, type TabKey } from "@/lib/financials/view";
import { assetSnapshot } from "@/lib/research/asset-snapshot";
import type { LastDecision } from "@/lib/research/last-decision";
import { priceSince } from "@/lib/research/price-now";
import { isStoppedRun, primaryRunChoice, type PrimaryRunInput } from "@/lib/research/primary-run";
import { REPORT_TABS, VIEW_LABELS, tabOf, viewFromQuery, viewQuery, type ReportView } from "@/lib/research/report-tabs";
import { artifactContent, pickShownRun, researchObservations, runIsTerminal } from "@/lib/research/reporting/data-views";
import { decisionLabel, shortName } from "@/lib/research/reporting/display";
import type { ResearchMemo } from "@/lib/research/reporting/research-memo";
import { runProgressIsLive } from "@/lib/research/run-polling";
import { OpenProblems } from "@/components/memo/open-problems";
import { runStatusWord, statusTone, type StatusWord } from "@/lib/research/run-status";

type ResearchRecord = Record<string, any>;

interface AssetDetail {
  id: string;
  canonical_name: string;
  slug: string;
  asset_kind: string;
  sector: string | null;
  industry: string | null;
  description: string | null;
  status: string;
  base_currency: string | null;
  home_country: string | null;
  listings?: { symbol: string; is_primary: boolean }[];
}

interface ResearchData {
  asset: AssetDetail | null;
  runs: ResearchRecord[];
  activeRun: ResearchRecord | null;
  runDetail: ResearchRecord | null;
  evidence: ResearchRecord[];
  metrics: ResearchRecord[];
  signals: ResearchRecord[];
  backtests: ResearchRecord[];
  sources: ResearchRecord[];
  modelCalls: ResearchRecord[];
  report: ResearchRecord | null;
  artifacts: ResearchRecord[];
}

const emptyResearchData: ResearchData = {
  asset: null,
  runs: [],
  activeRun: null,
  runDetail: null,
  evidence: [],
  metrics: [],
  signals: [],
  backtests: [],
  sources: [],
  modelCalls: [],
  report: null,
  artifacts: [],
};

type TabId = ReportView;
const fullReportTabs: readonly TabId[] = ["thesis", "kpis", "notebook"];


export default function ViewResearchPage() {
  return <Suspense fallback={<div className={ui.page}><PageLoading shape="report" label="Loading research" /></div>}><ViewResearch /></Suspense>;
}

function ViewResearch() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const requestedRunId = searchParams.get("run");
  const requestedView = searchParams.get("view");
  const params = useParams();
  const assetId = String(params.id);
  const notebookApi = useNotebook(assetId);
  const [data, setData] = useState<ResearchData>(emptyResearchData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const activeTab:TabId = viewFromQuery(requestedView);
  const [deciding, setDeciding] = useState(false);
  const loadVersion = useRef(0);
  const shownRun = useRef<ResearchRecord | null>(null);
  const shownFull = useRef(false);
  const pinnedRunId = useRef<string | null>(null);
  const activeTabRef = useRef(activeTab);
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);

  const [refresh, setRefresh] = useState<'idle' | 'busy' | 'failed'>('idle');

  const loadResearch = useCallback(async (quiet = false, force = false) => {
    const version = ++loadVersion.current;
    if (!quiet) setLoading(true);
    setError(null);

    try {
      const [asset, runs] = await Promise.all([
        fetchJson<AssetDetail | null>(`/api/assets/${assetId}`, null),
        fetchJson<ResearchRecord[]>(`/api/assets/${assetId}/research-runs`, []),
      ]);

      const sortedRuns = [...runs].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      if (version !== loadVersion.current) return;
      const targetRunId = requestedRunId;
      const preferred = primaryRunChoice(sortedRuns as (ResearchRecord & PrimaryRunInput)[])?.run as ResearchRecord | undefined;
      const orderedRuns = preferred ? [preferred, ...sortedRuns.filter((run) => run.id !== preferred.id)] : sortedRuns;
      const activeRun = pickShownRun(orderedRuns, targetRunId, pinnedRunId.current);
      if (targetRunId && !activeRun) throw new Error("Research run not found.");
      pinnedRunId.current = activeRun?.id ?? null;

      if (!activeRun) {
        shownRun.current = null;
        shownFull.current = false;
        setData({ ...emptyResearchData, asset, runs: sortedRuns });
        return;
      }
      const shown = shownRun.current;
      const full = fullReportTabs.includes(activeTabRef.current);
      if (quiet && !force && shown && shown.id === activeRun.id && shown.status === activeRun.status && (shownFull.current || !full)
        && String(shown.updated_at) === String(activeRun.updated_at) && !runProgressIsLive(String(activeRun.status))) {
        setData((current) => ({ ...current, asset, runs: sortedRuns, activeRun }));
        return;
      }

      const runId = activeRun.id;
      const [runDetail, report] = await Promise.all([
        fetchJson<ResearchRecord | null>(`/api/research-runs/${runId}`, null),
        fetchJson<ResearchRecord | null>(`/api/research-runs/${runId}/report${full ? "" : "?summary=1"}`, null),
      ]);
      const readModels = report?.read_models ?? {};
      const artifacts = Array.isArray(report?.artifacts) ? report.artifacts : [];
      const evidence = Array.isArray(readModels.evidence) ? readModels.evidence : [];
      const metrics = Array.isArray(readModels.metrics) ? readModels.metrics : [];
      const signals = Array.isArray(readModels.valuation_signals) ? readModels.valuation_signals : [];
      const backtests = Array.isArray(readModels.backtests) ? readModels.backtests : [];
      const sources = Array.isArray(readModels.sources) ? readModels.sources : [];
      const modelCalls = Array.isArray(readModels.model_calls) ? readModels.model_calls : [];

      if (version !== loadVersion.current) return;
      shownRun.current = activeRun;
      shownFull.current = full;
      setData({
        asset,
        runs: sortedRuns,
        activeRun,
        runDetail,
        evidence,
        metrics,
        signals,
        backtests,
        sources,
        modelCalls,
        report,
        artifacts,
      });
    } catch (loadError) {
      if (version !== loadVersion.current) return;
      console.error(loadError);
      if (!quiet) setError(loadError instanceof Error ? loadError.message : "Unable to load research");
      return false;
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [assetId, requestedRunId, setLoading, setError, setData]);

  useEffect(() => {
    if (requestedRunId && data.asset?.id === assetId && data.activeRun?.id === requestedRunId) return;
    pinnedRunId.current = null;
    void loadResearch();
    return () => { loadVersion.current++; };
  }, [assetId, requestedRunId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !runIsTerminal(shownRun.current?.status)) void loadResearch(true);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [assetId, requestedRunId]);

  const needsFullReport = Boolean(data.report?.summary) && fullReportTabs.includes(activeTab);
  useEffect(() => {
    if (needsFullReport && !loading && !error) void loadResearch();
  }, [needsFullReport, loading, error, loadResearch]);

  const snapshot = useMemo(() => assetSnapshot(data.artifacts), [data.artifacts]);
  const quote = useQuote(assetId), { data: lastDecision, reload: reloadDecision } = useJson<LastDecision | null>(`/api/assets/${assetId}/decision`), [alerting, setAlerting] = useState(false);
  const onDecided = useCallback(() => { void loadResearch(true); reloadDecision(); }, [loadResearch, reloadDecision]);

  function sectionHref(section: TabId, runId?: string) {
    const query = new URLSearchParams(searchParams.toString());
    query.set("view", viewQuery(section));
    query.delete("proposal"); query.delete("section");
    if (runId ?? data.activeRun?.id) query.set("run", runId ?? data.activeRun!.id);
    return `/assets/${assetId}/view?${query}`;
  }

  if (loading || (!error && needsFullReport) || (!error && data.asset && (data.asset.id !== assetId || (requestedRunId && data.activeRun?.id !== requestedRunId)))) return <div className={ui.page}><PageLoading shape="report" label="Loading research" /></div>;
  if (error || !data.asset) return <div className={styles.message} role="alert">{error ?? "We couldn’t find this company."}<button onClick={() => void loadResearch()}>Try again</button></div>;

  const asset = data.asset, run = data.activeRun, name = asset.canonical_name, who = shortName(name);
  const listing = (asset.listings?.find((item) => item.is_primary) ?? asset.listings?.[0])?.symbol ?? null, ticker = asset.asset_kind === "equity" ? listing?.replace(/_TEST.*$/, "") ?? null : null;
  const memo = (data.report?.memo ?? null) as ResearchMemo | null;
  const now = memo && quote ? priceSince({ price: quote.last, day: quote.day, currency: quote.currency }, { day: memo.verdict.priceDate, currency: memo.currency }, quote.splits) : null;
  const reportDocument = data.report?.report_document ?? null;
  const reportHash = typeof reportDocument?.content_hash === "string" ? reportDocument.content_hash : null;
  const word: StatusWord = runStatusWord(run?.status, run?.waiting_stage_key, run?.latest_decision, run?.outcome), runLink = `/assets/${assetId}/run${run ? `?run=${encodeURIComponent(String(run.id))}` : ""}`, newRun = `/assets/${assetId}/run?new=1`;
  const viewArtifacts = [...data.artifacts, ...(reportDocument?.artifacts ?? []).filter((a: ResearchRecord) => !data.artifacts.some((b) => b.id === a.id))];
  const current = tabOf(activeTab);

  const primary = !run ? <Link href={newRun} className={ui.primary}>Start research</Link>
    : word === "Needs your decision" ? memo?.reviewOpen ? <button type="button" className={ui.primary} onClick={() => setDeciding(true)}>Review and decide</button> : <Link href={`/review?run=${encodeURIComponent(String(run.id))}`} className={ui.primary}>Review and decide</Link>
    : word === "Needs plan approval" ? <Link href={runLink} className={ui.primary}>Check the plan</Link>
    : word === "Researching" ? <Link href={runLink} className={ui.primary}>Follow the run</Link>
    : <Link href={newRun} className={ui.primary}>{memo ? "Refresh research" : "Start research"}</Link>;
  const menu: MenuItem[] = [
    { label: "Notebook", ...(activeTab === "notebook" ? { href: sectionHref("notebook") } : { onSelect: () => window.dispatchEvent(new Event(NOTEBOOK_OPEN_EVENT)) }) },
    ...(ticker ? [{ label: "Quant estimate", href: `/quant/${encodeURIComponent(ticker)}` }, { label: "Add alert", onSelect: () => setAlerting(true) }] : []),
    ...(memo?.reviewOpen && word !== "Needs your decision" ? [{ label: "Record your decision", onSelect: () => setDeciding(true) }] : []),
    { label: "About the company", href: `/assets/${assetId}` },
    ...(run ? [{ label: "Open the run", href: runLink }, { label: "New research", href: newRun }] : []),
    { label: "Print", onSelect: () => window.setTimeout(() => window.print(), 60) },
  ];

  const view = (body: React.ReactNode) => <div className={ui.page}>
    <CompanyHeader quote={quote} assetId={assetId} name={name} ticker={ticker} industry={asset.industry ?? asset.sector} menu={menu}
      status={word === "Not started" ? null : <Tag tone={statusTone(word)}>{word}</Tag>}>
      {run ? <ResearchChat key={run.id} runId={run.id} evidence={reportDocument?.evidence ?? []} workbenchHref={(proposal) => `${sectionHref("workbench")}&proposal=${encodeURIComponent(proposal)}`} /> : null}
      {primary}
    </CompanyHeader>
    <PageTabs label="Company pages" tabs={REPORT_TABS.map((tab) => ({ key: tab.key, label: tab.label, href: sectionHref(tab.views[0]), current: current?.key === tab.key }))} />
    <div key={current?.key ?? activeTab} className={styles.body}><h2 className="sr-only">{VIEW_LABELS[activeTab]}</h2>{body}</div>
    {run && memo?.reviewOpen ? <DecideDialog open={deciding} onClose={() => setDeciding(false)} name={who} runId={String(run.id)} assetId={assetId} reportHash={reportHash} onDecided={onDecided} /> : null}
    {alerting && ticker ? <AlertDialog symbol={ticker} name={who} onClose={() => setAlerting(false)} /> : null}
    {activeTab !== "notebook" ? <NotebookDrawer api={notebookApi} assetId={assetId} document={reportDocument} runId={run?.id ?? null} artifacts={viewArtifacts} notebookHref={sectionHref("notebook")} assetName={name} /> : null}
  </div>;
  const blank = (title: string, text: string | null, actions: React.ReactNode) => <section className={styles.blank}><h2>{title}</h2>{text ? <p>{text}</p> : null}<div>{actions}</div></section>;
  const toFinancials = <Link className={ui.secondary} href={sectionHref("financials")}>See the financials</Link>;

  if (activeTab === "notebook") return view(<InvestingNotebook api={notebookApi} assetId={assetId} artifacts={viewArtifacts} document={reportDocument} runId={run?.id ?? null}
    runDate={run?.created_at ? String(run.created_at).slice(0, 10) : null} reportHref={(id) => `${sectionHref("thesis")}#report-${id}`} />);

  if (current?.key === "financials") {
    if (activeTab === "kpis") {
      const observations = researchObservations(viewArtifacts);
      return view(!run ? blank("No company measures yet", null, toFinancials) : <div className={styles.stack}>
        <Link className={ui.back} href={sectionHref("financials")}><ArrowLeft size={14} />Back to the statements</Link>
        <section className={`${ui.tile} ${styles.wide}`}><KPIDashboard key={run.id} artifacts={viewArtifacts} onRefresh={() => { setRefresh('busy'); void loadResearch(true, true).then((ok) => setRefresh(ok === false ? 'failed' : 'idle')); }} refreshing={refresh === 'busy'} />
          {refresh === 'failed' ? <p className={ui.muted} role="alert">The figures couldn’t be refreshed. What you see was loaded earlier.</p> : null}</section>
        {observations.length ? <section className={styles.folded}><Fold title="Figures saved with the research" open={["statement", "frequency", "end", "layout"].some((key) => searchParams.has(key))}><FinancialStatements key={run.id} observations={observations} filingTables={artifactContent(viewArtifacts, "financial_statement_set").tables ?? []} sources={data.sources} evidence={[...(reportDocument?.evidence ?? []), ...data.evidence]} isTest={reportDocument?.is_test} /></Fold></section> : null}
      </div>);
    }
    const section = searchParams.get("section"), openStatements = (next: TabKey) => {
      const query = new URLSearchParams(searchParams.toString());
      query.set("view", "financials"); query.set("section", next);
      router.replace(`/assets/${assetId}/view?${query}`, { scroll: false });
    };
    const measures = run ? <Link className={ui.textLink} href={sectionHref("kpis")}>Company measures from the research</Link> : null;
    return view(<CompanyFinancials assetId={assetId} tab={isTab(section) ? section : "summary"} onTab={openStatements} extra={measures} fallback={measures} />);
  }

  if (current?.key === "valuation") return view(<ValuationPage key={run?.id ?? assetId} assetId={assetId} name={name} ticker={ticker} memo={memo} now={now} snapshot={snapshot} runId={run ? String(run.id) : null}
    signals={data.signals} focus={activeTab === "workbench"} proposalRef={searchParams.get("proposal")} />);

  if (current?.key === "sources") return view(!run ? blank("No research sources yet", null, toFinancials)
    : <SourcesPage key={run.id} focus={activeTab} assetId={assetId} run={run} runs={data.runs} stages={data.runDetail?.stages ?? []} evidence={data.evidence} sources={data.sources} metrics={data.metrics}
      backtests={data.backtests} modelCalls={data.modelCalls} memo={memo} runHref={(id) => sectionHref("runs", id)} />);

  if (!run) return view(blank(`No research on ${who} yet`, null, toFinancials));
  if (activeTab === "thesis" && reportDocument) return view(<div className={styles.stack}><Link className={ui.back} href={sectionHref("memo")}><ArrowLeft size={14} />Back to the short version</Link>
    {memo?.openProblems?.length ? <OpenProblems problems={memo.openProblems} /> : null}
    <ResearchReport key={run.id} document={reportDocument} liveArtifacts={viewArtifacts} financialsHref={sectionHref("financials")} /></div>);
  if (!memo) return view(word === "Needs plan approval" ? blank("The research plan needs your OK", "Nothing runs until you approve it.", toFinancials)
    : runProgressIsLive(String(run.status)) ? blank(`Research on ${who} is under way`, null, toFinancials)
    : blank("The last research stopped before it reached a view", "Financials and valuation still work.", <>{toFinancials}<Link className={ui.secondary} href={runLink}>See where it stopped</Link></>));
  return view(<ResearchArticle key={run.id} memo={memo} now={now} name={name} runId={String(run.id)} last={lastDecision} runDate={run.completed_at ?? run.created_at} decision={decisionLabel(run.latest_decision)}
    note={isStoppedRun({ status: String(run.status), latest_decision: run.latest_decision ?? null }) ? "Draft: stopped before its final review." : null}
    missing={data.report?.incomplete ? (data.report.missing_sections ?? []).map((item: ResearchRecord) => String(item.label)) : []}
    links={{ report: sectionHref("thesis"), financials: sectionHref("financials"), valuation: sectionHref("valuation") }} />);
}

async function fetchJson<T>(url: string, fallback: T): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    if (response.status === 404) return fallback;
    throw new Error("The research couldn’t be loaded.");
  }
  return response.json();
}
