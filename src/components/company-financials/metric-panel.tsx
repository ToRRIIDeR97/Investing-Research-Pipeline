"use client";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { formatPercent, formatValue } from "@/lib/financials/format";
import { change, isRatio, yearlyGrowth, type FinancialsEngine, type Mode } from "@/lib/financials/metrics";
import { PeriodChart } from "./charts";
import ui from "@/components/research-ui.module.css";
import styles from "./financials.module.css";

const SPOKEN: Record<Mode, string> = { a: "yearly", q: "quarterly", l: "last 12 months" };

export function MetricPanel({ engine, id, mode: wanted, charted, onChart, onClose, notice }: { notice: string; engine: FinancialsEngine; id: string; mode: Mode; charted: boolean; onChart: ((id: string) => void) | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; if (dialog && !dialog.open) dialog.showModal(); }, []);
  const enough = (m: Mode) => (engine.series(m, id)?.values.filter((v) => v !== null).length ?? 0) >= 3;
  const mode = enough(wanted) || !engine.hasQuarters ? wanted : enough("q") ? "q" : "a", series = engine.series(mode, id);
  const currency = engine.data.currency;
  if (!series) return null;
  const first = Math.max(0, series.values.findIndex((v) => v !== null)), values = series.values.slice(first), labels = engine.periods(mode).slice(first).map((p) => engine.label(mode, p));
  const known = values.filter((v): v is number => v !== null), delta = change(series, mode), say = (v: number | null) => formatValue(series.unit, v, currency);
  const when = (v: number) => labels[values.indexOf(v)], now = id.startsWith("m:") ? engine.latest(id) : null, latest = series.values.findLast((v) => v !== null) ?? null;
  const facts: [string, string, string?][] = known.length ? [
    ...(now !== null ? [["Now", say(now)] as [string, string]] : []),
    ["Average", say(known.reduce((a, b) => a + b, 0) / known.length)], ["Highest", say(Math.max(...known)), when(Math.max(...known))], ["Lowest", say(Math.min(...known)), when(Math.min(...known))],
    ...(isRatio(series.unit) ? [] : [1, 3, 5, 10].flatMap((years): [string, string, string?][] => { const g = yearlyGrowth(series.values, mode, years); return g === null ? [] : [[years === 1 ? "Growth, last year" : `Growth, ${years} years`, formatPercent(g), years > 1 ? "a year" : undefined]]; })),
  ] : [];
  return <dialog ref={ref} className={styles.panel} aria-labelledby="metric-name" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
    <div className={styles.panelBody}>
      <div className={styles.cardHead}><div><h2 id="metric-name">{series.label}</h2><p className={styles.muted}>{engine.data.name}, {SPOKEN[mode]}</p></div><button type="button" className={styles.panelClose} aria-label="Close" onClick={() => ref.current?.close()}><X size={18} aria-hidden="true" /></button></div>
      <p className={styles.reading}><strong>{say(latest)}</strong>{delta ? <span data-tone={delta.tone ?? undefined}>{delta.text} on the year</span> : null}</p>
      <PeriodChart series={{ ...series, values }} labels={labels} currency={currency} height={230} average={isRatio(series.unit)} />
      <dl className={styles.facts}>{facts.map(([name, value, note]) => <div key={name}><dt>{name}</dt><dd>{value}{note ? <span> {note}</span> : null}</dd></div>)}</dl>
      <div className={styles.how}><b>{series.filed ? "Where it comes from" : "How it’s worked out"}</b><p>{series.how}.</p></div>
      {onChart ? <button type="button" className={charted ? ui.secondary : ui.primary} onClick={() => onChart(id)}>{charted ? "Remove from charts" : "Add to charts"}</button> : null}
      <p className={styles.muted} role="status">{notice}</p>
    </div>
  </dialog>;
}
