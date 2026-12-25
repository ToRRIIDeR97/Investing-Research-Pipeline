"use client";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Search } from "lucide-react";
import { CompanyLogo } from "@/components/company/company";
import ui from "@/components/research-ui.module.css";
import type { FinderResult, FinderSnapshot } from "@/lib/quant/directory";
import { TICKER_PATTERN } from "@/lib/quant/ticker";
import { gradeTone } from "./tones";
import styles from "./finder.module.css";

export const quantHref = (ticker: string) => `/quant/${encodeURIComponent(ticker)}`;

type Found = { q: string; results: FinderResult[]; failed: boolean; directoryDown: boolean; listingsDown: boolean };
type Option = { kind: "result"; result: FinderResult } | { kind: "open"; ticker: string };

export function Grades({ s }: { s: FinderSnapshot }) {
  if (!s.pq_grade) return null;
  return <span className={styles.grades}>
    <span className={styles.grade} data-grade={gradeTone(s.pq_grade)} title="PQ Grade: value gap and upside versus downside"><small>PQ</small>{s.pq_grade}</span>
  </span>;
}

export function QuantSearch({ compact = false, placeholder, id = "quant-ticker" }: { compact?: boolean; placeholder?: string; id?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const enter = useRef("");
  const byKey = useRef(false);

  const needle = query.trim();
  const fresh = needle && found?.q === needle ? found : null;
  const searching = !!needle && !fresh;
  const results = useMemo(() => fresh?.results ?? [], [fresh]);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let alive = true;
    const settle = (next: Found) => {
      if (!alive) return;
      setFound(next);
      if (enter.current !== q) return;
      enter.current = "";
      const ticker = next.results[0]?.ticker ?? (TICKER_PATTERN.test(q.toUpperCase()) ? q.toUpperCase() : null);
      if (ticker) { setOpen(false); setQuery(""); router.push(quantHref(ticker)); }
      else { setOpen(false); setInvalid(true); }
    };
    const failed: Found = { q, results: [], failed: true, directoryDown: false, listingsDown: false };
    const timer = setTimeout(() => {
      fetch(`/api/quant-finder?q=${encodeURIComponent(q)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
        .then((d) => settle(d ? { q, results: Array.isArray(d.results) ? d.results : [], failed: false, directoryDown: d.directory === "unavailable", listingsDown: typeof d.listings === "string" && d.listings !== "ok" } : failed))
        .catch(() => settle(failed));
    }, 160);
    return () => { alive = false; clearTimeout(timer); };
  }, [query, attempt, router]);

  useEffect(() => {
    const outside = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", outside);
    return () => window.removeEventListener("pointerdown", outside);
  }, []);

  useEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, id]);

  const typed = needle.toUpperCase();
  const options = useMemo<Option[]>(() => {
    const list: Option[] = typed ? results.map((result) => ({ kind: "result", result })) : [];
    if (!searching && !results.length && TICKER_PATTERN.test(typed)) list.push({ kind: "open", ticker: typed });
    return list;
  }, [results, typed, searching]);

  const go = (ticker: string) => { setOpen(false); setQuery(""); router.push(quantHref(ticker)); };
  const pick = (o: Option) => go(o.kind === "open" ? o.ticker : o.result.ticker);
  const submit = () => {
    if (searching) { enter.current = needle; return; }
    if (open && options[active]) { pick(options[active]); return; }
    if (TICKER_PATTERN.test(typed)) { go(typed); return; }
    setOpen(false);
    setInvalid(true);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { enter.current = ""; setOpen(false); input.current?.blur(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") byKey.current = true;
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, Math.max(options.length - 1, 0))); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    if (e.key === "Enter") { e.preventDefault(); submit(); }
  };
  const showList = open && typed.length > 0;
  const listId = `${id}-results`;

  return <div className={styles.searchWrap} data-compact={compact ? "" : undefined} ref={box}
    onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}
    onKeyDown={(e) => { if (e.key === "Escape" && open && e.target !== input.current) { setOpen(false); input.current?.focus(); } }}>
    <div className={styles.search} data-open={showList ? "" : undefined} data-invalid={invalid ? "" : undefined}>
      <Search size={compact ? 15 : 18} aria-hidden="true" />
      <label className={styles.srOnly} htmlFor={id}>Company or ticker</label>
      <input ref={input} id={id} type="search" data-page-search="" aria-keyshortcuts="/" role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={showList && options[active] ? `${id}-option-${active}` : undefined}
        aria-invalid={invalid} aria-describedby={invalid ? `${id}-error` : undefined}
        placeholder={placeholder ?? "Search a company or ticker"} autoComplete="off" spellCheck={false} value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => { enter.current = ""; setQuery(e.target.value); setActive(0); setOpen(true); setInvalid(false); }}
        onKeyDown={onKeyDown} />
      <kbd className={styles.kbd} aria-hidden="true">/</kbd>
      {!compact && <button type="button" className={`${ui.primary} ${styles.go}`} onClick={submit}>Open<ArrowRight size={15} aria-hidden="true" /></button>}
    </div>
    {showList && <div id={listId} role="listbox" aria-label="Matching stocks" className={styles.results}>
      {options.map((o, i) => o.kind === "result"
        ? <button type="button" role="option" tabIndex={-1} id={`${id}-option-${i}`} key={o.result.ticker} aria-selected={i === active}
            onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
            <CompanyLogo subject={null} name={o.result.name} ticker={o.result.ticker} size={30} />
            <span className={styles.resultName}>{o.result.name}</span>
            {o.result.snapshot && <Grades s={o.result.snapshot} />}
            <span className={styles.ticker}>{o.result.ticker}{o.result.exchange ? <small> · {o.result.exchange}</small> : null}</span>
          </button>
        : <button type="button" role="option" tabIndex={-1} id={`${id}-option-${i}`} key={`open-${o.ticker}`} aria-selected={i === active}
            onMouseEnter={() => setActive(i)} onClick={() => pick(o)} className={styles.openRow}>
            <ArrowRight size={16} aria-hidden="true" /><span className={styles.resultName}>Open <b>{o.ticker}</b></span>
          </button>)}
      {fresh?.failed ? <p role="alert">Search is unavailable. <button type="button" className={styles.retry} onClick={() => { setFound(null); setAttempt((n) => n + 1); }}>Try again</button></p>
        : !options.length && <p role="status">{searching ? "Searching…" : "No matching stock."}</p>}
      {fresh?.directoryDown && <p className={styles.note}>US company names are unavailable right now; you can still open a ticker.</p>}
      {fresh?.listingsDown && <p className={styles.note}>Some listings outside the US may be missing right now.</p>}
    </div>}
    {invalid && <p id={`${id}-error`} className={styles.error} role="alert">Enter a ticker symbol: a letter, then up to nine letters, digits, dots or dashes (for example BRK-B or BBCA.JK).</p>}
  </div>;
}
