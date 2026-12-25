"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import ui from "@/components/research-ui.module.css";
import { Card } from "@/components/ui/primitives";
import type { QuickBriefState } from "@/lib/api/quick-brief";
import type { QuickBriefResult } from "@/lib/research/quick-brief/pipeline";
import styles from "./quant.module.css";

type Point = { text: string; cites: string[] };
const POLL_MS = 2_000;
const CASES = [["bear", "Bear"], ["base", "Base"], ["bull", "Bull"]] as const;
const percent = (value: number) => `${value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(1)}%`;
const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(0)}%`;
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
const passageLink = (url: string, quote: string) => `${url}#:~:text=${encodeURIComponent(quote.replace(/\s+/g, " ").trim().split(" ").slice(0, 8).join(" ")).replace(/-/g, "%2D")}`;

function Sources({ cites, result }: { cites: string[]; result: QuickBriefResult }) {
  const facts = result.facts.filter((fact) => cites.includes(fact.id));
  return <span className={styles.sources}>
    {facts.map((fact) => {
      const source = result.documents.find((item) => item.id === fact.document_id);
      return source && <a key={fact.id} href={passageLink(source.url, fact.quote)} target="_blank" rel="noreferrer" title={`“${fact.quote}”`}>{source.title}</a>;
    })}
    {result.figures.some((figure) => cites.includes(figure.id)) && <span title={result.figures.filter((figure) => cites.includes(figure.id)).map((figure) => figure.text).join("\n")}>Calculated figures</span>}
  </span>;
}

function Points({ title, items, result }: { title: string; items: Point[]; result: QuickBriefResult }) {
  return <section className={styles.points}>
    <h3>{title}</h3>
    {items.length ? <ul className={styles.careList}>{items.map((item) => <li key={item.text}>{item.text} <Sources cites={item.cites} result={result} /></li>)}</ul>
      : <p className={styles.unavailable}>Not available: no statement was supported by the filings.</p>}
  </section>;
}

export function WrittenResult({ result }: { result: QuickBriefResult }) {
  const { page, analysis, valuation, rating } = result;
  const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: result.currency }).format(value);
  const failed = (key: string) => result.steps.find((step) => step.key === key && step.status === "unavailable")?.reason;
  const reasons = page?.reasons ?? analysis?.strengths ?? null, risks = page?.risks ?? analysis?.risks ?? null;
  return <>
    {page?.view ? <p className={styles.patternLead}>{page.view.text} <Sources cites={page.view.cites} result={result} /></p>
      : <p className={styles.unavailable}>The summary is not available. {failed("write") ?? failed("analyse") ?? "Its statements weren't supported by the filings."}</p>}
    {analysis?.business.text && <Points title="How it makes money" items={[analysis.business]} result={result} />}
    {analysis && <Points title="What changed" items={analysis.changes} result={result} />}
    {reasons && <Points title="Reasons to look further" items={reasons} result={result} />}
    {risks && <Points title="What could go wrong" items={risks} result={result} />}
    {page && <Points title="What would change the view" items={page.would_change} result={result} />}
    <section className={styles.points}>
      <h3>What it could be worth</h3>
      {valuation ? <>
        <div className={styles.tableBox}><table className={styles.table}>
          <thead><tr><th scope="col">Case</th>{valuation.kind === "cash_flow" ? <><th scope="col">Growth a year</th><th scope="col">Margin, year 5</th></> : <th scope="col">Return on tangible equity</th>}<th scope="col">Value today</th><th scope="col">Against price</th></tr></thead>
          <tbody>{CASES.map(([key, label]) => { const item = valuation.cases[key]; return <tr key={key}>
            <th scope="row">{label}</th>{valuation.kind === "cash_flow" ? <><td>{percent(item.growth!)}</td><td>{percent(item.margin!)}</td></> : <td>{percent(item.return_on_equity!)}</td>}<td>{money(item.value)}</td><td>{signed(item.versus_price)}</td>
          </tr>; })}</tbody>
        </table></div>
        <ul className={styles.careList}>{CASES.map(([key, label]) => { const item = valuation.cases[key]; return item.why && <li key={key}><b>{label}:</b> {item.why} <Sources cites={item.cites} result={result} /></li>; })}
          {valuation.flags.map((flag) => <li key={flag}>{flag}</li>)}</ul>
        <p className={styles.caption}>The model chose the growth and margins. Code calculated the values with a {percent(valuation.discount_rate)} discount rate, against a price of {money(result.price)} on {result.price_day}.{result.first_look.rate_basis && ` ${result.first_look.rate_basis}`}
          {rating.status === "rated" ? ` Rating from code: ${rating.composite_label}, confidence ${rating.confidence} of 100. It can differ from the PQ Grade, which uses its own assumptions.` : ` No rating: ${rating.reason ?? "inputs are missing."}`}</p>
      </> : <p className={styles.unavailable}>No value and no rating. {result.valuation_reason}</p>}
    </section>
    {(result.notes.length > 0 || result.dropped > 0 || result.steps.some((step) => step.status === "partial")) && <ul className={styles.careList}>
      {result.notes.map((note) => <li key={note}>{note}</li>)}
      {result.steps.filter((step) => step.status === "partial" && step.key !== "gather").map((step) => <li key={step.key}>{step.reason}</li>)}
      {result.dropped > 0 && <li>{result.dropped === 1 ? "1 statement was" : `${result.dropped} statements were`} removed because the filings didn&apos;t support {result.dropped === 1 ? "it" : "them"}.</li>}
    </ul>}
  </>;
}

const MARKS = { running: "…", done: "✓", partial: "–", unavailable: "×" } as const;
const WORDS = { running: "Running: ", done: "Done: ", partial: "Partly done: ", unavailable: "Not available: " } as const;

export function WrittenBrief({ ticker, deeperHref, deeperLabel }: { ticker: string; deeperHref: string; deeperLabel: string }) {
  const [state, setState] = useState<QuickBriefState | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const shown = useRef(ticker);
  const url = `/api/quick-brief/${encodeURIComponent(ticker)}`;
  const load = useCallback(async () => {
    try {
      const response = await fetch(url, { cache: "no-store" }), body = await response.json();
      if (shown.current !== ticker) return;
      if (!response.ok) throw new Error(body.error);
      setState(body);
      setError("");
    } catch { if (shown.current === ticker) setError("The written brief couldn't be loaded. Reload the page to try again."); }
  }, [url, ticker]);
  useEffect(() => { shown.current = ticker; setState(null); setError(""); void load(); }, [ticker, load]);
  const running = state?.current?.status === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);
  const start = async () => {
    setStarting(true);
    try {
      const response = await fetch(url, { method: "POST" }), body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "The brief couldn't be started.");
      await load();
    } catch (problem) { setError(problem instanceof Error ? problem.message : "The brief couldn't be started."); }
    finally { setStarting(false); }
  };

  const latest = state?.latest ?? null, current = state?.current ?? null, result = latest?.result ?? null;
  return <Card title="Written brief" action={<span className={styles.sub}>First look, not a research run</span>}>
    <div className={styles.written}>
      {!state && !error && <p className={styles.unavailable}>Loading…</p>}
      {error && <p className={styles.unavailable} role="alert">{error}</p>}
      {current?.status === "failed" && <p className={styles.unavailable} role="alert">The last attempt failed. {current.error}</p>}
      {running && <div role="status" aria-label="Brief progress" className={styles.rules}>{current!.steps.length ? current!.steps.map((step) => <div key={step.key} className={styles.rule} data-rule={step.status === "done" ? "pass" : "unavailable"}>
        <span className={styles.mark} data-status={step.status === "done" ? "pass" : step.status === "unavailable" ? "fail" : "unavailable"} aria-hidden="true">{MARKS[step.status]}</span>
        <span><span className={styles.srOnly}>{WORDS[step.status]}</span>{step.label}{step.seconds !== null ? `, ${step.seconds} s` : ""}{step.reason ? `. ${step.reason}` : ""}</span>
      </div>) : <p className={styles.unavailable}>Starting…</p>}</div>}
      {!running && result && <WrittenResult result={result} />}
      {state && !running && <div className={styles.writtenFoot}>
        <p>{!state.enabled ? "Model calls are off for this workspace, so a new brief can't be written." : result ? `Written ${when(latest!.completed_at ?? latest!.started_at)} in ${Math.round(result.seconds)} s for $${latest!.cost_usd.toFixed(3)}. No one has reviewed it.`
          : `A model reads the latest annual report, quarterly report and earnings release. It stops after 5 minutes and is capped at $${state.budget_usd.toFixed(2)}.`}
          {state.mock ? " Mock model: the text is a placeholder." : ""}</p>
        <div>
          {state.enabled && <button type="button" className={result ? ui.secondary : ui.primary} disabled={starting} onClick={() => void start()}>{starting ? "Starting…" : result ? "Write it again" : "Write the brief"}</button>}
          {result && <Link className={ui.secondary} href={deeperHref}>{deeperLabel}</Link>}
        </div>
      </div>}
    </div>
  </Card>;
}
