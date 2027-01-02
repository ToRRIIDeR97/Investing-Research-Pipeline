"use client";
import { useEffect, useRef } from "react";
import { kit } from "@/components/kit/kit";
import ui from "@/components/research-ui.module.css";
import memo from "@/components/memo/article.module.css";
import { describe } from "@/lib/alerts/rules";
import { AlertForm } from "./alerts-card";
import { useAlerts } from "./alerts-state";
import styles from "./alerts.module.css";

/** Sets an alert for one stock where its price is being read. Home still lists and switches them all. */
export function AlertDialog({ symbol, name, onClose }: { symbol: string; name: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), pressedBackdrop = useRef(false), { alerts } = useAlerts();
  useEffect(() => { const el = dialog.current; if (el && !el.open) el.showModal(); }, []);
  const mine = alerts?.filter((a) => a.symbol === symbol && a.is_active && !a.triggered_at) ?? [];
  return <dialog ref={dialog} className={memo.dialog} aria-labelledby="alert-title" onClose={onClose}
    onPointerDown={(e) => { pressedBackdrop.current = e.target === dialog.current; }} onClick={(e) => { if (pressedBackdrop.current && e.target === dialog.current) dialog.current?.close(); }}>
    <div className={styles.sheet}>
      <h2 id="alert-title">Alert for {name}</h2>
      {mine.length ? <ul className={styles.list} aria-label="Alerts already set">{mine.map((a) => <li key={a.id}><span>{describe(a)}</span></li>)}</ul> : null}
      <AlertForm symbol={symbol} cancel={<button type="button" className={ui.secondary} onClick={() => dialog.current?.close()}>Close</button>} />
      <p className={kit.note}>Checked when you open Home or Quant, not live.</p>
    </div>
  </dialog>;
}
