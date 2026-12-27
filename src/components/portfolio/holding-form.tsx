"use client";
import { useState } from "react";
import { Card } from "@/components/ui/primitives";
import { send } from "@/components/markets/use-json";
import ui from "@/components/research-ui.module.css";
import { ASSET_CLASSES, type Holding } from "@/lib/portfolio/types";
import styles from "./portfolio.module.css";

const EMPTY = { symbol: "", name: "", broker: "", currency: "USD", asset_class: "Equity", quantity: "", unit_cost: "", manual_price: "", priced_on: "" };

export function HoldingForm({ holding, onDone, onCancel }: { holding: Holding | null; onDone: (message: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(() => holding ? Object.fromEntries(Object.keys(EMPTY).map((k) => [k, holding[k as keyof typeof EMPTY] ?? ""])) as typeof EMPTY : EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = (key: keyof typeof EMPTY, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label className={styles.field}>{label}<input value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} {...props} /></label>;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const reply = await send<{ summary: string }>(holding ? `/api/portfolio/holdings/${holding.id}` : "/api/portfolio/holdings", holding ? "PUT" : "POST", v);
      onDone(reply.summary);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return <Card title={holding ? `Edit ${holding.symbol}` : "Add a holding"}>
    <form onSubmit={save}>
      <div className={styles.form}>
        {field("symbol", "Symbol, as Yahoo writes it", { required: true, maxLength: 30, placeholder: "AAPL, 7203.T" })}
        {field("name", "Name (optional)", { maxLength: 120 })}
        {field("broker", "Broker (optional)", { maxLength: 80 })}
        {field("currency", "Currency", { required: true, maxLength: 3, placeholder: "USD" })}
        <label className={styles.field}>Kind<select value={v.asset_class} onChange={(e) => setV({ ...v, asset_class: e.target.value })}>{ASSET_CLASSES.map((c) => <option key={c}>{c}</option>)}</select></label>
        {field("quantity", holding ? "Quantity" : "Quantity bought", { required: true, inputMode: "decimal" })}
        {field("unit_cost", holding ? "Average cost a unit" : "Price paid a unit", { inputMode: "decimal", placeholder: "Leave empty if unknown" })}
        {field("manual_price", "Your own price (optional)", { inputMode: "decimal" })}
        {field("priced_on", "Date of your price", { type: "date" })}
      </div>
      {!holding && <p className={ui.rowMeta} style={{ marginTop: 10 }}>Adding a symbol you already hold at this broker and currency buys more of it, at a new average cost.</p>}
      {error && <p className={ui.error} role="alert">{error}</p>}
      <div className={styles.actions}><button type="submit" className={ui.primary} disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" className={ui.secondary} onClick={onCancel}>Cancel</button></div>
    </form>
  </Card>;
}
