"use client";
import { Card } from "@/components/ui/primitives";
import { InlineLoading } from "@/components/ui/loading";
import { Answer, Checks, DataTable, kit, Score, Stats, type Column, type Tone } from "@/components/kit/kit";
import ui from "@/components/research-ui.module.css";
import type { MarketRow, MarketsOverview } from "@/lib/markets/overview";
import { change, dayText, number, toneOf } from "./format";
import { useJson } from "./use-json";

const REGIME = { rising: "in an uptrend", falling: "in a downtrend", sideways: "moving sideways" } as const;
const fear = (vix: number) => (vix >= 40 ? "extreme fear" : vix >= 25 ? "a lot of fear" : vix >= 20 ? "some fear" : "little fear");
const LEVEL: Record<string, { verdict: string; tone: Tone }> = { green: { verdict: "Near past lows", tone: "good" }, yellow: { verdict: "Partway", tone: "caution" }, red: { verdict: "Not a low", tone: "none" } };

/** Best to worst, with bars from a shared zero line. Sectors without a figure go last. */
function Moves({ rows }: { rows: MarketRow[] }) {
  const sorted = [...rows].sort((a, b) => (b.months3 ?? -Infinity) - (a.months3 ?? -Infinity));
  const values = rows.map((r) => r.months3 ?? 0), lo = Math.min(0, ...values), span = Math.max(0, ...values) - lo || 1, zero = (-lo / span) * 100;
  return <ul className={kit.moves}>{sorted.map((r) => {
    const size = (Math.abs(r.months3 ?? 0) / span) * 100, tone = toneOf(r.months3);
    return <li key={r.symbol}><span>{r.name}</span>
      <span className={kit.moveBar} style={{ ["--zero" as string]: `${zero}%` }} aria-hidden="true">{size > 0 && <i data-tone={tone} style={{ left: `${tone === "bad" ? zero - size : zero}%`, width: `${size}%` }} />}</span>
      <b className={tone ? kit[tone] : undefined}>{change(r.months3)}</b></li>;
  })}</ul>;
}

const moved = (v: number | null) => <span className={toneOf(v) ? kit[toneOf(v)!] : undefined}>{change(v)}</span>;
const columns: Column<MarketRow>[] = [
  { key: "name", label: "Index", cell: (r) => <div className={kit.who}><span><b>{r.name}</b><small>{r.error ?? `${r.symbol}${r.last_day ? ` · ${dayText(r.last_day)}` : ""}`}</small></span></div> },
  { key: "last", label: "Last", cell: (r) => number(r.last) },
  { key: "day", label: "Day", cell: (r) => moved(r.day), sort: (r) => r.day },
  { key: "months3", label: "3 months", cell: (r) => moved(r.months3), sort: (r) => r.months3 },
  { key: "year1", label: "1 year", cell: (r) => moved(r.year1), sort: (r) => r.year1 },
  { key: "from_high", label: "From 52-week high", cell: (r) => change(r.from_high), sort: (r) => r.from_high },
];

const INDEX_FIRST = ["last", "day", "year1"];

export function Overview() {
  const { data, error, reload } = useJson<MarketsOverview>("/api/markets/overview");
  if (error) return <p className={ui.error} role="alert">{error}<button onClick={reload}>Try again</button></p>;
  if (!data) return <Card><InlineLoading label="Loading the markets" lines={4} /></Card>;
  const { regime, gauge, vix } = data;
  const failed = [...data.indices, ...data.sectors].filter((r) => r.error).length;
  const title = regime ? `The US market is ${REGIME[regime.regime]}${vix === null ? "." : ` and shows ${fear(vix)}.`}` : "The US market’s trend couldn’t be read.";
  return <div className={kit.stack}>
    {failed > 0 && <p className={ui.error} role="status">{failed} of {data.indices.length + data.sectors.length} series couldn’t be read, so parts of this page are missing.<button onClick={reload}>Try again</button></p>}
    <div className={kit.split}>
      <Card>
        <Answer figure={<Score value={gauge.score} label="Low-point gauge" low="Expensive, calm" high="Cheap, fearful" />} title={title}>
          <p>{gauge.score === null ? `No score: ${gauge.used} of 4 readings available, 2 needed.` : `From ${gauge.used} of 4 readings.`}</p>
        </Answer>
      </Card>
      <Card title="Trend">
        <Stats items={[
          { label: "S&P 500", value: regime ? regime.regime[0].toUpperCase() + regime.regime.slice(1) : "—", note: regime ? `since ${dayText(regime.since)}` : "Not enough data" },
          { label: "VIX", value: vix === null ? "—" : vix.toFixed(1), note: vix === null ? "Couldn’t be read" : undefined },
        ]} />
      </Card>
    </div>
    <Card title="Low-point readings" flush>
      <Checks items={gauge.readings.map((r) => ({ key: r.key, name: r.label, value: r.value === null ? "—" : number(r.value),
        ...(r.level ? LEVEL[r.level] : { verdict: "Not available", tone: "none" as Tone }) }))} />
    </Card>
    <div className={kit.split}>
    <Card title="Indices" flush><DataTable phoneFirst={INDEX_FIRST} label="Indices" columns={columns} rows={data.indices} rowKey={(r) => r.symbol} /></Card>
    <Card title="US sectors, last 3 months">
      <Moves rows={data.sectors} />
    </Card>
    </div>
  </div>;
}
