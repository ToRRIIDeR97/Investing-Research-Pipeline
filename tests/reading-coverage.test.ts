import { test } from "node:test";
import assert from "node:assert/strict";
import { coreDocuments, isCorePassage, readsCoreDocuments, selectCorePassages, type CoreDocument, type RetrievedPassage, type RunDocument } from "../src/lib/research/memory";
import { evidenceTargets } from "../src/lib/research/handlers/evidence-extraction";
import { rankEvidencePacket } from "../src/lib/research/sources/corpus";
import { claimsPerQuestion, cleanQuestionIds, planQuestions, questionNeed, type SourceCoverage } from "../src/lib/research/sources/reading-coverage";
import { sourceCoverageGaps } from "../src/lib/research/scoring/checks";

const doc = (id: string, role: string, sourceType: string, periodEnd: string | null, publishedAt = periodEnd) =>
  ({ id, role, sourceType, title: id, periodEnd, publishedAt }) as RunDocument;
const passage = (source_id: string, n: number, section: string, text = `Passage ${n} of ${source_id}: `.padEnd(200, `word${n} `)) =>
  ({ passage_id: `${source_id}-${n}`, source_id, chunk_index: n, section_path: [section], text }) as RetrievedPassage;

test("core documents are the newest of each kind, never one published after the cutoff", () => {
  const documents = [
    doc("q3", "regulatory_filing", "10-Q", "2026-09-30"), doc("q2", "regulatory_filing", "10-Q", "2026-06-30"),
    doc("k25", "regulatory_filing", "10-K", "2025-12-31"), doc("k24", "regulatory_filing", "10-K", "2024-12-31"),
    doc("er", "earnings_release", "8-K", "2026-10-27"), doc("board", "regulatory_filing", "8-K", "2026-11-05"),
    doc("proxy", "proxy_and_governance", "DEF 14A", "2026-04-30"), doc("13g", "proxy_and_governance", "SC 13G", "2026-11-14"),
    doc("deck", "company_investor_relations", "web", null), doc("late", "earnings_release", "8-K", "2027-01-30"),
  ];
  const core = coreDocuments(documents, "2026-11-30");
  assert.deepEqual(core.map((item) => [item.doc.id, item.kind, item.mode]), [["er", "earnings", "full"], ["q3", "quarterly", "full"],
    ["k25", "annual", "sections"], ["deck", "investor_material", "sections"], ["proxy", "proxy", "sections"]]);
  // After a new annual report, the older quarterly report is no longer the document to read in full.
  const newYear = coreDocuments([...documents, doc("k26", "regulatory_filing", "10-K", "2026-12-31")]);
  assert.equal(newYear.find((item) => item.kind === "quarterly")?.mode, "sections");
});

test("core reading drops legal and cover text but keeps a full document's notes", () => {
  const full = { kind: "quarterly", mode: "full" } as const;
  assert.ok(isCorePassage(full, passage("q", 1, "Note 7. Deposits")));
  for (const section of ["Table of Contents", "Signatures", "Item 6. Exhibits", "Cautionary Forward-Looking Statements"]) assert.ok(!isCorePassage(full, passage("q", 1, section)), section);
  assert.ok(!isCorePassage(full, passage("q", 1, "Note 7. Deposits", "Page 7")));
  assert.ok(!isCorePassage({ kind: "proxy", mode: "sections" }, passage("p", 1, "How to attend the meeting")));
  assert.ok(isCorePassage({ kind: "proxy", mode: "sections" }, passage("p", 1, "Summary Compensation Table")));
});

test("the core budget goes to fully read documents first, skips repeats and shares the rest", () => {
  const core: CoreDocument[] = [{ doc: doc("q", "regulatory_filing", "10-Q", "2026-09-30"), kind: "quarterly", mode: "full" },
    { doc: doc("d", "company_investor_relations", "web", null), kind: "investor_material", mode: "sections" },
    { doc: doc("p", "proxy_and_governance", "DEF 14A", "2026-04-30"), kind: "proxy", mode: "sections" }];
  const passages = [3, 1, 2].map((n) => passage("q", n, "Deposits")).concat({ ...passage("q", 4, "Deposits"), text: passage("q", 1, "Deposits").text.toUpperCase() },
    Array.from({ length: 9 }, (_, n) => passage("d", n, "Results")), Array.from({ length: 9 }, (_, n) => passage("p", n, "Executive Officers")));
  const [q, d, p] = selectCorePassages(core, passages, 7);
  assert.deepEqual(q.passages.map((item) => item.chunk_index), [1, 2, 3]);
  assert.equal(q.eligible, 3);
  assert.deepEqual([d.passages.length, p.passages.length, d.eligible], [2, 2, 9]);
});

test("only full reports read core documents, and the fact target follows what is read", () => {
  assert.ok(readsCoreDocuments("deep_dive", {}));
  assert.ok(!readsCoreDocuments("quick_update", {}));
  assert.ok(!readsCoreDocuments("deep_dive", { RESEARCH_CORE_PASSAGES_MAX: "0" }));
  assert.equal(evidenceTargets("deep_dive", 73, {}).target, 160);
  assert.equal(evidenceTargets("deep_dive", 73, {}, 535).target, 535);
  assert.equal(evidenceTargets("deep_dive", 73, {}, 5000).target, 600);
  assert.equal(evidenceTargets("deep_dive", 73, { RESEARCH_EVIDENCE_TARGET_MAX: "100" }, 535).target, 100);
});

const framing = { key_questions: [{ id: "deposit_funding", question: "Is the deposit funding advantage durable through 2027?", falsifier: "Brokered deposits above 20% of total deposits", why_it_decides_value: "Funding cost" },
  { id: "tech_platform", question: "Is Galileo worth owning?", falsifier: "Loss of a client", why_it_decides_value: "Option value" }, { question: "no id" }] };

test("each plan question searches with its own words, without thresholds or years", () => {
  const questions = planQuestions(framing);
  assert.deepEqual(questions.map((question) => question.id), ["deposit_funding", "tech_platform"]);
  assert.deepEqual(planQuestions(null), []);
  const need = questionNeed(questions[0], ["a"]);
  assert.match(need.query, /deposit funding.*Brokered deposits/);
  assert.doesNotMatch(need.query, /\d|durable/);
  assert.match(questionNeed(questions[0], ["a"], true).query, /Funding cost/);
});

test("question tags keep only the plan's ids, and the packet serves every question before filling by type", () => {
  const questions = planQuestions(framing);
  assert.deepEqual(cleanQuestionIds(["tech_platform", "tech_platform", "invented"], questions), ["tech_platform"]);
  assert.deepEqual(cleanQuestionIds("tech_platform", questions), []);
  assert.deepEqual(claimsPerQuestion([{ question_ids: ["tech_platform"] }, {}], questions), { deposit_funding: 0, tech_platform: 1 });
  const rows = [...Array.from({ length: 5 }, (_, n) => ({ id: `r${n}`, claim_type: `type${n}`, confidence: 0.9 })),
    { id: "weak", claim_type: "type0", confidence: 0.3, question_ids: ["tech_platform"] }];
  assert.deepEqual(rankEvidencePacket(rows, 3).map((row) => row.id), ["weak", "r0", "r1"]);
});

test("the coverage check names unread documents and thin questions, and skips runs without coverage", () => {
  const core = (mode: "full" | "sections", read: number) => ({ source_id: mode, title: mode, kind: "x", mode, stored: 200, eligible: 100, read });
  const coverage = (full: number, sections: number, claims: number): SourceCoverage => ({ documents: 2, documents_read: 2, passages: 400, passages_read: full + sections, claims: 9,
    core: [core("full", full), core("sections", sections)], questions: [{ id: "q", question: "Q?", claims, searched_again: false }] });
  assert.deepEqual(sourceCoverageGaps(coverage(95, 50, 3)), { documents: [], questions: [] });
  const gaps = sourceCoverageGaps(coverage(80, 40, 2))!;
  assert.deepEqual([gaps.documents.map((item) => item.title), gaps.questions.map((item) => item.id)], [["full", "sections"], ["q"]]);
  assert.equal(sourceCoverageGaps(null), null);
});
