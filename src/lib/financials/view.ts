import { bigMoney, formatPercent, formatValue } from "./format";
import { isRatio, lagOf, type DataSeries, type FinancialsEngine, type Mode } from "./metrics";
import type { SectionKey } from "./types";

export type TabKey = "summary" | "master" | SectionKey | "ratios";
export const TABS: { key: TabKey; label: string }[] = [
  { key: "summary", label: "Summary" }, { key: "master", label: "Master table" }, { key: "income", label: "Income" }, { key: "balance", label: "Balance sheet" },
  { key: "cash", label: "Cash flow" }, { key: "ratios", label: "Ratios" }, { key: "segments", label: "Segments" }, { key: "kpis", label: "KPIs" },
];
export const isTab = (value: string | null | undefined): value is TabKey => TABS.some((t) => t.key === value);
export const SHOW = ["Amounts", "Growth", "Share of total"] as const;
export type Show = (typeof SHOW)[number];
export type RowGroup = { name: string; ids: string[]; worked: boolean };

const EXTRA: Record<"company" | "bank", Record<SectionKey, [string, string[]][]>> = {
  company: {
    income: [["Margins", ["Gross margin", "EBITDA margin", "Operating margin", "Net margin", "Research and development share of revenue", "Selling, general and administrative share of revenue", "Sales and marketing share of revenue", "Effective tax rate"]],
      ["Growth on last year", ["Revenue growth", "Gross profit growth", "Operating income growth", "Net income growth", "Earnings per share growth"]]],
    balance: [["Debt and cash", ["Total debt", "Cash and investments", "Net debt", "Working capital", "Debt to equity", "Current ratio"]], ["Per share", ["Book value per share", "Cash and investments per share", "Net cash per share"]]],
    cash: [["Free cash flow", ["Free cash flow", "Free cash flow after stock pay", "Free cash flow per share", "Free cash flow margin", "Free cash flow to net income", "Free cash flow growth"]], ["Returned to shareholders", ["Dividends and buybacks", "Share of free cash flow returned", "Total yield"]]],
    segments: [], kpis: [],
  },
  bank: {
    income: [["Margins and costs", ["Net margin", "Pre-tax margin", "Efficiency ratio", "Net interest income share of revenue", "Sales and marketing share of revenue", "Technology share of revenue", "Stock pay share of revenue"]],
      ["Growth on last year", ["Revenue growth", "Net interest income growth", "Noninterest income growth", "Running costs growth", "Net income growth"]]],
    balance: [["Bank strength", ["Deposits to assets", "Equity to assets", "Tangible equity to tangible assets", "Tangible book value", "Debt to equity", "Cash and securities to deposits"]], ["Per share", ["Book value per share", "Tangible book value per share", "Deposits per share"]]],
    cash: [], segments: [], kpis: [],
  },
};
const CHARTED: Record<"company" | "bank", Record<Exclude<TabKey, "summary">, string[]>> = {
  company: { master: ["l:rev", "l:ni"], income: ["l:rev", "l:ni", "l:eps"], balance: ["m:Cash and investments", "m:Total debt", "l:eq"], cash: ["l:ocf", "m:Free cash flow", "l:bb"], ratios: ["m:Return on invested capital", "m:Price to earnings", "m:Free cash flow margin"], segments: [], kpis: [] },
  bank: { master: ["l:rev", "l:ni"], income: ["l:rev", "l:nii", "l:ni"], balance: ["l:dep", "l:lhs", "l:eq"], cash: ["l:ocf", "l:cdep", "l:capex"], ratios: ["m:Return on tangible equity", "m:Price to tangible book", "m:Efficiency ratio"], segments: [], kpis: [] },
};

export function defaultCharts(engine: FinancialsEngine, tab: TabKey): string[] {
  if (tab === "summary" || tab === "segments" || tab === "kpis") return [];
  return CHARTED[engine.data.template][tab].filter((id) => engine.available(id));
}

export function groupsOf(engine: FinancialsEngine, tab: SectionKey | "ratios"): RowGroup[] {
  if (tab === "ratios") return engine.groups.map((g) => ({ name: g.name, ids: g.metrics.map((x) => `m:${x.name}`), worked: true }));
  const out: RowGroup[] = [];
  for (const row of engine.sections[tab]) {
    if (row.heading || !out.length) out.push({ name: row.heading ?? "Statement", ids: [], worked: false });
    out[out.length - 1].ids.push(`l:${row.key}`);
  }
  return [...out, ...EXTRA[engine.data.template][tab].map(([name, ids]) => ({ name, ids: ids.map((id) => `m:${id}`), worked: true }))];
}

export function shownAs(engine: FinancialsEngine, tab: SectionKey | "ratios", series: DataSeries, mode: Mode, show: Show): DataSeries {
  if (show === "Amounts" || !series.filed) return series;
  if (show === "Growth") return { ...series, unit: "pct", values: growthRow(series, mode) };
  if (series.unit !== "money") return { ...series, values: series.values.map(() => null) };
  const base = engine.line(mode, tab === "balance" ? "ta" : "rev");
  return { ...series, unit: "pct", values: series.values.map((v, i) => (v === null || !base[i] ? null : v / base[i]!)) };
}

export function growthRow(series: DataSeries, mode: Mode) {
  const lag = lagOf(mode);
  return series.values.map((v, i) => { const before = series.values[i - lag]; return v === null || before === null || before === undefined || before <= 0 ? null : v / before - 1; });
}

export function firstVisible(engine: FinancialsEngine, mode: Mode, tab: TabKey, years: number | null): number {
  const total = engine.periods(mode).length, rows = tab === "segments" || tab === "kpis" ? engine.sections[tab] : [];
  const begun = rows.length ? Math.max(0, Math.min(...rows.map((r) => { const at = engine.line(mode, r.key).findIndex((v) => v !== null); return at < 0 ? total : at; }))) : 0;
  return Math.max(begun, years === null ? 0 : total - years * lagOf(mode));
}

export const canGrow = (series: DataSeries) => !isRatio(series.unit);

export type Answer = { question: string; answer: string; id: string; group: string; value: string };

export function summaryAnswers(engine: FinancialsEngine): Answer[] {
  const { data } = engine, out: Answer[] = [];
  const n = engine.now.bind(engine), pct = (v: number) => formatPercent(v), money = (v: number) => bigMoney(v, data.currency);
  const group = (name: string) => engine.groups.find((g) => g.metrics.some((x) => x.name === name))?.name ?? "";
  const add = (question: string, metric: string, answer: string | null) => {
    if (answer === null) return;
    const id = `m:${metric}`, unit = engine.series("a", id)?.unit ?? "pct";
    out.push({ question, answer, id, group: group(metric), value: formatValue(unit, n(metric), data.currency) });
  };
  const span = engine.hasQuarters ? "in the last 12 months" : "last year";
  const growth = n("Revenue growth"), long = ([[5, "five"], [3, "three"]] as const).map(([years, word]) => ({ rate: n(`Revenue, ${years}-year growth`), word })).find((x) => x.rate !== null);
  if (growth !== null) add("Is it growing?", "Revenue growth", `${growth > 0.1 ? "Yes, fast" : growth > 0.03 ? "Yes, steadily" : growth > 0 ? "Barely" : "No"}. Revenue ${growth < 0 ? "fell" : "rose"} ${pct(Math.abs(growth))} ${span}${long ? `, against ${pct(long.rate!)} a year over ${long.word} years` : ""}.`);
  const past = (metric: string) => engine.series("a", `m:${metric}`)?.values.slice(-10).filter((v): v is number => v !== null) ?? [];
  const yearAgo = (metric: string) => { const s = engine.series(engine.hasQuarters ? "l" : "a", `m:${metric}`)?.values ?? []; return s[s.length - 1 - (engine.hasQuarters ? 4 : 1)] ?? null; };
  const pricey = (metric: string, words: string) => {
    const now = n(metric), history = past(metric);
    if (now === null) return null;
    if (history.length < 4) return `It trades at ${formatValue("times", now)} ${words}.`;
    const beaten = history.filter((v) => v < now).length, part = beaten / history.length;
    return `${part >= 0.75 ? "Yes, against its own past" : part >= 0.4 ? "About usual for it" : "No, against its own past"}. It trades at ${formatValue("times", now)} ${words}, higher than ${beaten} of its last ${history.length} year-ends.`;
  };
  const diluted = () => { const v = n("Change in share count"); return v === null ? null : v > 0.02 ? `Yes. The share count rose ${pct(v)} in a year.` : v < -0.002 ? `No, the opposite. The share count fell ${pct(-v)} in a year.` : "Not really. The share count barely moved in a year."; };

  if (data.template === "bank") {
    const roe = n("Return on tangible equity");
    add("Is it a profitable bank?", "Return on tangible equity", roe === null ? null : `${roe > 0.15 ? "Yes" : roe > 0.08 ? "Reasonably" : roe > 0 ? "Only modestly" : "No"}. It earns ${pct(roe)} a year on tangible equity.`);
    const cost = n("Efficiency ratio"), costThen = yearAgo("Efficiency ratio");
    add("Are costs under control?", "Efficiency ratio", cost === null ? null : `${costThen === null ? "" : cost < costThen - 0.005 ? "Improving. " : cost > costThen + 0.005 ? "Getting worse. " : "Steady. "}Running costs take ${Math.round(cost * 100)} cents of each dollar of revenue${costThen === null ? "" : `, from ${Math.round(costThen * 100)} a year ago`}.`);
    const deposits = n("Deposits to assets"), price = n("Cost of deposits");
    add("Is it well funded?", "Deposits to assets", deposits === null ? null : `${deposits > 0.6 ? "Mostly by deposits, which cover" : "Deposits cover"} ${pct(deposits)} of assets${price === null ? "" : ` and cost ${pct(price)} a year`}.`);
    const equity = n("Equity to assets"), then = yearAgo("Equity to assets");
    add("Is it financially safe?", "Equity to assets", equity === null ? null : `${then === null ? "" : equity < then - 0.002 ? "The cushion is shrinking. " : equity > then + 0.002 ? "The cushion is growing. " : "The cushion is steady. "}Equity is ${pct(equity)} of assets${then === null ? "" : `, from ${pct(then)} a year ago`}.`);
    add("Is it expensive?", "Price to tangible book", pricey("Price to tangible book", "tangible book value"));
    add("Are shareholders being diluted?", "Change in share count", diluted());
    return out;
  }
  const margin = n("Operating margin");
  add("Is it a good business?", "Operating margin", margin === null ? null : margin > 0 ? `${margin > 0.2 ? "Yes" : margin > 0.08 ? "Decent" : "The margin is thin"}. It keeps ${Math.round(margin * 100)} cents of each dollar of sales as operating profit.` : "Not yet. It loses money on its operations.");
  const roic = n("Return on invested capital"), roe = n("Return on equity");
  if (roic !== null) add("Does it use money well?", "Return on invested capital", `${roic > 0.2 ? "Very" : roic > 0.1 ? "Yes" : "Not especially"}. It earns ${pct(roic)} a year on the capital invested in it.`);
  else add("Does it use money well?", "Return on equity", roe === null ? null : `${roe > 0.15 ? "Yes" : "Not especially"}. It earns ${pct(roe)} a year on shareholders' equity.`);
  add("Is it expensive?", "Price to earnings", pricey("Price to earnings", "earnings"));
  const net = n("Net debt");
  add("Is it financially safe?", "Net debt", net === null ? null : net < 0 ? `Yes. Cash and investments beat debt by ${money(-net)}.` : `${(n("Net debt to EBITDA") ?? 9) < 2 ? "Yes. " : ""}It owes ${money(net)} more than it holds in cash and investments${n("Net debt to EBITDA") === null ? "" : `, ${formatValue("times", n("Net debt to EBITDA"))} a year's EBITDA`}.`);
  const real = n("Free cash flow to net income");
  add("Is the profit real cash?", "Free cash flow to net income", real === null ? null : `${real > 0.9 ? "Yes" : real > 0.6 ? "Mostly" : "Not fully"}. Free cash flow was ${pct(real)} of net income.`);
  const back = n("Dividends and buybacks"), yields = n("Total yield");
  add("What do shareholders get back?", "Dividends and buybacks", back === null ? null : back > 0 ? `${money(back)} in dividends and buybacks${yields === null ? "" : `, a ${pct(yields)} yield at today's price`}.` : `Nothing yet. It paid no dividends and bought back no shares ${span}.`);
  add("Are shareholders being diluted?", "Change in share count", diluted());
  const cycle = n("Cash conversion cycle");
  add("Does it run efficiently?", "Cash conversion cycle", cycle === null ? null : cycle < 0 ? `Yes. It collects cash ${Math.abs(Math.round(cycle))} days before it pays suppliers.` : `It waits ${Math.round(cycle)} days between paying suppliers and collecting cash.`);
  return out;
}

const KEY = {
  company: ["Market value", "Price to earnings", "EV to EBITDA", "Free cash flow yield", "Revenue growth", "Net margin", "Return on equity", "Net debt"],
  bank: ["Market value", "Price to earnings", "Price to tangible book", "Net margin", "Revenue growth", "Return on equity", "Efficiency ratio", "Deposits to assets"],
};
export const keyFigures = (engine: FinancialsEngine) => KEY[engine.data.template].map((name) => ({ name, id: `m:${name}`, value: formatValue(engine.series("a", `m:${name}`)?.unit ?? "pct", engine.now(name), engine.data.currency) }));
