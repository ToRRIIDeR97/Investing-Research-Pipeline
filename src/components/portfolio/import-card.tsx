"use client";
import { useState } from "react";
import { Card } from "@/components/ui/primitives";
import { kit } from "@/components/kit/kit";
import { send } from "@/components/markets/use-json";
import ui from "@/components/research-ui.module.css";
import type { ImportPreview } from "@/lib/portfolio/service";
import { plainText } from "./money";
import styles from "./portfolio.module.css";

export function ImportCard({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(confirm: boolean) {
    setBusy(true); setError("");
    try {
      if (confirm) onDone((await send<{ summary: string }>("/api/portfolio/import", "POST", { csv, revision: preview!.revision })).summary);
      else setPreview(await send<ImportPreview>("/api/portfolio/import", "POST", { csv }));
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  }
  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > 300_000) { setError("That file is too large."); return; }
    setCsv(await file.text()); setPreview(null); setError("");
  }
  return <Card title="Import CSV">
    <p className={ui.rowMeta}>Columns symbol, currency and quantity are needed; name, broker, unit_cost, manual_price, priced_on and asset_class are optional. Comma or semicolon. Each row sets that position.</p>
    <div className={styles.field} style={{ marginTop: 12 }}>
      <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={(e) => void pick(e.target.files?.[0])} />
      <textarea aria-label="CSV text" placeholder={"symbol,currency,quantity,unit_cost\nAAPL,USD,10,150"} value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} />
    </div>
    {error && <p className={ui.error} role="alert">{error}</p>}
    {preview && (preview.errors.length ? <ul className={ui.error} role="alert" style={{ display: "block" }}>{preview.errors.slice(0, 10).map((e) => <li key={e}>{e}</li>)}<li>Nothing has been changed.</li></ul>
      : <div className={kit.tableBox} style={{ marginTop: 12 }}><table className={kit.table}>
        <thead><tr><th scope="col">Position</th><th scope="col">What happens</th><th scope="col">Quantity now</th><th scope="col">Quantity after</th><th scope="col">Cost after</th></tr></thead>
        <tbody>{preview.rows.map((r) => <tr key={`${r.symbol}|${r.broker}|${r.currency}`}><th scope="row">{r.symbol} · {r.currency}{r.broker ? ` · ${r.broker}` : ""}</th>
          <td>{r.action === "add" ? "Added" : r.action === "update" ? "Changed" : "Unchanged"}</td><td>{plainText(r.before?.quantity ?? null)}</td><td>{plainText(r.after.quantity)}</td><td>{plainText(r.after.unit_cost)}</td></tr>)}</tbody>
      </table></div>)}
    {preview?.ignored.length ? <p className={kit.note}>Columns not used: {preview.ignored.join(", ")}.</p> : null}
    <div className={styles.actions}>
      {preview && !preview.errors.length
        ? <button type="button" className={ui.primary} disabled={busy} onClick={() => void run(true)}>Apply {preview.rows.length} {preview.rows.length === 1 ? "row" : "rows"}</button>
        : <button type="button" className={ui.primary} disabled={busy || !csv.trim()} onClick={() => void run(false)}>Preview</button>}
      <button type="button" className={ui.secondary} onClick={onCancel}>Cancel</button>
    </div>
  </Card>;
}
