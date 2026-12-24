import type { ReactNode } from "react";
import styles from "./fold.module.css";

export function Fold({ title, hint, open, id, children }: { title: ReactNode; hint?: ReactNode; open?: boolean; id?: string; children: ReactNode }) {
  return <details className={styles.fold} open={open || undefined} id={id}>
    <summary><span>{title}{hint ? <small>{hint}</small> : null}</span></summary>
    <div className={styles.body}>{children}</div>
  </details>;
}
