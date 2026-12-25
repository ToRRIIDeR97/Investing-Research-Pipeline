"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import ui from "@/components/research-ui.module.css";
import styles from "./article.module.css";

type Choice = "reject" | "watchlist" | "needs_more_work" | "approve";
const CHOICES: [Choice, string, string][] = [
  ["watchlist", "Keep on the watchlist", "Interesting, but not now"],
  ["reject", "Reject", "It doesn’t meet the bar"],
  ["needs_more_work", "Needs more work", "Send it back with a reason"],
  ["approve", "Approve for tracking", "Opens the review form, where you read and accept the open findings"],
];

export function DecideDialog({ open, onClose, name, runId, assetId, reportHash, onDecided }: {
  open: boolean; onClose: () => void; name: string; runId: string; assetId: string; reportHash: string | null; onDecided: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), pressedBackdrop = useRef(false);
  const [choice, setChoice] = useState<Choice>("watchlist"), [conviction, setConviction] = useState(""), [note, setNote] = useState(""), [saving, setSaving] = useState(false), [error, setError] = useState("");
  useEffect(() => { const el = dialog.current; if (!el) return; if (open && !el.open) el.showModal(); else if (!open && el.open) el.close(); }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || choice === "approve") return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/research-runs/${runId}/review`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: choice, assetId, reviewedBy: "user", reportHash: reportHash ?? undefined, conviction: conviction || undefined, whatWouldChangeMind: note.trim() || undefined }) });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body.error === "string" ? body.error : typeof body.error?.message === "string" ? body.error.message : "The decision couldn’t be saved.");
      }
      onClose(); onDecided();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The decision couldn’t be saved."); }
    finally { setSaving(false); }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="decide-title" onClose={onClose}
    onPointerDown={(e) => { pressedBackdrop.current = e.target === dialog.current; }} onClick={(e) => { if (pressedBackdrop.current && e.target === dialog.current) onClose(); }}>
    <form onSubmit={submit}>
      <h2 id="decide-title">What do you want to do with {name}?</h2>
      <p>The research doesn’t decide. You do.</p>
      <div className={styles.choices} role="radiogroup" aria-label="Decision">
        {CHOICES.map(([key, label, hint]) => <label key={key}><input type="radio" name="decision" value={key} checked={choice === key} onChange={() => setChoice(key)} /><span><b>{label}</b><small>{hint}</small></span></label>)}
      </div>
      {choice === "approve" ? null : <>
        <label className={styles.field}>How sure are you? <select value={conviction} onChange={(e) => setConviction(e.target.value)}><option value="">Not set</option><option value="low">Not very</option><option value="medium">Fairly</option><option value="high">Very</option></select></label>
        <label className={styles.field}>What would change your mind? <textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </>}
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <div className={styles.dialogActions}>
        <button type="button" className={ui.secondary} onClick={onClose}>Cancel</button>
        {choice === "approve" ? <Link className={ui.primary} href={`/review?run=${encodeURIComponent(runId)}`}>Open the review form</Link> : <button type="submit" className={ui.primary} disabled={saving}>{saving ? "Saving…" : "Save decision"}</button>}
      </div>
    </form>
  </dialog>;
}
