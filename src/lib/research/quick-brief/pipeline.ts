import { runResearchAgent, ResearchAgentRunError, UNTRUSTED_DATA_RULE } from "@/lib/agent-harness/runner";
import { resolveTaskEffort, supportsThinkingOff, type ResearchAgentName } from "@/lib/agent-harness/registry";
import { calculateCost } from "@/lib/agent-harness/telemetry";
import type { AgentOutputFormat, ModelProvider } from "@/lib/agent-harness/types";
import { buildQuantSnapshot, quantBriefModel } from "@/lib/api/quant";
import type { BriefValuer, QuantBrief } from "@/lib/quant/brief";
import { QuantInputError, type QuantInputs } from "@/lib/quant/inputs";
import { taskExecution } from "@/lib/research/model-tiering";
import { buildStockRating, type StockRating } from "@/lib/research/rating/build";
import { quotedIn, supported, unsupportedFigures, type Citable } from "./checks";
import { ANALYSIS_CONTRACT, CASH_CASES_CONTRACT, PAGE_CONTRACT, READ_CONTRACT, RETURN_CASES_CONTRACT,
  type AnalysisAnswer, type CasesAnswer, type PageAnswer, type Point, type ReadAnswer } from "./contracts";
import { loadBriefFilings, type BriefDocument, type BriefFetch, type BriefFilings, type BriefPassage } from "./filings";

export const BUDGET_MS = { total: 290_000, gather: 40_000, read: 70_000, analyse: 90_000, write: 60_000 };
export const READERS = 8;
const MAX_OUTPUT = { read: 3_000, reason: 14_000, write: 10_000 };
const PROMPT_CHARS_PER_TOKEN = 3;
const CASES = ["bear", "base", "bull"] as const;
const STEP_LABELS = { gather: "Fetch filings and prices", read: "Read the filings", analyse: "Business and risks", assume: "Valuation assumptions", write: "Write the page" } as const;

export type BriefStepKey = keyof typeof STEP_LABELS;
export type BriefStep = { key: BriefStepKey; label: string; status: "running" | "done" | "partial" | "unavailable"; seconds: number | null; reason: string | null };
export type BriefFact = { id: string; topic: string; text: string; quote: string; document_id: string; section: string };
export type BriefFigure = { id: string; text: string };
export type BriefCase = { growth: number | null; margin: number | null; return_on_equity: number | null; value: number; versus_price: number; why: string | null; cites: string[] };
export type QuickBriefResult = {
  version: 1; ticker: string; name: string; currency: string; price: number; price_day: string;
  first_look: Pick<QuantBrief, "status" | "reason" | "verdict" | "implied" | "discount_rate" | "rate_basis" | "gaps">;
  documents: BriefDocument[]; facts: BriefFact[]; figures: BriefFigure[];
  analysis: AnalysisAnswer | null;
  valuation: { kind: BriefValuer["kind"]; discount_rate: number; cases: Record<typeof CASES[number], BriefCase>; flags: string[] } | null;
  valuation_reason: string | null;
  rating: Pick<StockRating, "status" | "composite_grade" | "composite_label" | "confidence" | "data_quality"> & { reason: string | null };
  page: { view: Point | null; reasons: Point[]; risks: Point[]; would_change: Point[] } | null;
  dropped: number; notes: string[]; steps: BriefStep[]; seconds: number; model: string | null;
};
export type BriefBudget = { limit: number; spent: number; reserved: number };
export type QuickBriefDeps = {
  load: (ticker: string) => Promise<QuantInputs>;
  budget: BriefBudget; provider?: ModelProvider; fetchImpl?: BriefFetch; now?: Date; limits?: Partial<typeof BUDGET_MS>;
  onStep?: (steps: BriefStep[]) => Promise<void> | void;
};

export const quickBriefBudgetUsd = () => { const n = Number(process.env.QUICK_BRIEF_BUDGET_USD); return Number.isFinite(n) && n > 0 ? n : 1; };

class BudgetError extends Error {}
class LateError extends Error {}

function plainReason(error: unknown): string {
  if (error instanceof BudgetError) return "The brief's spending cap was reached.";
  if (error instanceof LateError) return "It ran out of time.";
  const kind = error instanceof ResearchAgentRunError ? error.attempts?.at(-1)?.errorCategory : null;
  if (kind === "provider_timeout" || kind === "cancellation") return "It ran out of time.";
  if (kind === "schema_validation" || kind === "malformed_stream" || kind === "output_exhausted") return "The model's answer was incomplete or didn't have the required form.";
  if (kind === "rate_limit") return "The model service was over its rate limit.";
  if (kind === "authentication") return "The model service refused the API key.";
  return "The model call failed.";
}

const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new LateError("late")), Math.max(1, ms)); })]).finally(() => clearTimeout(timer));
};

const COMMON_RULES = [
  "Return exactly one JSON object and nothing else.",
  UNTRUSTED_DATA_RULE,
  "Use only the packet. Never add a number, name or event it doesn't contain, and never calculate a new number.",
  "Write short, plain sentences a non-specialist understands, and keep each text under 350 characters. Don't mention the packet, passages, ids or this process in the text.",
];
const CITE_RULE = "cites lists the ids of the facts (F…) and figures (C…) that support the text. Every number in the text must appear in an item you cite, with the same value and unit; otherwise leave the number out. Text without support is deleted.";

function promptFor(contract: AgentOutputFormat, rules: string[]) {
  return (packet: Record<string, unknown>) => ["Quick company brief.", "", ...COMMON_RULES, ...rules,
    `Required top-level keys: ${contract.requiredKeys.join(", ")}.`, `JSON schema: ${JSON.stringify(contract.schema)}`, "", "Task packet:", JSON.stringify(packet)].join("\n");
}

type Call = { agent: ResearchAgentName; tier: "cheap" | "mid"; stage: string; title: string; contract: AgentOutputFormat; packet: Record<string, unknown>; rules: string[]; maxOutput: number; timeoutMs: number; quick?: boolean };

async function modelCall<T>(input: Call, context: { deps: QuickBriefDeps; scope: string; signal: AbortSignal; onModel: (model: string) => void }): Promise<T> {
  const { deps, scope, signal } = context, { budget } = deps;
  const execution = taskExecution({ agentName: input.agent, modelTier: input.tier, stageKey: input.stage });
  const thinkingOff = input.quick && supportsThinkingOff(process.env.RESEARCH_MODEL_PROVIDER, execution.model, process.env.RESEARCH_MODEL_BASE_URL);
  const effort = thinkingOff ? undefined : resolveTaskEffort({ tier: input.tier, stageKey: input.stage, stageDefault: "low" });
  const maxOutputTokens = input.quick && !thinkingOff ? input.maxOutput * 3 : input.maxOutput;
  const prompt = promptFor(input.contract, input.rules);
  const reserve = calculateCost(execution.model, Math.ceil(prompt(input.packet).length / PROMPT_CHARS_PER_TOKEN), maxOutputTokens, {}, "peak");
  if (input.timeoutMs < 1_000 || signal.aborted) throw new LateError("late");
  if (budget.spent + budget.reserved + reserve > budget.limit) throw new BudgetError("budget");
  budget.reserved += reserve;
  try {
    const result = await runResearchAgent<T>({
      agentName: input.agent, title: input.title, taskPacket: input.packet, outputFormat: input.contract, promptFactory: prompt, model: execution.model, fallbackModel: null,
      cacheScope: scope, signal, ...(deps.provider ? { provider: deps.provider } : {}),
      policy: { totalTimeoutMs: input.timeoutMs, inactivityTimeoutMs: input.timeoutMs, maxAttempts: 1, maxRepairAttempts: 0, maxOutputTokens,
        ...(thinkingOff ? { thinking: "off" as const } : effort ? { effort } : {}) },
      hooks: { onAttemptComplete: (attempt) => { budget.spent += Number(attempt.costUsd ?? 0) || 0; context.onModel(attempt.model); } },
    });
    return result.structured;
  } finally {
    budget.reserved -= reserve;
  }
}

const pct = (value: number) => `${value < 0 ? "-" : ""}${Math.abs(value * 100).toFixed(1)}%`;

export function codeFigures(brief: QuantBrief, price: number, currency: string): BriefFigure[] {
  const lines: string[] = [];
  const money = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 0 })} million ${currency}`;
  for (const period of brief.periods) {
    const parts = [period.revenue !== null && `revenue ${money(period.revenue)}`, period.growth !== null && `revenue growth ${pct(period.growth)}`,
      period.margin !== null && `${brief.margin_label.toLowerCase()} ${pct(period.margin)}`, period.net_income !== null && `net income ${money(period.net_income)}`,
      period.free_cash_flow !== null && `free cash flow ${money(period.free_cash_flow)}`].filter(Boolean);
    if (parts.length) lines.push(`${period.label}: ${parts.join(", ")}.`);
  }
  if (brief.net_cash !== null) lines.push(`${brief.net_cash < 0 ? "Net debt" : "Net cash"}: ${money(Math.abs(brief.net_cash))}.`);
  lines.push(`Share price: $${price.toFixed(2)} (${currency}).${brief.market_cap !== null ? ` Market value: ${money(brief.market_cap)}.` : ""}`);
  if (brief.implied) lines.push(`${brief.verdict.title}. ${brief.verdict.line}`);
  lines.push(...brief.signals.map((signal) => signal.text));
  return lines.map((text, i) => ({ id: `C${i + 1}`, text: text.replace(/−/g, "-") }));
}

function batches(passages: BriefPassage[]): BriefPassage[][] {
  const count = Math.min(READERS, Math.ceil(passages.length / 4)), size = Math.ceil(passages.length / Math.max(1, count));
  return Array.from({ length: count }, (_, i) => passages.slice(i * size, (i + 1) * size)).filter((batch) => batch.length);
}

function acceptedFacts(answers: { batch: BriefPassage[]; answer: ReadAnswer }[]): { facts: BriefFact[]; dropped: number } {
  const facts: BriefFact[] = [], seen = new Set<string>();
  let dropped = 0;
  for (const { batch, answer } of answers) for (const fact of answer.facts) {
    const passage = [...batch.filter((item) => item.id === fact.passage_id), ...batch].find((item) => quotedIn(fact.quote, item.text)), key = fact.statement.toLowerCase().replace(/\W+/g, " ").trim();
    if (!passage || unsupportedFigures(fact.statement, [passage.text]).length) { dropped++; continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push({ id: `F${facts.length + 1}`, topic: fact.topic, text: fact.statement, quote: fact.quote, document_id: passage.document_id, section: passage.section });
  }
  return { facts, dropped };
}

export function valueCases(answer: CasesAnswer, valuer: BriefValuer, price: number, rate: number, citable: Map<string, Citable>):
  { valuation: NonNullable<QuickBriefResult["valuation"]> | null; reason: string | null; dropped: number } {
  const flags: string[] = [];
  let dropped = 0;
  const cases = Object.fromEntries(CASES.map((name) => {
    const item = answer[name], growth = item.revenue_growth ?? null, margin = item.operating_margin ?? null, earned = item.return_on_tangible_equity ?? null;
    const raw = valuer.kind === "cash_flow" ? valuer.value(growth!, margin!) : valuer.value(earned!);
    const own = [growth, margin, earned].flatMap((value) => value === null ? [] : [pct(value)]).join(", ");
    const cites = [...new Set(item.cites)].filter((id) => citable.has(id));
    const sound = cites.length > 0 && !unsupportedFigures(item.why, [own, ...cites.map((id) => citable.get(id)!.text)]).length;
    if (!sound) { dropped++; flags.push(`The ${name} case's reasoning wasn't supported by the filings, so it isn't shown.`); }
    const value = Math.max(0, raw);
    return [name, { growth, margin, return_on_equity: earned, value, versus_price: value / price - 1, why: sound ? item.why : null, cites: sound ? cites : [] } satisfies BriefCase];
  })) as Record<typeof CASES[number], BriefCase>;
  const values = CASES.map((name) => cases[name].value);
  if (!values.every(Number.isFinite)) return { valuation: null, reason: "The assumptions don't give a usable value.", dropped };
  if (!(values[0] < values[1] && values[1] < values[2])) return { valuation: null, reason: "The model's three cases don't run from worse to better, so no value is given.", dropped };
  if (!cases.base.why) return { valuation: null, reason: "The filings don't support the reasoning behind the base case, so no value is given.", dropped };
  if (valuer.kind === "cash_flow") {
    const { growth, margins, margin } = valuer.start, fastest = Math.max(...growth), widest = Math.max(margin, ...margins);
    if (growth.length && cases.base.growth! > fastest + 0.05) flags.push(`The base case grows faster (${pct(cases.base.growth!)}) than the company has recently (${pct(fastest)}).`);
    if (cases.base.margin! > widest + 0.05) flags.push(`The base case needs a margin of ${pct(cases.base.margin!)}, above anything in recent years (${pct(widest)}).`);
  } else if (valuer.start.returns.length && cases.base.return_on_equity! > Math.max(...valuer.start.returns) + 0.05) {
    flags.push(`The base case earns ${pct(cases.base.return_on_equity!)} on tangible equity, well above the last 12 months (${pct(Math.max(...valuer.start.returns))}).`);
  }
  return { valuation: { kind: valuer.kind, discount_rate: rate, cases, flags }, reason: null, dropped };
}

const money = (value: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);

export async function runQuickBrief(ticker: string, briefId: string, deps: QuickBriefDeps): Promise<QuickBriefResult> {
  const limits = { ...BUDGET_MS, ...deps.limits }, started = Date.now(), now = deps.now ?? new Date();
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), limits.total);
  const left = (limit: number) => Math.min(limit, started + limits.total - Date.now());
  const steps: BriefStep[] = [];
  let model: string | null = null;
  const context = { deps, scope: `quick-brief:${briefId}`, signal: abort.signal, onModel: (used: string) => { model ??= used; } };
  const publish = async () => { try { await deps.onStep?.(steps.map((item) => ({ ...item }))); } catch { return; } };
  const step = async <T>(key: BriefStepKey, work: () => Promise<{ value: T; partial?: string | null }>): Promise<T | null> => {
    const entry: BriefStep = { key, label: STEP_LABELS[key], status: "running", seconds: null, reason: null }, from = Date.now();
    steps.push(entry);
    await publish();
    try {
      const { value, partial } = await work();
      entry.status = partial ? "partial" : "done";
      entry.reason = partial ?? null;
      return value;
    } catch (error) {
      entry.status = "unavailable";
      entry.reason = error instanceof UnavailableError ? error.message : plainReason(error);
      return null;
    } finally {
      entry.seconds = Number(((Date.now() - from) / 1000).toFixed(1));
      await publish();
    }
  };

  try {
    let gathered: { inputs: QuantInputs; filings: BriefFilings } | null = null;
    let loadError: unknown = null;
    await step("gather", async () => {
      try {
        gathered = await within((async () => {
          const inputs = await deps.load(ticker);
          if (!inputs.cik) throw new UnavailableError("The brief reads SEC filings, and this company doesn't file with the SEC.");
          return { inputs, filings: await loadBriefFilings({ cik: inputs.cik, now, fetchImpl: deps.fetchImpl, signal: abort.signal }) };
        })(), left(limits.gather));
      } catch (error) {
        if (!(error instanceof LateError || error instanceof UnavailableError || error instanceof QuantInputError)) console.error("Quick brief inputs failed:", error instanceof Error ? error.message : String(error));
        loadError = error instanceof LateError ? new UnavailableError("Fetching the filings and prices ran out of time.") : error instanceof UnavailableError ? error : error instanceof QuantInputError ? new UnavailableError(error.message) : new UnavailableError("The filings or prices couldn't be fetched. Try again later.");
        throw loadError;
      }
      return { value: null, partial: gathered.filings.missing.join(" ") || null };
    });
    if (!gathered) throw loadError;
    const { inputs, filings } = gathered as { inputs: QuantInputs; filings: BriefFilings };
    if (!filings.passages.length) throw new UnavailableError(`There is nothing to read: no recent 10-K, 10-Q or earnings release was found. ${filings.missing.join(" ")}`.trim());

    const snapshot = buildQuantSnapshot(inputs, null, now), { brief, valuer } = quantBriefModel(inputs, snapshot.value, snapshot.trend);
    const price = snapshot.price, currency = snapshot.currency ?? "USD", company = { name: snapshot.name, ticker: snapshot.ticker, industry: snapshot.industry };
    const figures = codeFigures(brief, price, currency), titles = new Map(filings.documents.map((item) => [item.id, item.title]));
    let dropped = 0;

    const read = await step("read", async () => {
      const groups = batches(filings.passages);
      const settled = await Promise.allSettled(groups.map((batch) => modelCall<ReadAnswer>({
        agent: "source-reader", tier: "cheap", stage: "quick_brief_read", title: `Quick brief reading: ${company.ticker}`, contract: READ_CONTRACT, maxOutput: MAX_OUTPUT.read, timeoutMs: left(limits.read), quick: true,
        packet: { output_contract: "quick_brief_read", company, passages: batch.map((passage) => ({ id: passage.id, document: titles.get(passage.document_id), section: passage.section, text: passage.text })) },
        rules: ["Pick at most 8 facts from these passages that matter most to an investor: what changed recently and why, how the company makes money, what could go wrong, what management expects, and use of cash.",
          "statement is one plain sentence. quote is one short excerpt copied word for word from that one passage, 20 to 300 characters. Every number in the statement must be printed in that passage with the same unit. Skip boilerplate and generic risks any company could list."],
      }, context).then((answer) => ({ batch, answer }))));
      const answers = settled.flatMap((item) => item.status === "fulfilled" ? [item.value] : []);
      const failure = settled.find((item) => item.status === "rejected");
      if (!answers.length) throw failure?.reason ?? new Error("no answers");
      const accepted = acceptedFacts(answers);
      dropped += accepted.dropped;
      if (!accepted.facts.length) throw new UnavailableError("No statement could be matched to the filings' own words.");
      return { value: accepted.facts, partial: failure ? `${settled.length - answers.length} of ${settled.length} parts of the filings weren't read. ${plainReason(failure.reason)}` : null };
    });
    if (!read) throw new UnavailableError(`The filings couldn't be read. ${steps.at(-1)!.reason}`);
    const facts = read;
    const citable = new Map<string, Citable>([...facts.map((fact) => ({ id: fact.id, text: `${fact.text} ${fact.quote}` })), ...figures].map((item) => [item.id, item]));
    const evidence = { company, facts: facts.map((fact) => ({ id: fact.id, topic: fact.topic, source: titles.get(fact.document_id), text: fact.text, quote: fact.quote })), figures };

    let valuation: QuickBriefResult["valuation"] = null, valuationReason: string | null = valuer ? "The valuation assumptions weren't available." : brief.implied ? null : brief.verdict.line;
    const analysing = step("analyse", async () => {
      const answer = await modelCall<AnalysisAnswer>({ agent: "asset-analyst", tier: "mid", stage: "quick_brief_analysis", title: `Quick brief business and risks: ${company.ticker}`,
        contract: ANALYSIS_CONTRACT, maxOutput: MAX_OUTPUT.reason, timeoutMs: left(limits.analyse), packet: { output_contract: "quick_brief_analysis", ...evidence },
        rules: [CITE_RULE, "business says how the company makes money. changes are the most important recent changes and their causes. strengths and risks are specific to this company and ordered by how much they matter to its value."] }, context);
      const business = supported([answer.business], citable, 1), changes = supported(answer.changes, citable, 4), strengths = supported(answer.strengths, citable, 4), risks = supported(answer.risks, citable, 5);
      const lost = business.dropped + changes.dropped + strengths.dropped + risks.dropped;
      dropped += lost;
      if (!business.kept.length && !changes.kept.length && !strengths.kept.length && !risks.kept.length) throw new UnavailableError("None of its statements were supported by the filings.");
      return { value: { business: business.kept[0] ?? { text: "", cites: [] }, changes: changes.kept, strengths: strengths.kept, risks: risks.kept } satisfies AnalysisAnswer };
    });
    const assuming = valuer ? step("assume", async () => {
      const cash = valuer.kind === "cash_flow";
      const answer = await modelCall<CasesAnswer>({ agent: "valuation-analyst", tier: "mid", stage: "quick_brief_assumptions", title: `Quick brief valuation assumptions: ${company.ticker}`,
        contract: cash ? CASH_CASES_CONTRACT : RETURN_CASES_CONTRACT, maxOutput: MAX_OUTPUT.reason, timeoutMs: left(limits.analyse),
        packet: { output_contract: cash ? "quick_brief_cash_cases" : "quick_brief_return_cases", ...evidence, today: cash ? { operating_margin: valuer.start.margin } : { return_on_tangible_equity: valuer.start.returns[0] ?? null } },
        rules: [CITE_RULE, cash ? "For each case choose revenue_growth, the average yearly growth over the next five years, and operating_margin, the margin reached in year five. Both are fractions, so 0.12 is 12%."
          : "For each case choose return_on_tangible_equity, what the company earns on tangible equity over the long run, as a fraction, so 0.15 is 15%.",
        "bear is a plausible bad outcome, base the most likely one and bull a plausible good one. Judge from the facts, not from the share price. Code calculates the values, so don't state any. why gives the main reason in one or two sentences and may repeat the case's own assumptions."] }, context);
      const valued = valueCases(answer, valuer, price, brief.discount_rate, citable);
      dropped += valued.dropped;
      valuation = valued.valuation;
      valuationReason = valued.reason;
      if (!valued.valuation) throw new UnavailableError(valued.reason!);
      return { value: valued.valuation };
    }) : Promise.resolve(null);
    const [analysis] = await Promise.all([analysing, assuming]);
    const valued = valuation as QuickBriefResult["valuation"];

    const rating = buildStockRating({
      valuation: valued ? { current_market_price: price, value_today_bear: valued.cases.bear.value, value_today_base: valued.cases.base.value, value_today_bull: valued.cases.bull.value,
        sanity: { flags: [...valued.flags, ...brief.gaps] } } : { valuation_status: "withheld", current_market_price: price, withheld_reason: valuationReason },
      priceHistory: null, stockCloses: inputs.bars.map(({ day, close }) => ({ day, close })), benchmarkCloses: inputs.benchmark.bars.map(({ day, close }) => ({ day, close })),
      yearsCaptured: brief.periods.filter((period) => period.label.startsWith("FY")).length,
    });
    if (valued) {
      const line = CASES.map((name) => `${name} ${money(valued.cases[name].value, currency)} (${pct(valued.cases[name].versus_price)} against today's price)`).join(", ");
      const figure = { id: `C${figures.length + 1}`, text: `Value per share today, calculated by code: ${line}.` };
      figures.push(figure);
      citable.set(figure.id, figure);
    }

    const page = await step("write", async () => {
      const answer = await modelCall<PageAnswer>({ agent: "export-writer", tier: "mid", stage: "quick_brief_page", title: `Quick brief page: ${company.ticker}`, contract: PAGE_CONTRACT, maxOutput: MAX_OUTPUT.write, timeoutMs: left(limits.write),
        packet: { output_contract: "quick_brief_page", company, analysis, facts: evidence.facts.map(({ id, text, source }) => ({ id, text, source })), figures,
          code_result: { price_check: brief.verdict.title, rating: rating.status === "rated" ? rating.composite_label : null, valuation: valued ? "available" : `not available: ${valuationReason}` } },
        rules: [CITE_RULE, "view is two or three short sentences: what the company is, how it is doing, and what today's price needs. It must agree with code_result. If price_check and the calculated values point in different directions, say so plainly: price_check compares the growth the price needs with past growth, while the values rest on slower assumed growth. Never tell the reader to buy or sell, and never state a value or rating when code_result says none is available.",
          "reasons gives the three strongest reasons to look further, risks the three that could hurt most, and would_change up to three observable events that would change the view."] }, context);
      const view = supported([answer.view], citable, 1), reasons = supported(answer.reasons, citable, 3), risks = supported(answer.risks, citable, 3), change = supported(answer.would_change, citable, 3);
      dropped += view.dropped + reasons.dropped + risks.dropped + change.dropped;
      if (!view.kept.length && !reasons.kept.length && !risks.kept.length) throw new UnavailableError("None of its statements were supported by the filings.");
      return { value: { view: view.kept[0] ?? null, reasons: reasons.kept, risks: risks.kept, would_change: change.kept } };
    });

    return {
      version: 1, ticker: snapshot.ticker, name: snapshot.name, currency, price, price_day: snapshot.as_of,
      first_look: { status: brief.status, reason: brief.reason, verdict: brief.verdict, implied: brief.implied, discount_rate: brief.discount_rate, rate_basis: brief.rate_basis, gaps: brief.gaps },
      documents: filings.documents, facts, figures, analysis, valuation: valued, valuation_reason: valued ? null : valuationReason,
      rating: { status: rating.status, composite_grade: rating.composite_grade, composite_label: rating.composite_label, confidence: rating.confidence, data_quality: rating.data_quality, reason: rating.withheld_reason ?? null },
      page, dropped, notes: filings.missing, steps, seconds: Number(((Date.now() - started) / 1000).toFixed(1)), model,
    };
  } finally {
    clearTimeout(timer);
  }
}

export class UnavailableError extends Error {}
