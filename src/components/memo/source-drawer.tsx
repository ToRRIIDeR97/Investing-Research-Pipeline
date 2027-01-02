"use client";
import { useEffect, useRef } from "react";
import type { MemoEvidence } from "@/lib/research/reporting/research-memo";
import { safeUrl } from "@/lib/research/reporting/presentation.mjs";
import styles from "./memo.module.css";
import { X } from "lucide-react";
import ui from "@/components/research-ui.module.css";

const day = (value: string | null) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

export function SourceDrawer({ ids, active, evidence, onPick, onClose }: {
  ids: string[]; active: string; evidence: Record<string, MemoEvidence>; onPick: (id: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), pressedBackdrop = useRef(false);
  useEffect(() => {
    const el = dialog.current, opener = document.activeElement as HTMLElement | null;
    if (el && !el.open) el.showModal();
    return () => { el?.close(); opener?.focus(); };
  }, []);
  const item = evidence[active];
  const url = item?.url ? safeUrl(item.url) : null;
  return <dialog ref={dialog} className={styles.drawer} aria-labelledby="memo-source-title" onCancel={(e) => { e.preventDefault(); onClose(); }}
    onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }} onClick={(e) => { if (pressedBackdrop.current && e.target === e.currentTarget) onClose(); }}>
    <div className={styles.drawerBody}>
      <div className={styles.drawerHead}>
        <h2 id="memo-source-title">Where this comes from</h2>
        <button type="button" autoFocus className={styles.close} onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </div>
      {item ? <>
        {item.claim && <p className={styles.claim}>{item.claim}</p>}
        {item.quote && <blockquote className={styles.quote}>{item.quote}</blockquote>}
        <dl>
          <dt>Source</dt><dd>{item.title ?? "Untitled source"}</dd>
          {day(item.publishedAt) && <><dt>Published</dt><dd>{day(item.publishedAt)}</dd></>}
          {url && <><dt>Document</dt><dd><a className={ui.textLink} href={url} target="_blank" rel="noreferrer noopener">Open the document</a></dd></>}
        </dl>
      </> : <p className={styles.claim}>This source isn&apos;t in the report&apos;s evidence. The Sources tab lists every source.</p>}
      {ids.length > 1 && <>
        <p className={styles.eyebrow}>Sources for this point ({ids.length})</p>
        <ul className={styles.sourceList}>{ids.map((id, i) => <li key={id}>
          <button aria-current={id === active ? "true" : undefined} onClick={() => onPick(id)}>{i + 1}. {evidence[id]?.title ?? "Source"}</button>
        </li>)}</ul>
      </>}
    </div>
  </dialog>;
}
