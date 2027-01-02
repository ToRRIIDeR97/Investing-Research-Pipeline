"use client";
import { axisDay } from "@/lib/ui/chart-math";
import type { PriceNow } from "@/lib/research/price-now";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Segmented } from "@/components/ui/primitives";
import { Fold } from "@/components/ui/fold";
import { cutLead, dayText, gapText, headline, NONE, plainProse, sharePrice, viewOf } from "@/lib/research/reporting/display";
import { percent } from "@/lib/research/reporting/plain-english";
import type { MemoSignal, ResearchMemo, SignalStatus } from "@/lib/research/reporting/research-memo";
import ui from "@/components/research-ui.module.css";
import type { LastDecision } from "@/lib/research/last-decision";
import { CaseTable } from "./case-table";
import { OpenProblems } from "./open-problems";
import { Ruler } from "./ruler";
import { SourceDrawer } from "./source-drawer";
import { YourDecision } from "./your-decision";
import styles from "./article.module.css";

const DEPTHS = ["1 minute", "5 minutes", "Everything"] as const;
type Depth = (typeof DEPTHS)[number];
export type ArticleLinks = { report: string; financials: string; valuation: string };

const SIGNAL: Record<SignalStatus, [string, string]> = { near_bear: ["Near the danger line", "bad"], weaker: ["Weaker than expected", "warn"], base: ["As expected", "good"], better: ["Better than expected", "good"] };
const ANSWER: Record<string, string> = { blocked: "Can’t answer yet", qualified: "Partly answered", answered: "Answered" };
const title = (text: string) => plainProse(text).replace(/\.$/, "");
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Cites({ ids, onOpen }: { ids: string[]; onOpen: (ids: string[], id: string) => void }) {
  return <>{ids.slice(0, 3).map((id, i) => <button key={id} type="button" className={styles.cite} onClick={() => onOpen(ids, id)} aria-label={`Source ${i + 1} of ${ids.length}`}>{i + 1}</button>)}
    {ids.length > 3 ? <button type="button" className={styles.cite} onClick={() => onOpen(ids, ids[3])} aria-label={`${ids.length - 3} more sources`}>+{ids.length - 3}</button> : null}</>;
}

function Signal({ signal }: { signal: MemoSignal }) {
  const at = (v: number) => `${4 + Math.max(0, Math.min(1, v)) * 92}%`, [word, tone] = SIGNAL[signal.status];
  return <div className={styles.signal}>
    <div><b>{plainProse(signal.label)}</b><b>{plainProse(signal.display)}</b></div>
    <div className={styles.gauge} role="img" aria-label={`${word}. Worst case ${signal.bearDisplay}, best case ${signal.bullDisplay}.`}>
      {signal.baseFrom !== null && signal.baseTo !== null ? <i style={{ left: at(signal.baseFrom), width: `calc(${at(signal.baseTo)} - ${at(signal.baseFrom)})` }} /> : null}
      <b style={{ left: at(signal.position) }} />
    </div>
    <div><span>Worst {plainProse(signal.bearDisplay)}</span><span className={styles.tag} data-tone={tone}>{word}</span><span>Best {plainProse(signal.bullDisplay)}</span></div>
  </div>;
}

function useCurrentSection(ids: string[]) {
  const [current, setCurrent] = useState(ids[0]), key = ids.join("|");
  useEffect(() => {
    const update = () => {
      let found = key.split("|")[0];
      for (const id of key.split("|")) { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top < 170) found = id; }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) found = key.split("|").at(-1)!;
      setCurrent(found);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [key]);
  return current;
}

export function ResearchArticle({ memo, now, name, runId, runDate, decision, last, note, missing, links }: {
  memo: ResearchMemo; now: PriceNow | null; name: string; runId: string; runDate: unknown; decision: string | null; last: LastDecision | null; note: string | null; missing: string[]; links: ArticleLinks;
}) {
  const [depth, setDepth] = useState<Depth>("1 minute"), [target, setTarget] = useState<string | null>(null), [sources, setSources] = useState<{ ids: string[]; active: string } | null>(null);
  const openSource = (ids: string[], active: string) => setSources({ ids, active }), closeSource = useCallback(() => setSources(null), []);
  const v = memo.verdict, c = memo.currency, view = viewOf(memo), short = depth === "1 minute", all = depth === "Everything";
  const { lead, rest } = useMemo(() => cutLead(v.summary ?? ""), [v.summary]);
  const target30 = memo.valuation?.cases.find((x) => x.type === "base");
  const contents = useMemo(() => [["top", "The short version"], ...memo.reasons.map((r, i) => [`reason-${i}`, title(r.headline)]), ...(memo.otherSide ? [["other-side", "The other side"]] : []), ["deeper", "Go deeper"]], [memo]);
  const current = useCurrentSection(contents.map(([id]) => id));

  useEffect(() => {
    if (!target) return;
    document.getElementById(target)?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    setTarget(null);
  }, [target, depth]);
  const read = (id: string) => { if (short) setDepth("5 minutes"); setTarget(id); };

  const facts: [string, ReactNode][] = [["Best case", sharePrice(v.values.bull, c)], ["Worst case", sharePrice(v.values.bear, c)],
    ...(target30?.target != null ? [[`Base case, end of ${target30.targetYear ?? "forecast"}`, sharePrice(target30.target, c)] as [string, ReactNode]] : []),
    ["Confidence", v.confidence.level ? v.confidence.level.replace(/^./, (x) => x.toUpperCase()) : NONE], ...(last?.run_id === runId ? [] : [["Your decision", decision ?? "Not made"] as [string, ReactNode]])];

  return <div className={styles.layout}>
    <aside className={styles.rail}>
      <section className={styles.card}>
        <span className={styles.quiet}>{now && v.priceDate ? `Our view on ${axisDay(v.priceDate)}` : "Our view"}</span><p className={styles.view}>{view.label}</p>
        {now && v.gap !== null && v.values.base !== null ? <div className={styles.nowView}>
          <span className={styles.quiet}>At the latest price</span><p className={styles.view}>{viewOf(memo, now.price).label}</p>
          <p className={styles.quiet}><b data-tone={v.values.base < now.price ? "bad" : "good"}>{gapText(v.values.base / now.price - 1)}</b> against {sharePrice(now.price, now.currency)}, {axisDay(now.day)} close</p>
        </div> : null}
        <dl className={styles.facts}>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {last ? <YourDecision last={last} runId={runId} /> : null}
      </section>
      {short ? null : <nav className={styles.contents} aria-label="In this report">{contents.map(([id, label]) => <button type="button" key={id} aria-current={current === id ? "true" : undefined} onClick={() => setTarget(id)}>{label}</button>)}</nav>}
    </aside>

    <section className={`${styles.card} ${styles.paper}`} id="top">
      <div className={styles.depth}><Segmented label="How much to read" options={DEPTHS} value={depth} onChange={setDepth} /><span className={styles.quiet}>{dayText(runDate)}</span></div>
      <article className={styles.article}>
        {now && v.priceDate ? <p className={styles.quiet}>At the report’s price on {axisDay(v.priceDate)}</p> : null}
        <h2 className={styles.headline}>{headline(memo, name)}</h2>
        {lead ? <p className={styles.lead}>{lead}</p> : null}
        {now && v.values.base !== null ? <p className={styles.nowLine}>At the latest price, {sharePrice(now.price, now.currency)} on {axisDay(now.day)}: <b>{viewOf(memo, now.price).label.toLowerCase()}</b> ({gapText(v.values.base / now.price - 1)}).</p> : null}
        <dl className={styles.trio}>
          <div><dt>Worth today</dt><dd>{v.valuationComplete ? sharePrice(v.values.base, c) : NONE}</dd><span>base case</span></div>
          <div><dt>Price</dt><dd>{sharePrice(v.price, c)}</dd><span>{v.price === null ? "not captured" : v.priceDate ? `${axisDay(v.priceDate)} close` : v.priceVerified ? "checked" : "not double-checked"}</span></div>
          <div><dt>Gap</dt><dd data-tone={v.gap === null ? undefined : v.gap < 0 ? "bad" : "good"}>{gapText(v.gap)}</dd><span>against the price</span></div>
        </dl>
        {!v.valuationComplete && v.withheldReason ? <p className={styles.notice}>{plainProse(v.withheldReason)}</p> : null}
        {note ? <p className={styles.notice}>{note}</p> : null}
        {memo.openProblems?.length ? <OpenProblems problems={memo.openProblems} /> : null}
        {memo.newerValuation ? <p className={styles.notice}>A newer valuation from {dayText(memo.newerValuation.createdAt)} exists. This report uses the earlier one.</p> : null}

        {short ? <>
          {memo.reasons.length ? <ul className={styles.why}>{memo.reasons.map((r, i) => <li key={r.headline}><button type="button" onClick={() => read(`reason-${i}`)}><b>{title(r.headline)}</b>{r.figure ? <span>{plainProse(r.figure)}</span> : null}</button></li>)}</ul> : null}
          <button type="button" className={ui.secondary} onClick={() => read(memo.reasons.length ? "reason-0" : "deeper")}>{memo.reasons.length ? "Read the reasons" : "Read more"}</button>
        </> : <>
          {rest ? <p className={styles.text}>{rest}</p> : null}
          {v.valuationComplete ? <Ruler values={v.values} price={v.price} currency={c} /> : null}
          {memo.reasons.map((r, i) => <section key={r.headline} id={`reason-${i}`}>
            <h2>{title(r.headline)}</h2>
            <p className={styles.text}>{r.figure ? <><b>{plainProse(r.figure).replace(/\.$/, "").replace(/^./, (x) => x.toUpperCase())}.</b> </> : null}{plainProse(r.detail)}<Cites ids={r.evidenceIds} onOpen={openSource} /></p>
          </section>)}
          {memo.otherSide ? <section id="other-side" className={styles.callout}><h2>The other side</h2><p className={styles.text}>{plainProse(memo.otherSide)}</p></section> : null}
          <div id="deeper" key={depth} className={styles.folds}>
            {memo.signals.length || memo.breakers.length || memo.untestable.length ? <Fold open={all} title="What to watch">
              {memo.signals.map((s) => <Signal key={s.label} signal={s} />)}
              {memo.signals.some((s) => s.baseFrom !== null) ? <p className={styles.quiet}>Shaded: expected base-case range.</p> : null}
              {memo.breakers.length ? <><h3>What would prove us wrong</h3><ul className={styles.plain}>{memo.breakers.map((b) => <li key={b.name}><b>{plainProse(b.name)}</b>{b.threshold ? `: ${plainProse(b.threshold)}` : ""}</li>)}</ul></> : null}
            </Fold> : null}
            {memo.risks.length ? <Fold open={all} title="What could go wrong">
              {memo.risks.map((r) => <div key={r.name} className={styles.risk}><div><b>{plainProse(r.name)}</b><span>{[r.probability === null ? null : `${Math.round(r.probability * 100)}% likely`, r.severity === null ? null : `impact ${r.severity} of 5`].filter(Boolean).join(", ")}</span></div>{r.watch ? <p>Warning sign: {plainProse(r.watch)}</p> : null}</div>)}
            </Fold> : null}
            {memo.valuation && v.valuationComplete ? <Fold open={all} title="How we value it"><CaseTable memo={memo} now={now} /><Link className={ui.textLink} href={links.valuation}>Try your own odds</Link></Fold> : null}
            {memo.snapshot ? <Fold open={all} title="How the business is doing" hint={`${memo.snapshot.period} against ${memo.snapshot.prior}`}>
              <div className={styles.scroll}><table className={styles.table}><thead><tr><th><span className="sr-only">Measure</span></th><th>{memo.snapshot.prior}</th><th>{memo.snapshot.period}</th><th>Change</th></tr></thead>
                <tbody>{memo.snapshot.rows.map((r) => <tr key={r.label}><td>{plainProse(r.label)}</td><td>{r.priorDisplay}</td><td>{r.latestDisplay}</td><td data-tone={r.better === null ? undefined : r.better ? "good" : "bad"}>{r.change === null ? r.better === null ? NONE : r.better ? "Better" : "Worse" : `${r.change > 0 ? "+" : ""}${percent(r.change, 0)}`}</td></tr>)}</tbody></table></div>
              <Link className={ui.textLink} href={links.financials}>See the full financials</Link>
            </Fold> : null}
            {memo.openQuestions.length || missing.length ? <Fold open={all} title="What we couldn’t find out" hint={memo.openQuestions.length ? plural(memo.openQuestions.length, "open question") : undefined}>
              <ul className={styles.questions}>{memo.openQuestions.map((q) => <li key={q.question}><div>{plainProse(q.question)}<Cites ids={q.evidenceIds} onOpen={openSource} /></div><span>{ANSWER[q.status] ?? "Open"}</span></li>)}</ul>
              {missing.length ? <p>Parts this run didn’t finish: {missing.map((m) => plainProse(m).toLowerCase()).join(", ")}.</p> : null}
            </Fold> : null}
          </div>
          <Link className={ui.secondary} href={links.report}>Read the full report</Link>
        </>}
      </article>
    </section>
    {sources ? <SourceDrawer ids={sources.ids} active={sources.active} evidence={memo.evidence} onPick={(id) => setSources({ ...sources, active: id })} onClose={closeSource} /> : null}
  </div>;
}
