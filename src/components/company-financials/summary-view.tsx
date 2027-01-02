"use client";
import type { FinancialsEngine } from "@/lib/financials/metrics";
import { keyFigures, summaryAnswers } from "@/lib/financials/view";
import { Trend } from "./charts";
import styles from "./financials.module.css";

export function SummaryView({ engine, onOpen }: { engine: FinancialsEngine; onOpen: (id: string) => void }) {
  const answers = summaryAnswers(engine);
  const history = (id: string) => { const yearly = engine.series("a", id)?.values ?? []; return yearly.filter((v) => v !== null).length > 2 || !engine.hasQuarters ? yearly : engine.series("l", id)?.values ?? []; };
  return <div className={styles.stack}>
    <section className={styles.keys} aria-label="Key figures">{keyFigures(engine).map((k) => <button type="button" key={k.id} onClick={() => onOpen(k.id)}><span>{k.name}</span><strong>{k.value}</strong></button>)}</section>
    <section className={`${styles.card} ${styles.answers}`}>{answers.map((a) => <button type="button" key={a.question} onClick={() => onOpen(a.id)}>
      <span className={styles.answer}><span>{a.question}</span><b>{a.answer}</b></span><Trend values={history(a.id).slice(-20)} width={110} height={34} /><strong>{a.value}</strong><i aria-hidden="true" />
    </button>)}</section>
  </div>;
}
