"use client";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { useWidth } from "@/components/ui/use-width";
import { STACK } from "@/components/ui/palette";
import { formatAxis, formatValue } from "@/lib/financials/format";
import { isRatio, type DataSeries, type MetricUnit } from "@/lib/financials/metrics";
import type { Series } from "@/lib/financials/types";
import styles from "./financials.module.css";

export type TipLine = { label?: string; value: string; color?: string };
function useCursor(count: number) {
  const [index, setIndex] = useState<number | null>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { setIndex(null); return; }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setIndex((i) => Math.max(0, Math.min(count - 1, (i ?? count) + (e.key === "ArrowLeft" ? -1 : 1))));
  };
  return { index: index !== null && index < count ? index : null, setIndex, onKeyDown };
}

function Tip({ x, width, title, lines }: { x: number; width: number; title: string; lines: TipLine[] }) {
  return <div className={styles.tip} role="status" style={x > width / 2 ? { right: width - x + 12 } : { left: x + 12 }}>
    <span>{title}</span>
    {lines.map((l) => <b key={l.label ?? l.value}>{l.color ? <i style={{ background: l.color }} /> : null}{l.label ? <span>{l.label}</span> : null}<em>{l.value}</em></b>)}
  </div>;
}

export function PeriodChart({ series, labels, currency, height = 150, average = false }: { series: DataSeries; labels: string[]; currency: string; height?: number; average?: boolean }) {
  const [ref, width] = useWidth(360);
  const values = series.values, known = values.filter((v): v is number => v !== null), n = values.length;
  const cursor = useCursor(n);
  if (!known.length) return <p className={styles.noData}>Not reported for these periods</p>;
  const line = isRatio(series.unit) || series.id === "m:Share price at period end";
  let hi = Math.max(...known), lo = Math.min(...known);
  if (!line) { hi = Math.max(0, hi); lo = Math.min(0, lo); }
  const pad = line ? (hi - lo || Math.abs(hi) || 1) * 0.08 : 0; hi += pad; lo -= pad;
  const top = 10, bottom = height - 24, y = (v: number) => top + ((hi - v) / (hi - lo || 1)) * (bottom - top), step = width / n, cx = (i: number) => (i + 0.5) * step;
  const bar = Math.min(46, step * 0.66), last = values.findLastIndex((v) => v !== null), every = Math.ceil(n / Math.max(1, width / 62)), mean = known.reduce((a, b) => a + b, 0) / known.length;
  const say = (i: number) => formatValue(series.unit, values[i], currency);
  return <div ref={ref} className={styles.chart} tabIndex={0} role="img" aria-label={`${series.label}, ${labels[0]} to ${labels.at(-1)}, latest ${say(last)}. Use the left and right arrow keys to read each period.`} onKeyDown={cursor.onKeyDown} onMouseLeave={() => cursor.setIndex(null)} onBlur={() => cursor.setIndex(null)}>
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
      {average ? <line x1={0} x2={width} y1={y(mean)} y2={y(mean)} className={styles.mean} /> : null}
      {line ? <>
        <path d={linePath(values, cx, y)} className={styles.linePath} />
        {n < 25 ? values.map((v, i) => (v === null ? null : <circle key={i} cx={cx(i)} cy={y(v)} r={i === last ? 4.5 : 3} data-last={i === last ? "" : undefined} className={styles.dot} />)) : null}
      </> : <>
        {values.map((v, i) => (v === null ? null : <rect key={i} x={cx(i) - bar / 2} width={bar} y={Math.min(y(v), y(0))} height={Math.max(1.5, Math.abs(y(v) - y(0)))} rx={Math.min(4, bar / 4)} className={i === last ? styles.barNow : styles.bar} />))}
        <line x1={0} x2={width} y1={y(0)} y2={y(0)} className={styles.zero} />
      </>}
      {labels.map((label, i) => ((n - 1 - i) % every ? null : <text key={label} x={i === n - 1 && n > 12 ? width : Math.max(label.length * 3.6, cx(i))} y={height - 5} textAnchor={i === n - 1 && n > 12 ? "end" : "middle"}>{label}</text>))}
      {labels.map((label, i) => <rect key={label} x={i * step} y={0} width={step} height={height - 20} className={styles.hit} data-on={cursor.index === i ? "" : undefined} onMouseEnter={() => cursor.setIndex(i)} onClick={() => cursor.setIndex(i)} />)}
    </svg>
    {cursor.index !== null ? <Tip x={cx(cursor.index)} width={width} title={labels[cursor.index]} lines={[{ value: say(cursor.index) }]} /> : null}
  </div>;
}

function linePath(values: Series, x: (i: number) => number, y: (v: number) => number) {
  let path = "", drawing = false;
  values.forEach((v, i) => { if (v === null) { drawing = false; return; } path += `${drawing ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; drawing = true; });
  return path;
}

export function Trend({ values, width = 76, height = 24 }: { values: Series; width?: number; height?: number }) {
  const known = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (known.length < 2) return null;
  const lo = Math.min(...known.map((p) => p[1])), hi = Math.max(...known.map((p) => p[1]));
  const x = (i: number) => 3 + (i / (values.length - 1)) * (width - 6), y = (v: number) => height - 4 - ((v - lo) / (hi - lo || 1)) * (height - 8), end = known[known.length - 1];
  return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className={styles.trend}>
    <polyline points={known.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ")} /><circle cx={x(end[0])} cy={y(end[1])} r={2.6} />
  </svg>;
}

const FAMILY: Partial<Record<MetricUnit, string>> = { pct: "Per cent", times: "Times", times2: "Times", days: "Days", score: "Score out of nine", shares: "Shares", count: "Number" };
export const familyOf = (unit: MetricUnit, currency: string) => FAMILY[unit] ?? (unit === "perShare" ? `${currency} a share` : currency === "USD" ? "US dollars" : currency);

function ticks(lo: number, hi: number) {
  const raw = (hi - lo) / 3 || 1, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((x) => x * power).find((x) => x >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return { step, values: out };
}

export function CompareChart({ series, labels, kind, currency }: { series: { data: DataSeries; color: string }[]; labels: string[]; kind: "bar" | "line"; currency: string }) {
  const [ref, width] = useWidth(1100);
  const n = labels.length, cursor = useCursor(n);
  const families = [...new Set(series.map((s) => familyOf(s.data.unit, currency)))];
  const left = width < 560 ? 52 : 72, step = (width - left) / n, cx = (i: number) => left + (i + 0.5) * step, every = Math.ceil(n / Math.max(1, (width - left) / 58));
  const tall = families.length === 1 ? (width < 560 ? 230 : 300) : families.length === 2 ? 190 : 150;
  const panels = families.map((family, at) => {
    const group = series.filter((s) => familyOf(s.data.unit, currency) === family), known = group.flatMap((s) => s.data.values.filter((v): v is number => v !== null));
    if (!known.length) return <p key={family} className={styles.noData}>{group.map((s) => s.data.label).join(", ")}: not reported for these dates</p>;
    const final = at === families.length - 1, height = tall + (final ? 24 : 6), bottom = tall - 4, unit = group[0].data.unit;
    let hi = Math.max(...known), lo = Math.min(...known);
    if (kind === "bar") { hi = Math.max(0, hi); lo = Math.min(0, lo); } else { const pad = (hi - lo || Math.abs(hi) || 1) * 0.06; hi += pad; lo -= pad; }
    const scale = ticks(lo, hi);
    if (kind === "bar") { if (hi > 0) hi = Math.ceil(hi / scale.step - 1e-9) * scale.step; if (lo < 0) lo = Math.floor(lo / scale.step + 1e-9) * scale.step; }
    const y = (v: number) => 26 + ((hi - v) / (hi - lo || 1)) * (bottom - 26), bar = Math.max(1, Math.min(34, (step * 0.74 - (group.length - 1) * 2) / group.length));
    return <svg key={family} viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
      <text x={0} y={12}>{family}</text>
      {ticks(lo, hi).values.map((v) => <g key={v}><line x1={left} x2={width} y1={y(v)} y2={y(v)} className={v === 0 ? styles.zero : styles.gridline} /><text x={left - 10} y={y(v) + 4} textAnchor="end">{formatAxis(unit, v, currency)}</text></g>)}
      {group.map((s, j) => (kind === "bar"
        ? s.data.values.map((v, i) => (v === null ? null : <rect key={`${s.data.id}${i}`} x={cx(i) - (group.length * (bar + 2) - 2) / 2 + j * (bar + 2)} width={bar} y={Math.min(y(v), y(0))} height={Math.max(1.5, Math.abs(y(v) - y(0)))} rx={Math.min(4, bar / 4)} fill={s.color} />))
        : <g key={s.data.id}><path d={linePath(s.data.values, cx, y)} fill="none" stroke={s.color} strokeWidth={2.2} strokeLinejoin="round" />
          {n < 26 ? s.data.values.map((v, i) => (v === null ? null : <circle key={i} cx={cx(i)} cy={y(v)} r={4} fill={s.color} className={styles.ring} />)) : null}</g>))}
      {final ? labels.map((label, i) => ((n - 1 - i) % every ? null : <text key={label} x={i === n - 1 && step < 46 ? width : cx(i)} y={height - 4} textAnchor={i === n - 1 && step < 46 ? "end" : "middle"}>{label}</text>)) : null}
      {labels.map((label, i) => <rect key={label} x={left + i * step} y={20} width={step} height={bottom - 20} className={styles.hit} data-on={cursor.index === i ? "" : undefined} onMouseEnter={() => cursor.setIndex(i)} onClick={() => cursor.setIndex(i)} />)}
    </svg>;
  });
  return <div ref={ref} className={styles.chart} tabIndex={0} role="img" aria-label={`${series.map((s) => s.data.label).join(", ")}, ${labels[0]} to ${labels.at(-1)}. Use the left and right arrow keys to read each period.`} onKeyDown={cursor.onKeyDown} onMouseLeave={() => cursor.setIndex(null)} onBlur={() => cursor.setIndex(null)}>
    {panels}
    {cursor.index !== null ? <Tip x={cx(cursor.index)} width={width} title={labels[cursor.index]} lines={series.map((s) => ({ label: s.data.label, value: formatValue(s.data.unit, s.data.values[cursor.index!], currency), color: s.color }))} /> : null}
  </div>;
}

export function StackChart({ title, series, labels, currency, action }: { title: string; series: DataSeries[]; labels: string[]; currency: string; action?: ReactNode }) {
  const [ref, width] = useWidth(560);
  const n = labels.length, cursor = useCursor(n), height = 230, top = series.slice(0, STACK.length - (series.length > STACK.length ? 1 : 0)), others = series.slice(top.length);
  const layers = [...top.map((s) => ({ label: s.label, values: s.values })), ...(others.length ? [{ label: "Everything else", values: labels.map((_, i) => others.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)) }] : [])];
  const totals = labels.map((_, i) => layers.reduce((sum, l) => sum + Math.max(0, l.values[i] ?? 0), 0)), hi = Math.max(1, ...totals), step = width / n, bar = Math.min(52, step * 0.68), every = Math.ceil(n / Math.max(1, width / 76));
  return <section className={styles.card}>
    <div className={styles.cardHead}><h3>{title}</h3>{action}</div>
    <div ref={ref} className={styles.chart} tabIndex={0} role="img" aria-label={`${title}, ${labels[0]} to ${labels.at(-1)}. Use the left and right arrow keys to read each period.`} onKeyDown={cursor.onKeyDown} onMouseLeave={() => cursor.setIndex(null)} onBlur={() => cursor.setIndex(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
        {labels.map((label, i) => {
          let y = height - 24;
          return <g key={label}>
            {layers.map((l, j) => { const h = (Math.max(0, l.values[i] ?? 0) / hi) * (height - 44); y -= h; return h > 0 ? <rect key={l.label} x={(i + 0.5) * step - bar / 2} y={y} width={bar} height={Math.max(1, h - 2)} rx={2} fill={STACK[j]} /> : null; })}
            {(n - 1 - i) % every ? null : <text x={(i + 0.5) * step} y={height - 6} textAnchor="middle">{label}</text>}
            <rect x={i * step} y={0} width={step} height={height - 22} className={styles.hit} data-on={cursor.index === i ? "" : undefined} onMouseEnter={() => cursor.setIndex(i)} onClick={() => cursor.setIndex(i)} />
          </g>;
        })}
      </svg>
      {cursor.index !== null ? <Tip x={(cursor.index + 0.5) * step} width={width} title={labels[cursor.index]} lines={layers.map((l, j) => ({ label: l.label, value: formatValue("money", l.values[cursor.index!], currency), color: STACK[j] }))} /> : null}
    </div>
    <ul className={styles.legend}>{layers.map((l, j) => <li key={l.label}><i style={{ background: STACK[j] }} />{l.label}<b>{totals.at(-1) ? `${Math.round((Math.max(0, l.values.at(-1) ?? 0) / totals.at(-1)!) * 100)}%` : "—"}</b></li>)}</ul>
  </section>;
}
