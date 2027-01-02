"use client";
import { axisDay, niceTicks } from "@/lib/ui/chart-math";
import { useEffect, useRef, useState } from "react";
import type { AssetSnapshot } from "@/lib/research/asset-snapshot";
import { C } from "@/components/ui/palette";
import styles from "./visuals.module.css";

export function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => { const w = Math.round(node.getBoundingClientRect().width); if (w > 0) setWidth(w); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function money(value: number | null | undefined, currency = "USD", digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const text = new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.abs(value));
  return value < 0 ? `−${text}` : text;
}
export function signedPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const pct = Math.round(value * 100);
  return `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}%`;
}

export function MiniRuler({ snapshot, price = snapshot.price }: { snapshot: AssetSnapshot; price?: number | null }) {
  const { bear, base, bull } = snapshot.values;
  const points = [bear, base, bull, price].filter((v): v is number => v != null && Number.isFinite(v));
  if (points.length < 2 || base == null) return null;
  const lo = Math.min(...points), hi = Math.max(...points), span = hi - lo || 1;
  const pct = (v: number) => 3 + ((v - lo) / span) * 94;
  const c = snapshot.currency;
  const cheap = price != null && base >= price;
  const gapFrom = price != null ? Math.min(pct(price), pct(base)) : null;
  const gapTo = price != null ? Math.max(pct(price), pct(base)) : null;
  const label = price == null ? `Base value ${money(base, c)}`
    : `Price ${money(price, c)} against base value ${money(base, c)}: ${cheap ? "below value (cheap)" : "above value (expensive)"}`;
  return <div className={styles.ruler} role="img" aria-label={label}>
    <div className={styles.rulerTrack}>
      {gapFrom != null && gapTo != null && <span className={styles.rulerGap} data-tone={cheap ? "good" : "bad"} style={{ left: `${gapFrom}%`, width: `${gapTo - gapFrom}%` }} />}
      {price != null && <span className={styles.rulerPrice} style={{ left: `${pct(price)}%` }} />}
      <span className={styles.rulerBase} style={{ left: `${pct(base)}%` }} />
    </div>
    <div className={styles.rulerScale} aria-hidden="true">
      <span>{bear != null ? `Worst ${money(bear, c)}` : ""}</span>
      <span className={styles.rulerKey}><i data-k="price" />Price<i data-k="base" />Worth</span>
      <span>{bull != null ? `Best ${money(bull, c)}` : ""}</span>
    </div>
  </div>;
}

export function PriceFan({ snapshot }: { snapshot: AssetSnapshot }) {
  const [box, boxWidth] = useWidth<HTMLDivElement>(640);
  const rows = snapshot.targets.filter((t) => t.base != null || t.bear != null || t.bull != null);
  if (rows.length < 2) return null;
  const price = snapshot.price;
  const values = rows.flatMap((t) => [t.bear, t.base, t.bull]).concat(price ?? []).filter((v): v is number => v != null);
  const lo = Math.min(0, ...values), hi = Math.max(...values);
  const W = Math.max(300, boxWidth - 36), H = 230, L = 56, R = 16, T = 16, B = 30;
  const x = (i: number) => L + (i / (rows.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const path = (key: "bear" | "base" | "bull") => rows.map((t, i) => t[key] == null ? null : `${x(i)},${y(t[key]!)}`).filter(Boolean).join(" L");
  const band = rows.every((t) => t.bear != null && t.bull != null)
    ? `M${rows.map((t, i) => `${x(i)},${y(t.bull!)}`).join(" L")} L${[...rows].reverse().map((t, i) => `${x(rows.length - 1 - i)},${y(t.bear!)}`).join(" L")} Z` : null;
  const ticks = niceTicks(lo, hi, 3).filter((t) => t >= lo && t <= hi);
  const c = snapshot.currency;
  return <div className={styles.fan} ref={box}>
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Yearly targets from ${rows[0].year} to ${rows[rows.length - 1].year}: base ${money(rows[rows.length - 1].base, c)} by ${rows[rows.length - 1].year}`}>
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={C.lineSoft} /><text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill={C.ink3}>{money(v, c, 0)}</text></g>)}
      {lo < 0 && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke={C.ink4} strokeDasharray="3 3" />}
      {band && <path d={band} fill={C.navy2} opacity={0.55} />}
      {path("bull") && <path d={`M${path("bull")}`} fill="none" stroke={C.bull} strokeWidth={1.5} />}
      {path("bear") && <path d={`M${path("bear")}`} fill="none" stroke={C.bear} strokeWidth={1.5} />}
      {path("base") && <path d={`M${path("base")}`} fill="none" stroke={C.base} strokeWidth={3} />}
      {rows.map((t, i) => t.base == null ? null : <circle key={t.year} cx={x(i)} cy={y(t.base)} r={4} fill={C.base} stroke={C.tile} strokeWidth={1.5} />)}
      {price != null && <g><line x1={L} x2={W - R} y1={y(price)} y2={y(price)} stroke={C.ink} strokeDasharray="6 4" strokeWidth={1.5} /><text x={W - R} y={y(price) - 6} textAnchor="end" fontSize={11} fontWeight={700} fill={C.ink}>Price {money(price, c)}</text></g>}
      {rows.map((t, i) => <text key={t.year} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill={C.ink3}>{t.year}</text>)}
    </svg>
    <div className={styles.legend} style={{ padding: "4px 0 10px" }}>
      <span><i className={styles.swatch} style={{ background: C.base }} />Base case</span>
      {path("bull") && <span><i className={styles.swatch} style={{ background: C.bull }} />Best case</span>}
      {path("bear") && <span><i className={styles.swatch} style={{ background: C.bear }} />Worst case</span>}
      <span><i className={styles.swatch} style={{ background: C.navy2 }} />Worst to best range</span>
      <span><i className={styles.swatch} style={{ background: C.ink, height: 2 }} />{snapshot.price_date ? `Price on ${axisDay(snapshot.price_date)}` : "Price in the report"}</span>
    </div>
  </div>;
}

