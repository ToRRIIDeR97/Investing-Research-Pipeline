"use client";
import { useState } from "react";
import { Card } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { kit } from "@/components/kit/kit";
import ui from "@/components/research-ui.module.css";
import type { NewsReply } from "@/lib/markets/news";
import { useJson } from "./use-json";
import styles from "./markets.module.css";

const when = (at: string | null) => (at ? new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "time unknown");

export function News() {
  const [text, setText] = useState("");
  const [symbol, setSymbol] = useState("");
  const { data, error, reload } = useJson<NewsReply>(`/api/news${symbol ? `?symbol=${encodeURIComponent(symbol)}` : ""}`);
  return <div className={kit.stack}>
    <Card title="Which news">
      <form className={styles.form} onSubmit={(e) => { e.preventDefault(); setSymbol(text.trim().toUpperCase()); }}>
        <input className={styles.input} aria-label="Symbol for news" placeholder="A symbol, or leave empty for the whole market" value={text} onChange={(e) => setText(e.target.value)} maxLength={20} />
        <button type="submit" className={ui.primary}>Show news</button>
      </form>
    </Card>
    {error ? <p className={ui.error} role="alert">{error}<button onClick={reload}>Try again</button></p>
      : !data ? <Card><InlineLoading label="Loading headlines" lines={4} /></Card>
      : <>
        {data.unavailable.length > 0 && <p className={ui.error} role="status">{data.unavailable.join(" and ")} couldn’t be reached{data.items.length ? ", so some headlines may be missing" : ""}.<button onClick={reload}>Try again</button></p>}
        <Card title={data.symbol ? `News for ${data.symbol}` : "Market news"} flush>
          {data.items.length ? <ul className={styles.news}>{data.items.map((n) => <li key={n.url}>
            <a href={n.url} target="_blank" rel="noopener noreferrer nofollow">{n.title}</a>
            <p>{n.publisher} · {when(n.published)}{n.tickers.length ? ` · ${n.tickers.join(", ")}` : ""}</p>
          </li>)}</ul> : <p className={`${ui.empty} ${styles.pad}`}>No headlines right now.</p>}
        </Card>
      </>}
  </div>;
}
