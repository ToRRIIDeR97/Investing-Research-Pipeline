import { Outline, Section, COVERAGE, CoverageResult, type ReportOutline, type ReportSection, type CoverageCheck } from "./contracts";
import { createReport, type ReportInput, type ReportDocument } from "./report";
import { mapWithConcurrency } from "../pipeline-helpers";
import { checkReportSubstance } from "./substance";
import { deriveReview, type DepthCheck } from "./depth";
import { applyConsistencyEdits, conflictFindings, consistencyScope, findFigureConflicts, reportTexts, type ConsistencyEdit, type ConsistencyScope, type FigureConflict } from "./consistency";

const isConclusion = (plan: { coverage: string[] }) => plan.coverage.includes("conclusion");

export interface ReportReview extends Record<string, unknown> {
  review_summary: string; findings: Record<string, any>[]; quality_score: number;
  recommendations: Record<string, any>[]; review_verdict: string; depth_checks?: DepthCheck[];
}
export type WrittenSection = ReportSection & { final_coverage?: CoverageCheck[] };
export interface CompositionActions {
  plan(feedback: Record<string, any>[]): Promise<ReportOutline>;
  write(plan: ReportOutline["sections"][number], outline: ReportOutline, feedback: Record<string, any>[], completed: ReportSection[],
    options?: { coverage?: CoverageCheck[] }): Promise<WrittenSection>;
  review(document: ReportDocument): Promise<ReportReview>;
  repair?(conflicts: FigureConflict[], draft: { outline: ReportOutline; sections: ReportSection[]; scope: ConsistencyScope }): Promise<ConsistencyEdit[]>;
  rework?(review: ReportReview): Promise<Record<string, any>[]>;
  save(type: string, scope: string, value: Record<string, any>): Promise<unknown>;
  retain?(type: string, scopes: string[]): Promise<unknown>;
}

const latestContent = (artifacts: ReportInput["artifacts"], type: string) => artifacts.filter(a => a.artifact_type === type)
  .sort((a, b) => b.artifact_version - a.artifact_version)[0]?.content_json ?? null;
const UNTESTABLE = /\bthresholds?\b[^.]*\b(?:cannot|can't|could not|not) be (?:tested|computed|measured|monitored)|\buntestable\b/i;

export function reconcileCoverage(planned: CoverageCheck[], returned: CoverageCheck[] | undefined,
  context: { artifacts: ReportInput["artifacts"]; sections: ReportSection[]; findings?: Record<string, any>[] }): CoverageCheck[] {
  const merged = planned.map(p => {
    const r = returned?.find(c => c.key === p.key);
    return r ? { ...p, status: r.status, rationale: r.rationale } : { ...p };
  });
  const facts = latestContent(context.artifacts, "report_facts");
  const sectionsOf = (check: CoverageCheck) => context.sections.filter(s => check.section_ids.includes(s.id));
  const downside = merged.find(c => c.key === "downside");
  if (facts && downside && ["satisfied", "qualified"].includes(downside.status)) {
    const columns: string[] = facts.cases?.columns ?? [];
    const at = columns.indexOf("no_rerating_return");
    const computed = at >= 0 && (facts.cases?.rows ?? []).some((row: unknown[]) => typeof row[at] === "number");
    const stated = sectionsOf(downside).some(s => s.gaps.some(g => /no[- ]?re-?rating/i.test(g)));
    if (!computed && !stated) Object.assign(downside, { status: "qualified", rationale: `${downside.rationale} The no-rerating return is not computed.` });
  }
  const monitoring = merged.find(c => c.key === "monitoring");
  if (monitoring?.status === "satisfied" && (context.findings ?? []).some(f =>
    (!f.section_id || monitoring.section_ids.includes(f.section_id)) && UNTESTABLE.test(Object.values(f).filter(v => typeof v === "string").join(" "))))
    Object.assign(monitoring, { status: "qualified", rationale: `${monitoring.rationale} A review finding says the thresholds cannot yet be tested.` });
  return merged;
}

export function checkFinalCoverage(input: Omit<ReportInput, "sections" | "coverage" | "questions">, outline: ReportOutline,
  sections: ReportSection[], returned: CoverageCheck[]) {
  const keys = new Set(outline.coverage.map(c => c.key));
  const extra = returned.filter(c => !keys.has(c.key)).map(c => c.key);
  if (extra.length) throw new Error(`coverage keys must be the outline's: unknown ${extra.join(", ")}`);
  if (new Set(returned.map(c => c.key)).size !== returned.length) throw new Error("coverage lists a key twice");
  returned.forEach(c => CoverageResult.parse(c));
  createReport({ ...input, ...outline, sections, coverage: reconcileCoverage(outline.coverage, returned, { artifacts: input.artifacts, sections }) });
}

export interface ReportDraft {
  outline: ReportOutline; sections: ReportSection[]; finalCoverage?: CoverageCheck[]; document: ReportDocument;
}
type CompositionInput = Omit<ReportInput, "sections" | "coverage" | "questions">;

function composer(input: CompositionInput, actions: CompositionActions, state: { outline: ReportOutline; sections: ReportSection[]; finalCoverage?: CoverageCheck[] }) {
  async function write(plan: ReportOutline["sections"][number], feedback: Record<string, any>[], completed = state.sections, last = false) {
    const written = await actions.write(plan, state.outline, feedback, completed, last ? { coverage: state.outline.coverage } : undefined);
    const section = Section.parse(written);
    if (section.id !== plan.id || JSON.stringify(section.coverage) !== JSON.stringify(plan.coverage)) throw new Error("Writer changed section identity or coverage");
    if (last && Array.isArray(written.final_coverage)) state.finalCoverage = written.final_coverage;
    await actions.save("report_section", section.id, section);
    return section;
  }
  const body = (plans: ReportOutline["sections"]) => plans.filter(plan => !isConclusion(plan));
  const conclusions = (plans: ReportOutline["sections"]) => plans.filter(isConclusion);
  const writeConclusions = async (plans: ReportOutline["sections"], feedback: Record<string, any>[], done: ReportSection[]) => {
    const list = conclusions(plans);
    for (const [i, plan] of list.entries()) done.push(await write(plan, feedback, done, i === list.length - 1));
  };
  const inOutlineOrder = (list: ReportSection[]) => list.sort((a, b) =>
    state.outline.sections.findIndex(s => s.id === a.id) - state.outline.sections.findIndex(s => s.id === b.id));
  const documentFor = () => {
    const coverage = reconcileCoverage(state.outline.coverage, state.finalCoverage, { artifacts: input.artifacts, sections: state.sections });
    return createReport({ ...input, ...state.outline, coverage, sections: state.sections });
  };
  const reconcileFigures = async () => {
    const scope = consistencyScope(input.asset_name, input.artifacts, input.evidence);
    const conflicts = actions.repair ? findFigureConflicts(reportTexts(state.sections, state.outline.questions), scope) : [];
    const edits = conflicts.length ? await actions.repair!(conflicts, { outline: state.outline, sections: state.sections, scope }) : [];
    if (!edits.length) return;
    const edited = applyConsistencyEdits(state.sections, state.outline.questions, edits);
    const touched = (prefix: string) => edits.some(edit => edit.location.startsWith(prefix));
    state.sections.splice(0, state.sections.length, ...edited.sections.map(section => Section.parse(section)));
    for (const section of state.sections) if (touched(`section:${section.id}:`)) await actions.save("report_section", section.id, section);
    if (!touched("question:")) return;
    state.outline = Outline.parse({ ...state.outline, questions: edited.questions });
    await actions.save("report_outline", "outline", state.outline);
    await actions.save("question_register", "questions", { questions: state.outline.questions });
  };
  return { write, body, writeConclusions, inOutlineOrder, documentFor, reconcileFigures };
}

export async function composeDraft(input: CompositionInput, actions: CompositionActions): Promise<ReportDraft> {
  const state: { outline: ReportOutline; sections: ReportSection[]; finalCoverage?: CoverageCheck[] } =
    { outline: Outline.parse(await actions.plan([])), sections: [] };
  await actions.save("report_outline", "outline", state.outline);
  await actions.save("question_register", "questions", { questions: state.outline.questions });
  const c = composer(input, actions, state);
  state.sections.push(...await mapWithConcurrency(c.body(state.outline.sections), plan => c.write(plan, [], [])));
  await c.reconcileFigures();
  await c.writeConclusions(state.outline.sections, [], state.sections);
  await c.reconcileFigures();
  c.inOutlineOrder(state.sections);
  const document = c.documentFor();
  await actions.save("report_document", "document", document);
  return { ...state, document };
}

export async function repairDraft(input: CompositionInput, actions: CompositionActions, draft: ReportDraft, findings: Record<string, any>[]): Promise<ReportDraft> {
  const state = { outline: draft.outline, sections: [...draft.sections], finalCoverage: draft.finalCoverage };
  const c = composer(input, actions, state);
  const previous = (id: string) => draft.sections.filter(section => section.id === id).map(section => ({ previous_version: section }));
  const named = c.body(state.outline.sections).filter(plan => findings.some(finding => finding.section_id === plan.id));
  const rewritten = await mapWithConcurrency(named, plan => c.write(plan, [...findings.filter(finding => finding.section_id === plan.id), ...previous(plan.id)], []));
  const conclusionIds = new Set(state.outline.sections.filter(isConclusion).map(plan => plan.id));
  state.sections.splice(0, state.sections.length, ...draft.sections.filter(section => !conclusionIds.has(section.id))
    .map(section => rewritten.find(next => next.id === section.id) ?? section));
  await c.reconcileFigures();
  const bodyIds = new Set(state.sections.map(section => section.id));
  await c.writeConclusions(state.outline.sections, [...findings.filter(finding => !bodyIds.has(finding.section_id)), ...[...conclusionIds].flatMap(previous)], state.sections);
  await c.reconcileFigures();
  c.inOutlineOrder(state.sections);
  await actions.save("report_outline", "outline", state.outline);
  await actions.save("question_register", "questions", { questions: state.outline.questions });
  for (const section of state.sections) await actions.save("report_section", section.id, section);
  const document = c.documentFor();
  await actions.save("report_document", "document", document);
  return { ...state, document };
}

export function draftDocument(input: CompositionInput, parts: Omit<ReportDraft, "document">): ReportDraft {
  const state = { outline: parts.outline, sections: parts.sections, finalCoverage: parts.finalCoverage };
  const c = composer(input, {} as CompositionActions, state);
  return { ...state, document: c.documentFor() };
}

export async function composeReviewedReport(input: CompositionInput, actions: CompositionActions) {
  return reviewDraftedReport(input, actions, await composeDraft(input, actions));
}

export async function reviewDraftedReport(input: CompositionInput, actions: CompositionActions, draft: ReportDraft) {
  const { outline, sections, document } = draft;
  await actions.save("report_outline", "outline", outline);
  await actions.save("question_register", "questions", { questions: outline.questions });
  for (const section of sections) await actions.save("report_section", section.id, section);
  await actions.retain?.("report_section", sections.map(section => section.id));
  await actions.save("report_document", "document", document);
  const reviewed = await actions.review(document);
  const leaks = checkReportSubstance(document.sections, { questions: document.questions, coverage: document.coverage });
  const conflicts = conflictFindings(findFigureConflicts(reportTexts(document.sections, document.questions), consistencyScope(input.asset_name, input.artifacts, input.evidence)));
  const review = { ...reviewed, findings: [...reviewed.findings, ...leaks, ...conflicts], ...deriveReview(reviewed, input.artifacts) };
  await actions.save("report_review", `review-${document.content_hash}`, { ...review, report_hash: document.content_hash, input_hash: document.input_hash, round: 0 });
  return { document, review };
}

export const REQUIRED_COVERAGE = Object.keys(COVERAGE);
