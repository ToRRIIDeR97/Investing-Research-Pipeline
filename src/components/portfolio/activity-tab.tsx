"use client";
import { useState } from "react";
import { Card } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { kit } from "@/components/kit/kit";
import { dayText } from "@/components/markets/format";
import { send, useJson } from "@/components/markets/use-json";
import ui from "@/components/research-ui.module.css";
import type { ActivityItem } from "@/lib/portfolio/store";
import { HIDDEN } from "./money";
import styles from "./portfolio.module.css";

export function ActivityTab({ hidden }: { hidden: boolean }) {
  const { data, error, reload } = useJson<ActivityItem[]>("/api/portfolio/activity");
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  async function undo(id: string) {
    setProblem(""); setMessage("");
    try { setMessage((await send<{ summary: string }>("/api/portfolio/undo", "POST", { event_id: id })).summary); reload(); }
    catch (err) { setProblem((err as Error).message); }
  }
  async function restore(file: File | undefined) {
    if (!file) return;
    setProblem(""); setMessage("");
    if (file.size > 1_000_000) { setProblem("That file is too large."); return; }
    if (!window.confirm("Replace every holding with the ones in this backup? You can undo this.")) return;
    try {
      let body: unknown;
      try { body = JSON.parse(await file.text()); } catch { throw new Error("That file isn’t a portfolio backup."); }
      setMessage((await send<{ summary: string }>("/api/portfolio/restore", "POST", body)).summary); reload();
    } catch (err) { setProblem((err as Error).message); }
  }
  return <div className={kit.stack}>
    {problem && <p className={ui.error} role="alert">{problem}</p>}
    {message && <p className={kit.note} role="status">{message}</p>}
    <Card title="Backup">
      <p className={ui.rowMeta}>A backup holds your holdings and daily values. Restoring replaces the holdings and adds any missing days.</p>
      <div className={styles.actions}>
        <a className={ui.secondary} href="/api/portfolio/export?format=json">Download backup</a>
        <a className={ui.textLink} href="/api/portfolio/export?format=csv">Download CSV</a>
        <label className={ui.textLink}>Restore a backup<input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { void restore(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </div>
    </Card>
    <Card title="Changes" flush>
      {error ? <p className={ui.error} role="alert">{error}<button onClick={reload}>Try again</button></p>
        : !data ? <div className={styles.pad}><InlineLoading label="Loading changes" /></div>
        : !data.length ? <p className={`${ui.empty} ${styles.pad}`}>No changes yet.</p>
        : <ul className={kit.checks}>{data.map((e) => <li key={e.id}>
          <span className={kit.checkName}>{hidden ? e.summary.replace(/\d[\d.]*(?= )/g, HIDDEN) : e.summary}</span>
          <span className={kit.checkValue}>{e.can_undo ? <button type="button" className={ui.textLink} onClick={() => void undo(e.id)}>Undo</button> : null}</span>
          <span className={kit.checkVerdict}>{e.undone_at ? "Undone" : ""}</span>
          <span className={kit.checkWhy}>{dayText(e.created_at)}</span>
        </li>)}</ul>}
    </Card>
  </div>;
}
