"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { COMPARE } from "@/components/ui/palette";
import { formatCell, formatPercent, formatValue, MISSING, scaleLabel, type Scale } from "@/lib/financials/format";
import { lagOf, yearlyGrowth, type FinancialsEngine, type Mode } from "@/lib/financials/metrics";
import { canGrow, growthRow, groupsOf, shownAs } from "@/lib/financials/view";
import type { SectionKey } from "@/lib/financials/types";
import { CompareChart } from "./charts";
import { copyTable, Find, Pick, showNewest, Switch } from "./controls";
import type { FinancialsState } from "./company-financials";
import ui from "@/components/research-ui.module.css";
import styles from "./financials.module.css";

const SECTIONS: [SectionKey | "ratios", string][] = [["income", "Income"], ["balance", "Balance sheet"], ["cash", "Cash flow"], ["segments", "Segments"], ["ratios", "Ratios"]];
const SHOW = ["Amounts", "Amounts and growth", "Growth", "Share of total"] as const;
type MasterShow = (typeof SHOW)[number];
const GAP = 2;

export function MasterView({ engine, state, set, charts, onChart, onOpen, say }: {
  engine: FinancialsEngine; state: FinancialsState; set: (change: Partial<FinancialsState>) => void; charts: { id: string; slot: number }[]; onChart: (id: string) => void; onOpen: (id: string) => void; say: (message: string) => void;
}) {
  const { mode, scale } = state, currency = engine.data.currency;
  const [kind, setKind] = useState<"bar" | "line">("bar"), [show, setShow] = useState<MasterShow>("Amounts"), [query, setQuery] = useState(""), [shut, setShut] = useState<Record<string, boolean>>({}), [full, setFull] = useState(false);
  const [ranges, setRanges] = useState<Partial<Record<Mode, [number, number]>>>({}), [section, setSection] = useState<string>("income");
  const count = engine.periods(mode).length, [a, b] = ranges[mode] ?? [Math.max(0, count - (mode === "a" ? 10 : 12)), count - 1];
  const all = useMemo(() => engine.periods(mode).map((p) => engine.label(mode, p)), [engine, mode]), labels = all.slice(a, b + 1);
  const table = useRef<HTMLTableElement>(null), scroller = useRef<HTMLDivElement>(null);
  const picked = new Map(charts.map((c) => [c.id, COMPARE[c.slot]]));

  useLayoutEffect(() => showNewest(scroller.current), [mode, a, b, full]);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [query]);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) setFull(false); };
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = before; document.removeEventListener("keydown", onKey); };
  }, [full]);

  const sections = useMemo(() => SECTIONS.map(([key, name]) => ({ key, name, groups: groupsOf(engine, key).filter((g) => key === "ratios" || !g.worked) })), [engine]);
  const total = useMemo(() => sections.flatMap((s) => s.groups.flatMap((g) => g.ids)).filter((id) => engine.available(id)).length, [engine, sections]);
  const find = query.trim().toLowerCase(), lag = lagOf(mode), withYear = mode !== "l", yearEnd = !engine.hasQuarters || engine.data.quarters.at(-1)?.endsWith("-4");
  const width = labels.length + 4 + (withYear ? 1 : 0), only = show === "Growth" || show === "Share of total";
  const inView = (id: string) => { const s = engine.series(mode, id); return s && s.values.slice(a, b + 1).some((v) => v !== null && v !== 0) ? s : null; };
  const matches = (label: string, group: string, name: string) => !find || `${label} ${group} ${name}`.toLowerCase().includes(find);
  const present = new Set(sections.filter((s) => s.groups.some((g) => g.ids.some((id) => { const x = inView(id); return x && matches(x.label, g.name, s.name); }))).map((s) => s.key));

  const spy = () => {
    const el = scroller.current;
    if (!el) return;
    let on = "income";
    for (const [key] of SECTIONS) { const row = el.querySelector<HTMLElement>(`[data-section="${key}"]`); if (row && row.offsetTop <= el.scrollTop + 60) on = key; }
    setSection(on);
  };
  const jump = (key: string) => {
    const el = scroller.current, row = el?.querySelector<HTMLElement>(`[data-section="${key}"]`);
    if (el && row) el.scrollTo({ top: row.offsetTop - (table.current?.tHead?.offsetHeight ?? 44), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const slide = (at: 0 | 1, value: number) => setRanges((r) => ({ ...r, [mode]: at ? [a, Math.max(value, Math.min(count - 1, a + GAP))] : [Math.min(value, Math.max(0, b - GAP)), b] }));
  const period = <Switch<Mode> label="Period" value={mode} onChange={(m) => set({ mode: m })} options={engine.hasQuarters ? [["q", "Quarterly"], ["l", "Last 12 months"], ["a", "Annual"]] : [["a", "Annual"]]} />;

  return <div className={`${styles.stack} ${full ? styles.full : ""}`}>
    {full ? null : <section className={`${styles.card} ${styles.masterCard}`}>
      <div className={styles.controls}>{period}<Switch label="Chart type" value={kind} onChange={setKind} options={[["bar", "Bars"], ["line", "Lines"]]} /></div>
      {charts.length ? <CompareChart kind={kind} currency={currency} labels={labels} series={charts.flatMap((c) => { const s = engine.series(mode, c.id); return s ? [{ color: COMPARE[c.slot], data: { ...s, values: s.values.slice(a, b + 1) } }] : []; })} /> : <p className={styles.noData}>Tick rows in the table to chart them here.</p>}
      {count > GAP + 1 ? <div className={styles.range}><b>{all[a]}</b>
        <div className={styles.dual} style={{ "--from": `${(a / (count - 1)) * 100}%`, "--to": `${(b / (count - 1)) * 100}%` } as CSSProperties}>
          <input type="range" min={0} max={count - 1} value={a} aria-label="First period" aria-valuetext={all[a]} onChange={(e) => slide(0, Number(e.target.value))} />
          <input type="range" min={0} max={count - 1} value={b} aria-label="Last period" aria-valuetext={all[b]} onChange={(e) => slide(1, Number(e.target.value))} />
        </div><b>{all[b]}</b></div> : null}
      <div className={styles.chips}>{charts.map((c) => {
        const s = engine.series(mode, c.id);
        if (!s) return null;
        const span = (b - a) / lag, from = s.values[a], to = s.values[b], rate = canGrow(s) && span >= 1 && from && to && from > 0 && to > 0 ? (to / from) ** (1 / span) - 1 : null;
        return <span key={c.id} className={styles.chip}><i style={{ background: COMPARE[c.slot] }} /><button type="button" className={styles.name} onClick={() => onOpen(c.id)}>{s.label}</button>{rate === null ? null : <span>{formatPercent(rate)} a year</span>}<button type="button" className={styles.close} aria-label={`Remove ${s.label}`} onClick={() => onChart(c.id)}>×</button></span>;
      })}</div>
    </section>}

    <section className={`${styles.card} ${styles.tableCard}`}>
      <div className={styles.masterBar}>
        <div className={styles.masterTop}><nav className={styles.jump} aria-label="Jump to a section">{SECTIONS.map(([key, name]) => <button type="button" key={key} disabled={!present.has(key)} aria-current={section === key ? "true" : undefined} onClick={() => jump(key)}>{name}</button>)}</nav><button type="button" className={ui.secondary} onClick={() => setFull(!full)}>{full ? "Exit full screen" : "Full screen"}</button></div>
        <div className={styles.controls}>{full ? period : null}<Find label="Find a row" placeholder={`Search ${total} rows`} value={query} onChange={setQuery} /><Pick label="Show" options={SHOW} value={show} onChange={(v) => setShow(v as MasterShow)} />
          <Switch<Scale> label="Amounts in" value={scale} onChange={(s) => set({ scale: s })} options={[["m", "Millions"], ["bn", "Billions"]]} /><button type="button" className={ui.secondary} onClick={() => void copyTable(table.current).then(say)}>Copy table</button></div>
      </div>
      <div className={styles.scroll} ref={scroller} tabIndex={0} role="region" aria-label="Master table" onScroll={spy}>
        <table className={`${styles.table} ${styles.master}`} ref={table}>
          <thead><tr><th scope="col">{show === "Growth" ? "Growth on last year" : show === "Share of total" ? "Share of revenue or assets" : scaleLabel(scale, currency)}</th>{labels.map((l) => <th scope="col" key={l}>{l}</th>)}{withYear ? <th scope="col" data-end="first">Last 12<br />months</th> : null}{[3, 5, 10].map((n, i) => <th scope="col" key={n} data-end={!withYear && !i ? "first" : ""}>Growth<br />{n} years</th>)}</tr></thead>
          <tbody>
            {sections.filter((s) => present.has(s.key)).map(({ key: tab, name, groups }) => [
              <tr key={tab} data-section={tab} className={styles.section}><th colSpan={width} scope="colgroup"><span>{name}</span></th></tr>,
              ...groups.flatMap((group) => {
                const rows = group.ids.flatMap((id) => { const s = inView(id); return s && matches(s.label, group.name, name) ? [s] : []; });
                if (!rows.length) return [];
                const key = `${tab}|${group.name}`, open = !!find || !shut[key], ratio = tab === "ratios";
                return [
                  <tr key={key} className={styles.group}><th colSpan={width} scope="colgroup"><button type="button" aria-expanded={open} onClick={() => setShut((s) => ({ ...s, [key]: open }))}><i />{group.name}</button></th></tr>,
                  ...(open ? rows.flatMap((raw) => {
                    const s = only ? shownAs(engine, tab, raw, mode, show) : raw, color = picked.get(raw.id);
                    const put = (unit: typeof s.unit, v: number | null | undefined) => (ratio ? formatValue(unit, v, currency) : formatCell(unit, v, scale, currency));
                    const year = !withYear || (only && !ratio) ? null : ratio ? engine.latest(raw.id) : engine.series(yearEnd ? "a" : "l", raw.id)?.values.at(-1) ?? null;
                    const main = <tr key={raw.id} data-total={raw.total ? "" : undefined} data-picked={color ? "" : undefined}>
                      <th scope="row"><span className={styles.rowHead}><button type="button" className={styles.tick} aria-pressed={!!color} aria-label={`Chart ${raw.label}`} style={color ? { background: color, borderColor: color } : undefined} onClick={() => onChart(raw.id)} /><button type="button" className={styles.name} onClick={() => onOpen(raw.id)}>{raw.label}</button></span></th>
                      {s.values.slice(a, b + 1).map((v, i) => <td key={labels[i]} data-now={i === labels.length - 1 ? "" : undefined}>{put(s.unit, v)}</td>)}
                      {withYear ? <td data-end="first">{year === null ? MISSING : put(raw.unit, year)}</td> : null}
                      {[3, 5, 10].map((n, i) => <td key={n} data-end={!withYear && !i ? "first" : ""}>{canGrow(raw) ? formatPercent(yearlyGrowth(raw.values, mode, n, b)) : MISSING}</td>)}
                    </tr>;
                    if (show !== "Amounts and growth" || !canGrow(raw)) return [main];
                    return [main, <tr key={`${raw.id}-growth`} className={styles.growth}><th scope="row">Growth on last year</th>{growthRow(raw, mode).slice(a, b + 1).map((v, i) => <td key={labels[i]} data-now={i === labels.length - 1 ? "" : undefined}>{formatPercent(v)}</td>)}<td colSpan={withYear ? 4 : 3} data-end="first" /></tr>];
                  }) : []),
                ];
              }),
            ])}
            {present.size ? null : <tr><td colSpan={width} className={styles.nothing}>Nothing matches “{query}”. Try a shorter word, such as margin or cash.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
    {full ? null : <p className={styles.muted}>Tick up to five rows to chart them. Rows in different units get their own panel. Growth over 3, 5 and 10 years is a yearly rate up to the last period shown. {engine.data.priceNote} {engine.data.filingsUrl ? <>Source: <a href={engine.data.filingsUrl} target="_blank" rel="noreferrer">SEC filings</a>.</> : null}</p>}
  </div>;
}
