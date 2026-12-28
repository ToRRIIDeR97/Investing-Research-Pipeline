"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatCell, formatPercent, formatValue, MISSING, scaleLabel, type Scale } from "@/lib/financials/format";
import { change, lagOf, yearlyGrowth, type FinancialsEngine } from "@/lib/financials/metrics";
import { canGrow, firstVisible, groupsOf, shownAs, type Show, type TabKey } from "@/lib/financials/view";
import type { SectionKey } from "@/lib/financials/types";
import { PeriodChart, StackChart, Trend } from "./charts";
import { copyTable, Find, Pick, showNewest, Switch } from "./controls";
import type { FinancialsState } from "./company-financials";
import ui from "@/components/research-ui.module.css";
import { KpiLimits } from "./kpi-limits";
import styles from "./financials.module.css";

const NOTES: Record<SectionKey | "ratios", string> = {
  income: "Tap a name for its chart, history and meaning. Tap the bars beside it to chart it above.",
  balance: "“Other” rows hold everything the company doesn’t list separately, so each section adds up to the filed total.",
  cash: "Money going out is shown with a minus sign. “Other” rows make each section add up to the filed total.",
  ratios: "“Now” uses the last 12 months and the latest price. Valuation in past periods uses the price in the period’s last month.",
  kpis: "Names and definitions are the company’s own, and can change. A gap means the figure wasn’t in a table that could be read.",
  segments: "Names and groupings are the company’s own. History starts where the current grouping starts.",
};

export function StatementView({ engine, tab, state, set, charts, onChart, onOpen, say, note, limits }: {
  engine: FinancialsEngine; tab: SectionKey | "ratios"; state: FinancialsState; set: (change: Partial<FinancialsState>) => void;
  charts: string[]; onChart: (id: string) => void; onOpen: (id: string) => void; say: (message: string) => void; note?: string | null; limits?: string[];
}) {
  const { mode, range, scale } = state, show: Show = state.show, ratios = tab === "ratios", kpis = tab === "kpis";
  const [query, setQuery] = useState(""), [toggled, setToggled] = useState<Record<string, boolean>>({});
  const table = useRef<HTMLTableElement>(null), scroller = useRef<HTMLDivElement>(null);
  const currency = engine.data.currency, from = firstVisible(engine, mode, tab as TabKey, range), labels = engine.periods(mode).slice(from).map((p) => engine.label(mode, p));
  const groups = useMemo(() => groupsOf(engine, tab), [engine, tab]);
  const total = useMemo(() => groups.flatMap((g) => g.ids).filter((id) => engine.available(id)).length, [engine, groups]);
  useEffect(() => showNewest(scroller.current), [mode, range, tab, show]);

  const years = kpis ? [] : [3, 5, 10].filter((n) => ratios || engine.periods(mode).length > n * lagOf(mode)), ends = ratios ? ["Now", "5-year average"] : years.map((n) => `Growth ${n} years`);
  const width = labels.length + ends.length + 2, find = query.trim().toLowerCase();
  const share = tab === "balance" ? "Share of assets" : "Share of revenue", showName = show === "Share of total" ? share : show;
  const visible = (id: string) => { const s = engine.series(mode, id); return s && s.values.slice(from).some((v) => v !== null && v !== 0) ? s : null; };

  return <div className={styles.stack}>
    <div className={styles.controls}>
      <Switch label="Period" value={mode} onChange={(m) => set({ mode: m })} options={kpis ? [["q", "Quarterly"], ["a", "Annual"]] : engine.hasQuarters ? [["a", "Annual"], ["q", "Quarterly"], ["l", "Last 12 months"]] : [["a", "Annual"]]} />
      {kpis ? null : <Switch label="History" value={range === null ? "all" : String(range)} onChange={(r) => set({ range: r === "all" ? null : Number(r) })} options={[["5", "5 years"], ["10", "10 years"], ["all", "All"]]} />}
      {ratios ? null : <><Pick label="Show" options={kpis ? ["Amounts", "Growth"] : ["Amounts", "Growth", share]} value={showName} onChange={(v) => set({ show: v === share ? "Share of total" : v as Show })} />
        <Switch<Scale> label="Amounts in" value={scale} onChange={(s) => set({ scale: s })} options={[["m", "Millions"], ["bn", "Billions"]]} /></>}
      <Find label="Find a row" placeholder={ratios ? `Search ${total} ratios` : "Find a line"} value={query} onChange={setQuery} />
      <button type="button" className={ui.secondary} onClick={() => void copyTable(table.current).then(say)}>Copy table</button>
    </div>

    {charts.length ? <div className={styles.tray}>{charts.map((id) => {
      const s = engine.series(mode, id);
      if (!s) return null;
      const delta = change(s, mode);
      return <section key={id} className={`${styles.card} ${styles.small}`}>
        <div className={styles.cardHead}><button type="button" className={styles.name} onClick={() => onOpen(id)}>{s.label}</button><button type="button" className={styles.close} aria-label={`Remove ${s.label} chart`} onClick={() => onChart(id)}>×</button></div>
        <p className={styles.reading}><strong>{formatValue(s.unit, s.values.findLast((v) => v !== null), currency)}</strong>{delta ? <span data-tone={delta.tone ?? undefined}>{delta.text} on the year</span> : null}</p>
        <PeriodChart series={{ ...s, values: s.values.slice(from) }} labels={labels} currency={currency} />
      </section>;
    })}</div> : null}

    {tab === "segments" ? <div className={styles.pair}>{groups.filter((g) => /^Revenue/.test(g.name)).slice(0, 2).map((g) => {
      const series = g.ids.map((id) => engine.series(mode, id)!).filter((s) => s.values.slice(from).some((v) => v !== null));
      return series.length > 1 ? <StackChart key={g.name} title={g.name} currency={currency} labels={labels} series={series.map((s) => ({ ...s, values: s.values.slice(from) }))} /> : null;
    })}</div> : null}

    <section className={`${styles.card} ${styles.tableCard}`}>
      <div className={styles.scroll} ref={scroller} tabIndex={0} role="region" aria-label="Figures">
        <table className={styles.table} ref={table}>
          <thead><tr><th scope="col">{ratios ? "Ratio" : show === "Amounts" ? scaleLabel(scale, currency) : showName}</th><th data-trend="">Trend</th>{labels.map((l) => <th scope="col" key={l}>{l}</th>)}{ends.map((e, i) => <th scope="col" key={e} data-end={i ? "" : "first"}>{e.startsWith("Growth ") ? <>Growth<br />{e.slice(7)}</> : e}</th>)}</tr></thead>
          <tbody>
            {groups.map((group, at) => {
              const rows = group.ids.flatMap((id) => { const s = visible(id); return s && (!find || `${s.label} ${group.name}`.toLowerCase().includes(find)) ? [s] : []; });
              if (!rows.length) return null;
              const open = !!find || (toggled[group.name] ?? (ratios ? at < 4 : true));
              return [
                <tr key={group.name} className={styles.group}><th colSpan={width} scope="colgroup"><button type="button" aria-expanded={open} onClick={() => setToggled((t) => ({ ...t, [group.name]: !open }))}><i />{group.name} <span>{rows.length}</span></button></th></tr>,
                ...(open ? rows.map((raw) => {
                  const s = shownAs(engine, tab, raw, mode, show), values = s.values.slice(from), charted = charts.includes(raw.id);
                  const recent = s.values.slice(-5 * lagOf(mode)).filter((v): v is number => v !== null);
                  const tail = ratios ? [formatValue(s.unit, engine.latest(raw.id), currency), recent.length >= 4 ? formatValue(s.unit, recent.reduce((a, b) => a + b, 0) / recent.length, currency) : MISSING]
                    : years.map((n) => formatPercent(canGrow(raw) ? yearlyGrowth(raw.values, mode, n) : null));
                  return <tr key={raw.id} data-total={raw.total ? "" : undefined}>
                    <th scope="row"><span className={styles.rowHead}><button type="button" className={styles.chartIt} aria-pressed={charted} aria-label={`Chart ${raw.label}`} onClick={() => onChart(raw.id)}><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 12V7M7 12V2M12 12V5" /></svg></button><button type="button" className={styles.name} onClick={() => onOpen(raw.id)}>{raw.label}</button></span></th>
                    <td data-trend=""><Trend values={values} /></td>
                    {values.map((v, i) => <td key={labels[i]} data-now={i === values.length - 1 ? "" : undefined}>{ratios ? formatValue(s.unit, v, currency) : formatCell(s.unit, v, scale, currency)}</td>)}
                    {tail.map((t, i) => <td key={ends[i]} data-end={i ? "" : "first"}>{t}</td>)}
                  </tr>;
                }) : []),
              ];
            })}
            {find && !groups.some((g) => g.ids.some((id) => { const s = visible(id); return s && `${s.label} ${g.name}`.toLowerCase().includes(find); })) ? <tr><td colSpan={width} className={styles.nothing}>Nothing matches “{query}”. Try a shorter word, such as margin or cash.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </section>
    <p className={styles.muted}>{note ? `${note} ` : ""}{NOTES[tab]}{ratios && engine.data.priceNote ? ` ${engine.data.priceNote}` : ""} {engine.data.notes.join(" ")} {engine.data.filingsUrl ? <>Source: <a href={engine.data.filingsUrl} target="_blank" rel="noreferrer">SEC filings</a>.</> : null}</p>
    <KpiLimits limits={limits} />
  </div>;
}
