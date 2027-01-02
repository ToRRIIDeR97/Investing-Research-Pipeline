"use client";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { cursorStep } from "@/lib/ui/chart-math";
import { C } from "./palette";
import styles from "./chart-cursor.module.css";

export type TipLine = { label?: string; value: string; color?: string };

export function Tip({ x, width, title, lines }: { x: number; width: number; title: string; lines: TipLine[] }) {
  return <div className={styles.tip} role="status" style={x > width / 2 ? { right: width - x + 12 } : { left: x + 12 }}>
    <span>{title}</span>
    {lines.map((l) => <b key={l.label ?? l.value}>{l.color ? <i style={{ background: l.color }} /> : null}{l.label ? <span>{l.label}</span> : null}<em>{l.value}</em></b>)}
  </div>;
}

export const CURSOR_HINT = "Use the left and right arrow keys to read each point.";
const KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

/** A readout for line charts: point, touch or use the arrow keys. `xs` are the points' positions in an svg `width` wide, left to right. */
export function useChartCursor() {
  const [index, setIndex] = useState<number | null>(null);
  return {
    at: (count: number) => (index !== null && index < count ? index : null),
    bind: (xs: readonly number[], width: number) => {
      const move = (e: PointerEvent<SVGSVGElement>) => {
        const box = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - box.left) / (box.width || 1)) * width;
        let best = 0;
        for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - px) < Math.abs(xs[best] - px)) best = i;
        setIndex(xs.length ? best : null);
      };
      return {
        tabIndex: 0, className: styles.plot,
        onPointerMove: move, onPointerDown: move, onPointerLeave: () => setIndex(null), onBlur: () => setIndex(null),
        onKeyDown: (e: KeyboardEvent<SVGSVGElement>) => {
          if (e.key === "Escape") { setIndex(null); return; }
          if (!KEYS.has(e.key) || !xs.length) return;
          e.preventDefault();
          setIndex(cursorStep(index ?? (e.key === "ArrowLeft" ? xs.length : xs.length - 1), e.key, xs.length));
        },
      };
    },
  };
}

export function CursorLine({ x, top, bottom, dots }: { x: number; top: number; bottom: number; dots: { y: number; color: string }[] }) {
  return <g pointerEvents="none">
    <line x1={x} x2={x} y1={top} y2={bottom} stroke={C.ink4} strokeDasharray="3 3" />
    {dots.map((d, i) => <circle key={i} cx={x} cy={d.y} r="4" fill={d.color} stroke={C.tile} strokeWidth="2" />)}
  </g>;
}
