"use client";
import {useMemo,useRef,useState,type ReactNode,type RefObject} from 'react';
import {scenarioNames,scenarioTypes,valuationSummary,type PriceTargets,type ScenarioType} from '@/lib/research/reporting/valuation-summary';
import {moneyMillions,percent,price} from '@/lib/research/reporting/plain-english';
import styles from './report-panels.module.css';
import {Segmented} from '@/components/ui/primitives';
import {StockRatingPanel} from './stock-rating';
import { C } from "@/components/ui/palette";
type Row=Record<string,any>;

const glyphs:Record<ScenarioType,string>={bear:'▼',base:'●',bull:'▲'};
const currencyNames:Record<string,string>={USD:'US dollars',EUR:'Euros',GBP:'Pounds sterling',JPY:'Japanese yen'};
const signed=(r:number)=>`${r<0?'−':'+'}${Math.abs(r*100).toFixed(1)}%`;
const tone=(r:number|null)=>r==null?undefined:r<0?styles.down:styles.up;

function Item({title,open=false,detailsRef,children}:{title:string;open?:boolean;detailsRef?:RefObject<HTMLDetailsElement|null>;children:ReactNode}) {
  return <details open={open} ref={detailsRef}><summary><svg className={styles.chev} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5L7.5 6 4 9.5" stroke={C.ink2} strokeWidth="1.6" fill="none" strokeLinecap="round"/></svg><span>{title}</span></summary>{children}</details>;
}

function PriceTargetTable({targets,currency}:{targets:PriceTargets;currency:string}) {
  const marked=targets.interpolated.some(Boolean);
  return <div className={styles.targets}>
    <p className={styles.caption}>Value per share at the end of each year{marked?'. * Estimated between modelled years.':''}</p>
    <table className={styles.numbers}>
      <thead><tr><th scope="col"><span className={styles.srOnly}>Measure</span></th>{targets.years.map((y,i)=><th scope="col" key={y}>{y}{targets.interpolated[i]?'*':''}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">Value per share</th>{targets.values.map((v,i)=><td key={i}>{price(v,currency,true)}</td>)}</tr>
        <tr><th scope="row">Return vs last price</th>{targets.returns.map((r,i)=><td key={i} className={r!=null&&r<0?styles.negative:undefined}>{r!=null&&r>0?'+':''}{percent(r)}</td>)}</tr>
      </tbody>
    </table>
  </div>;
}

export function ValuationSummaryView({artifacts,conclusionStatus,hideHero=false}:{artifacts:Row[];conclusionStatus?:string;hideHero?:boolean}) {
  const flat=hideHero;
  const s=useMemo(()=>valuationSummary(artifacts,{conclusionStatus}),[artifacts,conclusionStatus]);
  const [pick,setPick]=useState<ScenarioType>('base');
  const why=useRef<HTMLDetailsElement>(null);
  if(!s)return <p className={styles.muted}>No valuation has been saved for this run yet.</p>;
  const c=s.currency;
  const calc=s.calculations.find(x=>x.type===pick)??s.calculations.find(x=>x.type==='base')??s.calculations[0];
  const r=s.weightedReturn;
  const showWhy=()=>{const d=why.current;if(!d)return;d.open=true;d.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});d.querySelector('summary')?.focus({preventScroll:true});};
  const hasWhy=s.notFinal&&!!s.issues.length;
  return <div className={`${styles.embedded} ${styles.valuation}`}>
    {s.weighted!=null&&!hideHero&&<section aria-label="Valuation summary" className={styles.hero}>
      <p className={styles.heroValue}>{price(s.weighted,c)}</p>
      <p className={styles.heroLine}>
        <span title="Bear, base and bull values weighted by their probabilities">{s.terminalYear?`weighted target per share for ${s.terminalYear}`:'weighted value per share'}</span>
        {r!=null&&s.price!=null&&<> · <b className={tone(r)}>{Math.abs(r)<0.005?'in line with':`${Math.abs(r*100).toFixed(1)}% ${r<0?'below':'above'}`}</b> the {price(s.price,c)} last price{!s.priceVerified&&<span className={styles.muted} title={s.priceDate?`Close on ${s.priceDate}, not checked against a second source`:'Price snapshot, not a recorded close'}> (unverified)</span>}</>}
        {s.notFinal&&<> · {hasWhy?<button type="button" className={styles.pendingLink} onClick={showWhy}>not final</button>:<span className={styles.pending}>not final</span>}</>}
      </p>
      {!!s.disagreements.length&&<p className={styles.heroNote}>
        The cash-flow model doesn’t yet give the scenario value in the {s.disagreements.map(d=>scenarioNames[d.type].toLowerCase()).join(' and ')} case{s.disagreements.length>1?'s':''}, so these values can still change.
      </p>}
      {!!s.scenarios.length&&<div className={styles.cases} role="list">{s.scenarios.map(x=>{
        const today=s.calculations.find(k=>k.type===x.type)?.valuePerShare,off=s.disagreements.find(d=>d.type===x.type);
        return <div role="listitem" key={x.type}>
          <div className={styles.caseName} data-case={x.type}><span aria-hidden="true">{glyphs[x.type]}</span> {scenarioNames[x.type]} {x.probability!=null&&<span>· {Math.round(x.probability*100)}%</span>}</div>
          <div className={styles.caseValue}>{price(x.value,c)}{x.return!=null&&<small className={tone(x.return)}>{signed(x.return)}</small>}</div>
          {today!=null&&<div className={styles.caseToday}>worth {price(today,c)} today</div>}
          {off&&<div className={styles.caseOff}>model gives {price(off.model,c)}{off.year!=null?` for ${off.year}`:''}</div>}
        </div>;})}</div>}
    </section>}
    {!!s.reasons.length&&<ol className={styles.reasons} aria-label="What drives the value">{s.reasons.map((x,i)=><li key={i}><span aria-hidden="true">{i+1}</span><span><b>{x.title}</b> <span>{x.text}</span></span></li>)}</ol>}
    <div className={flat?`${styles.accordion} ${styles.flatAccordion}`:styles.accordion}>
      {calc&&<Item title="How the value is calculated" open>
        <div className={styles.panel}>
          {s.calculations.length>1&&<div className={styles.switch}><Segmented label="Scenario" options={s.calculations.map(x=>scenarioNames[x.type])} value={scenarioNames[calc.type]} onChange={name=>{const hit=s.calculations.find(x=>scenarioNames[x.type]===name);if(hit)setPick(hit.type);}}/></div>}
          {(()=>{const merge=!!calc.rows.length&&!!calc.priceTargets&&calc.priceTargets.years.join()===calc.years.join();
            if(!merge)return <>{!!calc.rows.length&&<table className={styles.numbers}>
              <thead><tr><th scope="col">{currencyNames[c.toUpperCase()]??c}</th>{calc.years.map(y=><th scope="col" key={y}>{y}</th>)}</tr></thead>
              <tbody>{calc.rows.map(row=><tr key={row.label} className={row.strong?styles.strong:undefined}><th scope="row">{row.label}</th>{row.values.map((v,i)=><td key={i} className={v!=null&&v<0?styles.negative:undefined}>{moneyMillions(v,c)}</td>)}</tr>)}</tbody>
            </table>}{calc.priceTargets&&<PriceTargetTable targets={calc.priceTargets} currency={c}/>}</>;
            const t=calc.priceTargets!;
            return <table className={styles.numbers}>
              <thead><tr><th scope="col">{currencyNames[c.toUpperCase()]??c}</th>{calc.years.map((y,i)=><th scope="col" key={y}>{y}{t.interpolated[i]?'*':''}</th>)}</tr></thead>
              <tbody>
                {calc.rows.map(row=><tr key={row.label} className={row.strong?styles.strong:undefined}><th scope="row">{row.label}</th>{row.values.map((v,i)=><td key={i} className={v!=null&&v<0?styles.negative:undefined}>{moneyMillions(v,c)}</td>)}</tr>)}
                <tr className={styles.sectionRow}><th scope="rowgroup" colSpan={calc.years.length+1}>Per share, end of year{t.interpolated.some(Boolean)?' (* estimated between modelled years)':''}</th></tr>
                <tr><th scope="row">Value per share</th>{t.values.map((v,i)=><td key={i}>{price(v,c,true)}</td>)}</tr>
                <tr><th scope="row">Return vs last price</th>{t.returns.map((r,i)=><td key={i} className={r!=null&&r<0?styles.negative:undefined}>{r!=null&&r>0?'+':''}{percent(r)}</td>)}</tr>
              </tbody>
            </table>;})()}
          {!!calc.steps.length&&<ol className={styles.steps}>{calc.steps.map((step,i)=><li key={i}>{step.text}: <b>{step.value}</b>.</li>)}</ol>}
          {calc.note&&<p className={styles.note}>{calc.note}</p>}
        </div>
      </Item>}
      {artifacts.some(a=>a?.artifact_type==='stock_rating')&&<Item title="Rating and trend" open>
        <div className={styles.panel}><StockRatingPanel artifacts={artifacts}/></div>
      </Item>}
      {!!s.assumptions.length&&<Item title={`Key assumptions${s.terminalYear?` for ${s.terminalYear}`:''}`}>
        <div className={styles.panel}>
          <table className={styles.numbers}>
            <thead><tr><th scope="col"><span className={styles.srOnly}>Assumption</span></th>{scenarioTypes.map(t=><th scope="col" key={t} data-case={t}>{glyphs[t]} {scenarioNames[t]}</th>)}</tr></thead>
            <tbody>{s.assumptions.map(a=>{const same=a.values.every(v=>v!=null&&v===a.values[0]);
              return <tr key={a.label}><th scope="row">{a.label}</th>{same?<td colSpan={3}>{a.values[0]} in all three</td>:a.values.map((v,i)=><td key={i}>{v??'–'}</td>)}</tr>;})}</tbody>
          </table>
          {s.method&&<p className={styles.muted}>Method: {s.method}.</p>}
        </div>
      </Item>}
      {!!s.priceImplies.length&&<Item title="What the last price implies">
        <div className={styles.panel}>{s.priceImplies.map((x,i)=><p key={i} className={styles.implies}>{x}</p>)}</div>
      </Item>}
      {hasWhy&&<Item title="Why it’s not final" detailsRef={why}><ul className={styles.issues}>{s.issues.map((x,i)=><li key={i}>{x}</li>)}</ul></Item>}
      {(!!s.notes.length||!!s.omitted.length)&&<Item title="Sources and analyst notes">
        <div className={`${styles.panel} ${styles.notes}`}>
          {s.notes.map(n=><div key={n.type}>
            <h4>{scenarioNames[n.type]} case{n.method?` · ${n.method}`:''}</h4>
            {n.rationale&&<p>{n.rationale}</p>}
            {!!n.sourceNotes.length&&<ul>{n.sourceNotes.map((x,i)=><li key={i}>{x}</li>)}</ul>}
            {n.bridge&&<p>{n.bridge}</p>}
            {!!n.assumptions.length&&<table className={styles.numbers}><thead><tr><th scope="col">Year</th><th scope="col">Assumption</th><th scope="col">Value</th><th scope="col">Note</th></tr></thead>
              <tbody>{n.assumptions.map((a,i)=><tr key={i}><th scope="row">{a.year}</th><td>{a.label}</td><td>{a.value}</td><td>{a.note}</td></tr>)}</tbody></table>}
          </div>)}
          {!!s.omitted.length&&<><h4>Methods not used</h4><ul>{s.omitted.map((m,i)=><li key={i}><b>{m.method}.</b> {m.reason}</li>)}</ul></>}
        </div>
      </Item>}
    </div>
  </div>;
}
