import test from "node:test";
import assert from "node:assert/strict";
import { pollTick, runProgressIsLive, QUALITY_REFRESH_MS, qualityNeedsRefresh, qualityRefreshKey } from "../src/lib/research/run-polling";

test("the run page polls only while the run or a queued job can still change", () => {
  assert.equal(runProgressIsLive("running", "running"), true);
  assert.equal(runProgressIsLive("pending", "queued"), true, "a newly queued run");
  assert.equal(runProgressIsLive("waiting_for_human", "queued"), true, "an approval or re-run decision re-arms polling for its job");
  assert.equal(runProgressIsLive("waiting_for_human", "completed"), false, "a run waiting at a gate is not polled");
  assert.equal(runProgressIsLive("completed", "completed"), false);
  assert.equal(runProgressIsLive("needs_more_work", "failed"), false);
  assert.equal(runProgressIsLive(undefined, undefined), false);
});

test("a poll tick is skipped while the previous request is in flight or the tab is hidden", async () => {
  let calls = 0, hidden = false;
  let finish!: () => void;
  const tick = pollTick(() => { calls += 1; return new Promise<void>(resolve => { finish = resolve; }); }, () => hidden);
  tick();
  tick();
  assert.equal(calls, 1, "no overlapping request");
  finish();
  await new Promise(resolve => setImmediate(resolve));
  hidden = true;
  tick();
  assert.equal(calls, 1, "no request while hidden");
  hidden = false;
  tick();
  assert.equal(calls, 2);
});

test("quality gates are re-evaluated only when the run moves, or after QUALITY_REFRESH_MS", () => {
  const run = { status: "running", updated_at: "t1", actual_cost_usd: "0.10",
    stages: [{ stage_key: "evidence_extraction", status: "running" }], tasks: [{ id: "a", status: "running" }] };
  const counts = { sources: 4, modelCalls: 3, backtests: 0 };
  const key = qualityRefreshKey(run, counts);
  assert.equal(qualityRefreshKey({ ...run }, { ...counts }), key);
  assert.equal(qualityNeedsRefresh(null, key, 0), true);
  const shown = { key, at: 1_000 };
  assert.equal(qualityNeedsRefresh(shown, key, 1_000 + QUALITY_REFRESH_MS - 1), false);
  assert.equal(qualityNeedsRefresh(shown, key, 1_000 + QUALITY_REFRESH_MS), true);
  for (const moved of [
    qualityRefreshKey({ ...run, tasks: [{ id: "a", status: "completed" }] }, counts),
    qualityRefreshKey({ ...run, stages: [{ stage_key: "evidence_extraction", status: "completed" }] }, counts),
    qualityRefreshKey(run, { ...counts, sources: 5 }),
    qualityRefreshKey(run, { ...counts, modelCalls: 4 }),
    qualityRefreshKey({ ...run, actual_cost_usd: "0.20" }, counts),
  ]) {
    assert.notEqual(moved, key);
    assert.equal(qualityNeedsRefresh(shown, moved, 1_001), true);
  }
});
