"use client";
import { useState } from "react";
import Link from "next/link";
import { BigNumber, Card } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { CompanyLogo } from "@/components/company/company";
import { Answer, DataTable, kit, LineChart, ShareBars, type Column } from "@/components/kit/kit";
import { quantHref } from "@/components/quant/quant-search";
import { change, dayText, percent, toneOf } from "@/components/markets/format";
import { send, useJson } from "@/components/markets/use-json";
import ui from "@/components/research-ui.module.css";
import type { PortfolioView } from "@/lib/portfolio/service";
import type { HoldingRow } from "@/lib/portfolio/value";
import { HoldingForm } from "./holding-form";
import { ImportCard } from "./import-card";
import { amountText, HIDDEN, plainText } from "./money";
import styles from "./portfolio.module.css";

const HOLDING_FIRST = ["worth", "gain"];
/** The research on a holding, else Quant for a share or fund. Bonds, cash and unresearched coins have neither. */
const holdingHref = (r: HoldingRow, research: Record<string, string>) => research[r.id] ? `/assets/${research[r.id]}/view` : ["Equity", "ETF"].includes(r.asset_class) ? quantHref(r.symbol) : null;
const CLASS_NAMES: Record<string, string> = { Equity: "Shares", ETF: "Funds (ETF)", Fund: "Funds", Bond: "Bonds", Crypto: "Crypto", Cash: "Cash", Other: "Other" };

export function HoldingsTab({ currency, hidden }: { currency: string; hidden: boolean }) {
  const { data, error, loading, reload } = useJson<PortfolioView>(`/api/portfolio?currency=${currency}`);
  const [panel, setPanel] = useState<{ kind: "form"; id: string | null } | { kind: "import" } | null>(null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const done = (text: string) => { setPanel(null); setMessage(text); setProblem(""); reload(); };
  async function remove(row: HoldingRow) {
    if (!window.confirm(`Remove ${row.symbol}? You can undo this under Activity.`)) return;
    try { done((await send<{ summary: string }>(`/api/portfolio/holdings/${row.id}`, "DELETE")).summary); }
    catch (err) { setProblem((err as Error).message); }
  }
  if (error) return <p className={ui.error} role="alert">{error}<button onClick={reload}>Try again</button></p>;
  if (!data) return <Card><InlineLoading label="Pricing your holdings" lines={4} /></Card>;

  const columns: Column<HoldingRow>[] = [
    { key: "name", label: "Holding", cell: (r) => <div className={kit.who}><CompanyLogo subject={{ name: r.name, ticker: r.symbol, kind: "equity" }} name={r.name} ticker={r.symbol} size={28} />
      <span><b>{((href) => (href ? <Link href={href}>{r.name}</Link> : r.name))(holdingHref(r, data.research))}</b><small>{r.symbol}{r.broker ? ` · ${r.broker}` : ""}</small></span></div>, sort: (r) => r.name },
    { key: "quantity", label: "Quantity", cell: (r) => (hidden ? HIDDEN : plainText(r.quantity)) },
    { key: "price", label: "Price", cell: (r) => r.price === null ? "—" : <span title={`${r.price_source}${r.price_day ? `, ${r.price_day}` : ""}`}>{plainText(r.price)} {r.currency}{r.price_source === "your price" ? "*" : ""}</span> },
    { key: "worth", label: "Worth", cell: (r) => r.worth === null ? <span className={kit.caution}>Not counted</span> : amountText(r.worth, data.currency, hidden), sort: (r) => (r.worth === null ? null : Number(r.worth)) },
    { key: "gain", label: "Gain", cell: (r) => <span className={toneOf(r.gain_share) ? kit[toneOf(r.gain_share)!] : undefined}>{change(r.gain_share)}</span>, sort: (r) => r.gain_share },
    { key: "share", label: "Share", cell: (r) => percent(r.share), sort: (r) => r.share },
    { key: "actions", label: "Change", cell: (r) => <span className={styles.rowActions}>
      <button type="button" className={ui.textLink} onClick={() => setPanel({ kind: "form", id: r.id })}>Edit<span className="sr-only"> {r.symbol}</span></button>
      <button type="button" className={ui.textLink} onClick={() => void remove(r)}>Remove<span className="sr-only"> {r.symbol}</span></button></span> },
  ];
  const editing = panel?.kind === "form" ? data.rows.find((r) => r.id === panel.id) ?? null : null;
  const yahooRates = [...new Set(data.rates.map((r) => r.source))];
  const gainWords = data.gain === null ? "Add every cost to see the gain."
    : Number(data.gain) >= 0 ? "on what you paid" : "below what you paid";
  return <div className={kit.stack}>
    {message && <p className={kit.note} role="status">{message}. You can undo it under Activity.</p>}
    {problem && <p className={ui.error} role="alert">{problem}</p>}
    {panel?.kind === "form" && <HoldingForm key={panel.id ?? "new"} holding={editing} onDone={done} onCancel={() => setPanel(null)} />}
    {panel?.kind === "import" && <ImportCard onDone={done} onCancel={() => setPanel(null)} />}
    {!data.rows.length ? panel ? null : <Card><p className={ui.empty}>No holdings yet.</p>
      <div className={styles.actions}><button type="button" className={ui.primary} onClick={() => setPanel({ kind: "form", id: null })}>Add holding</button><button type="button" className={ui.secondary} onClick={() => setPanel({ kind: "import" })}>Import CSV</button></div></Card>
    : <>
      <div className={kit.split}>
        <Card>
          <Answer figure={<BigNumber label="Worth today" value={amountText(data.total, data.currency, hidden)} />}
            title={data.gain === null ? gainWords : <><span className={toneOf(Number(data.gain)) ? kit[toneOf(Number(data.gain))!] : undefined}>{amountText(data.gain, data.currency, hidden, true)}</span> {gainWords}{data.gain_share === null ? "." : `, or ${percent(Math.abs(data.gain_share))}.`}</>}>
            <p>Cost at today’s exchange rates.{yahooRates.length ? ` Rates from ${yahooRates.join(" and ")}.` : ""}{loading ? " Updating…" : ""}</p>
          </Answer>
        </Card>
        <Card title="What you own">{data.classes.length ? <ShareBars items={data.classes.map((c) => ({ label: CLASS_NAMES[c.name] ?? c.name, share: c.share }))} /> : <p className={ui.empty}>Nothing could be priced.</p>}</Card>
      </div>
      {data.not_counted.length > 0 && <Card title={`Not counted (${data.not_counted.length})`}>
        <ul className={styles.notCounted}>{data.not_counted.map((n) => <li key={n.id}><b>{n.symbol}</b><span>{n.reason}</span></li>)}</ul>
        <p className={kit.note} style={{ marginTop: 12 }}>Left out of the total. Add your own price to include them.</p>
      </Card>}
      <Card title="Holdings" flush action={<><button type="button" className={ui.textLink} onClick={() => setPanel({ kind: "import" })}>Import CSV</button> <button type="button" className={ui.primary} onClick={() => setPanel({ kind: "form", id: null })}>Add holding</button></>}>
        <DataTable phoneFirst={HOLDING_FIRST} label="Holdings" columns={columns} rows={data.rows} rowKey={(r) => r.id} initialSort={{ key: "worth", dir: "desc" }} />
        <div className={kit.foot}><span>Yahoo Finance prices. * your own price.{data.rows.some((r) => r.note) ? ` ${data.rows.filter((r) => r.note).map((r) => `${r.symbol}: ${r.note}`).join(". ")}.` : ""}</span><a className={ui.textLink} href="/api/portfolio/export?format=csv">Download CSV</a></div>
      </Card>
      <Card title={`Value over time, ${data.currency}`}>
        {hidden ? <p className={ui.empty}>Hidden.</p> : data.snapshots.length < 2 ? <p className={ui.empty}>Not enough history yet.</p>
          : <><LineChart label="Portfolio value over time" format={(v) => Math.round(v).toLocaleString("en-US")} series={[
            { name: "Worth", points: data.snapshots.map((s) => ({ day: s.day, value: Number(s.value) })) },
            { name: "Cost", points: data.snapshots.map((s) => ({ day: s.day, value: s.cost === null ? null : Number(s.cost) })), dashed: true }]} />
            <p className={kit.note}>Since {dayText(data.snapshots[0].day)}. Includes money added or taken out, so not a return.</p></>}
      </Card>
    </>}
  </div>;
}
