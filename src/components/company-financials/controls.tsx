"use client";
import { Search } from "lucide-react";
import { SlideLayers, useSlidingIndicator } from "@/components/ui/sliding";
import primitives from "@/components/ui/primitives.module.css";
import styles from "./financials.module.css";

export function Switch<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void }) {
  const bar = useSlidingIndicator<HTMLDivElement>({ dragTouch: false });
  return <div ref={bar} role="group" aria-label={label} className={`${primitives.segmented} ${styles.switch}`}>
    <SlideLayers />
    {options.map(([key, text]) => <button type="button" key={key} aria-pressed={key === value} onClick={() => onChange(key)}>{text}</button>)}
  </div>;
}

export function Pick({ label, options, value, onChange }: { label: string; options: readonly string[]; value: string; onChange: (value: string) => void }) {
  return <label className={styles.pick}>{label} <select value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o}>{o}</option>)}</select></label>;
}

export function Find({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (value: string) => void }) {
  return <span className={styles.find}><Search size={16} aria-hidden="true" /><input type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></span>;
}

export async function copyTable(table: HTMLTableElement | null): Promise<string> {
  if (!table) return "There’s no table to copy.";
  const rows = [...table.rows].map((row) => [...row.cells].filter((cell) => !cell.hasAttribute("data-trend")).map((cell) => cell.innerText.replace(/\s+/g, " ").trim()).join("\t"));
  try { await navigator.clipboard.writeText(rows.join("\n")); return "Table copied. Paste it into a spreadsheet."; }
  catch { return "Your browser blocked the copy."; }
}

export function showNewest(scroller: HTMLElement | null) {
  const now = scroller?.querySelector<HTMLElement>("tbody [data-now]");
  if (!scroller || !now) return;
  const overflow = scroller.scrollWidth - scroller.clientWidth;
  scroller.scrollLeft = overflow < 40 ? 0 : Math.max(0, Math.min(overflow, now.offsetLeft + now.offsetWidth - scroller.clientWidth));
}
