import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

test("model-calls rejects a bad limit or since query value with 400 (#135)", async () => {
  const { GET } = await import("../src/app/api/research-runs/[id]/model-calls/route");
  const id = crypto.randomUUID();
  for (const query of ["limit=abc", "limit=0", "limit=1001", "limit=1.5", "since=not-a-date"]) {
    assert.equal((await GET(new NextRequest(`http://localhost/api/research-runs/${id}/model-calls?${query}`), params(id))).status, 400, query);
  }
});

test("run and view pages bound the theater lists, stop polling finished runs and only link safe URLs (#130, #135)", () => {
  const run = readFileSync("src/app/assets/[id]/run/page.tsx", "utf8");
  assert.match(run, /agent-traces\?summary=1&limit=\$\{THEATER_ROW_LIMIT\}/);
  assert.match(run, /model-calls\?summary=1&limit=\$\{THEATER_ROW_LIMIT\}/);
  assert.match(run, /safeUrl\(source\.url\)/);
  const view = readFileSync("src/app/assets/[id]/view/page.tsx", "utf8");
  assert.match(view, /runIsTerminal\(shownRun\.current\?\.status\)/);
  assert.match(view, /pickShownRun\(orderedRuns, targetRunId, pinnedRunId\.current\)/);
  const sources = readFileSync("src/components/memo/sources-page.tsx", "utf8");
  assert.match(sources, /safeUrl\(source\.url \?\? source\.canonical_url\)/);
  assert.doesNotMatch(view + sources, /source\.uri/);
  const statements = readFileSync("src/components/financial-statements.tsx", "utf8");
  assert.match(statements, /\.map\(safeUrl\)\.find\(Boolean\)/);
});

test("review and plan approval record the API caller, never a body-supplied reviewer (#135)", () => {
  const review = readFileSync("src/app/api/research-runs/[id]/review/route.ts", "utf8");
  const approve = readFileSync("src/app/api/research-runs/[id]/approve-plan/route.ts", "utf8");
  assert.match(review, /reviewed_by: UNAUTHENTICATED_REVIEWER/);
  assert.doesNotMatch(review, /body\.reviewedBy/);
  assert.match(approve, /const approvedBy = UNAUTHENTICATED_REVIEWER/);
  assert.doesNotMatch(approve, /body\.approved_by/);
});
