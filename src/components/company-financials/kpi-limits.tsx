import styles from "./financials.module.css";

/** What the KPIs tab can't show, and what to do about it. */
export function KpiLimits({ limits, empty }: { limits?: string[]; empty?: boolean }) {
  if (!limits?.length) return null;
  return <section className={styles.limits}><h3>{empty ? "Why, and what to do" : "Limits of these figures"}</h3><ul>{limits.map((text) => <li key={text}>{text}</li>)}</ul></section>;
}
