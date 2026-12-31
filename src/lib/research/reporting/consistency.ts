import { documentsRead, wronglyAbsent } from "../evidence-selection";
import type { ReportSection, ResearchQuestion } from "./contracts";

type Unit = "percent" | "money" | "per_share" | "multiple";
type Kind = "assumption" | "stock" | "flow";
interface Metric { id: string; label: string; pattern: RegExp; unit: Unit; kind: Kind }
export interface ReportText { location: string; text: string }
export interface Reference { metric: string; scenario: string; value: number }
export interface FigureMention { location: string; excerpt: string; stated: string; metric: string; segment: string | null; scenario: string | null; period: string | null }
export interface FigureConflict { id: string; subject: string; mentions: FigureMention[]; code_values?: { scenario: string; value: string }[]; documents_read?: { title: string; facts: number }[] }
export interface ConsistencyEdit { location: string; text: string }
export interface ConsistencyScope { asset?: string; segments?: string[]; references?: Reference[]; documents?: { title: string; facts: number }[] }
interface Parsed extends FigureMention { sentence: string; value: number; decimals: number; approx: boolean; bound: "below" | "above" | null; qualifiers: string; unit: Unit; kind: Kind }

const METRICS: Metric[] = [
  { id: "terminal_rote", label: "terminal ROTE", unit: "percent", kind: "assumption", pattern: /\b(?:terminal|long[- ]run|sustainable)\s+(?:ROTE|return on (?:average )?tangible (?:common )?equity)\b/i },
  { id: "terminal_growth", label: "terminal growth", unit: "percent", kind: "assumption", pattern: /\b(?:terminal|perpetual|long[- ]run) growth(?: rate)?\b/i },
  { id: "cost_of_equity", label: "cost of equity", unit: "percent", kind: "assumption", pattern: /\bcost of equity\b/i },
  { id: "discount_rate", label: "discount rate", unit: "percent", kind: "assumption", pattern: /\b(?:discount rate|WACC|weighted average cost of capital)\b/i },
  { id: "loans_to_deposits", label: "loans to deposits", unit: "percent", kind: "stock", pattern: /\bloans?[- ]to[- ]deposits?(?: ratio)?\b/i },
  { id: "cet1", label: "CET1 ratio", unit: "percent", kind: "stock", pattern: /\b(?:CET1|common equity tier 1)(?: capital)?(?: ratio)?\b/i },
  { id: "total_capital", label: "total capital ratio", unit: "percent", kind: "stock", pattern: /\btotal (?:risk[- ]based )?capital ratio\b/i },
  { id: "rote", label: "return on tangible equity", unit: "percent", kind: "flow", pattern: /\b(?:ROTE|return on (?:average )?tangible (?:common )?equity)\b/i },
  { id: "roe", label: "return on equity", unit: "percent", kind: "flow", pattern: /\b(?:ROE|return on (?:average )?equity)\b/i },
  { id: "roic", label: "return on invested capital", unit: "percent", kind: "flow", pattern: /\b(?:ROIC|return on invested capital)\b/i },
  { id: "net_interest_margin", label: "net interest margin", unit: "percent", kind: "flow", pattern: /\b(?:net interest margin|NIM)\b/i },
  { id: "gross_margin", label: "gross margin", unit: "percent", kind: "flow", pattern: /\bgross (?:profit )?margin\b/i },
  { id: "ebitda_margin", label: "EBITDA margin", unit: "percent", kind: "flow", pattern: /\bEBITDA margin\b/i },
  { id: "net_margin", label: "net margin", unit: "percent", kind: "flow", pattern: /\bnet (?:income |profit )?margin\b/i },
  { id: "fcf_margin", label: "free cash flow margin", unit: "percent", kind: "flow", pattern: /\b(?:free cash flow|FCF) margin\b/i },
  { id: "segment_margin", label: "margin", unit: "percent", kind: "flow", pattern: /\b(?:(?:contribution|operating|segment) )?margin\b/i },
  { id: "charge_off_rate", label: "net charge-off rate", unit: "percent", kind: "flow", pattern: /\b(?:net )?charge[- ]off (?:rate|ratio)\b/i },
  { id: "tax_rate", label: "effective tax rate", unit: "percent", kind: "flow", pattern: /\beffective (?:income )?tax rate\b/i },
  { id: "efficiency_ratio", label: "efficiency ratio", unit: "percent", kind: "flow", pattern: /\befficiency ratio\b/i },
  { id: "combined_ratio", label: "combined ratio", unit: "percent", kind: "flow", pattern: /\bcombined ratio\b/i },
  { id: "tangible_book_per_share", label: "tangible book value per share", unit: "per_share", kind: "stock", pattern: /\btangible book (?:value )?per (?:diluted )?share\b/i },
  { id: "eps", label: "earnings per share", unit: "per_share", kind: "flow", pattern: /\b(?:(?:diluted )?EPS|(?:diluted )?earnings per (?:diluted )?share)\b/i },
  { id: "net_revenue", label: "revenue", unit: "money", kind: "flow", pattern: /\b(?:total )?(?:net )?revenues?\b/i },
  { id: "fees", label: "fees", unit: "money", kind: "flow", pattern: /\bfees?(?: (?:income|revenues?))?\b/i },
  { id: "net_income", label: "net income", unit: "money", kind: "flow", pattern: /\bnet (?:income|loss|profit)\b/i },
  { id: "net_interest_income", label: "net interest income", unit: "money", kind: "flow", pattern: /\bnet interest income\b/i },
  { id: "operating_income", label: "operating income", unit: "money", kind: "flow", pattern: /\boperating (?:income|loss|profit)\b/i },
  { id: "contribution_profit", label: "contribution profit", unit: "money", kind: "flow", pattern: /\bcontribution profit\b/i },
  { id: "free_cash_flow", label: "free cash flow", unit: "money", kind: "flow", pattern: /\bfree cash flow\b/i },
  { id: "capital_expenditure", label: "capital expenditure", unit: "money", kind: "flow", pattern: /\b(?:capital expenditures?|capex)\b/i },
  { id: "deposits", label: "deposits", unit: "money", kind: "stock", pattern: /\b(?:total )?deposits\b/i },
];
const LABELS = new Map(METRICS.map((metric) => [metric.id, metric]));
const NOT_THE_LEVEL = /^[\s-]*(?:growth|grew|multiples?|per\b|share\b|mix\b|targets?|yields?|expansion|improvement|change|beta|costs?|bridge)/i;
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const FIGURE = /((?:\b(?:below|under|less than|above|over|more than|exceed(?:s|ed|ing)?|at least|at most|about|around|roughly|approximately|nearly|almost|some)\s+)|~\s?|≈\s?)?([-−–])?(US\$|\$|€|£)?([-−–])?(\d[\d,]*(?:\.\d+)?)\s?(%|percent\b|per cent\b|(?:bn|billion|b|mn|million|m|thousand|k|x|×)(?![a-z]))?/gi;
const QUALIFIERS: [RegExp, string][] = [
  [/\bnon-?GAAP\b/i, "adjusted"], [/\badjusted\b/i, "adjusted"], [/\bnormali[sz]ed\b/i, "normalized"], [/\bguid(?:ance|ed)\b/i, "guidance"], [/\b(?:consensus|analysts?')\b/i, "consensus"], [/\btarget(?:s|ed|ing)?\b/i, "target"],
  [/\b(?:forecast|projected|expected|assum\w+|modell?ed|would|could|if)\b/i, "projected"], [/\bimpl(?:ied|ies|ying)\b/i, "implied"], [/\bmarket[- ]implied|price implies\b/i, "market"],
  [/\bpersonal\b/i, "personal"], [/\bstudent\b/i, "student"], [/\b(?:home|mortgage)\b/i, "home"], [/\bcredit cards?\b/i, "card"], [/\bbrokered\b/i, "brokered"], [/\binsured\b/i, "insured"],
  [/\bexcluding|\bex-|\bbefore\b|\bnet of\b|\bwithout\b/i, "excluding"], [/\bincluding\b/i, "including"], [/\bannuali[sz]ed\b/i, "annualized"], [/\bincremental\b/i, "incremental"],
  [/\bnon-?interest[- ]bearing\b/i, "noninterest-bearing"], [/(?<!non-?)\binterest[- ]bearing\b/i, "interest-bearing"], [/\bcrypto\w*\b/i, "crypto"], [/\b(?:tech(?:nology)? platform|loan platform)\b/i, "platform"],
  [/\bgross\b/i, "gross"], [/\brang(?:e|es|ed|ing)\b|\bbetween\b/i, "sensitivity"], [/\bmedian\b/i, "median"], [/\baverage\b/i, "average"], [/\bpeers?\b|\bcompetitors?\b|\bindustry\b/i, "peers"], [/\b(?:minimum|required|requirement|regulatory|threshold)\b/i, "requirement"],
  [/\bsensitivit\w+|\bbreakeven|\bbreak-even/i, "sensitivity"],
];
const SCENARIO = /\b(bear|base|bull|impairment|tail)\b(?=[- ](?:case|scenario|terminal|cost|value|assum|year|discount)|'s|’s)|\b(?:in|the) (bear|base|bull)\b/gi;
const PERIODS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/\b(?:first )?nine[- ]months?(?: (?:of|ended|to|through|in))?(?: (?:fiscal |September 30, ))?\s*((?:19|20)\d{2})?/gi, (m) => `9M ${m[1] ?? ""}`],
  [/(?<![\d.,$])9M(?:\s|-)?((?:19|20)\d{2})?\b/g, (m) => `9M ${m[1] ?? ""}`],
  [/\b(?:first half|six[- ]months?)(?: (?:of|ended|in))?(?: (?:fiscal |June 30, ))?\s*((?:19|20)\d{2})?/gi, (m) => `6M ${m[1] ?? ""}`],
  [/\bQ([1-4])(?:\s|-)?(?:of\s|FY\s?)?((?:19|20)\d{2})?\b/g, (m) => `Q${m[1]} ${m[2] ?? ""}`],
  [/\b((?:19|20)\d{2})\s?Q([1-4])\b/g, (m) => `Q${m[2]} ${m[1]}`],
  [/\b(first|second|third|fourth)[- ]quarter(?: (?:of|in))?(?: fiscal)?\s*((?:19|20)\d{2})?/gi, (m) => `Q${["first", "second", "third", "fourth"].indexOf(m[1].toLowerCase()) + 1} ${m[2] ?? ""}`],
  [/\b(?:TTM|LTM|trailing[- ](?:twelve|12)[- ]months?|(?:last|past) (?:twelve|12) months)\b/gi, () => "TTM "],
  [/\b(?:FY\s?|fiscal(?: year)? |full[- ]year )((?:19|20)\d{2})\b/gi, (m) => `FY ${m[1]}`],
  [/\b(?:year[- ]to[- ]date|YTD)\b/gi, () => "YTD "],
  [new RegExp(`\\b(${MONTHS}) \\d{1,2}, ((?:19|20)\\d{2})\\b`, "g"), (m) => `Q${Math.ceil((MONTHS.split("|").indexOf(m[1]) + 1) / 3)} ${m[2]}`],
  [/\b((?:19|20)\d{2})E?\b/g, (m) => `FY ${m[1]}`],
];

const sentences = (text: string) => text.match(/(?:[^.!?;]|[.!?;]+(?!\s|$))+(?:[.!?;]+|$)/g)?.map((part) => part.trim()).filter(Boolean) ?? [];
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const all = <T>(pattern: RegExp, text: string, map: (m: RegExpMatchArray) => T) => [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))].map(map);

function periodsIn(text: string) {
  const found: { start: number; end: number; period: string }[] = [];
  for (const [pattern, name] of PERIODS) for (const hit of all(pattern, text, (m) => ({ start: m.index!, end: m.index! + m[0].length, period: name(m).trim() })))
    if (!found.some((other) => hit.start < other.end && other.start < hit.end)) found.push(hit);
  return found;
}

interface Figure { start: number; end: number; value: number; decimals: number; approx: boolean; bound: "below" | "above" | null; unit: Unit | null; stated: string }
function figuresIn(text: string): Figure[] {
  return all(FIGURE, text, (m) => {
    const [whole, lead = "", , currency, , digits, rawSuffix = ""] = m;
    const suffix = rawSuffix.toLowerCase(), word = lead.trim().toLowerCase();
    const scale = /^(?:bn|billion|b)$/.test(suffix) ? 1e9 : /^(?:mn|million|m)$/.test(suffix) ? 1e6 : /^(?:thousand|k)$/.test(suffix) ? 1e3 : 1;
    const unit: Unit | null = /^(?:%|percent|per cent)$/.test(suffix) ? "percent" : /^(?:x|×)$/.test(suffix) ? "multiple" : scale > 1 ? "money" : currency ? "per_share" : null;
    return { start: m.index!, end: m.index! + whole.length, value: Number(digits.replace(/,/g, "")) * scale, decimals: (digits.split(".")[1]?.length ?? 0) - Math.log10(scale),
      approx: /^(?:about|around|roughly|approximately|nearly|almost|some|~|≈)$/.test(word), unit, stated: whole.trim(),
      bound: /^(?:below|under|less than|at most)$/.test(word) ? "below" : /^(?:above|over|more than|exceed\w*|at least)$/.test(word) ? "above" : null };
  });
}

const BETWEEN_BEFORE = /^[\s-]*(?:(?!(?:is|was|were|are|and|while|but|with|on|from|to|versus|vs|against|than|equals?|gives?|means?|implies|leaves?)\b)[A-Za-z][\w-]*[\s-]*){0,5}$/;
const SKIPPED_FIGURE = /\b(?:from|by|versus|vs\.?|against|compared (?:with|to)|up|down|than|another|and)\s*$/i;

function boundFigure(sentence: string, start: number, end: number, unit: Unit, metrics: { start: number; end: number }[], figures: Figure[]) {
  const before = [...figures].reverse().find((figure) => figure.end <= start);
  if (before?.unit === unit && start - before.end <= 45 && BETWEEN_BEFORE.test(sentence.slice(before.end, start)) && !SKIPPED_FIGURE.test(sentence.slice(0, before.start))) return before;
  const next = metrics.find((metric) => metric.start >= end)?.start ?? sentence.length;
  for (const figure of figures.filter((item) => item.start >= end && item.start - end <= 90 && item.start < next)) {
    if (figure.unit !== unit || SKIPPED_FIGURE.test(sentence.slice(end, figure.start))) continue;
    if (/\b(?:grew|rose|fell|declined|increased|decreased|improved|widened|narrowed)\b[^,]*$/i.test(sentence.slice(end, figure.start)) && !/\bto\s*$/i.test(sentence.slice(end, figure.start))) return null;
    return figure;
  }
  return null;
}

const qualifierNames = (text: string) => QUALIFIERS.filter(([pattern]) => pattern.test(text)).map(([, name]) => name);

const nearest = <T extends { start: number; end: number }>(items: T[], at: { start: number; end: number }) =>
  [...items].sort((a, b) => Math.max(at.start - a.end, a.start - at.end) - Math.max(at.start - b.end, b.start - at.end))[0] ?? null;

function adjacentName(sentence: string, start: number, own: Set<string>) {
  const name = sentence.slice(0, start).match(/((?:[A-Z][\w&]*(?:'s|’s)?\s+)+)$/)?.[1]?.trim();
  if (!name) return null;
  const words = name.split(/\s+/).filter((word) => !own.has(word.toLowerCase().replace(/['’]s$/, "")) && !/^(?:The|A|An|In|Its|Our|This|That|Total|Net|Base|Bear|Bull|Terminal|Annual|Quarterly|Company|Group|Consolidated|TTM|GAAP|FY\d*|Q[1-4]|[A-Z]\w*ly|Reported|Operating|Contribution|Segment|Diluted|Higher|Lower)$/.test(word));
  return words.length ? words.join(" ").replace(/['’]s$/, "") : null;
}

export function reportTexts(sections: ReportSection[], questions: ResearchQuestion[]): ReportText[] {
  return [
    ...sections.flatMap((section) => [
      ...section.paragraphs.map((paragraph, i) => ({ location: `section:${section.id}:paragraph:${i}`, text: paragraph.text })),
      { location: `section:${section.id}:counterevidence`, text: section.counterevidence }, { location: `section:${section.id}:implication`, text: section.implication },
      ...section.gaps.map((text, i) => ({ location: `section:${section.id}:gap:${i}`, text })),
      ...(section.key_figures ?? []).map((text, i) => ({ location: `section:${section.id}:key_figure:${i}`, text })),
      ...(section.key_reasons ?? []).flatMap((reason, i) => (["headline", "explanation", "figure"] as const).map((field) => ({ location: `section:${section.id}:key_reason:${i}:${field}`, text: reason[field] }))),
    ]),
    ...questions.map((question) => ({ location: `question:${question.id}`, text: question.answer })),
  ];
}

function mentionsIn({ location, text }: ReportText, scope: ConsistencyScope): Parsed[] {
  const own = new Set((scope.asset ?? "").toLowerCase().split(/\W+/).filter(Boolean));
  const segments = [...(scope.segments ?? [])].sort((a, b) => b.length - a.length).map((name) => ({ name, pattern: new RegExp(`\\b${escaped(name)}\\b`, "gi") }));
  const segmentsIn = (value: string) => {
    const found: { start: number; end: number; name: string }[] = [];
    for (const segment of segments) for (const hit of all(segment.pattern, value, (m) => ({ start: m.index!, end: m.index! + m[0].length, name: segment.name })))
      if (!found.some((other) => hit.start < other.end && other.start < hit.end)) found.push(hit);
    return found;
  };
  const scenariosIn = (value: string) => all(SCENARIO, value, (m) => ({ start: m.index!, end: m.index! + m[0].length, name: (m[1] ?? m[2]).toLowerCase() }));
  const parsed: Parsed[] = [];
  const textPeriods = [...new Set(periodsIn(text).map((item) => item.period))], textScenarios = [...new Set(scenariosIn(text).map((item) => item.name))];
  const textSegments = new Set(segmentsIn(text).map((item) => item.name));
  for (const sentence of sentences(text)) {
    const periods = periodsIn(sentence), scenarios = scenariosIn(sentence), named = segmentsIn(sentence);
    const figures = figuresIn(sentence).filter((figure) => !periods.some((period) => figure.start < period.end && period.start < figure.end));
    const metrics: { start: number; end: number; metric: Metric }[] = [];
    for (const metric of METRICS) for (const hit of all(metric.pattern, sentence, (m) => ({ start: m.index!, end: m.index! + m[0].length })))
      if (!metrics.some((other) => hit.start < other.end && other.start < hit.end)) metrics.push({ ...hit, metric });
    metrics.sort((a, b) => a.start - b.start);
    const add = (hit: { start: number; end: number }, metric: Metric, figure: Figure) => {
      const segment = nearest(named, hit)?.name ?? adjacentName(sentence, hit.start, own);
      if (!segment && textSegments.size && metric.kind !== "assumption" && !/\b(?:company|group|total|consolidated|overall|bank)\b/i.test(sentence)) return;
      const period = nearest(periods, figure)?.period ?? (textPeriods.length > 1 ? undefined : textPeriods[0] ?? null);
      const scenario = nearest(scenarios, hit)?.name ?? (textScenarios.length > 1 ? undefined : textScenarios[0] ?? null);
      if (metric.kind !== "assumption" && period === undefined || metric.kind === "assumption" && scenario === undefined) return;
      const around = sentence.slice(Math.max(0, Math.min(hit.start, figure.start) - 60), Math.max(hit.end, figure.end)) + sentence.slice(Math.max(hit.end, figure.end), Math.max(hit.end, figure.end) + 40).split(/,\s/)[0];
      const company = [...around.matchAll(/\b([A-Z][\w&]*)(?:'s|’s)/g)].map((m) => m[1]).filter((word) => !own.has(word.toLowerCase()) && !/^(?:It|Today|Management)$/.test(word) && !segment?.includes(word));
      const window = metric.kind === "assumption" ? around.replace(/\b(?:assum\w+|modell?ed|would|if|forecast|projected|expected)\b/gi, "") : around;
      const qualifiers = [...new Set([...qualifierNames(window), ...company])].sort().join(",");
      parsed.push({ location, sentence, excerpt: sentence.length > 400 ? `${sentence.slice(0, 399)}…` : sentence, stated: figure.stated, metric: metric.id, segment, scenario: scenario ?? null, period: period ?? null,
        value: figure.value, decimals: figure.decimals, approx: figure.approx, bound: figure.bound, qualifiers, unit: metric.unit, kind: metric.kind });
    };
    const ofDeposits = sentence.match(/\bloans?\b[^.]*?\bof (?:total |its |customer )?deposits\b/i);
    const ratio = LABELS.get("loans_to_deposits")!;
    if (ofDeposits) {
      const span = { start: ofDeposits.index!, end: ofDeposits.index! + ofDeposits[0].length };
      const figure = figures.filter((item) => item.unit === "percent" && item.start >= span.start && item.end <= span.end).at(-1);
      if (figure) add(span, ratio, figure);
    }
    for (const [i, hit] of metrics.entries()) {
      if (NOT_THE_LEVEL.test(sentence.slice(hit.end)) || hit.metric.id === "deposits" && ofDeposits) continue;
      const figure = boundFigure(sentence, hit.start, hit.end, hit.metric.unit, metrics.slice(i + 1), figures);
      if (figure) add(hit, hit.metric, figure);
    }
  }
  return parsed;
}

export function sameValue(a: Pick<Parsed, "value" | "decimals" | "approx" | "bound">, b: Pick<Parsed, "value" | "decimals" | "approx" | "bound">) {
  if (a.bound && b.bound) return a.bound === b.bound || (a.bound === "below" ? a.value > b.value : b.value > a.value);
  if (a.bound || b.bound) {
    const [limit, point] = a.bound ? [a, b] : [b, a];
    return limit.bound === "below" ? point.value <= limit.value : point.value >= limit.value;
  }
  const coarse = Math.min(a.decimals, b.decimals), gap = Math.abs(a.value - b.value), size = Math.max(Math.abs(a.value), Math.abs(b.value));
  return gap <= 0.5001 * 10 ** -coarse || gap <= size * (a.approx || b.approx ? 0.03 : 0.002);
}

const marginLike = new Set(["segment_margin"]);
function periodsMatch(a: Parsed, b: Parsed, latest: string | null) {
  if (a.kind === "assumption") return (a.scenario ?? "base") === (b.scenario ?? "base");
  if ((a.scenario ?? null) !== (b.scenario ?? null)) return false;
  if (a.period === b.period) return true;
  if (!a.period || !b.period) return a.kind === "stock" && a.unit === "percent" && (a.period ?? b.period) === latest;
  const [spanA, yearA = ""] = a.period.split(" "), [spanB, yearB = ""] = b.period.split(" ");
  return spanA === spanB && (!yearA || !yearB);
}
const order = (period: string) => { const [span, year = "0"] = period.split(" "); return Number(year) * 10 + (span.startsWith("Q") ? Number(span[1]) : span === "9M" ? 3 : span === "6M" ? 2 : 4); };
const shown = (value: number, unit: Unit) => unit === "percent" ? `${Number((value * 100).toFixed(2))}%` : String(value);

export function findFigureConflicts(texts: ReportText[], scope: ConsistencyScope = {}): FigureConflict[] {
  const mentions = texts.flatMap((text) => mentionsIn(text, scope));
  const references = scope.references ?? [];
  const buckets = new Map<string, Parsed[]>();
  for (const mention of mentions) {
    const key = [mention.metric, mention.segment?.toLowerCase() ?? "", mention.kind === "assumption" ? mention.qualifiers.replace(/\bimplied\b/, "market") : mention.qualifiers].join("|");
    buckets.set(key, [...(buckets.get(key) ?? []), mention]);
  }
  const conflicts: FigureConflict[] = [];
  for (const group of buckets.values()) {
    const metric = LABELS.get(group[0].metric)!;
    const latest = group.map((item) => item.period).filter((item): item is string => Boolean(item)).sort((a, b) => order(b) - order(a))[0] ?? null;
    const known = group[0].qualifiers || group[0].segment ? [] : references.filter((item) => item.metric === metric.id);
    const stated = (item: Reference) => ({ value: item.value * (metric.unit === "percent" ? 100 : 1), decimals: 2, approx: false, bound: null });
    const wrong = (mention: Parsed) => known.length > 0 && !known.some((item) => (!mention.scenario || item.scenario === mention.scenario) && sameValue(mention, stated(item)))
      && (!mention.scenario || known.some((item) => item.scenario === mention.scenario));
    const conflicting = new Set<Parsed>(group.filter(wrong));
    const links = new Map<Parsed, Set<Parsed>>();
    const link = (a: Parsed, b: Parsed) => { links.set(a, (links.get(a) ?? new Set()).add(b)); links.set(b, (links.get(b) ?? new Set()).add(a)); conflicting.add(a); conflicting.add(b); };
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const [a, b] = [group[i], group[j]];
      if (a.location === b.location || !periodsMatch(a, b, latest) || sameValue(a, b)) continue;
      if (metric.kind === "assumption" && known.length && !wrong(a) && !wrong(b)) continue;
      if (marginLike.has(metric.id) && !a.segment && !b.segment && !a.period && !b.period) continue;
      link(a, b);
    }
    const seen = new Set<Parsed>();
    for (const first of conflicting) {
      if (seen.has(first)) continue;
      const cluster: Parsed[] = [], queue = [first];
      while (queue.length) {
        const item = queue.pop()!;
        if (seen.has(item)) continue;
        seen.add(item);
        cluster.push(item);
        queue.push(...(links.get(item) ?? []));
      }
      const { segment, scenario, period } = cluster.find((item) => item.period || item.scenario) ?? first;
      conflicts.push({ id: `c${conflicts.length + 1}`, subject: [segment, metric.label, scenario && `${scenario} case`, period].filter(Boolean).join(", "),
        mentions: cluster.map(({ location, excerpt, stated: value, metric: id, segment: s, scenario: c, period: p }) => ({ location, excerpt, stated: value, metric: id, segment: s, scenario: c, period: p })),
        ...(known.length ? { code_values: known.map((item) => ({ scenario: item.scenario, value: shown(item.value, metric.unit) })) } : {}) });
    }
  }
  for (const { location, text } of texts) for (const absent of wronglyAbsent(text, scope.documents ?? []))
    conflicts.push({ id: `c${conflicts.length + 1}`, subject: absent.label, documents_read: absent.documents,
      mentions: [{ location, excerpt: absent.sentence.slice(0, 400), stated: "not available", metric: "document", segment: null, scenario: null, period: null }] });
  return conflicts;
}

type Artifact = { artifact_type: string; artifact_version?: number; content_json: any };
const newest = (artifacts: Artifact[], type: string) => artifacts.filter((a) => a.artifact_type === type).sort((a, b) => Number(b.artifact_version ?? 0) - Number(a.artifact_version ?? 0))[0]?.content_json;

export function consistencyScope(asset: string, artifacts: Artifact[], evidence: Record<string, any>[] = []): ConsistencyScope {
  const references: Reference[] = [];
  for (const schedule of newest(artifacts, "valuation_scenario_set")?.method_inputs ?? []) {
    const scenario = String(schedule?.scenario_type ?? "");
    const add = (metric: string, value: unknown) => { if (scenario && typeof value === "number" && Number.isFinite(value)) references.push({ metric, scenario, value }); };
    add(schedule.method === "residual_income" ? "cost_of_equity" : "discount_rate", schedule.discount_rate);
    add("terminal_growth", schedule.terminal?.growth_rate);
    add("terminal_rote", schedule.terminal?.rote);
  }
  const segments = new Set<string>();
  const rows = newest(artifacts, "financial_analytics")?.segments?.annual;
  const at = Array.isArray(rows?.columns) ? rows.columns.indexOf("segment") : -1;
  if (at >= 0) for (const row of rows.rows ?? []) if (row?.[at]) segments.add(String(row[at]).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\s*(?:Segment|Member)$/i, "").trim());
  for (const segment of newest(artifacts, "segment_model")?.segments ?? []) {
    const name = typeof segment === "string" ? segment : segment?.segment_name ?? segment?.name ?? segment?.segment;
    if (typeof name === "string" && name.length <= 60) segments.add(name.replace(/\s+segment$/i, "").trim());
  }
  return { asset, segments: [...segments].filter((name) => name.length > 2), references, documents: documentsRead(evidence) };
}

export function applyConsistencyEdits(sections: ReportSection[], questions: ResearchQuestion[], edits: ConsistencyEdit[]) {
  const text = new Map(edits.map((edit) => [edit.location, edit.text]));
  const at = (location: string, current: string) => text.get(location) ?? current;
  return {
    sections: sections.map((s) => ({ ...s, paragraphs: s.paragraphs.map((p, i) => ({ ...p, text: at(`section:${s.id}:paragraph:${i}`, p.text) })),
      counterevidence: at(`section:${s.id}:counterevidence`, s.counterevidence), implication: at(`section:${s.id}:implication`, s.implication),
      gaps: s.gaps.map((g, i) => at(`section:${s.id}:gap:${i}`, g)),
      ...(s.key_figures ? { key_figures: s.key_figures.map((f, i) => at(`section:${s.id}:key_figure:${i}`, f)) } : {}),
      ...(s.key_reasons ? { key_reasons: s.key_reasons.map((r, i) => ({ ...r, headline: at(`section:${s.id}:key_reason:${i}:headline`, r.headline),
        explanation: at(`section:${s.id}:key_reason:${i}:explanation`, r.explanation), figure: at(`section:${s.id}:key_reason:${i}:figure`, r.figure) })) } : {}) })),
    questions: questions.map((q) => ({ ...q, answer: at(`question:${q.id}`, q.answer) })),
  };
}

const NUMBERS = /\d[\d,]*(?:\.\d+)?/g;
const numbers = (text: string) => (text.match(NUMBERS) ?? []).map((raw) => Number(raw.replace(/,/g, "")));

export function consistencyEditErrors(edits: ConsistencyEdit[], conflicts: FigureConflict[], texts: ReportText[], support: string[], scope: ConsistencyScope): string[] {
  const allowed = new Set(conflicts.flatMap((conflict) => conflict.mentions.map((mention) => mention.location)));
  const known = new Set([...support, ...texts.map((item) => item.text), ...conflicts.flatMap((c) => (c.code_values ?? []).map((v) => v.value))].flatMap(numbers));
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const edit of edits) {
    if (!allowed.has(edit.location)) errors.push(`${edit.location} isn't a location listed in the conflicts`);
    if (seen.has(edit.location)) errors.push(`${edit.location} is edited twice`);
    seen.add(edit.location);
    const invented = numbers(edit.text).filter((value) => !known.has(value));
    if (invented.length) errors.push(`${edit.location} states figures that no conflict, citation or code value holds: ${[...new Set(invented)].join(", ")}`);
  }
  if (errors.length) return errors;
  const edited = texts.map((item) => ({ ...item, text: edits.find((edit) => edit.location === item.location)?.text ?? item.text }));
  const before = new Set(conflicts.flatMap((conflict) => conflict.mentions.map((mention) => mention.location)));
  for (const conflict of findFigureConflicts(edited, scope)) if (conflict.mentions.some((mention) => before.has(mention.location)))
    errors.push(`Still in conflict: ${conflict.subject}: ${conflict.mentions.map((mention) => `${mention.stated} in ${mention.location}`).join(" against ")}`);
  return errors;
}

export function conflictFindings(conflicts: FigureConflict[]) {
  return conflicts.map((conflict) => {
    if (conflict.documents_read) return { section_id: conflict.mentions[0].location.match(/^section:([^:]+)/)?.[1] ?? "", category: "evidence", severity: "medium", source: "consistency_check",
      issue: `The report says the ${conflict.subject} was unavailable, but this run read ${conflict.documents_read.map((d) => `"${d.title}" (${d.facts} facts)`).join(", ")}: "${conflict.mentions[0].excerpt}"`,
      repair: "State what the document shows, or name the detail it does not show." };
    const values = conflict.mentions.map((mention) => `${mention.stated} (${mention.location.split(":").slice(0, 2).join(" ")})`).join(", ");
    return { section_id: conflict.mentions.map((mention) => mention.location.match(/^section:([^:]+)/)?.[1]).find(Boolean) ?? "", category: "calculation", severity: "medium", source: "consistency_check",
      issue: `The report gives different values for ${conflict.subject}: ${values}.${conflict.code_values ? ` The valuation uses ${conflict.code_values.map((v) => `${v.value} (${v.scenario})`).join(", ")}.` : ""}`,
      repair: "Use the one correct value, or label each figure with the period, scope or basis that makes it different." };
  });
}
