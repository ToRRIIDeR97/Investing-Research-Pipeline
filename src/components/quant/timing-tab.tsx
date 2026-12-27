"use client";
import { useState } from "react";
import { Card, Segmented } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { Answer, kit, LineChart, Score, Stats } from "@/components/kit/kit";
import { change, dayText, percent, ratio } from "@/components/markets/format";
import { useJson } from "@/components/markets/use-json";
import ui from "@/components/research-ui.module.css";
import type { QuantSnapshot } from "@/lib/api/quant";
import type { TimingReport } from "@/lib/timing/analyse";

const RANGES = ["3M", "1Y", "5Y"] as const;
const DAYS: Record<(typeof RANGES)[number], number> = { "3M": 63, "1Y": 252, "5Y": 1260 };
const PATTERN_NAMES = { double_bottom: "Double bottom", inverse_head_shoulders: "Inverse head and shoulders", bullish_divergence: "Price lower, momentum higher", capitulation: "Heavy selling in one day" };

function headline(depth: TimingReport["depth"]): string {
  if (!depth) return "There isn’t enough price history to describe its falls.";
  const down = percent(depth.current, 0);
  if (depth.current < 0.1) return `${depth.current < 0.005 ? "At its last high" : `Down ${down} from its last high`}, less than a 10% fall.`;
  if (depth.score === null || !depth.usual) return `Down ${down} from its last high. It has too few past falls to compare.`;
  const share = depth.current / depth.usual;
  const words = share < 0.45 ? "less than half" : share < 0.6 ? "about half" : share < 0.72 ? "about two thirds" : share < 0.9 ? "most" : share <= 1.1 ? "about all" : "more than";
  return `Down ${down} from its last high, ${words} of its usual fall.`.replace("more than of", "more than");
}

export function TimingTab({ s }: { s: QuantSnapshot }) {
  const { data, error, reload } = useJson<TimingReport>(`/api/timing/${encodeURIComponent(s.ticker)}`);
  const [range, setRange] = useState<(typeof RANGES)[number]>("1Y");
  if (error) return <Card title="Timing"><p className={ui.error} role="alert">{error}<button onClick={reload}>Try again</button></p></Card>;
  if (!data) return <Card title="Timing"><InlineLoading label="Reading the price history" lines={3} /></Card>;
  if (!data.bars) return <Card title="Timing"><p className={ui.empty}>Yahoo Finance has no completed trading days for {s.ticker}.</p></Card>;
  const shown = data.chart.slice(-DAYS[range]);
  const price = (v: number) => (v >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(v >= 10 ? 1 : 2));
  const { depth, turnaround: turn, top } = data;
  return <div className={kit.stack}>
    <Card>
      <Answer figure={<Score value={depth?.score ?? null} label="Depth of the current fall against past falls" low="Not a low" high="Deep low" />} title={headline(depth)}>
        <p>{depth?.usual ? `Its ${depth.past_falls} finished falls of 10% or more since ${dayText(data.from)} averaged ${percent(depth.usual, 0)}.` : "No finished fall of 10% or more in this history."} This describes history; it doesn’t predict a low.</p>
      </Answer>
    </Card>
    <Card title="Price and averages" action={<Segmented label="Chart range" options={RANGES} value={range} onChange={setRange} />}>
      <LineChart label={`${s.ticker} closing price and averages`} format={price} series={[
        { name: "Price", points: shown.map((p) => ({ day: p.day, value: p.close })) },
        { name: "50-day average", points: shown.map((p) => ({ day: p.day, value: p.average50 })), dashed: true },
        { name: "200-day average", points: shown.map((p) => ({ day: p.day, value: p.average200 })) },
      ]} />
      <p className={kit.note}>Yahoo Finance daily closes, adjusted for splits and dividends, to {dayText(data.as_of)}.</p>
    </Card>
    <div className={kit.pair}>
      <Card title="Momentum">
        <Stats items={[
          { label: "RSI, 14 days", value: data.rsi === null ? "—" : data.rsi.toFixed(0), note: "30 or less is oversold, 70 or more overbought" },
          { label: "MACD", value: ratio(data.macd?.value), note: data.macd ? (data.macd.value > data.macd.signal ? "Above its signal line" : "Below its signal line") : "Not enough history" },
          { label: "Stretched after a run", value: top.score === null ? "—" : `${Math.round(top.score)} / 100`, note: top.score === null ? "Needs 50 trading days" : "Higher looks more like past tops" },
          { label: "Turnaround signs", value: turn.score === null ? "—" : `${Math.round(turn.score)} / 100`, note: turn.score === null ? "Needs about 13 months of prices" : `${turn.label}. 80 is the most it can reach.` },
        ]} />
        {turn.parts && <p className={kit.note} style={{ marginTop: 14 }}>Three-month change {change(turn.parts.three_month_change / 100)}; range tightness {(turn.parts.consolidation * 100).toFixed(0)} of 100.</p>}
      </Card>
      <Card title="Patterns">
        {data.patterns.length || data.breakouts.length || data.tight_range ? <ul className={kit.bars}>
          {data.tight_range && <li><span>Tight trading range</span><span>{dayText(data.tight_range.start)} to {dayText(data.tight_range.end)}</span></li>}
          {data.breakouts.map((b) => <li key={`b${b.day}`}><span>Broke {b.direction === "up" ? "above" : "below"} a tight range</span><span>{dayText(b.day)}</span></li>)}
          {data.patterns.map((p) => <li key={`${p.type}${p.day}`}><span>{PATTERN_NAMES[p.type]}</span><span>{dayText(p.day)}</span></li>)}
        </ul> : <p className={ui.empty} style={{ padding: 0 }}>No double bottom, breakout or tight range in the last six months.</p>}
        <p className={kit.note} style={{ marginTop: 14 }}>Each date is the day the pattern could first be seen.</p>
      </Card>
    </div>
  </div>;
}
