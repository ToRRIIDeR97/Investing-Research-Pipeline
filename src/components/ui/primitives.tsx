"use client";

import type { ReactNode } from "react";
import { SlideLayers, useSlidingIndicator } from "./sliding";
import styles from "./primitives.module.css";

export function Card({ title, action, children, className, flush, titleId, ...rest }: {
  title?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string; flush?: boolean; titleId?: string;
  "aria-label"?: string; "aria-labelledby"?: string;
}) {
  return <section className={className ? `${styles.card} ${className}` : styles.card} data-card="" data-flush={flush ? "" : undefined} {...rest}>
    {title || action ? <div className={styles.head}>{title ? <h2 id={titleId}>{title}</h2> : <span />}{action ? <div className={styles.action}>{action}</div> : null}</div> : null}
    {children}
  </section>;
}

export type TagTone = "neutral" | "waiting" | "good" | "bad";

export function Tag({ tone = "neutral", children }: { tone?: TagTone; children: ReactNode }) {
  return <span className={styles.tag} data-tone={tone}><i className={styles.dot} aria-hidden="true" />{children}</span>;
}

export function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: readonly T[]; value: T; onChange: (value: T) => void }) {
  const bar = useSlidingIndicator<HTMLDivElement>({ dragTouch: options.length < 4 });
  return <div ref={bar} role="group" aria-label={label} className={styles.segmented}>
    <SlideLayers />
    {options.map((option) => <button type="button" key={option} aria-pressed={option === value ? "true" : "false"} onClick={() => onChange(option)}>{option}</button>)}
  </div>;
}

export function BigNumber({ value, label }: { value: ReactNode; label?: ReactNode }) {
  return <div className={styles.big}>
    {label ? <span className={styles.bigLabel}>{label}</span> : null}
    <strong data-big="" className={styles.bigValue}>{value}</strong>
  </div>;
}
