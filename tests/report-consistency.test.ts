import assert from "node:assert/strict";
import test from "node:test";
import { composeDraft, reviewDraftedReport, type CompositionActions } from "../src/lib/research/reporting/compose";
import { applyConsistencyEdits, conflictFindings, consistencyEditErrors, consistencyScope, findFigureConflicts, reportTexts } from "../src/lib/research/reporting/consistency";
import { DEPTH_CHECKS } from "../src/lib/research/reporting/depth";

const scope = { asset: "SoFi Technologies", segments: ["Technology Platform", "Financial Services", "Lending"] };
const texts = (...values: string[]) => values.map((text, i) => ({ location: `section:s${i}:paragraph:0`, text }));
const conflicts = (...values: string[]) => findFigureConflicts(texts(...values), scope);
const stated = (...values: string[]) => conflicts(...values).map((c) => c.mentions.map((m) => m.stated));

test("the four contradictions of the SoFi report are found", () => {
  assert.deepEqual(stated("The base case uses a terminal ROTE of 12.61%.", "In the base case, long-run value rests on a 15.0% terminal ROTE."), [["12.61%", "15.0%"]]);
  assert.deepEqual(stated("The Technology Platform contribution margin was 5.7% in the first nine months of 2026.", "Nine-month Technology Platform margin fell to ~15%."), [["5.7%", "~15%"]]);
  assert.deepEqual(stated("Loans were below 100% of deposits.", "The loan-to-deposit ratio was ~105%."), [["below 100%", "~105%"]]);
  assert.deepEqual(stated("Loan Platform fees were $115.9M in Q3 2026.", "Loan Platform fees reached $151.2 million in Q3 2026."), [["$115.9M", "$151.2 million"]]);
});

test("a label, another period, another scenario or rounding is not a conflict", () => {
  const same: [string, string][] = [
    ["Personal loan Loan Platform fees were $115.9M in Q3 2026.", "Loan Platform fees reached $151.2 million in Q3 2026."],
    ["Net interest margin was 5.7% in Q3 2026.", "Net interest margin was 5.9% in Q2 2026."],
    ["The bear case uses a terminal ROTE of 10%.", "The bull case uses a terminal ROTE of 17%."],
    ["The base case uses a terminal ROTE of 12.61%.", "The base case holds a 12.6% terminal ROTE."],
    ["Financial Services contribution margin was 50% in Q3 2026.", "Lending contribution margin was 60% in Q3 2026."],
    ["Net revenue was $1.05 billion in Q3 2026.", "Net revenue reached about $1,049 million in Q3 2026."],
    ["Ally's net interest margin was 3.4% in Q3 2026.", "Net interest margin was 5.9% in Q3 2026."],
    ["Adjusted net revenue was $950 million in Q3 2026.", "Net revenue was $962 million in Q3 2026."],
    ["Net revenue grew 38% in Q3 2026.", "Net revenue rose by $260 million to $962 million in Q3 2026."],
    ["The CET1 ratio was 16.9% in Q3 2026, above the 7% requirement.", "The regulatory minimum CET1 ratio is 7.0%."],
  ];
  for (const [a, b] of same) assert.deepEqual(stated(a, b), [], `${a} / ${b}`);
});

test("a valuation input that differs from the code value is a conflict even when stated once", () => {
  const artifacts = [{ artifact_type: "valuation_scenario_set", content_json: { method_inputs: [
    { method: "residual_income", scenario_type: "base", discount_rate: 0.125, terminal: { growth_rate: 0.03, rote: 0.1261 } },
    { method: "residual_income", scenario_type: "bear", discount_rate: 0.125, terminal: { growth_rate: 0.02, rote: 0.1 } }] } },
    { artifact_type: "financial_analytics", content_json: { segments: { annual: { columns: ["fiscal_year", "segment"], rows: [[2025, "TechnologyPlatformSegment"]] } } } }];
  const built = consistencyScope("SoFi", artifacts);
  assert.deepEqual(built.segments, ["Technology Platform"]);
  const [found] = findFigureConflicts(texts("The base case assumes a terminal ROTE of 15.0%.", "Cost of equity is 12.5%.", "The bear case uses a terminal ROTE of 10%."), built);
  assert.deepEqual([found.mentions[0].stated, found.code_values], ["15.0%", [{ scenario: "base", value: "12.61%" }, { scenario: "bear", value: "10%" }]]);
  assert.match(conflictFindings([found])[0].issue, /15\.0% \(section s0\).*12\.61% \(base\)/);
});

test("edits stay inside the conflict, add no new figure and must settle it", () => {
  const list = texts("Loan Platform fees were $115.9M in Q3 2026.", "Loan Platform fees reached $151.2 million in Q3 2026.");
  const found = findFigureConflicts(list, scope), errors = (location: string, text: string) => consistencyEditErrors([{ location, text }], found, list, [], scope);
  assert.deepEqual(errors("section:s0:paragraph:0", "Personal loan Loan Platform fees were $115.9M in Q3 2026."), []);
  assert.match(errors("section:other:paragraph:0", "x")[0], /isn't a location/);
  assert.match(errors("section:s0:paragraph:0", "Loan Platform fees were $140M in Q3 2026.")[0], /no conflict, citation or code value holds: 140/);
  assert.match(errors("section:s0:paragraph:0", "Loan Platform fees were only $115.9M in Q3 2026.")[0], /Still in conflict/);
});

const plan = (id: string, coverage: string[]) => ({ id, title: id, purpose: "Explain", coverage, artifact_ids: [], evidence_ids: [] });
const input = { asset_name: "SoFi Technologies", cutoff: "2026-12-01", is_test: true, artifacts: [], evidence: [], required_coverage: ["conclusion", "valuation", "business"] };
const prose = (p: ReturnType<typeof plan>, text: string) => ({ ...p, paragraphs: [{ kind: "analysis", text, evidence_ids: [], artifact_ids: [] }], counterevidence: "Competition.", implication: "Growth holds.", gaps: [], tables: [] });
const written: Record<string, string> = { business: "Net interest margin was 5.7% in Q3 2026.", valuation: "Net interest margin was 5.9% in Q3 2026.", summary: "Net interest margin was 6.3% in Q3 2026." };

async function draft(repair: CompositionActions["repair"], text = written) {
  const events: string[] = [];
  const actions: CompositionActions = {
    plan: async () => ({ sections: [plan("summary", ["conclusion"]), plan("business", ["business"]), plan("valuation", ["valuation"])],
      coverage: ["conclusion", "valuation", "business"].map((key) => ({ key, status: "qualified", rationale: "x", section_ids: [key === "conclusion" ? "summary" : key] })),
      questions: [{ id: "q", question: "Margin?", materiality: "supporting", status: "qualified", answer: "Net interest margin was 5.7% in Q3 2026.", evidence_ids: [], artifact_ids: [], follow_up: "x" }] }) as any,
    write: async (p, _o, _f, completed) => { events.push(`write:${p.id}:${completed.map((s) => s.paragraphs[0].text.match(/[\d.]+%/)?.[0])}`); return prose(p as any, text[p.id]) as any; },
    review: async () => ({ review_summary: "x", quality_score: 1, recommendations: [], findings: [], review_verdict: "pass", depth_checks: DEPTH_CHECKS.map((c) => ({ id: c.id, status: "met" as const, section_id: "", why: "x" })) }),
    save: async (type, scope) => { events.push(`save:${type}:${scope}`); },
    ...(repair ? { repair: async (...args) => { events.push("repair"); return repair(...args); } } : {}),
  };
  const result = await composeDraft(input as any, actions);
  return { events, result, actions };
}

test("chapters are reconciled before the verdict is written and once after it, with at most two repair calls", async () => {
  const { events, result } = await draft(async (found) => found.flatMap((c) => c.mentions.map((m) => ({ location: m.location, text: "Net interest margin was 5.9% in Q3 2026." }))));
  assert.equal(events.filter((e) => e === "repair").length, 2);
  assert.ok(events.includes("write:summary:5.9%,5.9%"), "the verdict reads the corrected chapters");
  assert.ok(result.document.sections.every((s) => s.paragraphs[0].text.includes("5.9%")));
  assert.match(result.outline.questions[0].answer, /5\.9%/);
  assert.deepEqual(result.document.sections.map((s) => s.id), ["summary", "business", "valuation"]);
  assert.ok(events.lastIndexOf("save:report_section:summary") > events.lastIndexOf("repair"));
});

test("a report without conflicts makes no repair call, and unrepaired conflicts reach the review", async () => {
  const same = Object.fromEntries(Object.keys(written).map((key) => [key, "Net interest margin was 5.7% in Q3 2026."]));
  assert.ok(!(await draft(async () => { throw new Error("not called"); }, same)).events.includes("repair"));
  const open = await draft(async () => []);
  const { review } = await reviewDraftedReport(input as any, open.actions, open.result);
  assert.equal(review.findings.filter((f) => f.source === "consistency_check").length, 1);
});

test("editing a text keeps its citations and ids", () => {
  const section = { ...prose(plan("s", ["business"]), "Old."), paragraphs: [{ kind: "fact", text: "Old.", evidence_ids: ["e1"], artifact_ids: ["a1"] }], key_reasons: [{ headline: "H", explanation: "E", figure: "5%", evidence_ids: ["e1"] }] } as any;
  const { sections } = applyConsistencyEdits([section], [], [{ location: "section:s:paragraph:0", text: "New." }, { location: "section:s:key_reason:0:figure", text: "6%" }]);
  assert.deepEqual(sections[0].paragraphs[0], { kind: "fact", text: "New.", evidence_ids: ["e1"], artifact_ids: ["a1"] });
  assert.deepEqual([sections[0].key_reasons![0].figure, sections[0].key_reasons![0].evidence_ids, sections[0].id], ["6%", ["e1"], "s"]);
  assert.equal(reportTexts([section], []).length, 6);
});
