"use client";

import { C } from "@/components/ui/palette";
import { formatGap, gapPct, type CaseValues } from "@/lib/ui/chart-math";
import { money } from "./format";
import styles from "./interactive.module.css";

export type CaseKey = keyof CaseValues;
export const CASE_LABELS: Record<CaseKey, string> = { bear: "Bear", base: "Base", bull: "Bull" };

const R = 126, CX = 150, CY = 158;
const point = (f: number) => { const a = Math.PI * (1 - f); return { x: CX + R * Math.cos(a), y: CY - R * Math.sin(a) }; };
const TRACK = `M${CX - R} ${CY} A${R} ${R} 0 0 1 ${CX + R} ${CY}`;

export function ValueMeter({ price, values, selected, currency = "USD" }: { price: number | null | undefined; values: CaseValues; selected: CaseKey; currency?: string }) {
  const value = values[selected];
  const gap = gapPct(value, price);
  if (gap === null || value === null || price === null || price === undefined) {
    return <div className={styles.block}><p className={styles.empty}>No price to compare</p></div>;
  }
  const f = Math.min(1, Math.max(0, value / price / 2));
  const end = point(f);
  const arc = f > 0 ? `M${CX - R} ${CY} A${R} ${R} 0 0 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}` : null;
  const tickIn = point(0.5), words = gap < 0 ? "below" : "above", size = formatGap(gap).replace(/^[+−-]/, ""), even = /^0(\.0+)?%$/.test(size);
  const label = even ? `${CASE_LABELS[selected]} case ${money(value, currency)}, at the ${money(price, currency)} price` : `${CASE_LABELS[selected]} case ${money(value, currency)}, ${size} ${words} the ${money(price, currency)} price`;

  return <div className={styles.meter} role="img" aria-label={label}>
    <svg viewBox="0 0 300 170" aria-hidden="true" focusable="false">
      <path d={TRACK} stroke={C.lineSoft} strokeWidth="22" fill="none" strokeLinecap="round" />
      {arc ? <path d={arc} stroke={C.navy} strokeWidth="22" fill="none" strokeLinecap="round" className={styles.arc} /> : null}
      <line x1={tickIn.x} x2={tickIn.x} y1={tickIn.y - 18} y2={tickIn.y + 18} stroke={C.ink} strokeWidth="3" strokeLinecap="round" />
      <text x={tickIn.x} y={tickIn.y - 22} textAnchor="middle" fontSize="11" fill={C.ink2}>Price</text>
    </svg>
    <div className={styles.meterText}>
      <strong data-big="">{size}</strong>
      <span>{even ? "at the price" : `${words} the price`}</span>
    </div>
  </div>;
}
