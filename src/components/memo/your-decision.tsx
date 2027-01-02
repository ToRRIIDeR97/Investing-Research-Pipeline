"use client";
import { axisDay } from "@/lib/ui/chart-math";
import { decisionLabel, gapText, sharePrice } from "@/lib/research/reporting/display";
import type { LastDecision } from "@/lib/research/last-decision";
import styles from "./article.module.css";

const SURE: Record<string, string> = { low: "not very sure", medium: "fairly sure", high: "very sure" };

/** What the person decided, when, and what they said would change their mind. */
export function YourDecision({ last, runId }: { last: LastDecision; runId: string }) {
  const { then, now, currency } = last, day = axisDay(last.decided_at.slice(0, 10)), sure = last.conviction ? SURE[last.conviction] : null;
  return <div className={styles.decided}>
    <p className={styles.quiet}>{last.run_id === runId ? "Your decision" : "Your last decision, on another report"}</p>
    <p><b>{decisionLabel(last.status)}</b></p>
    <p className={styles.quiet}>{[day, sure].filter(Boolean).join(", ")}</p>
    {last.note ? <p><span className={styles.quiet}>What would change your mind</span><br />{last.note}</p> : null}
    {then && now && currency ? <p className={styles.quiet}>{then.day === now.day ? `Price ${sharePrice(then.price, currency)}, ${axisDay(then.day)}`
      : <>Price then {sharePrice(then.price, currency)}, now {sharePrice(now.price, currency)} ({gapText(now.price / then.price - 1)})</>}</p> : null}
  </div>;
}
