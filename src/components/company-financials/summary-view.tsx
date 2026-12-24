"use client";
import { formatValue } from "@/lib/financials/format";
import type { FinancialsEngine } from "@/lib/financials/metrics";
import { keyFigures, summaryAnswers } from "@/lib/financials/view";
import { Trend } from "./charts";
import styles from "./financials.module.css";

export function SummaryView({ engine, onOpen }: { engine: FinancialsEngine; onOpen: (id: string) => void }) {
  const { data } = engine, answers = summaryAnswers(engine);
  const history = (id: string) => { const yearly = engine.series("a", id)?.values ?? []; return yearly.filter((v) => v !== null).length > 2 || !engine.hasQuarters ? yearly : engine.series("l", id)?.values ?? []; };
  const until = engine.hasQuarters ? `the last 12 months to ${engine.label("q", data.quarters.at(-1)!)}` : `the year ${data.annual.at(-1)}`;
  return <div className={styles.stack}>
    <section className={styles.keys} aria-label="Key figures">{keyFigures(engine).map((k) => <button type="button" key={k.id} onClick={() => onOpen(k.id)}><span>{k.name}</span><strong>{k.value}</strong></button>)}</section>
    <section className={`${styles.card} ${styles.answers}`}>{answers.map((a) => <button type="button" key={a.question} onClick={() => onOpen(a.id)}>
      <span className={styles.answer}><span>{a.question}</span><b>{a.answer}</b></span><Trend values={history(a.id).slice(-20)} width={110} height={34} /><strong>{a.value}</strong><i aria-hidden="true" />
    </button>)}</section>
    <p className={styles.muted}>Figures cover {until}{data.price ? ` and the ${formatValue("perShare", data.price.value, data.currency)} share price on ${new Date(`${data.price.day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : ""}. The sentences follow fixed rules, so they always match the numbers. {data.priceNote} {data.notes.join(" ")}</p>
  </div>;
}
