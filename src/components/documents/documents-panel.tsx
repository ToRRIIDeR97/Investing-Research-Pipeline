"use client";
// "Have the annual report? Add it": read a report, show what was read and the checks, then Accept or Discard.
import { useCallback, useEffect, useRef, useState } from "react";
import { InlineLoading } from "@/components/ui/loading";
import ui from "@/components/research-ui.module.css";
import styles from "./documents.module.css";

type Stored = { id: string; title: string; status: "accepted" | "rejected"; reason: string | null; currency: string | null; period_end: string | null };
type Preview = {
  sha256: string; status: "accepted" | "rejected"; reason: string | null; currency: string | null;
  statements: { annual: { period_end: string; values: Record<string, { value: number; concept: string } | undefined> }[] } | null;
  checks: { period_end: string; checks: { name: string; status: string; detail: string | null }[] }[];
};

const CHECKS: Record<string, string> = { balance: "Balance sheet balances", gross_profit: "Gross profit adds up", subtotals: "Parts fit their totals", positive: "Signs make sense", scale: "Units are consistent" };
const name = (code: string) => { const words = code.replace(/_/g, " ").replace("ppe", "property and equipment").replace("eps", "earnings per share"); return words[0].toUpperCase() + words.slice(1); };
const figure = (code: string, v: number) => code.endsWith("_eps") ? v.toFixed(2) : Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v);

async function reply<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? "That didn’t work. Try again.");
  return body as T;
}

export function DocumentsPanel({ symbol, fromYahoo }: { symbol: string; fromYahoo: boolean }) {
  const url = `/api/fundamentals/${encodeURIComponent(symbol)}/documents`;
  const [stored, setStored] = useState<Stored[]>([]);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const file = useRef<File | null>(null);

  // Without a database there is nothing stored; adding a file then says why it can't be kept.
  const list = useCallback((signal?: AbortSignal) => fetch(url, { signal }).then((r) => reply<{ documents: Stored[] }>(r)).then((b) => setStored(b.documents)).catch(() => undefined), [url]);
  useEffect(() => { const abort = new AbortController(); void list(abort.signal); return () => abort.abort(); }, [list]);

  const send = async (accept?: string) => {
    if (!file.current) return;
    setBusy(true); setError(""); setDone("");
    const form = new FormData();
    form.set("file", file.current);
    if (accept) form.set("accept", accept);
    try {
      const body = await fetch(url, { method: "POST", body: form }).then((r) => reply<Preview>(r));
      if (accept) { setPreview(null); setOpen(false); setDone("Kept. Reload the page to use these figures."); await list(); }
      else setPreview(body);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    setError(""); setDone("");
    try { await fetch(`${url}?id=${id}`, { method: "DELETE" }).then(reply); setDone("Removed."); await list(); } catch (e) { setError((e as Error).message); }
  };
  const close = () => { setOpen(false); setPreview(null); setError(""); file.current = null; };

  if (!fromYahoo && !stored.length) return null;
  const periods = preview?.statements?.annual.slice(0, 2) ?? [];
  const codes = [...new Set(periods.flatMap((p) => Object.keys(p.values)))];

  return <div className={styles.panel}>
    {stored.length ? <ul className={styles.stored} aria-label="Reports you added">{stored.map((d) => <li key={d.id}>
      <span><b>{d.title}</b> {d.status === "accepted" ? `· year to ${d.period_end}, ${d.currency}` : `· not used: ${d.reason}`}</span>
      <button type="button" className={ui.secondary} onClick={() => remove(d.id)} aria-label={`Remove ${d.title}`}>Remove</button>
    </li>)}</ul> : null}
    {fromYahoo && !open ? <button type="button" className={styles.link} onClick={() => setOpen(true)}>Have the annual report? Add it</button> : null}
    {open ? <div className={styles.box}>
      <label className={styles.pick}><span>Annual report as PDF, or its XBRL file (up to 40 MB)</span>
        <input type="file" accept=".pdf,.xbrl,.xml,.html,.zip" disabled={busy} onChange={(e) => { file.current = e.target.files?.[0] ?? null; setPreview(null); void send(); }} /></label>
      {busy ? <InlineLoading label="Reading the report. A long PDF takes a minute or two." lines={3} /> : null}
      {preview && !busy ? <>
        {preview.status === "rejected" ? <p role="alert" className={styles.error}>{preview.reason}</p> : <>
          <p>Compare a few of these with the report. Nothing is used until you accept.</p>
          <div className={styles.table} role="region" aria-label="Figures read" tabIndex={0}><table>
            <thead><tr><th scope="col">Line ({preview.currency})</th>{periods.map((p) => <th key={p.period_end} scope="col">{p.period_end}</th>)}</tr></thead>
            <tbody>{codes.map((code) => <tr key={code}><th scope="row">{name(code)}</th>
              {periods.map((p) => <td key={p.period_end} title={p.values[code]?.concept}>{p.values[code] ? figure(code, p.values[code]!.value) : "–"}</td>)}</tr>)}</tbody>
          </table></div>
        </>}
        <ul className={styles.checks}>{preview.checks.slice(0, 2).map((p) => <li key={p.period_end}><b>{p.period_end}</b>{" "}
          {p.checks.filter((c) => c.status !== "not_applicable").map((c) => `${CHECKS[c.name] ?? c.name}: ${c.status === "pass" ? "yes" : `no (${c.detail})`}`).join(". ") || "No check could be run."}</li>)}</ul>
      </> : null}
      <div className={styles.actions}>
        {preview?.status === "accepted" && !busy ? <button type="button" className={ui.primary} onClick={() => send(preview.sha256)}>Accept</button> : null}
        <button type="button" className={ui.secondary} onClick={close} disabled={busy}>Discard</button>
      </div>
    </div> : null}
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    <p role="status" className={styles.done}>{done}</p>
  </div>;
}
