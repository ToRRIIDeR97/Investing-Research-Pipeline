import assert from "node:assert/strict";
import test from "node:test";
import { ANALYSIS_PACKET_BYTES, fitAnalysisPacket } from "../src/lib/research/call-packet";
import { documentsRead, rankEvidence, stageTerms, wronglyAbsent } from "../src/lib/research/evidence-selection";
import { consistencyEditErrors, consistencyScope, findFigureConflicts } from "../src/lib/research/reporting/consistency";
import { claimUse } from "../src/lib/research/scoring/load";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const claim = (n: number, claim_text: string, source_title: string, extra = {}) => ({ id: uuid(n), claim_text, source_title, source_id: `s-${source_title}`, document_chunk_id: uuid(n + 5000),
  char_start: 10, char_end: 900, confidence: 0.9, published_at: "2026-10-28T00:00:00.000Z", quote: "The filing says so in its own words, at some length. ".repeat(7), ...extra });
const filings = ["10-Q Q3 2026", "10-Q Q2 2026", "10-K FY2025", "Q3 2026 earnings release", "10-Q Q1 2026"];
const run = () => [...Array.from({ length: 634 }, (_, i) => claim(i, `Note ${i} on ${["loan balances", "credit losses", "interest income", "securities held", "lease terms"][i % 5]} with an amount of ${i} million and the accounting policy applied to it during the period.`, filings[i % 5])),
  ...Array.from({ length: 47 }, (_, i) => claim(700 + i, `Executive compensation item ${i}: the board's bonus plan and director ownership of ${i} shares.`, "Proxy statement 2026"))];

test("a stage's packet holds the claims it needs from every document and stays under the limit", () => {
  const claims = run(), packet = { asset: { symbol: "X" }, evidence_claims: rankEvidence(claims, stageTerms("business_process_analysis")), artifacts: [{ id: "a", artifact_type: "t", content_json: { x: "y".repeat(2000) } }] };
  const fitted = fitAnalysisPacket(packet);
  assert.ok(Buffer.byteLength(JSON.stringify(fitted)) <= ANALYSIS_PACKET_BYTES);
  assert.equal(fitted.evidence_claims.filter((c) => c.source_title === "Proxy statement 2026").length, 47, "management facts reach the stage that scores management");
  assert.ok(fitted.evidence_claims.length > 400, `${fitted.evidence_claims.length} of 681 claims`);
  const tight = fitAnalysisPacket(packet, 14_000).evidence_claims;
  assert.equal(new Set(tight.map((c) => c.source_title)).size, 6, "even a small packet samples every document");
  const valuation = rankEvidence(claims, stageTerms("asset_valuation")).slice(0, 60).map((c) => c.id);
  assert.notDeepEqual(valuation, packet.evidence_claims.slice(0, 60).map((c) => c.id), "each stage gets its own order");
  assert.equal(new Set(packet.evidence_claims.map((c) => c.id)).size, 681);
});

test("ranking gives every plan question its claims and puts already used claims first", () => {
  const claims = [claim(1, "Unrelated note.", "A"), claim(2, "Net charge-offs were $212 million.", "A"), claim(3, "Footnote.", "A"), claim(4, "Policy text.", "B")];
  const ranked = rankEvidence(claims, "charge-off", { questionIds: new Map([[uuid(4), ["credit"]]]), first: new Set([uuid(3)]) }).map((c) => c.id);
  assert.deepEqual(ranked.slice(0, 3), [uuid(3), uuid(4), uuid(2)]);
});

test("documents_read counts facts per document, and calling a read document unavailable is caught and repairable", () => {
  const evidence = run(), documents = documentsRead(evidence);
  assert.deepEqual(documents.find((d) => d.title.startsWith("Proxy")), { title: "Proxy statement 2026", published: "2026-10-28", facts: 47 });
  for (const text of ["No current proxy statement was available, so pay is not assessed.", "The proxy statement was not available.", "No 2026 DEF 14A was available.", "This view lacks a proxy statement."])
    assert.equal(wronglyAbsent(text, documents).length, 1, text);
  for (const text of ["The proxy statement does not disclose the bonus threshold.", "No earnings call transcript was available.", "The 10-K shows no impairment."]) assert.equal(wronglyAbsent(text, documents).length, 0, text);
  const texts = [{ location: "section:track-record:gap:0", text: "No proxy statement was available." }], scope = consistencyScope("X", [], evidence);
  const conflicts = findFigureConflicts(texts, scope);
  assert.deepEqual([conflicts[0].subject, conflicts[0].documents_read?.[0].facts], ["proxy statement", 47]);
  const edit = (text: string) => consistencyEditErrors([{ location: texts[0].location, text }], conflicts, texts, [], scope);
  assert.deepEqual(edit("The proxy statement does not give the bonus threshold."), []);
  assert.match(edit("The proxy statement was not available.")[0], /Still in conflict/);
});

test("claim use counts claims accepted, used by an analysis and cited, and names unused documents", () => {
  const use = claimUse([{ id: uuid(1), title: "10-Q" }, { id: uuid(2), title: "10-Q" }, { id: uuid(3), title: "Proxy" }, { id: uuid(4), title: "Letter" }],
    [{ artifact_type: "moat_assessment", content_json: { supporting_claim_ids: [uuid(1), uuid(2)] } }, { artifact_type: "report_document", content_json: { evidence: [{ id: uuid(3) }] } }],
    { sections: [{ paragraphs: [{ evidence_ids: [uuid(1)] }] }], questions: [{ evidence_ids: [uuid(4)] }], evidence: [{ id: uuid(3) }] });
  assert.deepEqual(use, { accepted: 4, used: 2, cited: 2, documents: 3, documents_used: 2, unused_documents: ["Proxy"] });
});
