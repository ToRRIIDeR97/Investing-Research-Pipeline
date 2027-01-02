"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Card, Tag } from "@/components/ui/primitives";
import { kit } from "@/components/kit/kit";
import { dayText } from "@/components/markets/format";
import ui from "@/components/research-ui.module.css";
import { quantHref } from "@/components/quant/quant-search";
import { ALERT_METRICS, describe, METRIC_NAMES, type Alert } from "@/lib/alerts/rules";
import { changeAlert, loadAlerts, useAlerts } from "./alerts-state";
import styles from "./alerts.module.css";

const valueText = (a: Alert) => (a.last_value === null ? "" : `now ${Number(a.last_value.toFixed(2)).toLocaleString("en-US")}`);

/** Rules that have fired and haven't been dismissed, for Home. */
export function TriggeredAlerts() {
  const { alerts } = useAlerts();
  const [problem, setProblem] = useState("");
  const fired = alerts?.filter((a) => a.triggered_at && !a.dismissed_at) ?? [];
  if (!fired.length) return null;
  return <Card title={fired.length === 1 ? "An alert went off" : `${fired.length} alerts went off`}>
    {problem && <p className={ui.error} role="alert">{problem}</p>}
    <ul className={styles.list}>{fired.map((a) => <li key={a.id}>
      <span><Link href={quantHref(a.symbol)} className={ui.textLink}>{describe(a)}</Link><small>{[valueText(a), dayText(a.triggered_at!)].filter(Boolean).join(" · ")}</small></span>
      <button type="button" className={ui.textLink} onClick={() => void changeAlert(`/api/alerts/${a.id}`, "PATCH", { dismissed: true }).catch((e: Error) => setProblem(e.message))}>Dismiss<span className="sr-only"> {describe(a)}</span></button>
    </li>)}</ul>
  </Card>;
}

/** Pass `symbol` to set an alert for one stock; otherwise the symbol is asked for, with `symbols` as suggestions. */
export function AlertForm({ symbol, symbols = [], onSaved, cancel }: { symbol?: string; symbols?: string[]; onSaved?: () => void; cancel?: ReactNode }) {
  const [form, setForm] = useState({ symbol: symbol ?? "", metric: "price", direction: "below", threshold: "" });
  const [problem, setProblem] = useState("");
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const threshold = Number(form.threshold);
    if (form.threshold.trim() === "" || !Number.isFinite(threshold)) { setProblem("Give a number."); return; }
    try { await changeAlert("/api/alerts", "POST", { ...form, threshold }); } catch (cause) { setProblem((cause as Error).message); return; }
    setProblem(""); setForm({ ...form, threshold: "" }); onSaved?.();
    void fetch("/api/alerts/check", { method: "POST" }).then(loadAlerts);
  }
  return <>
    {problem && <p className={ui.error} role="alert">{problem}</p>}
    <form onSubmit={add} className={styles.form}>
      {symbol ? null : <><label>Symbol<input value={form.symbol} list="alert-symbols" required maxLength={20} onChange={(e) => setForm({ ...form, symbol: e.target.value.toUpperCase() })} /></label>
      <datalist id="alert-symbols">{symbols.map((s) => <option key={s} value={s} />)}</datalist></>}
      <label>What<select value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value })}>{ALERT_METRICS.map((m) => <option key={m} value={m}>{METRIC_NAMES[m]}</option>)}</select></label>
      <label>When it is<select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })}><option value="above">above</option><option value="below">below</option></select></label>
      <label>Number<input type="number" step="any" required value={form.threshold} onChange={(e) => setForm({ ...form, threshold: e.target.value })} /></label>
      <div className={styles.formActions}>{cancel}<button type="submit" className={ui.primary}>Save alert</button></div>
      <p className={kit.note} style={{ gridColumn: "1 / -1" }}>Checked when you open Home or Quant.</p>
    </form>
  </>;
}

export function AlertsCard({ symbols }: { symbols: string[] }) {
  const { alerts, error } = useAlerts();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const act = (url: string, method: string, body?: unknown) => changeAlert(url, method, body).then(() => setProblem(""), (e: Error) => setProblem(e.message));
  return <Card title="Alerts" action={<button type="button" className={ui.textLink} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close" : "Add alert"}</button>}>
    {(problem || error) && <p className={ui.error} role="alert">{problem || error}</p>}
    {open && <AlertForm symbols={symbols} onSaved={() => setOpen(false)} />}
    {alerts === null ? <p className={ui.empty}>{error ? "Alerts couldn’t be loaded." : "Loading alerts…"}</p>
      : !alerts.length ? <p className={ui.empty}>No alerts yet.</p>
      : <ul className={styles.list}>{alerts.map((a) => <li key={a.id}>
        <span>{describe(a)}<small>{a.note ?? ([valueText(a), a.checked_at ? `checked ${dayText(a.checked_at)}` : "not checked yet"].filter(Boolean).join(" · "))}</small></span>
        <span className={styles.actions}>
          {a.triggered_at ? <Tag tone="waiting">Went off</Tag> : !a.is_active ? <Tag>Off</Tag> : null}
          <button type="button" className={ui.textLink} onClick={() => void act(`/api/alerts/${a.id}`, "PATCH", { active: !a.is_active })}>{a.is_active ? "Switch off" : "Switch on"}<span className="sr-only"> {describe(a)}</span></button>
          <button type="button" className={ui.textLink} onClick={() => void act(`/api/alerts/${a.id}`, "DELETE")}>Remove<span className="sr-only"> {describe(a)}</span></button>
        </span>
      </li>)}</ul>}
  </Card>;
}
