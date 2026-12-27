import { callResearchAgent, exactJsonPrompt, type ResearchRunContext, type Sql } from "../run-context";
import { AI_REVIEWER_CONTRACT } from "../stage-contracts";
import { COVERAGE, OUTLINE_CONTRACT, SECTION_CONTRACT, CoverageResult, Outline, Section, ConclusionSectionAnswer, REPORT_CHAPTERS, fitOutlineToChapters, validateProductOutline, storedSection, outputContract, writerContract, type ReportOutline, type ReportSection, type CoverageCheck, type WriterSection } from "./contracts";
import { buildExhibits, isAvailable, placeExhibits, type BuiltExhibit } from "./exhibits";
import { composeDraft, repairDraft, draftDocument, reviewDraftedReport, checkFinalCoverage, type CompositionActions, type ReportReview, type WrittenSection, REQUIRED_COVERAGE } from "./compose";
import { z } from "zod/v4";
import { DEPTH_CHECKS, DEPTH_CHECK_RULE, REWORK_STAGES } from "./depth";
import { loadReportInputs, modelVisibleArtifacts, saveReportArtifact } from "./store";
import { createReport, reviewDocument } from "./report";
import type { AgentOutputFormat } from "@/lib/agent-harness/types";
import { VISUAL_GUIDELINES, validateVisual } from './visuals';
import { getTeamRequests, includeUnansweredQuestions, requestMissingResearch, ResearchRequestsPending } from "../team";
import { saveVersionChangeLog, loadPriorResearch } from "../lineage/runs";
import { PRIOR_RESEARCH_RULE } from "../lineage/prior-research";
import { buildReportFacts } from "./facts";
import { cappedArtifactView, citedIds, fitPacket, KEPT_ARTIFACT_FIELDS, REVIEW_PACKET_BYTES } from "./packet";
import type { TeamRequest } from "../team";
import { citationRefs } from "./refs";
import { planQuestions } from "../sources/reading-coverage";
import { documentsRead, EVIDENCE_RULE, rankEvidence, stageTerms } from "../evidence-selection";
import { cleanReaderFields, readerText } from "./reader-prose";
import { applyConsistencyEdits, consistencyEditErrors, reportTexts, type ConsistencyEdit } from "./consistency";
import { ResearchAgentRunError } from "@/lib/agent-harness/errors";

export const SHARED_REPORT_TYPES = ["financial_analytics", "financial_statement_summary", "report_facts"];
export const REPORT_FACTS_RULE = "financial_analytics (computed history: statistics, segment economics, cash conversion, working capital, capital allocation), financial_statement_summary (which statements were captured) and report_facts (present values, terminal-value share, yields, implied multiples and no-rerating returns computed from the stored schedules, and scenario_assumptions, the yearly driver assumptions of each case) are code-computed. Cite their artifact_id for any figure they hold and never derive it again in prose; for statistics give the median and where the latest value sits. Code builds the report's tables and charts from them and the stored scenario and valuation sets. Report a statement gap only where financial_statement_summary shows one. Describe report_facts.scenario_assumptions as analyst assumptions, never as company figures or guidance, and never report them as unavailable when they are listed. report_facts.valuation_check is code's plausibility check of the valuation; when it is flagged, treat the valuation figures as unreliable and say why.";

export const EXHIBIT_CATALOGUE_RULE = "exhibit_catalogue lists the tables and charts code builds from stored data (available false when the data cannot support one). Code places each available exhibit in the first chapter, other than the opening summary, whose coverage includes its home area. Plan no charts or tables; let coverage decide where each exhibit appears.";
export const SECTION_EXHIBITS_RULE = "section_exhibits are the tables and charts code built from stored data and prints in this chapter after your prose. Discuss them by title where they support the analysis and explain what drives them; do not repeat every number, and do not request tables or charts.";

export const compactExhibit = (exhibit: BuiltExhibit) => ({ title: exhibit.title, caption: exhibit.caption,
  columns: exhibit.table.columns.map(c => c.label), rows: exhibit.table.rows, ...(exhibit.notes.length ? { notes: exhibit.notes } : {}) });

export const REVIEW_FRAMING_RULE = "Challenge the valuation framing as calculation findings: a forecast horizon that ends inside a reinvestment cycle, terminal value above 75% of enterprise value (report_facts tv_share_of_ev), terminal-year capex far above depreciation, and unnormalized margins. Also check that the report answers research_framing's central_question and keeps its engines separate.";

export const FRAMING_OUTLINE_RULE = "Answer the approved research_framing: give each framing key_question its own entry in questions with the same id, frame each chapter's title and purpose around the central_question and the named engines, and make the opening verdict chapter state whether the central_question and the decisive_insight_hypothesis held, with the evidence that decided it.";

export function includeFramingQuestions(outline: ReportOutline, framing: Record<string, any> | null | undefined): ReportOutline {
  const keyQuestions: { id: string; question: string; falsifier?: string }[] = Array.isArray(framing?.key_questions) ? framing!.key_questions : [];
  const present = new Set(outline.questions.map(q => q.id));
  const missing = keyQuestions.filter(q => q.id && q.question && !present.has(q.id));
  if (!missing.length) return outline;
  return { ...outline, questions: [...outline.questions, ...missing.map(q => ({ id: q.id, question: q.question, materiality: "material" as const,
    status: "qualified" as const, answer: "This report does not answer this framing question.", evidence_ids: [], artifact_ids: [],
    follow_up: q.falsifier ? `Test what would disprove it: ${q.falsifier}` : "Answer the framing question from the analysis." }))] };
}

export const SECTION_RULES = [
  "Write a concise chapter: three to five paragraphs and at most 600 words, the first sentence stating the chapter's conclusion. Preserve section_plan.id and coverage exactly. Spend words only on what changes value, risk or confidence: the mechanism, its history, the counterevidence and the investment consequence. Leave numbers the exhibits show to the exhibits, and do not restate artifact fields or repeat what another chapter covers.",
  "Analyse with frameworks, not commentary, where the data allow: revenue as price × volume, a margin bridge between periods, unit economics, return on incremental capital, and moat claims tested against specific KPIs and counter-evidence. Explain why each figure moved (price, volume, mix, cost, accounting), not only that it moved.",
  "Every analysis paragraph carries a figure or a citation. section_plan.key_figures are this section's to present and explain; for figures the outline allocates to other sections, refer to that section by title instead of repeating the number.",
  "Paragraph kinds are fact, analysis, assumption or speculation. Cite exact supporting evidence_ids and artifact_ids for each paragraph. Unknown figures remain unknown. Uncited counterevidence and implication fields may synthesize the cited paragraphs but must not introduce new facts.",
  "Use plain text inside paragraphs; no HTML, embedded links or Markdown tables. Do not request or author tables or charts: code builds each chapter's exhibits from stored data. Do not recalculate their values.",
  "Follow packet.visual_guidelines for the optional section.visuals: an organization chart or a process diagram, only where it explains more than prose. Visual claims require the same evidence and accounting discipline as paragraphs.",
  "If a material question or required coverage is blocked, still give the provisional view and how confident it is, and name the open question and the evidence that would settle it, once and briefly. Never turn a repair request into invented support."
];

export const REPAIR_FEEDBACK_RULE = "feedback holds the review findings on this chapter and its previous_version. Fix every finding the supplied artifacts and evidence can settle, using its repair where that is right. Keep what the findings do not question, including correct figures and citations. Where a finding cannot be settled from the inputs, state the limit plainly in gaps. Do not mention the review or the previous version.";

export const VERDICT_RULE = "This chapter opens the report and is at most 400 words. Its first sentence states the view (attractive, fairly priced, unattractive or not yet investable) and the confidence (high, medium or low). Then give the value range against the price, the reasons, the main risks and what would change the view. If report_facts.valuation_check is flagged, say in plain words that the model's value is not reliable and why, and do not rest the view on it.";

export const reportEvidenceView = <E extends { id: string }>(evidence: E[]) =>
  evidence.map(claim => Object.fromEntries(Object.entries(claim).filter(([key]) => key !== "url" && key !== "location")) as Omit<E, "url" | "location">);

export const DIGEST_LIMITS = { point: 320, summary: 1200, gap: 400, figure: 90 };
const sentencesOf = (text: string) => text.match(/(?:[^.!?]|[.!?]+(?!\s|$))+(?:[.!?]+|$)/g)?.map(s => s.trim()).filter(Boolean) ?? [];
const clip = (text: string, max: number) => text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
function keyPoint(paragraph: ReportSection["paragraphs"][number]) {
  const sentences = sentencesOf(paragraph.text);
  const lead = sentences[0] ?? paragraph.text;
  const kind = paragraph.kind === "assumption" || paragraph.kind === "speculation" ? `[${paragraph.kind}] ` : "";
  return clip(kind + lead, DIGEST_LIMITS.point);
}
const FIGURE = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const CLAUSE = /[,;:]\s+|\s+(?:while|whereas|but)\s+/;
function otherFigures(section: ReportSection, digestText: string) {
  const shown = new Set(digestText.match(FIGURE) ?? []);
  const clauses: string[] = [];
  for (const sentence of [...section.paragraphs.map(p => p.text), section.implication, section.counterevidence, ...section.gaps].flatMap(sentencesOf))
    for (const clause of sentence.split(CLAUSE).reduce<string[]>((out, part) =>
      out.length && /^(?:which|that|who|giving|bringing|leaving|implying)\b/i.test(part) ? [...out.slice(0, -1), `${out.at(-1)}, ${part}`] : [...out, part], [])) {
      const text = clause.trim().replace(/^(?:and|or|so|then)\s+/i, "").replace(/[.!?]+$/, "");
      while (true) {
        const fresh = [...text.matchAll(FIGURE)].find(m => !shown.has(m[0]));
        if (!fresh) break;
        const end = Math.min(text.length, fresh.index! + fresh[0].length + 24);
        const start = Math.max(0, end - DIGEST_LIMITS.figure);
        const window = text.length <= DIGEST_LIMITS.figure ? text
          : `${start ? "…" : ""}${text.slice(start, end).replace(start ? /^\S*\s+/ : /^/, "").replace(end < text.length ? /\s+\S*$/ : /$/, "")}${end < text.length ? "…" : ""}`;
        (window.match(FIGURE) ?? []).forEach(f => shown.add(f));
        shown.add(fresh[0]);
        clauses.push(window);
      }
    }
  return clauses;
}
export function chapterDigest(section: ReportSection) {
  const ids = (key: "evidence_ids" | "artifact_ids") => [...new Set(section.paragraphs.flatMap(p => p[key] || []))];
  const digest = { id: section.id, title: section.title, ...(section.key_figures?.length ? { key_figures: section.key_figures } : {}),
    implication: clip(section.implication, DIGEST_LIMITS.summary), key_points: section.paragraphs.map(keyPoint),
    counterevidence: clip(section.counterevidence, DIGEST_LIMITS.summary), gaps: section.gaps.map(g => clip(g, DIGEST_LIMITS.gap)) };
  return { ...digest, other_figures: otherFigures(section, JSON.stringify(digest)), evidence_ids: ids("evidence_ids"), artifact_ids: ids("artifact_ids") };
}

export const CONCLUSION_FIELD_BYTES = 4096;
export const CONCLUSION_KEPT_FIELDS = KEPT_ARTIFACT_FIELDS;
export const conclusionArtifactView = <T extends { content_json: any }>(artifact: T) => cappedArtifactView(artifact, CONCLUSION_FIELD_BYTES);

export const SECTION_EVIDENCE_MAX = 80;
export const SECTION_QUOTED_CLAIMS = 40;
const CHAPTER_TERMS: Record<string, string> = { management: "proxy board director chief executive compensation incentive bonus ownership insider voting", business: "segment fee customer member product", history: "quarter year reported income expense margin cash flow debt assets liabilities", moat: "competitor market share retention", valuation: "equity share guidance capital tax", downside: "charge-off default loss litigation", monitoring: "guidance target threshold", constraints: "capital funding capacity" };

export function sectionEvidence<E extends { id: string; claim_text?: unknown }>(evidence: E[], section: ReportOutline["sections"][number],
  artifacts: { content_json: unknown }[], max = SECTION_EVIDENCE_MAX): E[] {
  if (evidence.length <= max) return evidence;
  const cited = JSON.stringify(artifacts.map(a => a.content_json));
  const terms = [section.title, section.purpose, ...(section.key_figures ?? []), ...section.coverage.flatMap(key => [COVERAGE[key as keyof typeof COVERAGE] ?? key, CHAPTER_TERMS[key] ?? ""])].join(" ");
  const kept = new Set(rankEvidence(evidence, terms, { first: new Set(evidence.filter(claim => cited.includes(claim.id)).map(claim => claim.id)), everyDocument: false }).slice(0, max));
  return evidence.filter(claim => kept.has(claim));
}

export const REQUEST_ANSWER_CHARS = 600;
export const compactRequests = (requests: TeamRequest[]) => requests.map(r => ({ id: r.id, role: r.role, question: r.question,
  ...(r.section_id ? { section_id: r.section_id } : {}),
  ...(r.response ? { status: r.response.status, answer: clip(String(r.response.answer ?? ""), REQUEST_ANSWER_CHARS),
    evidence_ids: r.response.evidence_ids ?? [], artifact_ids: r.response.artifact_ids ?? [] } : {}) }));

const outlineView = (outline: ReportOutline) => ({ sections: outline.sections.map(({ id, title, coverage, key_figures }) => ({ id, title, coverage, ...(key_figures ? { key_figures } : {}) })),
  coverage: outline.coverage.map(({ key, section_ids }) => ({ key, section_ids })), questions: outline.questions.map(({ id, question, status }) => ({ id, question, status })) });

export function conclusionInputs<E extends { id: string }>(completed: ReportSection[], evidence: E[]) {
  const chapters = completed.map(chapterDigest);
  const cited = new Set(chapters.flatMap(c => c.evidence_ids));
  return { chapters, evidence: evidence.filter(e => cited.has(e.id)) };
}

export function reportSectionCall<A extends { id: string; content_json: any }>(common: Record<string, any> & { evidence_claims: { id: string }[] }, packetArtifacts: A[],
  section: ReportOutline["sections"][number], outline: ReportOutline, feedback: Record<string, any>[], completed: ReportSection[], finalCoverage?: CoverageCheck[],
  exhibits?: BuiltExhibit[]) {
  const selected = packetArtifacts.filter(a => section.artifact_ids.includes(a.id));
  const conclusion = section.coverage.includes("conclusion") ? conclusionInputs(completed, common.evidence_claims) : null;
  const contract = conclusion ? (finalCoverage ? CONCLUSION_CONTRACT : CONCLUSION_SECTION_CONTRACT) : SECTION_CONTRACT;
  const artifacts = selected.length ? selected : packetArtifacts;
  const placed = !conclusion && exhibits ? exhibits : null;
  const evidence = conclusion ? conclusion.evidence : sectionEvidence(common.evidence_claims, section, artifacts).map((claim, i) => i < SECTION_QUOTED_CLAIMS ? claim : { ...claim, quote: undefined });
  const packet = fitPacket({ ...common, evidence_claims: evidence, ...(conclusion ? { filing_passages: [] } : {}),
    artifacts: conclusion ? artifacts.map(conclusionArtifactView) : artifacts, section_plan: section, ...(placed ? { section_exhibits: placed.map(compactExhibit) } : {}),
    outline: conclusion ? { ...outline, sections: outline.sections.map(({ id, title, coverage, key_figures }) => ({ id, title, coverage, ...(key_figures ? { key_figures } : {}) })) } : outlineView(outline),
    feedback, completed_sections: conclusion?.chapters ?? [], ...(finalCoverage ? { provisional_coverage: finalCoverage } : {}),
    visual_guidelines: VISUAL_GUIDELINES, output_contract: "report_section", output_schema: contract.schema });
  return { packet, contract, perCallKeys: ["evidence_claims", "filing_passages", "artifacts", "section_plan", "section_exhibits", "completed_sections", "provisional_coverage"],
    extraRules: [REPORT_FACTS_RULE, EVIDENCE_RULE, ...SECTION_RULES, ...(placed ? [SECTION_EXHIBITS_RULE] : []), ...(conclusion ? [CONCLUSION_DIGEST_RULE, VERDICT_RULE, KEY_REASONS_RULE, PLAIN_LANGUAGE_RULE] : []), ...(finalCoverage ? [FINAL_COVERAGE_RULE] : []), ...(feedback.length ? [REPAIR_FEEDBACK_RULE] : [])] };
}

export async function saveReportFacts(sql: Sql, ctx: ResearchRunContext) {
  const { artifacts } = await loadReportInputs(sql, ctx.runId, ctx.cutoffAt.toISOString(),
    { types: ["valuation_scenario_set", "operating_scenario_set", "financial_analytics"], fingerprint: false, evidence: false });
  const facts = buildReportFacts(artifacts);
  if (facts) await saveReportArtifact(sql, ctx, "report_facts", `${ctx.assetSlug}-report-facts`, facts);
  return facts;
}

export function valuationRework(facts: { valuation_check?: { status: string; reasons: string[] } } | null, previous: { requests?: { rework_stage?: string }[] } | null) {
  const check = facts?.valuation_check;
  if (check?.status !== "flagged" || (previous?.requests ?? []).some(r => r.rework_stage === "asset_valuation")) return [];
  return [{ category: "analysis_rework", owner_stage: "asset_valuation",
    issue: `The valuation failed code's plausibility check before the report was written. ${check.reasons.join(" ")} Recheck the scenario cash flows, the equity bridge and the terminal assumption, and correct what is wrong.` }];
}

export function splitReportArtifacts<T extends { id: string; artifact_type: string; content_json: any }>(artifacts: T[]) {
  const shared = Object.fromEntries(SHARED_REPORT_TYPES.flatMap(type => {
    const artifact = artifacts.find(a => a.artifact_type === type);
    return artifact ? [[type, { artifact_id: artifact.id, ...artifact.content_json }]] : [];
  }));
  return { shared, packetArtifacts: modelVisibleArtifacts(artifacts).filter(a => !SHARED_REPORT_TYPES.includes(a.artifact_type)) };
}

function checkedContract(base: AgentOutputFormat, check: (value: any) => void, clean: (value: any) => any = (value) => value): AgentOutputFormat {
  return { ...base, validate(value) {
    const errors = base.validate?.(value) || [];
    if (errors.length) return errors;
    try { check(clean(value)); return []; }
    catch (error) { return [{ path: "report", message: String(error) }]; }
  } };
}

export function sectionWriteSteps<V>(section: ReportOutline["sections"][number], contract: AgentOutputFormat,
  check: (value: V) => V, validate: (value: V) => void, visualInput?: Parameters<typeof validateVisual>[1], exhibitKeys: string[] = []) {
  const buildable = (visual: Parameters<typeof validateVisual>[0]) => { try { validateVisual(visual, visualInput!); return true; } catch { return false; } };
  const tidy = (written: WriterSection): ReportSection => {
    const stored = storedSection(written, exhibitKeys);
    return visualInput && stored.visuals ? { ...stored, visuals: stored.visuals.filter(buildable) } : stored;
  };
  const stored = (value: V): V => (value as any)?.section ? { ...value, section: tidy((value as any).section) } : value;
  return { outputFormat: checkedContract(contract, validate, value => stored(check(value))), finish: stored };
}

export function keepUsableReferences<T>(value: T, artifacts: { id: string }[], evidence: { id: string }[], dropped?: Set<string>): T {
  const usableArtifacts = new Set(artifacts.map((a) => a.id));
  const usableEvidence = new Set(evidence.map((e) => e.id));
  const keep = (ids: string[] | undefined, usable: Set<string>) => (ids || []).filter((id) => usable.has(id) || (dropped?.add(id), false));
  const refs = (item: any) => item && ({ ...item,
    ...(item.evidence_ids ? { evidence_ids: keep(item.evidence_ids, usableEvidence) } : {}),
    ...(item.artifact_ids ? { artifact_ids: keep(item.artifact_ids, usableArtifacts) } : {}) });
  const section = (s: any) => ({ ...refs(s), ...(s.paragraphs ? { paragraphs: s.paragraphs.map(refs) } : {}),
    ...(Array.isArray(s.key_reasons) ? { key_reasons: s.key_reasons.map(refs) } : {}) });
  const v = value as any;
  if (v?.outline) return { ...v, outline: { ...v.outline, sections: (v.outline.sections || []).map(section),
    questions: (v.outline.questions || []).map(refs) } };
  if (v?.section) return { ...v, section: section(v.section) };
  return value;
}

export const CONCLUSION_CONTRACT = writerContract({ section: ConclusionSectionAnswer, coverage: z.array(CoverageResult) });
export const CONCLUSION_SECTION_CONTRACT = writerContract({ section: ConclusionSectionAnswer });
export const KEY_REASONS_RULE = "Write section.key_reasons: up to three reasons a reader should take away from this report, most important first. headline is one plain sentence stating the claim; explanation is one sentence saying why it holds; figure is the single number the reason rests on, with its unit (for example \"16.9% CET1\" or \"-$8.8bn free cash flow\"), written in millions or billions or as a percentage, never in thousands; evidence_ids are the evidence tokens from the packet that support it, cited like paragraph evidence_ids. Use plain words a reader outside the research team understands.";
export const PLAIN_LANGUAGE_RULE = "Plain language: never use pipeline vocabulary in reader-facing text (packet, falsifier, artifact, record ids, snake_case names or field names); say what would disprove a claim instead of naming a falsifier. Write amounts in millions or billions, never thousands.";
export const CONCLUSION_DIGEST_RULE = "completed_sections are code-built digests of the finished chapters: each chapter's implication, one key point per paragraph, its counterevidence and gaps, and every evidence_id and artifact_id it cites. Synthesize from them and refer to a chapter by title; cite the IDs a digest lists for the point you use. Figures not in a digest, report_facts or financial_analytics stay with their chapter. An artifact's omitted_fields were analysed in the chapters that cite it.";
export const FINAL_COVERAGE_RULE ="packet.provisional_coverage is the planner's coverage, set before any chapter was written. Return coverage with one entry per key, keeping key and section_ids, and set status and rationale to what the completed chapters actually deliver: downgrade a status the chapters do not support. The rationale is reader-facing.";

const REPAIR_CONTRACT = outputContract({ edits: z.array(z.object({ location: z.string().min(1), text: z.string().min(1) })).max(60) });
export const CONSISTENCY_RULES = [
  "Code found figures in the finished report that disagree: the same metric, scope and period with different values, or a valuation input that differs from the code value. Correct only these conflicts. Return one edit per text you change, with its exact location and the complete replacement text; a text you don't change needs no edit.",
  "Decide which figure is right from code_values, computed_values and the cited evidence, never by majority or preference. code_values always win. Check a margin or ratio against its own numerator and denominator when both are given.",
  "Two figures can both be right when they measure different things: then keep both and name the difference in the same sentence as each figure (its period, segment, product, basis or scenario). If the inputs do not settle which figure is right, remove the unsupported one and say what is not established.",
  "A conflict with documents_read means the text says a document was unavailable although it was read: replace that statement with what its facts in evidence_claims show, or name the exact detail they do not show.",
  "Keep everything else in each text: its claims, order, tone and length. Correct a conclusion that rested on the wrong figure. Introduce no figure that the inputs do not hold. Plain text only, in an analyst's voice; do not mention the correction, the draft or the conflict.",
];
export const REPAIR_EVIDENCE_CHARS = 1200;
const REPAIR_DOCUMENT_CLAIMS = 15;

export type ReportStageKey = "report_draft" | "ai_reviewer";

export interface StoredDraftState {
  outline_id: string; section_ids: string[]; document_id: string;
  input_hash: string; content_hash: string; final_coverage: CoverageCheck[] | null; dropped_citations: string[];
}

export class ReportDraftReopened extends ResearchRequestsPending {
  constructor(readonly reopened = true) {
    super();
    this.message = reopened ? "The report inputs changed since the draft; report_draft was reopened"
      : "The report draft is stale, but the run is no longer running; nothing was reopened";
  }
}

async function reportComposition(sql: Sql, ctx: ResearchRunContext, stageKey: ReportStageKey, droppedSeed: string[] = []) {
  const teamRequests = await getTeamRequests(sql, ctx.runId);
  const { artifacts, evidence, input_hash } = await loadReportInputs(sql, ctx.runId, ctx.cutoffAt.toISOString());
  const { shared, packetArtifacts } = splitReportArtifacts(artifacts);
  const dropped = new Set<string>(droppedSeed);
  const refs = citationRefs(artifacts, evidence);
  const answer = <T>(value: T, sink?: Set<string>) => cleanReaderFields(refs.resolve(value, sink));
  const resolved = (format: AgentOutputFormat): AgentOutputFormat => ({ ...format, validate: value => format.validate?.(answer(value)) ?? [] });
  const usable = <T>(value: T) => keepUsableReferences(value, artifacts, evidence, dropped);
  const check = <T>(value: T) => keepUsableReferences(value, artifacts, evidence);
  const withoutChartPlans = (outline: ReportOutline): ReportOutline => ({ ...outline, sections: (outline.sections || []).map(({ chart_plan: _plan, ...plan }) => plan) });
  const usableOutline = (value: { outline: ReportOutline }, keepIds = usable) => { const kept = keepIds(value); return { ...kept, outline: fitOutlineToChapters(withoutChartPlans(kept.outline), packetArtifacts) }; };
  const exhibits = buildExhibits(artifacts, { cutoff: ctx.cutoffAt.toISOString() });
  const exhibitCatalogue = exhibits.map(e => ({ key: e.key, title: e.title, home: e.home, available: isAvailable(e) }));
  const placedIn = (outline: ReportOutline, sectionId: string) => {
    const keys = placeExhibits(outline.sections, exhibits)[sectionId] ?? [];
    return { keys, built: keys.flatMap(key => exhibits.filter(isAvailable).filter(e => e.key === key)) };
  };
  const [run] = await sql`SELECT metadata_json FROM research_runs WHERE id = ${ctx.runId}`;
  const prior = await loadPriorResearch(sql, ctx.runId);
  const priorRules = prior ? [PRIOR_RESEARCH_RULE] : [];
  const citedText = JSON.stringify(artifacts.map(a => a.content_json));
  const ranked = rankEvidence(evidence, [ctx.researchQuestion, stageTerms("report"), ...planQuestions(ctx.researchFraming).map(q => q.question)].join(" "),
    { first: new Set(evidence.filter(claim => citedText.includes(claim.id)).map(claim => claim.id)) });
  const common = { asset: { assetName: ctx.assetName, symbol: ctx.symbol, profile: ctx.profileKey },
    research_question: ctx.researchQuestion, source_cutoff: ctx.cutoffAt.toISOString(),
    coverage_requirements: COVERAGE, ...shared, artifacts: packetArtifacts, evidence_claims: reportEvidenceView(ranked), documents_read: documentsRead(evidence), specialist_requests: compactRequests(teamRequests?.requests ?? []),
    human_revision_request: run?.metadata_json?.report_revision_request || null, ...(prior ? { prior_research: prior } : {}) };
  const reportInput = { asset_name: ctx.assetName, cutoff: ctx.cutoffAt.toISOString(), is_test: ctx.testMode,
    required_coverage: REQUIRED_COVERAGE, artifacts, evidence };
  const savedIds = new Map<string, string>();
  const actions: CompositionActions = {
    async plan(feedback) {
      const packet = fitPacket({ ...common, report_chapters: REPORT_CHAPTERS.map(({ id, title, coverage, purpose }) => ({ id, title, coverage, purpose })),
        exhibit_catalogue: exhibitCatalogue, feedback, output_contract: "report_outline", output_schema: OUTLINE_CONTRACT.schema });
      const output = usableOutline(answer(await callResearchAgent<{ outline: ReportOutline }>({ sql, ctx, stageKey,
        taskKey: "report:outline", taskType: "report_outline", agentName: "asset-analyst", modelTier: "mid", packet, packetTransform: refs.packet,
        outputFormat: resolved(checkedContract(OUTLINE_CONTRACT, ({ outline }: { outline: ReportOutline }) => {
          validateProductOutline(outline);
          createReport({ ...reportInput, ...outline, sections: outline.sections.map(section => ({ ...section,
            paragraphs: [{ kind: "analysis", text: section.purpose, evidence_ids: [], artifact_ids: section.artifact_ids }],
            counterevidence: "Outline validation", implication: "Outline validation", gaps: [], tables: [] })) });
        }, value => usableOutline(value, check))), promptFactory: p => exactJsonPrompt({ agentName: "asset-analyst", requiredKeys: ["outline"], packet: p,
          extraRules: [REPORT_FACTS_RULE, EVIDENCE_RULE,
            "The report has exactly the chapters in report_chapters, in that order, with their ids and coverage: return one section per chapter with the same id and coverage. Give each a company-specific title and a purpose naming the question it answers, and choose the artifact_ids it should read. Cover every coverage_requirements key once in coverage. Company signals and their test results belong in the monitoring chapter: they show whether a mechanism has held before, not that the thesis is right.",
            "Use full artifacts and evidence to investigate the questions. Record an answer, evidence/artifact IDs, materiality, status, and specific next evidence needed. Add questions discovered from contradictions or missing disclosures. Do not claim you fetched new evidence.",
            "Coverage states: satisfied for evidenced analysis including a no-moat finding; qualified for usable analysis with explained limits; blocked for a decision-critical gap; not_applicable only with asset-specific justification. A missing artifact is not evidence of inapplicability.",
            "Use only supplied artifact and evidence IDs. Keep numerical models unchanged. Request missing analysis in follow_up when artifacts cannot answer a material question. Keep at most eight questions, the ones that change the view.",
            "Allocate key figures: give each section 2-5 key_figures (metric and period, e.g. \"FY2024 take rate\"). Assign each figure to exactly one section, the one that explains it; other sections refer to it rather than repeat it.",
            EXHIBIT_CATALOGUE_RULE,
            ...(ctx.researchFraming ? [FRAMING_OUTLINE_RULE] : []), ...priorRules] }) }), dropped));
      return includeFramingQuestions(includeUnansweredQuestions(output.outline, teamRequests), ctx.researchFraming);
    },
    async write(section, outline, feedback, completed, options) {
      const finalCoverage = options?.coverage;
      const placed = placedIn(outline, section.id);
      const { packet, contract, perCallKeys, extraRules } = reportSectionCall(common, packetArtifacts, section, outline, feedback, completed, finalCoverage, placed.built);
      type Written = { section: ReportSection; coverage?: WrittenSection["final_coverage"] };
      const steps = sectionWriteSteps<Written>(section, contract, check, result => {
        if (result.section.id !== section.id || JSON.stringify(result.section.coverage) !== JSON.stringify(section.coverage)) throw new Error("Preserve section id and coverage exactly");
        createReport({ ...reportInput, required_coverage: section.coverage, sections: [result.section], questions: [],
          coverage: section.coverage.map(key => ({ key, status: "qualified", rationale: "Section validation", section_ids: [section.id] })) });
        if (finalCoverage) checkFinalCoverage(reportInput, outline, [...completed.filter(s => s.id !== section.id), result.section], result.coverage ?? []);
      }, reportInput, placed.keys);
      const output = steps.finish(usable(answer(await callResearchAgent<Written>({ sql, ctx, stageKey,
        taskKey: `report:section:${section.id}`, taskType: "report_section", agentName: "export-writer", modelTier: "mid", packet, packetTransform: refs.packet,
        perCallKeys, outputFormat: resolved(steps.outputFormat), promptFactory: p => exactJsonPrompt({ agentName: "export-writer", requiredKeys: contract.requiredKeys, packet: p, extraRules: [...extraRules, ...priorRules] }) }), dropped)));
      return finalCoverage ? { ...output.section, final_coverage: output.coverage } : output.section;
    },
    async repair(conflicts, draft) {
      const locations = new Set(conflicts.flatMap(c => c.mentions.map(m => m.location)));
      const texts = reportTexts(draft.sections, draft.outline.questions);
      const cites = (location: string) => {
        const [type, id, field, index] = location.split(":");
        const source = type === "question" ? draft.outline.questions.find(q => q.id === id) : draft.sections.find(s => s.id === id);
        const item = type === "section" && source && "paragraphs" in source ? field === "paragraph" ? source.paragraphs[Number(index)] : field === "key_reason" ? source.key_reasons?.[Number(index)] : null : source;
        return item && "evidence_ids" in item ? item.evidence_ids : [];
      };
      const cited = new Set([...locations].flatMap(cites));
      const absent = conflicts.flatMap(c => c.documents_read ? [c] : []);
      const fromDocuments = absent.flatMap(c => rankEvidence(evidence.filter(claim => c.documents_read!.some(d => claim.source_title.startsWith(d.title))),
        c.mentions.map(m => m.excerpt).join(" "), { everyDocument: false }).slice(0, REPAIR_DOCUMENT_CLAIMS));
      const claims = [...new Set([...evidence.filter(claim => cited.has(claim.id)), ...fromDocuments])].map(claim => ({ id: claim.id, claim_text: claim.claim_text, quote: clip(claim.quote, REPAIR_EVIDENCE_CHARS), source_title: claim.source_title }));
      const packet = fitPacket({ asset: common.asset, source_cutoff: common.source_cutoff, conflicts, texts: texts.filter(t => locations.has(t.location)).map(t => ({ ...t, evidence_ids: cites(t.location) })),
        evidence_claims: claims, computed_values: shared, artifacts: [], prior_research: null, output_contract: "report_consistency", output_schema: REPAIR_CONTRACT.schema });
      const support = [JSON.stringify(claims), JSON.stringify(shared)];
      const tidy = (edits: ConsistencyEdit[]) => refs.resolve({ edits }).edits.map(edit => ({ ...edit, text: readerText(edit.text) }));
      const outputFormat = checkedContract(REPAIR_CONTRACT, ({ edits }: { edits: ConsistencyEdit[] }) => {
        const errors = consistencyEditErrors(tidy(edits), conflicts, texts, support, draft.scope);
        if (errors.length) throw new Error(errors.join("; "));
        const edited = applyConsistencyEdits(draft.sections, draft.outline.questions, tidy(edits));
        edited.sections.forEach(section => Section.parse(section));
      });
      try {
        const output = await callResearchAgent<{ edits: ConsistencyEdit[] }>({ sql, ctx, stageKey, taskKey: "report:consistency", taskType: "report_consistency",
          agentName: "export-writer", modelTier: "mid", packet, packetTransform: refs.packet, outputFormat,
          promptFactory: p => exactJsonPrompt({ agentName: "export-writer", requiredKeys: ["edits"], packet: p, extraRules: CONSISTENCY_RULES }) });
        return tidy(output.edits);
      } catch (error) {
        if (!(error instanceof ResearchAgentRunError) || ctx.signal?.aborted) throw error;
        console.warn(`report consistency repair failed for run ${ctx.runId}; the review lists the open conflicts:`, error.message);
        return [];
      }
    },
    async review(document) {
      const cited = new Set([...document.sections.flatMap(s => [...s.paragraphs.flatMap(p => p.evidence_ids), ...(s.key_reasons ?? []).flatMap(r => r.evidence_ids)]),
        ...document.questions.flatMap(q => q.evidence_ids)]);
      const packet = fitPacket({ ...common, evidence_claims: common.evidence_claims.filter(claim => cited.has(claim.id)),
        visual_guidelines: VISUAL_GUIDELINES, report_document: reviewDocument(document),
        depth_checks: DEPTH_CHECKS.map(({ id, label, ask, critical }) => ({ id, label, ask, decision_critical: critical })),
        output_contract: "report_review", output_schema: AI_REVIEWER_CONTRACT.schema }, REVIEW_PACKET_BYTES, "evidence_claims", citedIds(document));
      const review = answer(await callResearchAgent<ReportReview>({ sql, ctx, stageKey, taskKey: "report:review", taskType: "ai_review",
        agentName: "research-reviewer", modelTier: "mid", packet, packetTransform: refs.packet, outputFormat: resolved(AI_REVIEWER_CONTRACT),
        promptFactory: p => exactJsonPrompt({ agentName: "research-reviewer", requiredKeys: AI_REVIEWER_CONTRACT.requiredKeys, packet: p,
          extraRules: [REPORT_FACTS_RULE, EVIDENCE_RULE,
            "Review the exact report_document against source passages AND complete analytical artifacts. Check citation entailment, unsupported facts/numbers, historical causes, counterarguments, operating-to-valuation links, contradictions across sections, numerical consistency and unjustified confidence. Flag analysis that lists figures without explaining what drove them, and figures repeated across sections.",
            "Review every organization or process visual under visual_guidelines: verify that the cited source entails each node, arrow and caption, and distinguish documented links from hypotheses. A correct reference alone does not prove the diagram; flag misleading causality or accounting as evidence/calculation defects.",
            "The report is supplied as complete structured sections, questions, coverage and hashes. Each section's exhibits name the tables and charts code built from the stored artifacts supplied alongside it, so their numbers are not the writer's; check that the prose agrees with them. Citations refer to evidence_claims; rendered Markdown is omitted to avoid repeating that content. Review all sections and all referenced data.",
            `Findings must name section_id, category (writing, evidence, calculation, research_gap, analysis_rework), severity and a concrete repair. Treat unavailable facts or missing analytical artifacts as research_gap. Use analysis_rework, with owner_stage (one of ${REWORK_STAGES.join(", ")}), only when a stage's own output is wrong or too thin and must be recomputed. Fail unsupported investment recommendations. Hedging does not substitute for analysis the stored data supports.`,
            DEPTH_CHECK_RULE,
            "Check that the report uses signal_results honestly: it gives the number of occurrences, does not present an untested, contradicted or too_few_to_judge signal as support, and never treats a signal as proof of the thesis. Check that business and financial conclusions agree with each other. Do not change model outputs through prose.",
            REVIEW_FRAMING_RULE, ...priorRules] }) }), dropped);
      return review;
    },
    async save(type, scope, content) {
      const row = await saveReportArtifact(sql, ctx, type, `${ctx.assetSlug}-${scope}`,
        type === "report_review" ? { ...content, dropped_citations: [...dropped].sort() } : content);
      savedIds.set(`${type}:${scope}`, String((row as { id: unknown }).id));
      return row;
    },
    async retain(type, scopes) {
      await sql`UPDATE research_artifacts SET status = 'superseded', updated_at = NOW()
        WHERE research_run_id = ${ctx.runId} AND artifact_type = ${type} AND status IN ('validated', 'accepted')
          AND scope_key <> ALL(${scopes.map(scope => `${ctx.assetSlug}-${scope}`)}::text[])`;
    },
  };
  return { actions, reportInput, input_hash, dropped, savedIds };
}

async function pendingRepair(sql: Sql, ctx: ResearchRunContext) {
  const [run] = await sql`SELECT metadata_json->'auto_repair' AS repair FROM research_runs WHERE id = ${ctx.runId}`;
  const [stage] = await sql`SELECT completion_criteria_json->'report_draft' AS state FROM research_stages WHERE research_run_id = ${ctx.runId} AND stage_key = 'report_draft'`;
  const repair = run?.repair as { report_hash: string; findings: Record<string, any>[] } | null | undefined;
  const state = stage?.state as StoredDraftState | null | undefined;
  return repair && state && repair.report_hash === state.content_hash ? { findings: repair.findings, state } : null;
}

async function saveDraft(sql: Sql, ctx: ResearchRunContext, composition: Awaited<ReturnType<typeof reportComposition>>, draft: Awaited<ReturnType<typeof composeDraft>>) {
  const id = (type: string, scope: string) => composition.savedIds.get(`${type}:${scope}`)!;
  await saveDraftState(sql, ctx.runId, {
    outline_id: id("report_outline", "outline"), section_ids: draft.sections.map(section => id("report_section", section.id)),
    document_id: id("report_document", "document"), input_hash: draft.document.input_hash, content_hash: draft.document.content_hash,
    final_coverage: draft.finalCoverage ?? null, dropped_citations: [...composition.dropped].sort(),
  });
  return draft;
}

export async function draftReport(sql: Sql, ctx: ResearchRunContext) {
  const repair = await pendingRepair(sql, ctx);
  if (repair) {
    const rework = repair.findings.filter(finding => finding.category === "analysis_rework");
    if (rework.length) await requestMissingResearch(sql, ctx, rework, "pre_draft", "report_draft");
    const stored = await restoreDraft(sql, ctx, repair.state, "report_draft");
    if (stored) return saveDraft(sql, ctx, stored.composition, await repairDraft(stored.composition.reportInput, stored.composition.actions, stored.draft, repair.findings));
  }
  await saveVersionChangeLog(sql, ctx);
  const facts = await saveReportFacts(sql, ctx);
  await requestMissingResearch(sql, ctx, valuationRework(facts, await getTeamRequests(sql, ctx.runId)), "pre_draft", "report_draft");
  const composition = await reportComposition(sql, ctx, "report_draft");
  return saveDraft(sql, ctx, composition, await composeDraft(composition.reportInput, composition.actions));
}

export async function saveDraftState(sql: Sql, runId: string, state: StoredDraftState) {
  await sql`UPDATE research_stages SET completion_criteria_json = COALESCE(completion_criteria_json, '{}'::jsonb)
      || jsonb_build_object('report_draft', ${JSON.stringify(state)}::text::jsonb), updated_at = NOW()
    WHERE research_run_id = ${runId} AND stage_key = 'report_draft'`;
}

async function storedDraft(sql: Sql, ctx: ResearchRunContext): Promise<StoredDraftState | null> {
  const [stage] = await sql`SELECT status, completion_criteria_json->'report_draft' AS state FROM research_stages
    WHERE research_run_id = ${ctx.runId} AND stage_key = 'report_draft'`;
  return stage?.status === "completed" && stage.state ? stage.state as StoredDraftState : null;
}

export async function reopenDraft(sql: Sql, ctx: Pick<ResearchRunContext, "runId">): Promise<never> {
  const reopened = await sql.begin(async tx => {
    const [run] = await tx`SELECT status FROM research_runs WHERE id = ${ctx.runId} FOR UPDATE`;
    if (run?.status !== "running") return false;
    const rows = await tx`UPDATE research_stages SET status = 'pending', started_at = NULL, completed_at = NULL, validation_result_json = NULL,
        transient_failures = 0, last_transient_error = NULL, failure_reason = NULL, updated_at = NOW()
      WHERE research_run_id = ${ctx.runId} AND stage_key IN ('report_draft', 'ai_reviewer')
        AND EXISTS (SELECT 1 FROM research_stages r WHERE r.research_run_id = ${ctx.runId} AND r.stage_key = 'ai_reviewer' AND r.status = 'running')
      RETURNING stage_key`;
    return rows.length > 0;
  });
  throw new ReportDraftReopened(reopened);
}

export async function reviewReport(sql: Sql, ctx: ResearchRunContext) {
  const { composition, draft } = await loadCurrentDraft(sql, ctx);
  return reviewDraftedReport(composition.reportInput, composition.actions, draft);
}

export async function loadCurrentDraft(sql: Sql, ctx: ResearchRunContext) {
  const state = await storedDraft(sql, ctx);
  const stored = state && await restoreDraft(sql, ctx, state, "ai_reviewer");
  return stored || reopenDraft(sql, ctx);
}

async function restoreDraft(sql: Sql, ctx: ResearchRunContext, state: StoredDraftState, stageKey: ReportStageKey) {
  const composition = await reportComposition(sql, ctx, stageKey, state.dropped_citations);
  if (composition.input_hash !== state.input_hash) return null;
  const ids = [state.outline_id, ...state.section_ids];
  const rows = await sql`SELECT id, content_json FROM research_artifacts WHERE research_run_id = ${ctx.runId} AND id = ANY(${ids}::uuid[])`;
  const content = new Map(rows.map(row => [String(row.id), row.content_json]));
  if (ids.some(id => !content.has(id))) return null;
  const outline = Outline.parse(content.get(state.outline_id));
  const sections = state.section_ids.map(id => Section.parse(content.get(id)));
  const draft = draftDocument(composition.reportInput, { outline, sections, finalCoverage: state.final_coverage ?? undefined });
  if (draft.document.content_hash !== state.content_hash) return null;
  return { composition, draft };
}
