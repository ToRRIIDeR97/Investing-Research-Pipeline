"use client";

import { useEffect, useState } from "react";
import ui from "@/components/research-ui.module.css";
import { businessArchetypes, archetypeOverlays } from "@/lib/research/archetypes/registry";
import { Tag } from "@/components/ui/primitives";

type Row = Record<string, any>;
export interface FramingEdits { framing?: Row; archetypes?: string[]; overlays?: string[] }

const ENGINE_ROLES = ["earner", "burner", "growth_investment", "option", "unclear"];
const LISTS: { key: "engines" | "key_questions" | "named_peers"; label: string; fields: { key: string; label: string; options?: string[] }[]; blank: Row }[] = [
  { key: "engines", label: "Parts of the business", blank: { name: "", role: "unclear", value_treatment: "" },
    fields: [{ key: "name", label: "Part" }, { key: "role", label: "Role", options: ENGINE_ROLES }, { key: "value_treatment", label: "How it is valued" }] },
  { key: "key_questions", label: "Key questions", blank: { id: "", question: "", why_it_decides_value: "", falsifier: "" },
    fields: [{ key: "question", label: "Question" }, { key: "why_it_decides_value", label: "Why it decides value" }, { key: "falsifier", label: "What would prove this wrong" }] },
  { key: "named_peers", label: "Named peers", blank: { name: "", ticker: "", why: "" },
    fields: [{ key: "name", label: "Peer" }, { key: "ticker", label: "Ticker (empty if private)" }, { key: "why", label: "Why" }] },
];
const TEXTS: { key: string; label: string; rows: number }[] = [
  { key: "central_question", label: "Central question", rows: 2 },
  { key: "decisive_insight_hypothesis", label: "Decisive insight to test", rows: 2 },
  { key: "what_investor_owns", label: "What the investor owns", rows: 3 },
];
const STRING_LISTS: { key: "priority_documents" | "management_axes"; label: string }[] = [
  { key: "priority_documents", label: "Priority documents (one per line)" }, { key: "management_axes", label: "Management axes (one per line)" },
];

export function FramingEditor({ plan, disabled, onChange, flat = true }: { plan: Row; disabled: boolean; onChange: (edits: FramingEdits) => void; flat?: boolean }) {
  const original: Row | null = plan.framing ?? null;
  const [framing, setFraming] = useState<Row | null>(original);
  const [archetypes, setArchetypes] = useState<string[]>(plan.composed_archetypes ?? []);
  const [overlays, setOverlays] = useState<string[]>(plan.overlays ?? []);
  useEffect(() => {
    const edits: FramingEdits = {};
    if (framing && JSON.stringify(framing) !== JSON.stringify(original)) edits.framing = framing;
    if (JSON.stringify(archetypes) !== JSON.stringify(plan.composed_archetypes ?? []) || JSON.stringify(overlays) !== JSON.stringify(plan.overlays ?? [])) {
      edits.archetypes = archetypes; edits.overlays = overlays;
    }
    onChange(edits);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [framing, archetypes, overlays]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const set = (key: string, value: unknown) => setFraming({ ...framing, [key]: value });
  const setItem = (list: string, index: number, field: string, value: string) =>
    set(list, (framing?.[list] ?? []).map((item: Row, i: number) => i === index ? { ...item, [field]: value } : item));
  const toggle = (list: string[], update: (next: string[]) => void, key: string) => update(list.includes(key) ? list.filter(k => k !== key) : [...list, key]);
  const feedback: Row[] = Array.isArray(plan.plan_feedback) ? plan.plan_feedback : [];
  return <section className={flat ? `${ui.section} ${ui.flat}` : ui.section} aria-label="Research framing">
    <div className={ui.sectionHead}><h2>Framing</h2><Tag tone="neutral">{original ? (plan.framing_source === "reviewer" ? "Edited by reviewer" : "Draft") : "Not drafted"}</Tag></div>
    {framing ? <div className={`${ui.form} ${ui.tileBody}`}>
      {TEXTS.map(t => <label key={t.key} className={ui.field}>{t.label}<textarea rows={t.rows} value={framing[t.key] ?? ""} disabled={disabled} onChange={e => set(t.key, e.target.value)} /></label>)}
      {LISTS.map(list => <fieldset key={list.key} className={ui.field}><legend>{list.label}</legend>
        {(framing[list.key] ?? []).map((item: Row, i: number) => <div key={i} className={ui.formGrid}>
          {list.fields.map(f => <label key={f.key} className={ui.field}>{f.label}{f.options
            ? <select value={item[f.key] ?? ""} disabled={disabled} onChange={e => setItem(list.key, i, f.key, e.target.value)}>{f.options.map(o => <option key={o} value={o}>{o.replace(/_/g, " ")}</option>)}</select>
            : <input value={item[f.key] ?? ""} disabled={disabled} onChange={e => setItem(list.key, i, f.key, e.target.value)} />}</label>)}
          <button type="button" className={ui.textLink} disabled={disabled} onClick={() => set(list.key, (framing[list.key] ?? []).filter((_: Row, j: number) => j !== i))}>Remove</button>
        </div>)}
        <button type="button" className={ui.textLink} disabled={disabled} onClick={() => set(list.key, [...(framing[list.key] ?? []), { ...list.blank, ...("id" in list.blank ? { id: `q-${Date.now().toString(36)}` } : {}) }])}>Add</button>
      </fieldset>)}
      <div className={ui.formGrid}>{STRING_LISTS.map(l => <label key={l.key} className={ui.field}>{l.label}<textarea rows={3} disabled={disabled}
        value={typed[l.key] ?? (framing[l.key] ?? []).join("\n")} onChange={e => { setTyped({ ...typed, [l.key]: e.target.value }); set(l.key, e.target.value.split("\n").map(s => s.trim()).filter(Boolean)); }} /></label>)}</div>
    </div> : <p className={`${ui.notice} ${ui.tileBody}`}>This plan has no framing. Request changes to draft one.</p>}
    <details data-chevron className={`${ui.tileBody} mt-6`}><summary>Kind of business ({[...businessArchetypes.filter(a => archetypes.includes(a.key)), ...archetypeOverlays.filter(o => overlays.includes(o.key))].map(a => a.name).join(", ") || "none"})</summary><div className={`${ui.formGrid} ${ui.sectionBody}`}>
      {businessArchetypes.map(a => <label key={a.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archetypes.includes(a.key)} disabled={disabled} onChange={() => toggle(archetypes, setArchetypes, a.key)} />{a.name}</label>)}
      {archetypeOverlays.map(o => <label key={o.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={overlays.includes(o.key)} disabled={disabled} onChange={() => toggle(overlays, setOverlays, o.key)} />{o.name}</label>)}
    </div></details>
    {feedback.length > 0 && <details data-chevron className={`${ui.tileBody} mt-4`}><summary>Earlier feedback ({feedback.length})</summary><ul className={ui.sectionBody}>
      {feedback.map((f, i) => <li key={i} className="mb-2 text-sm"><span className={ui.muted}>{new Date(f.requested_at).toLocaleString()}: </span>{f.notes}</li>)}
    </ul></details>}
  </section>;
}
