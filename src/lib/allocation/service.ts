import { z } from "zod";
import { periodsPerYear, summarise, type Summary } from "@/lib/indicators/performance";
import { loadDailySeries, normalizeSymbol, type DailySeries, type SeriesLoader } from "@/lib/market-data/providers/yahoo-series";
import { monthsBefore } from "@/lib/market-data/price-series";
import { regimeSeries, type Regime } from "@/lib/markets/regime";
import { ApiError } from "@/lib/api/errors";
import { MAX_ASSETS, REBALANCE, simulate, targetWeights, type Panel, type Slot } from "./engine";
import { walkForward, type FitOptions, type Window } from "./optimise";

const symbol = z.string().max(30).transform((s, ctx) => {
  const ok = normalizeSymbol(s);
  if (!ok || ok === "CASH") { ctx.addIssue({ code: "custom", message: "Use the symbol as Yahoo Finance writes it." }); return z.NEVER; }
  return ok;
});
const weight = z.number().min(0).max(1);
const shift = z.number().min(-1).max(1);
const shifts = z.object({ rising: shift, falling: shift, sideways: shift });

export const allocationRequest = z.object({
  assets: z.array(z.object({ symbol, base: weight, shifts })).min(1).max(MAX_ASSETS),
  cash: z.object({ base: weight, shifts }),
  rebalance: z.enum(REBALANCE).default("monthly"),
  proxy: symbol.default("^GSPC"),
  years: z.number().int().min(1).max(15).default(10),
  optimise: z.boolean().default(false),
}).refine((r) => new Set(r.assets.map((a) => a.symbol)).size === r.assets.length, "Each symbol can appear once.")
  .refine((r) => r.assets.reduce((s, a) => s + a.base, r.cash.base) > 0, "Give at least one weight above zero.");
export type AllocationRequest = z.infer<typeof allocationRequest>;

export type AllocationLine = Summary & { key: "shifting" | "fitted" | "fixed" | "benchmark"; name: string; points: { day: string; value: number }[] };
export type AllocationResult = {
  from: string; to: string; days: number;
  symbols: string[];
  lines: AllocationLine[];
  today: { regime: Regime | null; weights: { symbol: string; weight: number }[] };
  walk_forward: { windows: Window[]; trials: number; cut: boolean } | null;
  notes: string[];
};

/** Inner join of the assets' own days, starting once the trend can be read. Nothing is filled backwards. */
export function buildPanel(assets: DailySeries[], proxy: DailySeries, from: string): Panel {
  const maps = assets.map((a) => new Map(a.bars.map((b) => [b.day, b.close])));
  const trend = regimeSeries(proxy.bars);
  const warm = trend.findIndex((r) => r !== null);
  if (warm < 0) return { days: [], prices: assets.map(() => []), regimes: [] };
  const first = proxy.bars[warm].day > from ? proxy.bars[warm].day : from;
  const days = assets[0].bars.map((b) => b.day).filter((d) => d >= first && maps.every((m) => m.has(d)));
  let j = warm;
  const regimes = days.map((day) => {
    while (j + 1 < proxy.bars.length && proxy.bars[j + 1].day <= day) j++;
    return trend[j];
  });
  return { days, prices: maps.map((m) => days.map((d) => m.get(d)!)), regimes };
}

/** The benchmark's last close on or before each day. */
function asOf(series: DailySeries, days: string[]): number[] | null {
  let j = -1;
  const out = days.map((day) => {
    while (j + 1 < series.bars.length && series.bars[j + 1].day <= day) j++;
    return j >= 0 ? series.bars[j].close : null;
  });
  return out.every((v) => v !== null) ? (out as number[]) : null;
}

const thin = <T,>(rows: T[]) => rows.filter((_, i) => i % 5 === 0 || i === rows.length - 1);

export async function runAllocation(request: AllocationRequest, deps: { load?: SeriesLoader; now?: Date; fit?: FitOptions } = {}): Promise<AllocationResult> {
  const load = deps.load ?? loadDailySeries, now = deps.now ?? new Date();
  const years = request.years + 1;
  const [assets, proxy, benchmark] = await Promise.all([
    Promise.all(request.assets.map((a) => load(a.symbol, { years }))),
    load(request.proxy, { years }),
    load("^GSPC", { years }).catch(() => null),
  ]);
  const panel = buildPanel(assets, proxy, monthsBefore(now.toISOString().slice(0, 10), request.years * 12));
  if (panel.days.length < 60) {
    const short = assets.map((a) => `${a.symbol} from ${a.bars[0]?.day ?? "never"}`).join(", ");
    throw new ApiError(`These share fewer than 60 trading days once the trend can be read (${short}).`, 422, "NOT_ENOUGH_HISTORY");
  }
  const slots: Slot[] = [...request.assets.map((a) => ({ base: a.base, shifts: a.shifts })), request.cash];
  const still = { rising: 0, falling: 0, sideways: 0 };
  const fixed = slots.map((s) => ({ base: s.base, shifts: still }));
  const periods = periodsPerYear(assets.every((a) => a.instrument_type === "CRYPTOCURRENCY"));
  const walked = request.optimise ? walkForward(panel, slots, request.rebalance, { periods, ...deps.fit }) : null;
  if (request.optimise && !walked) {
    throw new ApiError(`Fitting needs five years of shared history before the first test year; these share ${panel.days[0]} to ${panel.days.at(-1)}.`, 422, "NOT_ENOUGH_HISTORY");
  }
  const start = walked?.start ?? 0, days = panel.days.slice(start);
  const line = (key: AllocationLine["key"], name: string, values: number[]): AllocationLine => {
    const points = days.map((day, i) => ({ day, value: values[i] }));
    return { key, name, ...summarise(points, periods), points: thin(points) };
  };
  const lines: AllocationLine[] = [];
  if (walked) lines.push(line("fitted", "Fitted shifts", walked.simulation.values));
  lines.push(line("shifting", walked ? "Your shifts" : "Shifting mix", simulate(panel, () => slots, request.rebalance, { from: start }).values));
  lines.push(line("fixed", "Fixed mix", simulate(panel, () => fixed, request.rebalance, { from: start }).values));
  const index = benchmark && asOf(benchmark, days);
  if (index) lines.push(line("benchmark", "S&P 500", index.map((v) => v / index[0])));
  const names = [...request.assets.map((a) => a.symbol), "Cash"];
  const regime = panel.regimes.at(-1) ?? null;
  const notes = [
    `A trade costs ${5} basis points of what changes hands. Returns are each asset’s own, in its own currency, with dividends.`,
    ...(index ? ["The S&P 500 line is the price index, without dividends."] : ["The S&P 500 couldn’t be read, so it isn’t shown."]),
    ...(walked?.cut ? ["The fitting stopped at its time limit, so some years were searched less."] : []),
  ];
  return { from: days[0], to: days.at(-1)!, days: days.length, symbols: names, lines,
    today: { regime, weights: targetWeights(walked ? walked.windows.at(-1)!.slots : slots, regime).map((w, i) => ({ symbol: names[i], weight: w })) },
    walk_forward: walked ? { windows: walked.windows, trials: walked.trials, cut: walked.cut } : null, notes };
}
