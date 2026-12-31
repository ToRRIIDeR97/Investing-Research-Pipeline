"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { SourceNote } from "@/components/kit/kit";
import { COMPARE } from "@/components/ui/palette";
import { InlineLoading } from "@/components/ui/loading";
import { FinancialsEngine, withNewerQuarters, type Mode } from "@/lib/financials/metrics";
import type { Scale } from "@/lib/financials/format";
import type { FinancialsData, SegmentsData } from "@/lib/financials/types";
import { defaultCharts, TABS, type Show, type TabKey } from "@/lib/financials/view";
import { MasterView } from "./master-view";
import { MetricPanel } from "./metric-panel";
import { StatementView } from "./statement-view";
import { SummaryView } from "./summary-view";
import { Switch } from "./controls";
import ui from "@/components/research-ui.module.css";
import { KpiLimits } from "./kpi-limits";
import styles from "./financials.module.css";

export type FinancialsState = { mode: Mode; range: number | null; show: Show; scale: Scale };
export type Loaded<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "failed"; message: string; retry: boolean };

export function useJson<T>(url: string | null): [Loaded<T>, () => void] {
  const [state, setState] = useState<{ key: string; value: Loaded<T> }>({ key: "", value: { status: "loading" } }), [attempt, setAttempt] = useState(0);
  const key = `${url}|${attempt}`;
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    fetch(url, { signal: abort.signal }).then(async (response) => {
      const body = await response.json().catch(() => null);
      setState({ key, value: response.ok ? { status: "ready", data: body as T } : { status: "failed", message: body?.error ?? "The figures couldn’t be loaded.", retry: response.status >= 500 } });
    }).catch((error) => { if (error?.name !== "AbortError") setState({ key, value: { status: "failed", message: "The figures couldn’t be loaded.", retry: true } }); });
    return () => abort.abort();
  }, [url, key]);
  return [state.key === key ? state.value : { status: "loading" }, useCallback(() => setAttempt((n) => n + 1), [])];
}

export function CompanyFinancials({ assetId, tab, onTab, extra, fallback }: { assetId: string; tab: TabKey; onTab: (tab: TabKey) => void; extra?: ReactNode; fallback?: ReactNode }) {
  const [statements, retry] = useJson<FinancialsData>(`/api/assets/${assetId}/financials`);
  const ready = statements.status === "ready";
  const [segments, retrySegments] = useJson<SegmentsData>(ready && (tab === "segments" || tab === "master") ? `/api/assets/${assetId}/financials/segments` : null);
  const [kpis, retryKpis] = useJson<SegmentsData>(ready && tab === "kpis" ? `/api/assets/${assetId}/financials/kpis` : null);
  const kpiData = kpis.status === "ready" ? kpis.data : null, [kpiPick, setKpiMode] = useState<Mode | null>(null);
  // Some companies give KPIs only in their annual report: a quarterly table would open empty.
  const kpiMode: Mode = kpiPick ?? (kpiData?.rows.length && !Object.values(kpiData.q).some((points) => Object.keys(points).length) ? "a" : "q");
  const kpiEngine = useMemo(() => (statements.status === "ready" && kpiData ? new FinancialsEngine(withNewerQuarters(statements.data, kpiData), null, kpiData) : null), [statements, kpiData]);
  const segmentData = segments.status === "ready" ? segments.data : null;
  const [kept, setKept] = useState<SegmentsData | null>(null);
  if (segmentData && segmentData !== kept) setKept(segmentData);
  const engine = useMemo(() => (statements.status === "ready" ? new FinancialsEngine(statements.data, kept) : null), [statements, kept]);
  const [state, setState] = useState<FinancialsState>({ mode: "a", range: 10, show: "Amounts", scale: "m" });
  const [charts, setCharts] = useState<Partial<Record<TabKey, string[]>>>({}), [compared, setCompared] = useState<{ id: string; slot: number }[] | null>(null);
  const [open, setOpen] = useState<string | null>(null), [message, setMessage] = useState(""), [lastMessage, setLastMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = useCallback((text: string) => { setMessage(text); setLastMessage(text); clearTimeout(timer.current); timer.current = setTimeout(() => setMessage(""), 2600); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const set = useCallback((change: Partial<FinancialsState>) => setState((s) => ({ ...s, ...change })), []);

  const setForKpis = useCallback((change: Partial<FinancialsState>) => { const { mode, ...rest } = change; if (mode) setKpiMode(mode); if (Object.keys(rest).length) set(rest); }, [set]);

  const nav = <div className={styles.navRow}><Switch<TabKey> label="Financials section" options={TABS.map((t) => [t.key, t.label] as const)} value={tab} onChange={onTab} />{extra}</div>;
  if (!engine) {
    if (statements.status === "failed") return <section className={`${styles.card} ${styles.empty}`}><h2>No financial statements to show</h2><p>{statements.message}</p>{statements.retry ? <button type="button" className={ui.secondary} onClick={retry}>Try again</button> : fallback}</section>;
    return <div className={styles.stack}><div className={styles.sub}>{nav}</div><section className={styles.card}><InlineLoading label="Reading the company’s filings" lines={5} /></section></div>;
  }

  const master = compared ?? defaultCharts(engine, "master").map((id, slot) => ({ id, slot })), shown = charts[tab] ?? defaultCharts(engine, tab);
  const chart = (id: string) => {
    if (tab === "master") {
      if (master.some((c) => c.id === id)) { setCompared(master.filter((c) => c.id !== id)); return; }
      if (master.length >= COMPARE.length) { say("The chart holds five rows. Remove one first."); return; }
      setCompared([...master, { id, slot: COMPARE.findIndex((_, slot) => !master.some((c) => c.slot === slot)) }]);
      return;
    }
    const on = shown.includes(id);
    setCharts((c) => ({ ...c, [tab]: on ? shown.filter((x) => x !== id) : [...shown, id] }));
    say(on ? "Removed from the charts" : "Added to the charts above");
  };

  const waiting = segments.status === "loading" && !kept, noSegments = tab === "segments" && !waiting && !engine.sections.segments.length;
  const panelEngine = tab === "kpis" && kpiEngine ? kpiEngine : engine, panelMode = tab === "kpis" ? kpiMode : state.mode;
  return <div className={styles.root}>
    <div className={styles.sub}>{nav}</div>
    {statements.status === "ready" && statements.data.source ? <SourceNote {...statements.data.source} /> : null}
    {statements.status === "ready" && statements.data.source ? <DocumentsPanel symbol={statements.data.ticker} fromYahoo={statements.data.source.origin === "yahoo"} /> : null}
    {tab === "summary" ? <SummaryView engine={engine} onOpen={setOpen} />
      : tab === "master" ? <MasterView engine={engine} state={state} set={set} charts={master} onChart={chart} onOpen={setOpen} say={say} />
      : tab === "segments" && waiting ? <section className={styles.card}><InlineLoading label="Reading the segment tables in the company’s filings" lines={5} /></section>
      : tab === "kpis" && kpis.status === "loading" ? <section className={styles.card}><InlineLoading label="Reading the company’s results documents. The first time can take a minute or two." lines={5} /></section>
      : tab === "kpis" && !kpiEngine?.sections.kpis.length ? <section className={`${styles.card} ${styles.empty}`}><h2>No company KPIs to show</h2><p>{kpis.status === "failed" ? kpis.message : kpiData?.note}</p><KpiLimits limits={kpiData?.limits} empty />{kpis.status === "failed" && kpis.retry ? <button type="button" className={ui.secondary} onClick={retryKpis}>Try again</button> : null}</section>
      : tab === "kpis" ? <StatementView key={tab} engine={kpiEngine!} tab={tab} state={{ ...state, mode: kpiMode, show: state.show === "Share of total" ? "Amounts" : state.show }} set={setForKpis} charts={shown} onChart={chart} onOpen={setOpen} say={say} note={kpiData?.note} limits={kpiData?.limits} />
      : noSegments ? <section className={`${styles.card} ${styles.empty}`}><h2>No breakdown to show</h2><p>{segments.status === "failed" ? segments.message : kept?.note}</p>{segments.status === "failed" && segments.retry ? <button type="button" className={ui.secondary} onClick={retrySegments}>Try again</button> : null}</section>
      : <StatementView key={tab} engine={engine} tab={tab} state={state} set={set} charts={shown} onChart={chart} onOpen={setOpen} say={say} />}
    {open ? <MetricPanel key={open} engine={panelEngine} id={open} mode={panelMode} charted={tab === "master" ? master.some((c) => c.id === open) : shown.includes(open)} onChart={tab === "summary" ? null : chart} onClose={() => setOpen(null)} notice={message} /> : null}
    <div className={styles.toast} role="status" data-on={message ? "" : undefined}>{message || lastMessage}</div>
  </div>;
}
