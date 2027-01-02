"use client";
import { C } from "@/components/ui/palette";
import { CURSOR_HINT, CursorLine, Tip, useChartCursor } from "@/components/ui/chart-cursor";
import { useWidth } from "@/components/ui/use-width";
import { formatMoney, useMoney } from "./money";
import { axisDay } from "@/lib/ui/chart-math";
import styles from "./quant.module.css";

type Pt = { x: number; y: number };
const path = (pts: Pt[]) => pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
export const money = (v: number | null | undefined) => formatMoney(v, "USD", true);

export function ordinal(n: number): string {
  const k = Math.abs(Math.trunc(n)), t = k % 100;
  const suffix = t >= 11 && t <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[k % 10] ?? "th";
  return `${Math.trunc(n)}${suffix}`;
}

function scale(min: number, max: number, from: number, to: number) {
  const span = max - min || 1;
  return (v: number) => from + ((v - min) / span) * (to - from);
}
export function padded(values: number[]): [number, number] {
  const vals = values.filter(finite);
  if (!vals.length) return [0, 1];
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.08;
  return [lo - pad, hi + pad];
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function spreadLabels(ys: number[], gap: number, top: number, bottom: number): number[] {
  const order = ys.map((y, i) => [y, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(ys.length);
  let prev = -Infinity;
  for (const [y, i] of order) { const v = Math.max(clamp(y, top, bottom), prev + gap); out[i] = v; prev = v; }
  const over = Math.max(...out) - bottom;
  return over > 0 ? out.map((v) => Math.max(top, v - over)) : out;
}
/** Hairlines and labels at the data's own high and low; one label when they would overlap. */
function Extent({ lo, hi, y, x1, x2, format }: { lo: number; hi: number; y: (v: number) => number; x1: number; x2: number; format: (v: number) => string }) {
  const marks = Math.abs(y(lo) - y(hi)) >= 12 ? [hi, lo] : [hi];
  return <>{marks.map((v) => <g key={v}><line x1={x1} x2={x2} y1={y(v)} y2={y(v)} stroke={C.lineSoft} /><text x={0} y={y(v) + 4} fontSize="11" fill={C.ink3}>{format(v)}</text></g>)}</>;
}
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

export type Case = "bear" | "base" | "bull";
const CASE_COLOR: Record<Case, string> = { bear: C.bear, base: C.base, bull: C.bull };

export function ValuePathChart({ history, projection, selected, current }: {
  history: { day: string; close: number }[];
  projection: { year: number; bear: number; base: number; bull: number }[];
  selected: Case; current: number;
}) {
  const money = useMoney(true);
  const [box, width] = useWidth(880), cursor = useChartCursor();
  const W = width, H = 270, left = 52, right = W - (W < 520 ? 56 : 74), split = Math.round(left + (right - left) * 0.65), top = 16, bottom = 236;
  const proj = projection.filter((p) => finite(p.bear) && finite(p.base) && finite(p.bull));
  const values = [...history.map((h) => h.close), ...proj.flatMap((p) => [p.bear, p.base, p.bull])].filter(finite);
  if (history.length < 2 || !values.length) return <p className={styles.unavailable}>Not enough stored price history to draw the value path.</p>;
  const [lo, hi] = padded(values);
  const y = scale(lo, hi, bottom, top);
  const xh = scale(0, history.length - 1, left, split);
  const years = Math.max(1, proj[proj.length - 1]?.year ?? 5);
  const xp = scale(0, years, split, right);
  const hist = history.map((h, i) => ({ x: xh(i), y: y(h.close) }));
  const at = (k: Case) => proj.map((p) => ({ x: xp(p.year), y: y(p[k]) }));
  const band = [...at("bull"), ...at("bear").reverse()];
  const end = proj[proj.length - 1];
  const caseColor = CASE_COLOR[selected];
  const others = (["bear", "base", "bull"] as const).filter((k) => k !== selected);
  const caseName = (k: Case) => k[0].toUpperCase() + k.slice(1);
  const label = `Price over the last five years, weekly from ${history[0].day} (${money(history[0].close)}) to ${money(current)} today; forward value in year ${years}: bear ${money(end?.bear)}, base ${money(end?.base)}, bull ${money(end?.bull)}.`;
  const ahead = proj.filter((p) => p.year > 0), xs = [...hist.map((h) => h.x), ...ahead.map((p) => xp(p.year))], on = cursor.at(xs.length), plot = cursor.bind(xs, W);
  const past = on !== null && on < history.length ? history[on] : null, next = on !== null && !past ? ahead[on - history.length] : null;
  return <figure ref={box} style={{ margin: 0, minWidth: 0, position: "relative" }}>
    <svg {...plot} viewBox={`0 0 ${W} ${H}`} className={`${styles.chart} ${plot.className}`} role="img" aria-label={`${label} ${CURSOR_HINT}`}>
      <Extent lo={Math.min(...values)} hi={Math.max(...values)} y={y} x1={left} x2={right} format={money} />
      {proj.length > 1 && <path d={`${path(band)} Z`} fill={C.navySoft} />}
      {proj.length > 1 && others.map((k) => <path key={k} d={path(at(k))} fill="none" stroke={CASE_COLOR[k]} strokeWidth="1.5" strokeDasharray="5 4" opacity="0.7" />)}
      <line x1={split} y1={top} x2={split} y2={bottom} stroke={C.lineStrong} strokeDasharray="4 4" />
      <text x={split - 4} y={bottom - 6} fontSize="12" fill={C.ink3} textAnchor="end">today {money(current)}</text>
      <path d={path(hist)} fill="none" stroke={C.navy} strokeWidth="2.5" />
      {proj.length > 1 && <path d={path(at(selected))} fill="none" stroke={caseColor} strokeWidth="3" />}
      {proj.length > 1 && end && <circle cx={xp(end.year)} cy={y(end[selected])} r="5" fill={caseColor} stroke={C.tile} strokeWidth="2" />}
      {end && <text x={right + 10} y={clamp(y(end[selected]) + 4, top + 8, bottom)} fontSize="13" fontWeight="700" fill={caseColor}>{money(end[selected])}</text>}
      <text x={left} y={H - 8} fontSize="11" fill={C.ink3}>{axisDay(history[0].day, false)}</text>
      <text x={split} y={H - 8} fontSize="11" fill={C.ink3} textAnchor="middle">now</text>
      <text x={right} y={H - 8} fontSize="11" fill={C.ink3} textAnchor="end">year {years}</text>
      {on !== null && <CursorLine x={xs[on]} top={top} bottom={bottom} dots={past ? [{ y: y(past.close), color: C.navy }] : next ? (["bear", "base", "bull"] as const).map((k) => ({ y: y(next[k]), color: CASE_COLOR[k] })) : []} />}
    </svg>
    {on !== null && <Tip x={xs[on]} width={W} title={past ? axisDay(past.day) : `Year ${next?.year}`}
      lines={past ? [{ label: "Close", value: money(past.close) }] : next ? (["bull", "base", "bear"] as const).map((k) => ({ label: caseName(k), value: money(next[k]), color: CASE_COLOR[k] })) : []} />}
    <div className={styles.legend}>
      <span><i style={{ background: C.navy }} />Weekly close</span>
      <span><i style={{ background: caseColor }} />{caseName(selected)} forward value</span>
      <span><i style={{ background: C.navySoft, height: 10 }} />Bear to bull range</span>
      {others.map((k) => <span key={k}><i style={{ background: CASE_COLOR[k] }} />{caseName(k)}</span>)}
    </div>
  </figure>;
}

export function ValueBuild({ build, width = 420, height = 210 }: { build: { pv_cash_flows: number; pv_terminal: number; net_debt_per_share: number; per_share: number; metric: string; terminal_share: number }; width?: number; height?: number }) {
  const money = useMoney(true);
  const W = Math.max(260, Math.round(width)), H = Math.max(180, Math.round(height)), top = 22, bottom = H - 30;
  const slot = (W - 10) / 4, barW = Math.min(slot - 18, 120);
  const a = build.pv_cash_flows, b = a + build.pv_terminal, c = b - build.net_debt_per_share;
  const [lo, hi] = padded([0, a, b, c, build.per_share]);
  const y = scale(lo, hi, bottom, top);
  const undeducted = build.net_debt_per_share === 0 && !/^EV\//.test(build.metric);
  const debtLabel = undeducted ? "Debt" : build.net_debt_per_share === 0 ? "No net debt" : build.net_debt_per_share > 0 ? "Net debt" : "Net cash";
  const steps = [
    { label: "Cash flows", from: 0, to: a, fill: C.navy3, text: money(build.pv_cash_flows) },
    { label: "Terminal", from: a, to: b, fill: C.navy2, text: `${build.pv_terminal < 0 ? "" : "+"}${money(build.pv_terminal)}` },
    { label: debtLabel, from: b, to: c, fill: C.ink4,
      text: undeducted ? "Not deducted" : build.net_debt_per_share === 0 ? money(0) : `${build.net_debt_per_share > 0 ? "−" : "+"}${money(Math.abs(build.net_debt_per_share))}` },
    { label: "Per share", from: 0, to: build.per_share, fill: C.navy, text: money(build.per_share) },
  ];
  const aria = `${build.metric} DCF: ${money(build.pv_cash_flows)} of discounted cash flows, ${money(build.pv_terminal)} terminal value, ${undeducted ? "debt not deducted" : `${build.net_debt_per_share >= 0 ? "less" : "plus"} ${money(Math.abs(build.net_debt_per_share))} net ${build.net_debt_per_share >= 0 ? "debt" : "cash"}`}, gives ${money(build.per_share)} a share (floored at zero).`;
  return <svg viewBox={`0 0 ${W} ${H}`} className={styles.chart} role="img" aria-label={aria}>
    <line x1="0" y1={y(0)} x2={W} y2={y(0)} stroke={C.lineStrong} />
    {steps.map((s, i) => {
      const y0 = y(Math.max(s.from, s.to)), h = Math.max(2, Math.abs(y(s.from) - y(s.to)));
      return <g key={s.label}>
        <rect x={10 + i * slot} y={y0} width={barW} height={h} rx="6" fill={s.fill} />
        <text x={10 + i * slot} y={Math.max(14, y0 - 6)} fontSize="12" fill={C.ink}>{s.text}</text>
        <text x={10 + i * slot} y={H - 6} fontSize="11" fill={C.ink3}>{s.label}</text>
      </g>;
    })}
  </svg>;
}

export function MultipleBand({ points, metric, p25, p75, current, percentile }: {
  points: { period: string; multiple: number }[]; metric: string; p25: number | null; p75: number | null; current: number | null; percentile: number | null;
}) {
  const [box, width] = useWidth(420), cursor = useChartCursor();
  const pts0 = points.filter((p) => finite(p.multiple));
  if (pts0.length < 2) return <p className={styles.unavailable}>Fewer than two fiscal years of {metric} history, so there is no band to draw.</p>;
  const W = width, H = 200, left = 40, right = W - 16, top = 16, bottom = 172;
  const [lo, hi] = padded([...pts0.map((p) => p.multiple), ...(finite(p25) && finite(p75) ? [p25, p75] : [])]);
  const y = scale(lo, hi, bottom, top);
  const x = scale(0, pts0.length - 1, left + 8, right - 8);
  const pts = pts0.map((p, i) => ({ x: x(i), y: y(p.multiple) }));
  const lastPt = pts[pts.length - 1], prevPt = pts[pts.length - 2];
  const labelY = clamp(prevPt.y > lastPt.y ? lastPt.y - 12 : lastPt.y + 20, top + 10, bottom - 4);
  const aria = `${metric} at each fiscal year end from ${pts0[0].period.slice(0, 4)} to ${pts0[pts0.length - 1].period.slice(0, 4)}: ${pts0.map((p) => `${p.multiple.toFixed(1)}x`).join(", ")}${percentile !== null ? `; the latest is at the ${ordinal(percentile)} percentile of its own history` : ""}.`;
  const bandTop = finite(p75) ? clamp(y(p75), top, bottom) : null, bandBottom = finite(p25) ? clamp(y(p25), top, bottom) : null;
  const xs = pts.map((p) => p.x), on = cursor.at(xs.length), plot = cursor.bind(xs, W);
  return <figure ref={box} style={{ margin: 0, minWidth: 0, position: "relative" }}><svg {...plot} viewBox={`0 0 ${W} ${H}`} className={`${styles.chart} ${plot.className}`} role="img" aria-label={`${aria} ${CURSOR_HINT}`}>
    {bandTop !== null && bandBottom !== null && <rect x={left} y={bandTop} width={right - left} height={Math.max(2, bandBottom - bandTop)} fill={C.soft} />}
    <Extent lo={Math.min(...pts0.map((p) => p.multiple))} hi={Math.max(...pts0.map((p) => p.multiple))} y={y} x1={left} x2={right} format={(v) => `${v.toFixed(1)}x`} />
    {lo < 0 && hi > 0 && <line x1={left} y1={y(0)} x2={right} y2={y(0)} stroke={C.lineStrong} strokeDasharray="3 3" />}
    <path d={path(pts)} fill="none" stroke={C.navy} strokeWidth="2.5" />
    {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={i === pts.length - 1 ? 5 : 3} fill={C.navy} />)}
    {current !== null && <text x={clamp(lastPt.x - 10, left + 110, right)} y={labelY} fontSize="12" fill={C.ink} textAnchor="end">{current.toFixed(1)}x{percentile !== null ? ` · ${ordinal(percentile)} percentile` : ""}</text>}
    {pts0.map((p, i) => <text key={p.period} x={x(i)} y={H - 6} fontSize="11" fill={C.ink3} textAnchor={i === 0 ? "start" : i === pts0.length - 1 ? "end" : "middle"}>{p.period.slice(0, 4)}</text>)}
    {on !== null && <CursorLine x={xs[on]} top={top} bottom={bottom} dots={[{ y: pts[on].y, color: C.navy }]} />}
  </svg>
    {on !== null && <Tip x={xs[on]} width={W} title={axisDay(pts0[on].period)} lines={[{ label: metric, value: `${pts0[on].multiple.toFixed(1)}x` }]} />}
  </figure>;
}

export function PriceVolumeChart({ series, pivots }: {
  series: { day: string; close: number; volume: number | null; sma50: number | null; sma150: number | null; sma200: number | null }[];
  pivots: string[];
}) {
  const money = useMoney(true);
  const [box, width] = useWidth(880), cursor = useChartCursor();
  const rows = series.filter((s) => finite(s.close));
  if (rows.length < 2) return <p className={styles.unavailable}>Not enough stored prices to draw the chart.</p>;
  const W = width, H = 316, left = 52, right = W - 8, top = 12, priceBottom = 222, volTop = 236, volBottom = 290;
  const priceVals = rows.flatMap((s) => [s.close, s.sma50, s.sma150, s.sma200]).filter(finite);
  const [lo, hi] = padded(priceVals);
  const y = scale(lo, hi, priceBottom, top);
  const x = scale(0, rows.length - 1, left, right);
  const line = (k: "close" | "sma50" | "sma150" | "sma200") => path(rows.flatMap((s, i) => (finite(s[k]) ? [{ x: x(i), y: y(s[k]!) }] : [])));
  const maxVol = Math.max(0, ...rows.map((s) => s.volume ?? 0));
  const pivotSet = new Set(pivots);
  const last = rows[rows.length - 1];
  const aria = `One year of daily closes from ${money(rows[0].close)} to ${money(last.close)}; 50-day ${money(last.sma50)}, 150-day ${money(last.sma150)}, 200-day ${money(last.sma200)}; ${pivots.length} pocket pivot${pivots.length === 1 ? "" : "s"} marked.${maxVol > 0 ? "" : " No volume is stored."}`;
  const barW = Math.max(1, (right - left) / rows.length - 0.5);
  const xs = rows.map((_, i) => x(i)), on = cursor.at(xs.length), plot = cursor.bind(xs, W);
  const read = on === null ? [] : ([["Price", rows[on].close, C.navy], ["50-day", rows[on].sma50, C.ink4], ["150-day", rows[on].sma150, C.navy3], ["200-day", rows[on].sma200, C.navy2]] as const)
    .flatMap(([name, v, color]) => (finite(v) ? [{ name, v, color }] : []));
  return <figure ref={box} style={{ margin: 0, minWidth: 0, position: "relative" }}>
    <svg {...plot} viewBox={`0 0 ${W} ${H}`} className={`${styles.chart} ${plot.className}`} role="img" aria-label={`${aria} ${CURSOR_HINT}`}>
      <Extent lo={Math.min(...priceVals)} hi={Math.max(...priceVals)} y={y} x1={left} x2={right} format={money} />
      <text x={0} y={volBottom} fontSize="11" fill={C.ink3}>Volume</text>
      <path d={line("sma200")} fill="none" stroke={C.navy2} strokeWidth="2" />
      <path d={line("sma150")} fill="none" stroke={C.navy3} strokeWidth="2" strokeDasharray="6 4" />
      <path d={line("sma50")} fill="none" stroke={C.ink4} strokeWidth="2" />
      <path d={line("close")} fill="none" stroke={C.navy} strokeWidth="2.5" />
      {rows.map((s, i) => pivotSet.has(s.day) ? <circle key={`p${i}`} cx={x(i)} cy={y(s.close)} r="6" fill="none" stroke={C.positive} strokeWidth="2" /> : null)}
      {maxVol > 0 && rows.map((s, i) => s.volume ? <rect key={`v${i}`} x={x(i) - barW / 2} y={volBottom - ((s.volume / maxVol) * (volBottom - volTop))} width={barW} height={(s.volume / maxVol) * (volBottom - volTop)} fill={pivotSet.has(s.day) ? C.positive : C.ink3} opacity={pivotSet.has(s.day) ? 1 : 0.55} /> : null)}
      <text x={left} y={H - 6} fontSize="11" fill={C.ink3}>{axisDay(rows[0].day)}</text>
      <text x={right} y={H - 6} fontSize="11" fill={C.ink3} textAnchor="end">{axisDay(last.day)}</text>
      {on !== null && <CursorLine x={xs[on]} top={top} bottom={volBottom} dots={read.map((r) => ({ y: y(r.v), color: r.color }))} />}
    </svg>
    {on !== null && <Tip x={xs[on]} width={W} title={axisDay(rows[on].day)} lines={[...read.map((r) => ({ label: r.name, value: money(r.v), color: r.color })),
      ...(rows[on].volume ? [{ label: "Volume", value: rows[on].volume!.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 }) }] : []),
      ...(pivotSet.has(rows[on].day) ? [{ value: "Pocket pivot", color: C.positive }] : [])]} />}
    <div className={styles.legend}>
      <span><i style={{ background: C.navy }} />Price</span><span><i style={{ background: C.ink4 }} />50-day</span>
      <span><i style={{ background: C.navy3 }} />150-day</span><span><i style={{ background: C.navy2 }} />200-day</span>
      <span><i style={{ background: C.positive }} />Pocket pivot (volume)</span>
    </div>
  </figure>;
}

export function RebasedChart({ stock, spx, sector, sectorSymbol, benchmarkName = "S&P 500" }: {
  stock: { day: string; value: number }[]; spx: { day: string; value: number }[]; sector: { day: string; value: number }[]; sectorSymbol: string | null; benchmarkName?: string;
}) {
  const [box, width] = useWidth(420), cursor = useChartCursor();
  const clean = (s: { day: string; value: number }[]) => s.filter((p) => finite(p.value) && finite(dayMs(p.day)));
  const st = clean(stock), sp = clean(spx), se = clean(sector);
  if (st.length < 2) return <p className={styles.unavailable}>Not enough stored prices to compare.</p>;
  const W = width, H = 200, left = 34, plotRight = W - 96, top = 12, bottom = 172;
  const t0 = dayMs(st[0].day), t1 = dayMs(st[st.length - 1].day);
  const inWindow = (s: typeof st) => s.filter((p) => dayMs(p.day) >= t0 && dayMs(p.day) <= t1);
  const spW = inWindow(sp), seW = inWindow(se);
  const [lo, hi] = padded([...st, ...spW, ...seW].map((p) => p.value).concat(100));
  const y = scale(lo, hi, bottom, top);
  const x = scale(t0, t1 === t0 ? t0 + 1 : t1, left, plotRight);
  const line = (s: typeof st) => path(s.map((p) => ({ x: x(dayMs(p.day)), y: y(p.value) })));
  const last = (s: typeof st) => (s.length ? s[s.length - 1].value : null);
  const fmt = (v: number | null) => (v === null ? "—" : v.toFixed(0));
  const series = [
    { name: "Stock", s: st, color: C.navy, show: true },
    { name: sectorSymbol ?? "Sector", s: seW, color: C.navy3, show: seW.length > 1 && !!sectorSymbol },
    { name: benchmarkName === "S&P 500" ? "S&P" : benchmarkName.split(" ")[0], s: spW, color: C.ink3, show: spW.length > 1 },
  ].filter((r) => r.show);
  const labelY = spreadLabels(series.map((r) => y(last(r.s) ?? 100) + 4), 14, top + 8, bottom);
  const aria = `Rebased to 100 a year ago (${st[0].day}): stock ${fmt(last(st))}, ${benchmarkName} ${fmt(last(spW))}${sectorSymbol ? `, ${sectorSymbol} ${fmt(last(seW))}` : ""} on ${st[st.length - 1].day}.`;
  const xs = st.map((p) => x(dayMs(p.day))), on = cursor.at(xs.length), plot = cursor.bind(xs, W);
  const read = on === null ? [] : series.flatMap((r) => { const v = r.s.find((p) => p.day === st[on].day)?.value; return finite(v) ? [{ name: r.name, v, color: r.color }] : []; });
  return <figure ref={box} style={{ margin: 0, minWidth: 0, position: "relative" }}><svg {...plot} viewBox={`0 0 ${W} ${H}`} className={`${styles.chart} ${plot.className}`} role="img" aria-label={`${aria} ${CURSOR_HINT}`}>
    <text x={0} y={y(100) + 4} fontSize="11" fill={C.ink3}>100</text>
    <line x1={left} y1={y(100)} x2={plotRight} y2={y(100)} stroke={C.lineStrong} />
    {spW.length > 1 && <path d={line(spW)} fill="none" stroke={C.ink3} strokeWidth="2" />}
    {seW.length > 1 && <path d={line(seW)} fill="none" stroke={C.navy3} strokeWidth="2" strokeDasharray="5 4" />}
    <path d={line(st)} fill="none" stroke={C.navy} strokeWidth="3" />
    {series.map((r, i) => <text key={r.name} x={plotRight + 8} y={labelY[i]} fontSize="12" fill={r.color}>{r.name} {fmt(last(r.s))}</text>)}
    <text x={left} y={H - 6} fontSize="11" fill={C.ink3}>{axisDay(st[0].day)}</text>
    <text x={plotRight} y={H - 6} fontSize="11" fill={C.ink3} textAnchor="end">{axisDay(st[st.length - 1].day)}</text>
    {on !== null && <CursorLine x={xs[on]} top={top} bottom={bottom} dots={read.map((r) => ({ y: y(r.v), color: r.color }))} />}
  </svg>
    {on !== null && <Tip x={xs[on]} width={W} title={axisDay(st[on].day)} lines={read.map((r) => ({ label: r.name, value: r.v.toFixed(1), color: r.color }))} />}
  </figure>;
}

export const STAGE_FILL: Record<number, string> = { 1: C.ink3, 2: C.navy, 3: C.caution, 4: C.critical, 0: C.lineStrong };
export const STAGE_INK: Record<number, string> = { 1: C.tile, 2: C.tile, 3: C.ink, 4: C.tile, 0: C.ink };
export function StageStrip({ weeks }: { weeks: { week: string; stage_number: number }[] }) {
  if (!weeks.length) return <p className={styles.unavailable}>Stage history needs about nine months of weekly closes.</p>;
  const counts = [1, 2, 3, 4].map((n) => weeks.filter((w) => w.stage_number === n).length);
  return <div>
    <div className={styles.strip} role="img" aria-label={`Weinstein stage over ${weeks.length} weeks: ${counts.map((c, i) => `${c} in stage ${i + 1}`).join(", ")}; latest stage ${weeks[weeks.length - 1].stage_number}.`}>
      {weeks.map((w, i) => <span key={w.week} title={`Week to ${w.week}: stage ${w.stage_number}`} style={{ background: STAGE_FILL[w.stage_number] ?? STAGE_FILL[0] }}>
        {(i === 0 || weeks[i - 1].stage_number !== w.stage_number) && w.stage_number > 0 ? <b aria-hidden="true" style={{ color: STAGE_INK[w.stage_number] }}>{w.stage_number}</b> : null}
      </span>)}
    </div>
    <div className={styles.stripAxis} aria-hidden="true"><span>{axisDay(weeks[0].week)}</span><span>{axisDay(weeks[weeks.length - 1].week)}</span></div>
    <div className={styles.legend}>
      <span><i style={{ background: STAGE_FILL[1] }} />1 basing</span><span><i style={{ background: STAGE_FILL[2] }} />2 advancing</span>
      <span><i style={{ background: STAGE_FILL[3] }} />3 topping</span><span><i style={{ background: STAGE_FILL[4] }} />4 declining</span>
    </div>
  </div>;
}

export function VcpDepths({ contractions }: { contractions: { high_day: string; depth_pct: number }[] }) {
  const [box, width] = useWidth(300);
  const rows = contractions.filter((c) => finite(c.depth_pct));
  if (!rows.length) return null;
  const W = width, H = 92, bottom = 70, max = Math.max(...rows.map((c) => c.depth_pct), 1);
  const bw = Math.min(56, (W - 10) / rows.length - 10);
  return <figure ref={box} style={{ margin: 0, minWidth: 0 }}><svg viewBox={`0 0 ${W} ${H}`} className={styles.chart} role="img"
    aria-label={`Pullback depths, oldest first: ${rows.map((c) => `${c.depth_pct.toFixed(1)}%`).join(", ")}.`}>
    {rows.map((c, i) => {
      const h = Math.max(2, (c.depth_pct / max) * 54);
      return <g key={c.high_day}>
        <rect x={i * (bw + 10)} y={bottom - h} width={bw} height={h} rx="3" fill={C.navy3} />
        <text x={i * (bw + 10)} y={bottom - h - 4} fontSize="11" fill={C.ink}>{c.depth_pct.toFixed(1)}%</text>
        <text x={i * (bw + 10)} y={H - 6} fontSize="11" fill={C.ink3}>{axisDay(c.high_day).replace(/ \d{4}$/, "")}</text>
      </g>;
    })}
  </svg></figure>;
}

export function Sparkline({ points }: { points: { close: number }[] }) {
  const money = useMoney(true);
  const pts = points.filter((p) => finite(p.close));
  if (pts.length < 2) return null;
  const W = 220, H = 50;
  const [lo, hi] = padded(pts.map((p) => p.close));
  const y = scale(lo, hi, H - 4, 4);
  const x = scale(0, pts.length - 1, 0, W);
  const up = pts[pts.length - 1].close >= pts[0].close;
  return <svg viewBox={`0 0 ${W} ${H}`} className={styles.spark} preserveAspectRatio="none" role="img"
    aria-label={`Three months: ${money(pts[0].close)} to ${money(pts[pts.length - 1].close)} (${up ? "up" : "down"})`}>
    <path d={path(pts.map((p, i) => ({ x: x(i), y: y(p.close) })))} fill="none" stroke={C.navy} strokeWidth="2" vectorEffect="non-scaling-stroke" />
  </svg>;
}
