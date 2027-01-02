"use client";
import { X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DataTable, kit, type Column } from "@/components/kit/kit";
import { InlineLoading } from "@/components/ui/loading";
import { Card } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import { formatMetric, METRIC_KEYS, METRICS, metricInfo, type MetricKey } from "@/lib/screener/fields";
import { PRESETS, type Rule } from "@/lib/screener/rules";
import type { ResultRow } from "@/lib/screener/results";
import { call } from "./api";

type Sort = { key: string; dir: "asc" | "desc" };
type Saved = { id: string; name: string; rules: Rule[] };
type Answer = {
  rows: ResultRow[]; matched: number; page: number; pageSize: number; checked: number; failed: number; waiting: number; total: number; newest: string | null;
  problems: { symbol: string; error: string }[]; stale: string[]; saved: Saved[];
};
/** A row being edited keeps what was typed; percentages are typed as whole numbers and money in billions. */
type Draft = { metric: MetricKey; op: Rule["op"]; text: string; text2: string };

const scale = (metric: MetricKey) => (metricInfo(metric).unit === "percent" ? 0.01 : metricInfo(metric).unit === "money" ? 1e9 : 1);
const shown = (metric: MetricKey, value: number | undefined) => (value === undefined ? "" : String(Number((value / scale(metric)).toPrecision(12))));
const draft = (r: Rule): Draft => ({ metric: r.metric, op: r.op, text: shown(r.metric, r.value), text2: shown(r.metric, r.value2) });
const number = (text: string) => (text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text));
function toRules(drafts: Draft[]): Rule[] {
  return drafts.flatMap((d) => {
    const value = number(d.text), value2 = number(d.text2);
    if (value === null || (d.op === "between" && value2 === null)) return [];
    return [{ metric: d.metric, op: d.op, value: value * scale(d.metric), ...(d.op === "between" ? { value2: value2! * scale(d.metric) } : {}) }];
  });
}
const unitWord = (metric: MetricKey) => (metricInfo(metric).unit === "percent" ? "percent" : metricInfo(metric).unit === "money" ? "billions of US dollars" : "number");
const ruleText = (r: Rule) => { const say = (v?: number) => formatMetric(r.metric, v); return `${METRICS[r.metric].label} ${r.op === "gte" ? `at least ${say(r.value)}` : r.op === "lte" ? `at most ${say(r.value)}` : `${say(r.value)} to ${say(r.value2)}`}`; };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function ScreenView() {
  const [drafts, setDrafts] = useState<Draft[]>(PRESETS[0].rules.map(draft));
  const [query, setQuery] = useState<{ rules: Rule[]; sort: Sort; page: number }>({ rules: PRESETS[0].rules, sort: { key: "score", dir: "desc" }, page: 1 });
  const [chosen, setChosen] = useState(PRESETS[0].name);
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState<{ done: number; all: number } | null>(null);
  const [adding, setAdding] = useState(false), [editing, setEditing] = useState(false);
  const running = useRef(false);

  const params = new URLSearchParams({ rules: JSON.stringify(query.rules), sort: query.sort.key, dir: query.sort.dir, page: String(query.page) }).toString();
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    call<Answer>(`/api/screener?${params}`, { method: "GET", signal: controller.signal })
      .then((answer) => { setData(answer); setError(""); })
      .catch((e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [params, version]);

  // Read stale companies ten at a time, so the table fills in while the page stays usable.
  const stale = data?.stale;
  useEffect(() => {
    if (!stale?.length || running.current) return;
    running.current = true;
    void (async () => {
      try {
        for (let i = 0; i < stale.length; i += 10) {
          setProgress({ done: i, all: stale.length });
          await call("/api/screener/refresh", { method: "POST", body: { symbols: stale.slice(i, i + 10) } });
          reload();
        }
      } catch (e) { setMessage((e as Error).message); }
      finally { running.current = false; setProgress(null); reload(); }
    })();
  }, [stale, reload]);

  const act = async (work: () => Promise<string>) => {
    setMessage("");
    try { setMessage(await work()); reload(); } catch (e) { setMessage((e as Error).message); }
  };
  const use = (name: string, rules: Rule[]) => { setChosen(name); setDrafts(rules.map(draft)); setQuery((q) => ({ ...q, rules, page: 1 })); };
  const edit = (index: number, change: Partial<Draft>) => { setChosen(""); setDrafts((all) => all.map((d, i) => (i === index ? { ...d, ...change } : d))); };
  const saved = data?.saved.find((s) => s.name === chosen);
  const save = () => {
    const name = window.prompt("Name this screen")?.trim();
    if (name) void act(async () => { await call("/api/screens", { method: "POST", body: { name, rules: toRules(drafts) } }); setChosen(name); return `Saved “${name}”.`; });
  };
  const rename = (screen: Saved) => {
    const name = window.prompt("New name", screen.name)?.trim();
    if (name && name !== screen.name) void act(async () => { await call(`/api/screens/${screen.id}`, { method: "PATCH", body: { name } }); setChosen(name); return `Renamed to “${name}”.`; });
  };
  const remove = (screen: Saved) => {
    if (window.confirm(`Delete the screen “${screen.name}”?`)) void act(async () => { await call(`/api/screens/${screen.id}`, { method: "DELETE" }); setChosen(""); return "Screen deleted."; });
  };

  const metric = (key: MetricKey, label: string = METRICS[key].label): Column<ResultRow> => ({
    key, label, sort: (r) => r.values[key] ?? null, cell: (r) => formatMetric(key, r.values[key], r.currency),
  });
  const columns: Column<ResultRow>[] = [
    { key: "company", label: "Company", sort: (r) => r.name, cell: (r) => <div className={kit.who}><span>
      <b><Link href={`/quant/${encodeURIComponent(r.symbol)}`}>{r.name}</Link></b><small>{r.symbol}{r.sector ? ` · ${r.sector}` : ""}</small></span></div> },
    metric("score"), metric("price"), metric("pe"), metric("roe", "ROE"), metric("net_margin"), metric("debt_to_equity"),
    { key: "statements", label: "Statements", align: "left", cell: (r) => <p className={kit.source} data-origin={r.origin ?? undefined}><i aria-hidden="true" /><span>{r.statements}</span></p> },
  ];
  const pages = data ? Math.max(1, Math.ceil(data.matched / data.pageSize)) : 1;

  return <div className={kit.stack}>
    <Card title="What to look for">
      <div className={kit.stack}>
      <div className={kit.chips}>
        {PRESETS.map((p) => <button type="button" key={p.name} aria-pressed={chosen === p.name} onClick={() => use(p.name, p.rules)}>{p.name}</button>)}
        {data?.saved.map((s) => <button type="button" key={s.id} aria-pressed={chosen === s.name} onClick={() => use(s.name, s.rules)}>{s.name}</button>)}
      </div>
      <div className={kit.ruleLine}><span>{query.rules.length ? query.rules.map(ruleText).join(" · ") : "No rules, so every company shows."}</span>
        <button type="button" className={ui.textLink} aria-expanded={editing} aria-controls="screen-rules" onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit rules"}</button></div>
      {editing ? <form id="screen-rules" className={kit.stack} onSubmit={(e) => { e.preventDefault(); setQuery((q) => ({ ...q, rules: toRules(drafts), page: 1 })); setEditing(false); }}>
        <div className={kit.rules}>
          {drafts.map((d, i) => <div className={kit.rule} key={i}>
            <select aria-label="Measure" value={d.metric} onChange={(e) => edit(i, { metric: e.target.value as MetricKey, text: "", text2: "" })}>
              {METRIC_KEYS.map((k) => <option key={k} value={k}>{METRICS[k].label}</option>)}
            </select>
            <select aria-label="Comparison" value={d.op} onChange={(e) => edit(i, { op: e.target.value as Rule["op"] })}>
              <option value="gte">at least</option><option value="lte">at most</option><option value="between">between</option>
            </select>
            <span className={kit.field}>
              <input aria-label={`${METRICS[d.metric].label}, ${unitWord(d.metric)}`} inputMode="decimal" value={d.text} onChange={(e) => edit(i, { text: e.target.value })} placeholder={unitWord(d.metric)} />
              {d.op === "between" ? <input aria-label="Upper figure" inputMode="decimal" value={d.text2} onChange={(e) => edit(i, { text2: e.target.value })} /> : null}
            </span>
            <button type="button" aria-label="Remove rule" onClick={() => { setChosen(""); setDrafts((all) => all.filter((_, n) => n !== i)); }}><X size={14} aria-hidden="true" /></button>
          </div>)}
        </div>
        <div className={kit.actions}>
          <button type="submit" className={ui.primary}>Show matches</button>
          <button type="button" className={ui.secondary} disabled={drafts.length >= 20} onClick={() => setDrafts((all) => [...all, { metric: "pe", op: "lte", text: "", text2: "" }])}>Add a rule</button>
          <button type="button" className={ui.textLink} onClick={save}>Save this screen</button>
          {saved ? <><button type="button" className={ui.textLink} onClick={() => rename(saved)}>Rename</button><button type="button" className={ui.textLink} onClick={() => remove(saved)}>Delete</button></> : null}
        </div>
        <p className={kit.note}>Percentages as whole numbers, market value in US$ billions.</p>
      </form> : null}
      {message ? <p className={kit.note} role="status">{message}</p> : null}
      </div>
    </Card>
    <Card flush title={data ? `${data.matched} of ${data.checked} companies match` : "Companies"}
      action={data?.matched ? <a className={ui.textLink} href={`/api/screener/export?${params}`}>Download CSV</a> : null}>
      {progress ? <p className={kit.note} role="status">Reading companies: {progress.done} of {progress.all}.</p> : null}
      {error ? <p className={ui.empty}>{error} <button type="button" className={ui.textLink} onClick={reload}>Try again</button></p>
        : !data ? <InlineLoading label="Loading the screen" lines={4} />
        : !data.total ? <p className={ui.empty}>No companies yet. Add some below.</p>
        : !data.rows.length ? <p className={ui.empty}>{data.checked ? "No company passes every rule." : "The companies are still being read."}</p>
        : <DataTable label="Matching companies" columns={columns} rows={data.rows} rowKey={(r) => r.symbol} sort={query.sort}
            onSort={(key) => { if (key !== "statements") setQuery((q) => ({ ...q, page: 1, sort: { key, dir: q.sort.key === key && q.sort.dir === "desc" ? "asc" : "desc" } })); }} />}
      {data ? <div className={kit.foot}>
        <span>{data.checked} companies checked{data.newest ? `, newest ${day(data.newest)}` : ""}.{data.failed ? ` ${data.failed} couldn’t be read.` : ""}{data.checked && data.checked < 5 ? " Scores need five." : ""}</span>
        {pages > 1 ? <span><button type="button" className={ui.textLink} disabled={query.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}>Previous</button> Page {query.page} of {pages} <button type="button" className={ui.textLink} disabled={query.page >= pages} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>Next</button></span> : null}
        <button type="button" className={ui.textLink} aria-expanded={adding} onClick={() => setAdding((a) => !a)}>Add companies</button>
      </div> : null}
    </Card>
    {adding || (data && !data.total) ? <AddCompanies onAdd={act} /> : null}
    {data?.problems.length ? <Card title="Couldn’t be read">
      {data.problems.map((p) => <p key={p.symbol} className={kit.note}><b>{p.symbol}</b>: {p.error} <button type="button" className={ui.textLink}
        onClick={() => void act(async () => { await call(`/api/screener/symbols?symbol=${encodeURIComponent(p.symbol)}`, { method: "DELETE" }); return `Removed ${p.symbol}.`; })}>Remove</button></p>)}
    </Card> : null}
  </div>;
}

function AddCompanies({ onAdd }: { onAdd: (work: () => Promise<string>) => Promise<void> }) {
  const [text, setText] = useState("");
  const add = (body: unknown) => onAdd(async () => {
    const r = await call<{ added: number; found: number }>("/api/screener/symbols", { method: "POST", body });
    setText("");
    return r.found ? `Added ${r.added} of ${r.found} companies.` : "You have no companies on your watchlist, in your holdings or researched yet.";
  });
  return <Card title="Add companies">
    <form className={kit.field} onSubmit={(e) => { e.preventDefault(); const symbols = text.split(/[\s,;]+/).filter(Boolean).slice(0, 200); if (symbols.length) void add({ from: "typed", symbols }); }}>
      <label>Symbols, up to 200<input value={text} onChange={(e) => setText(e.target.value)} placeholder="AAPL, 7203.T, SAP.DE" maxLength={3000} /></label>
      <button type="submit" className={ui.secondary}>Add</button>
    </form>
    <div className={kit.chips}>
      <button type="button" onClick={() => void add({ from: "mine" })}>Add my watchlist, holdings and research</button>
      <button type="button" onClick={() => void add({ from: "us-large" })}>Add 99 large US companies</button>
    </div>
  </Card>;
}
