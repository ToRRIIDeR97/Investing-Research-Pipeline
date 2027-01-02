"use client";
import { useEffect, useState } from "react";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { Answer, Checks, kit, LineChart, Score, SourceNote, type CheckItem, type Tone } from "@/components/kit/kit";
import { InlineLoading } from "@/components/ui/loading";
import { Card } from "@/components/ui/primitives";
import ui from "@/components/research-ui.module.css";
import type { QuantSnapshot } from "@/lib/api/quant";
import type { Check } from "@/lib/quality/checks";
import type { QualityReport } from "@/lib/quality/score";

const VERDICT: Record<string, [string, Tone]> = { Low: ["Fine", "good"], Medium: ["Watch", "caution"], High: ["High risk", "bad"], Severe: ["High risk", "bad"] };
const items = (checks: Check[]): CheckItem[] => checks.map((c) => {
  const [verdict, tone] = c.level ? VERDICT[c.level] : ["Not checked", "none" as Tone];
  return { key: c.key, name: c.name, value: c.value ?? "—", verdict, tone, why: c.level ? null : c.why };
});
const compact = (currency: string) => (v: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v) + (currency === "USD" ? "" : ` ${currency}`);

export function QualityTab({ s }: { s: QuantSnapshot }) {
  const [state, setState] = useState<{ ticker: string; report?: QualityReport; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/quality/${encodeURIComponent(s.ticker)}`, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        setState(r.ok && body ? { ticker: s.ticker, report: body } : { ticker: s.ticker, error: body?.error ?? "The statements couldn’t be read just now." });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ ticker: s.ticker, error: "The statements couldn’t be read just now." }); });
    return () => controller.abort();
  }, [s.ticker, attempt]);

  if (state?.ticker !== s.ticker) return <Card title="Quality"><InlineLoading label="Reading the statements" lines={4} /></Card>;
  const { report, error } = state;
  if (!report) return <Card title="Quality"><p className={ui.empty}>{error}</p>
    <button type="button" className={ui.secondary} onClick={() => { setState(null); setAttempt((n) => n + 1); }}>Try again</button></Card>;
  return <div className={kit.stack}>
    <Card>
      <Answer figure={<Score value={report.score} label="Red flags" low="Clean" high="Many red flags" />} title={report.headline}><p>{report.detail}</p></Answer>
      <SourceNote {...report.source} />
      <DocumentsPanel symbol={s.ticker} fromYahoo={report.source.origin === "yahoo"} />
    </Card>
    <Card title="Checks for every company" flush><Checks items={items(report.universal)} /></Card>
    {report.sector ? <Card title={report.sector.label} flush><Checks items={items(report.sector.checks)} /></Card> : null}
    <div className={kit.charts}>{report.charts.map((chart) => <Card key={chart.title} title={chart.title}><LineChart label={chart.title} series={chart.series} format={compact(report.currency)} height={200} /></Card>)}</div>
  </div>;
}
