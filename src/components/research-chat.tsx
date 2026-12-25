"use client";
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {X,ArrowUp} from 'lucide-react';
import {safeUrl} from '@/lib/research/reporting/presentation.mjs';
import styles from './research-chat.module.css';
import ui from './research-ui.module.css';
import {InlineLoading} from '@/components/ui/loading';
type Row=Record<string,any>;
export type ChatPassage={quote:string;section_id:string;section_title?:string};
export const RESEARCH_CHAT_ASK='research-chat:ask';
export const RESEARCH_CHAT_ANSWERED='research-chat:answered';
export function askResearchChat(passage:ChatPassage){window.dispatchEvent(new CustomEvent<ChatPassage>(RESEARCH_CHAT_ASK,{detail:passage}));}
export function ResearchChat({runId,evidence,workbenchHref}:{runId:string;evidence:Row[];workbenchHref?:(proposal:string)=>string}){
 const dialog=useRef<HTMLDialogElement>(null);const field=useRef<HTMLTextAreaElement>(null);const list=useRef<HTMLDivElement>(null);const pressedBackdrop=useRef(false);
 const [loading,setLoading]=useState(false),[asked,setAsked]=useState(''),[loadFailed,setLoadFailed]=useState(false);
 const [messages,setMessages]=useState<Row[]>([]),[input,setInput]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[enabled,setEnabled]=useState(true),[passage,setPassage]=useState<ChatPassage|null>(null);
 async function load(){setError('');setLoadFailed(false);setLoading(true);try{const res=await fetch(`/api/research-runs/${runId}/chat`);if(!res.ok)throw new Error();const data=await res.json();setMessages(data.messages);setEnabled(data.enabled);}catch{setLoadFailed(true);}finally{setLoading(false);}}
 useEffect(()=>{const box=list.current;if(box)box.scrollTop=box.scrollHeight;},[messages,asked,busy,loading]);
 useEffect(()=>{setMessages([]);setInput('');setPassage(null);dialog.current?.close();},[runId]);
 useEffect(()=>{
  const onAsk=(event:Event)=>{const detail=(event as CustomEvent<ChatPassage>).detail;if(!detail?.quote||!detail.section_id)return;
   setPassage({quote:String(detail.quote).slice(0,300),section_id:String(detail.section_id),section_title:detail.section_title?String(detail.section_title):undefined});
   if(!dialog.current?.open)dialog.current?.showModal();void load();window.setTimeout(()=>field.current?.focus(),0);};
  window.addEventListener(RESEARCH_CHAT_ASK,onAsk);return ()=>window.removeEventListener(RESEARCH_CHAT_ASK,onAsk);
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[runId]);
 async function send(e:React.FormEvent){e.preventDefault();if(!input.trim()||busy)return;setBusy(true);setError('');setAsked(input);setInput('');try{const res=await fetch(`/api/research-runs/${runId}/chat`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:input,...(passage?{passage:{quote:passage.quote,section_id:passage.section_id}}:{})})});const data=await res.json();if(!res.ok)throw new Error(data.error||'Unable to answer.');setMessages(data.messages);setPassage(null);window.dispatchEvent(new Event(RESEARCH_CHAT_ANSWERED));}catch(e){setInput(current=>current||input);setError(e instanceof Error&&e.message&&!/fetch|JSON/i.test(e.message)?e.message:'The question couldn’t be answered. Check your connection and send it again.');}finally{setBusy(false);setAsked('');}}
 return <><button className={ui.secondary} onClick={()=>{dialog.current?.showModal();void load();}}>Ask</button><dialog ref={dialog} className={styles.dialog} aria-label="Ask about this research" onPointerDown={e=>{pressedBackdrop.current=e.target===e.currentTarget;}} onClick={e=>{if(pressedBackdrop.current&&e.target===e.currentTarget)e.currentTarget.close();}}><header><div><h2>Ask about this research</h2><p>Answers use the selected run and its sources.</p></div><button aria-label="Close chat" onClick={()=>dialog.current?.close()}><X size={20}/></button></header>
  <div ref={list} className={styles.messages} aria-live="polite">{loading&&!messages.length?<InlineLoading label="Loading the conversation" lines={3}/>:null}{loadFailed?<p className={styles.notice} role="alert">The conversation couldn’t be loaded. <button type="button" className={ui.textLink} onClick={()=>void load()}>Try again</button></p>:null}{!messages.length&&!loading&&!loadFailed&&!asked&&<p className={styles.empty}>What would you like to understand?<br/>Try “What drives the base-case valuation?”</p>}{messages.map((m,i)=><div key={i} className={styles.message} data-role={m.role}><strong>{m.role==='user'?'You':'Research assistant'}</strong>
   {m.passage?.quote&&<blockquote className={styles.quote}>{m.passage.section_title?<small>{m.passage.section_title}</small>:null}{m.passage.quote}</blockquote>}
   <p>{m.content}</p>{m.evidence_ids?.map((id:string)=>{const source=evidence.find(e=>e.id===id);const url=safeUrl(source?.url);return url?<a key={id} href={url} target="_blank" rel="noreferrer">{source?.source_title}</a>:null;})}
   {m.proposals?.map((p:Row,j:number)=><details key={j}><summary>Proposed change: {p.title}</summary><p>{p.rationale}</p><p>{p.research_question}</p><small>Review this proposal before starting new research.</small></details>)}
   {Array.isArray(m.scenario_proposals)&&m.scenario_proposals.map((p:Row,j:number)=><div key={`s${j}`} className={styles.scenario}><span>Scenario: {String(p.name)}</span><p>{String(p.rationale)}</p>{workbenchHref&&<Link href={workbenchHref(`${i}.${j}`)} onClick={()=>dialog.current?.close()}>Try these numbers</Link>}</div>)}
  </div>)}{asked?<><div className={styles.message} data-role="user"><strong>You</strong><p>{asked}</p></div><InlineLoading label="Reading the research" lines={3}/></>:null}</div>
  {!enabled&&<p className={styles.notice}>AI chat is not enabled for this workspace. Your saved conversation is still available.</p>}{error&&<p role="alert" className={styles.notice}>{error}</p>}
  {passage&&<div className={styles.attached}><span>Asking about{passage.section_title?` “${passage.section_title}”`:' this passage'}</span><blockquote className={styles.quote}>{passage.quote}</blockquote><button type="button" onClick={()=>setPassage(null)}>Remove the passage</button></div>}
  <form onSubmit={send}><textarea ref={field} aria-label="Question about the research" placeholder={passage?'What would you like to know about this passage?':'Ask a question…'} value={input} onChange={e=>setInput(e.target.value)} maxLength={4000} disabled={busy||!enabled}/><button className={ui.primary} disabled={busy||!enabled||!input.trim()} aria-label="Send question"><ArrowUp size={20}/></button></form></dialog></>;
}
