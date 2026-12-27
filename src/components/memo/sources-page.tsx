"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { Switch } from "@/components/company-financials/controls";
import { Fold } from "@/components/ui/fold";
import { Tag } from "@/components/ui/primitives";
import { backtestLines, metricName, metricValue, sourceTypeLabel, words } from "@/lib/research/reporting/audit-format";
import { dayText, NONE, plainProse } from "@/lib/research/reporting/display";
import { safeUrl } from "@/lib/research/reporting/presentation.mjs";
import type { ResearchMemo } from "@/lib/research/reporting/research-memo";
import { runStatusWord, statusTone } from "@/lib/research/run-status";
import ui from "@/components/research-ui.module.css";
import article from "./article.module.css";
import styles from "./sources.module.css";

type Row = Record<string, any>;
const PAGE = 12;

function Document({ source }: { source: Row | null }) {
  if (!source) return <span className={article.quiet}>No document attached</span>;
  const url = safeUrl(source.url ?? source.canonical_url), title = plainProse(source.title) || "Untitled document", when = dayText(source.published_at ?? source.document_date);
  return <>{url ? <a className={ui.textLink} href={url} target="_blank" rel="noopener noreferrer">{title}</a> : <b>{title}</b>}<span className={article.quiet}>{[source.publisher, when === NONE ? null : when].filter(Boolean).join(", ")}</span></>;
}

function Claims({ evidence, sources, memo }: { evidence: Row[]; sources: Row[]; memo: ResearchMemo | null }) {
  const [topic, setTopic] = useState("All"), [find, setFind] = useState(""), [shown, setShown] = useState(PAGE);
  const byId = useMemo(() => new Map(sources.map((s) => [String(s.id), s])), [sources]);
  const cited = memo?.evidence ?? {};
  const topicOf = (row: Row) => words(row.metadata_json?.agent_output?.topic ?? row.claim_category);
  const counts = new Map<string, number>();
  for (const row of evidence) counts.set(topicOf(row), (counts.get(topicOf(row)) ?? 0) + 1);
  const topics = ["All", ...[...counts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t]) => t)], needle = find.trim().toLowerCase();
  const rows = evidence.filter((row) => (topic === "All" || topicOf(row) === topic) && (!needle || String(row.claim_text).toLowerCase().includes(needle))).sort((a, b) => Number(!!cited[b.id]) - Number(!!cited[a.id]));
  const documentOf = (row: Row) => byId.get(String(row.metadata_json?.agent_output?.source_id ?? "")) ?? (cited[row.id] ? { title: cited[row.id].title, url: cited[row.id].url, published_at: cited[row.id].publishedAt } : null);
  return <>
    <div className={styles.filters}>{topics.length > 2 ? <Switch label="Topic" options={topics.map((t) => [t, t] as const)} value={topic} onChange={(t) => { setTopic(t); setShown(PAGE); }} /> : null}
      <span className={styles.search}><Search size={16} aria-hidden="true" /><input type="search" data-page-search="" aria-keyshortcuts="/" aria-label="Search the claims" placeholder={`Search ${evidence.length} claims`} value={find} onChange={(e) => { setFind(e.target.value); setShown(PAGE); }} /></span></div>
    <section className={`${article.card} ${styles.list}`}>
      {rows.length ? rows.slice(0, shown).map((row) => <div key={row.id} className={styles.claim}><p>{plainProse(row.claim_text)}</p><Document source={documentOf(row)} /></div>) : <p className={article.quiet}>Nothing matches.</p>}
      {rows.length > shown ? <button type="button" className={ui.secondary} onClick={() => setShown(shown + 40)}>Show more ({rows.length - shown} left)</button> : null}
    </section>
  </>;
}

const seconds = (value: unknown) => (Number(value) ? `${(Number(value) / 1000).toFixed(1)} s` : NONE);
const dollars = (value: unknown) => (Number(value) ? `$${Number(value).toFixed(Number(value) < 1 ? 3 : 2)}` : NONE);

export function SourcesPage({ focus, assetId, run, runs, stages, evidence, sources, metrics, backtests, modelCalls, memo, runHref }: {
  focus: string; assetId: string; run: Row; runs: Row[]; stages: Row[]; evidence: Row[]; sources: Row[]; metrics: Row[]; backtests: Row[]; modelCalls: Row[]; memo: ResearchMemo | null; runHref: (id: string) => string;
}) {
  const types = new Map<string, Row[]>();
  for (const source of sources) { const type = sourceTypeLabel(source.source_type ?? source.document_type); types.set(type, [...(types.get(type) ?? []), source]); }
  const cost = modelCalls.reduce((sum, call) => sum + (Number(call.cost_usd) || 0), 0), finished = stages.filter((s) => s.status === "completed").length;
  return <div className={styles.page}>
    <div><h2 className={styles.title}>What the report rests on</h2><p className={styles.sub}>Each line is a claim from the research, with the document behind it.</p></div>
    {evidence.length ? <Claims evidence={evidence} sources={sources} memo={memo} /> : <section className={article.card}><p className={article.quiet}>This run hasn’t collected any claims yet.</p></section>}
    <section className={`${article.card} ${styles.folds}`}>
      <Fold title="Documents we read" hint={`${sources.length}`} open={focus === "sources" && !evidence.length}>
        {[...types].map(([type, list]) => <div key={type} className={styles.group}><h3>{type}</h3>{list.map((s) => <div key={s.id} className={styles.document}><Document source={s} /></div>)}</div>)}
      </Fold>
      {metrics.length ? <Fold title="Figures we collected" hint={`${metrics.length}`} open={focus === "metrics"}>
        <div className={article.scroll}><table className={article.table}><thead><tr><th>Measure</th><th>Period end</th><th>Value</th></tr></thead><tbody>{metrics.map((m, i) => <tr key={m.id ?? i}><td>{metricName(m)}</td><td>{dayText(m.period_end ?? m.as_of_date)}</td><td>{m.value_numeric === null || m.value_numeric === undefined ? plainProse(m.value_text) || NONE : metricValue(m.value_numeric, m.unit, m.currency)}</td></tr>)}</tbody></table></div>
      </Fold> : null}
      {backtests.length ? <Fold title="Trading rules we tested" hint={`${backtests.length}, on past prices`} open={focus === "backtests"}>
        <p>Each rule is built on the earlier years and then tried on later ones it hasn’t seen. The later years are the honest test.</p>
        {backtests.map((b) => { const { lines, verdict } = backtestLines(b.metrics_json); return <Fold key={b.id} title={plainProse(b.strategy_name ?? b.name) || "Trading rule"} hint={verdict ? plainProse(verdict) : undefined}>
          {b.strategy_prompt ? <p>{plainProse(b.strategy_prompt)}</p> : null}
          {lines.length ? <div className={article.scroll}><table className={article.table}><thead><tr><th>Measure</th><th>Whole period</th><th>Earlier years</th><th>Later years</th></tr></thead><tbody>{lines.map((l) => <tr key={l.label}><td>{l.label}</td><td>{l.full}</td><td>{l.inSample ?? NONE}</td><td>{l.outOfSample ?? NONE}</td></tr>)}</tbody></table></div> : <p>No results were saved.</p>}
        </Fold>; })}
      </Fold> : null}
      <Fold title="How this report was made" hint={stages.length ? `${finished} of ${stages.length} steps finished` : undefined}>
        <ol className={styles.steps}>{stages.map((s) => <li key={s.id ?? s.stage_key} data-done={s.status === "completed" ? "" : undefined}><b>{plainProse(s.stage_name ?? words(s.stage_key))}</b>{s.status === "completed" ? null : <span>{words(s.status)}</span>}</li>)}</ol>
        <Link className={ui.textLink} href={`/assets/${assetId}/run?run=${run.id}`}>Open the run</Link>
      </Fold>
      <Fold title="Earlier runs" hint={`${runs.length} in total`} open={focus === "runs"}>
        {runs.map((r) => { const word = runStatusWord(r.status, r.waiting_stage_key, r.latest_decision, r.outcome); return <div key={r.id} className={styles.run}><Link href={runHref(String(r.id))} aria-current={r.id === run.id ? "true" : undefined}><b>{dayText(r.created_at)}</b></Link>{r.id === run.id ? <span className={article.quiet}>Shown now</span> : null}<Tag tone={statusTone(word)}>{word}</Tag></div>; })}
      </Fold>
      {modelCalls.length ? <Fold title="Technical details" hint="models, time and cost">
        <p>{modelCalls.length} model calls{cost ? `, ${dollars(cost)} in total` : ""}.</p>
        <div className={article.scroll}><table className={article.table}><thead><tr><th>Job</th><th>Model</th><th>Tokens in and out</th><th>Time</th><th>Cost</th></tr></thead><tbody>{modelCalls.map((call, i) => <tr key={call.id ?? i}><td>{words(call.agent_name)}</td><td>{call.model_name ?? NONE}</td><td>{Number(call.input_tokens ?? 0).toLocaleString("en-US")} / {Number(call.output_tokens ?? 0).toLocaleString("en-US")}</td><td>{seconds(call.latency_ms)}</td><td>{dollars(call.cost_usd)}</td></tr>)}</tbody></table></div>
      </Fold> : null}
    </section>
  </div>;
}
