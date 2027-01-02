"use client";
import { useId, useMemo, useState, type ReactNode } from "react";
import { C, LINES } from "@/components/ui/palette";
import { CURSOR_HINT, CursorLine, Tip, useChartCursor } from "@/components/ui/chart-cursor";
import { usePhone } from "@/components/ui/use-phone";
import { useWidth } from "@/components/ui/use-width";
import { axisDay, niceTicks } from "@/lib/ui/chart-math";
import { originLabel, type FilingSource, type FundamentalsOrigin, type SourceAttempt } from "@/lib/fundamentals/contracts";
import styles from "./kit.module.css";

export { styles as kit };
export type Tone = "good" | "caution" | "bad" | "none";
const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return <header className={styles.head}>
    <div className={styles.headText}><h1>{title}</h1></div>
    {children ? <div className={styles.headSide}>{children}</div> : null}
  </header>;
}

/** The first card of a tab: a score or number on the left, the conclusion as a sentence on the right. */
export function Answer({ figure, title, children }: { figure?: ReactNode; title: ReactNode; children?: ReactNode }) {
  return <div className={styles.answer}>{figure}<div className={styles.answerText}><h2>{title}</h2>{children}</div></div>;
}

export function Score({ value, label, low, high }: { value: number | null; label: string; low: string; high: string }) {
  const shown = finite(value) ? Math.round(Math.min(100, Math.max(0, value))) : null;
  return <div className={styles.score} role="img" aria-label={shown === null ? `${label}: not enough data` : `${label}: ${shown} out of 100`}>
    <div className={styles.scoreLine}><strong>{shown ?? "—"}</strong><span>{shown === null ? "not enough data" : "out of 100"}</span></div>
    <div className={styles.track}><i style={{ width: `${shown ?? 0}%` }} /></div>
    <div className={styles.scoreFoot}><span>{low}</span><span>{high}</span></div>
  </div>;
}

export type Stat = { label: string; value: ReactNode; note?: ReactNode; tone?: Tone };
export function Stats({ items }: { items: Stat[] }) {
  return <dl className={styles.stats}>{items.map((s) => <div key={s.label}><dt>{s.label}</dt><dd data-value-tone={s.tone}>{s.value}{s.note ? <small>{s.note}</small> : null}</dd></div>)}</dl>;
}

export type CheckItem = { key: string; name: string; value: ReactNode; verdict: string; tone: Tone; why?: ReactNode };
export function Checks({ items }: { items: CheckItem[] }) {
  return <ul className={styles.checks}>{items.map((c) => <li key={c.key}>
    <span className={styles.checkName}>{c.name}</span>
    <span className={styles.checkValue}>{c.value}</span>
    <span className={styles.checkVerdict} data-tone={c.tone}><i aria-hidden="true" />{c.verdict}</span>
    {c.why ? <span className={styles.checkWhy}>{c.why}</span> : null}
  </li>)}</ul>;
}

/** Says which source the numbers came from. Show it wherever statements are used; it explains any fallback to Yahoo. */
export function SourceNote({ origin, filingSource, asOf, attempts }: { origin: FundamentalsOrigin; filingSource?: FilingSource | null; asOf?: string | null; attempts?: SourceAttempt[] }) {
  const fallback = origin === "yahoo" ? attempts?.find((a) => a.origin !== "yahoo" && a.reason)?.reason : null;
  const filled = origin !== "yahoo" && attempts?.some((a) => a.origin === "yahoo" && a.status === "filled_gaps");
  return <p className={styles.source} data-origin={origin}><i aria-hidden="true" /><span>From <b>{originLabel(origin, filingSource)}</b>{asOf ? `, year to ${asOf}` : ""}.</span>
    {fallback ? <span>{fallback}</span> : null}{filled ? <span>Gaps from Yahoo Finance.</span> : null}</p>;
}

export type Column<T> = { key: string; label: string; cell: (row: T) => ReactNode; sort?: (row: T) => number | string | null; align?: "left" };
/** The first column stays put while the rest scroll. Missing values always sort last. Pass `sort`/`onSort` to sort on the server.
 *  `phoneFirst` names the columns to bring next to the first one on a phone; the rest still scroll. */
export function DataTable<T>({ label, columns: given, rows, rowKey, sort, onSort, initialSort, phoneFirst }: {
  label: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string;
  sort?: { key: string; dir: "asc" | "desc" } | null; onSort?: (key: string) => void; initialSort?: { key: string; dir: "asc" | "desc" }; phoneFirst?: string[];
}) {
  const phone = usePhone();
  const columns = useMemo(() => {
    if (!phone || !phoneFirst) return given;
    const lead = [given[0].key, ...phoneFirst];
    return [...lead.flatMap((key) => given.filter((c) => c.key === key)), ...given.filter((c) => !lead.includes(c.key))];
  }, [given, phone, phoneFirst]);
  const [own, setOwn] = useState(initialSort ?? null);
  const active = onSort ? sort ?? null : own;
  const shown = useMemo(() => {
    const by = !onSort && own ? columns.find((c) => c.key === own.key)?.sort : null;
    if (!by || !own) return rows;
    return [...rows].sort((a, b) => {
      const x = by(a), y = by(b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y)) * (own.dir === "asc" ? 1 : -1);
    });
  }, [rows, columns, own, onSort]);
  const press = (key: string) => onSort ? onSort(key) : setOwn((s) => ({ key, dir: s?.key === key && s.dir === "desc" ? "asc" : "desc" }));
  return <div className={styles.tableBox} role="region" aria-label={label} tabIndex={0}><table className={styles.table}>
    <thead><tr>{columns.map((c) => {
      const on = active?.key === c.key;
      return <th key={c.key} scope="col" data-align={c.align} aria-sort={!c.sort ? undefined : on ? (active!.dir === "asc" ? "ascending" : "descending") : "none"}>
        {c.sort ? <button type="button" onClick={() => press(c.key)}>{c.label}<span aria-hidden="true">{on ? (active!.dir === "asc" ? "↑" : "↓") : ""}</span></button> : c.label}</th>;
    })}</tr></thead>
    <tbody>{shown.map((row) => <tr key={rowKey(row)}>{columns.map((c, i) => i === 0 ? <th key={c.key} scope="row">{c.cell(row)}</th> : <td key={c.key} data-align={c.align}>{c.cell(row)}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function Slider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  const id = useId();
  return <label className={styles.slider} htmlFor={id}><span>{label}</span><output>{format(value)}</output>
    <input id={id} type="range" aria-label={label} min={min} max={max} step={step} value={value} aria-valuetext={format(value)} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}

export function ShareBars({ items }: { items: { label: string; share: number; note?: string }[] }) {
  return <ul className={styles.bars}>{items.map((b) => <li key={b.label}><span>{b.label}</span><span>{b.note ?? `${(b.share * 100).toFixed(1)}%`}</span>
    <div className={styles.track}><i style={{ width: `${Math.min(100, Math.max(0, b.share * 100))}%` }} /></div></li>)}</ul>;
}

export type LineSeries = { name: string; points: { day: string; value: number | null }[]; color?: string; dashed?: boolean };
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** Dated lines on one axis. A null breaks the line instead of drawing through the gap. */
export function LineChart({ series, label, format = (v) => v.toFixed(0), height = 220, guides = [] }: {
  series: LineSeries[]; label: string; format?: (v: number) => string; height?: number; guides?: { value: number; label: string }[];
}) {
  const [box, width] = useWidth(640), cursor = useChartCursor();
  const all = series.flatMap((s) => s.points.filter((p) => finite(p.value) && finite(ms(p.day))) as { day: string; value: number }[]);
  if (all.length < 2) return <p className={styles.note}>There isn’t enough history to draw this chart.</p>;
  const days = all.map((p) => ms(p.day)), values = all.map((p) => p.value).concat(guides.map((g) => g.value));
  let t0 = Infinity, t1 = -Infinity, lo = Infinity, hi = -Infinity;
  for (const d of days) { if (d < t0) t0 = d; if (d > t1) t1 = d; }
  for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const ticks = niceTicks(lo, hi); lo = ticks[0]; hi = ticks[ticks.length - 1];
  const left = 52, right = width - 8, top = 10, bottom = height - 26;
  const x = (day: string) => left + ((ms(day) - t0) / (t1 - t0 || 1)) * (right - left), y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const path = (s: LineSeries) => { let open = false; return s.points.map((p) => { if (!finite(p.value)) { open = false; return ""; } const c = `${open ? "L" : "M"}${x(p.day).toFixed(1)} ${y(p.value).toFixed(1)}`; open = true; return c; }).join(""); };
  const color = (s: LineSeries, i: number) => s.color ?? LINES[i % LINES.length];
  const date = (t: number) => axisDay(new Date(t).toISOString(), t1 - t0 < 730 * 86_400_000);
  const stops = [...new Set(all.map((p) => p.day))].sort(), xs = stops.map(x), on = cursor.at(stops.length), plot = cursor.bind(xs, width);
  const read = on === null ? [] : series.flatMap((s, i) => { const v = s.points.find((p) => p.day === stops[on])?.value; return finite(v) ? [{ name: s.name, value: v, color: color(s, i) }] : []; });
  return <figure ref={box} style={{ margin: 0, minWidth: 0, position: "relative" }}>
    <svg {...plot} className={`${styles.chart} ${plot.className}`} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}. ${CURSOR_HINT}`}>
      {ticks.map((t, i) => <g key={t}><line x1={left} x2={right} y1={y(t)} y2={y(t)} stroke={C.lineSoft} /><text x={left - 8} y={y(t) + 4} fontSize="11" textAnchor="end" fill={C.ink3}>{i && format(ticks[i - 1]) === format(t) ? "" : format(t)}</text></g>)}
      {guides.map((g) => <g key={g.label}><line x1={left} x2={right} y1={y(g.value)} y2={y(g.value)} stroke={C.ink4} strokeDasharray="4 4" /><text x={right} y={y(g.value) - 5} fontSize="11" textAnchor="end" fill={C.ink3}>{g.label}</text></g>)}
      {series.map((s, i) => <path key={s.name} d={path(s)} fill="none" stroke={color(s, i)} strokeWidth="2" strokeLinejoin="round" strokeDasharray={s.dashed ? "5 4" : undefined} />)}
      <text x={left} y={height - 6} fontSize="11" fill={C.ink3}>{date(t0)}</text><text x={right} y={height - 6} fontSize="11" textAnchor="end" fill={C.ink3}>{date(t1)}</text>
      {on !== null ? <CursorLine x={xs[on]} top={top} bottom={bottom} dots={read.map((r) => ({ y: y(r.value), color: r.color }))} /> : null}
    </svg>
    {on !== null ? <Tip x={xs[on]} width={width} title={axisDay(stops[on])} lines={read.map((r) => ({ label: r.name, value: format(r.value), color: r.color }))} /> : null}
    {series.length > 1 ? <div className={styles.legend}>{series.map((s, i) => <span key={s.name}><i style={{ background: color(s, i) }} />{s.name}</span>)}</div> : null}
  </figure>;
}
