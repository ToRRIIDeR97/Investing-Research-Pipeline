import "./support";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { read } from "./support";

const build = () => import("../../../src/lib/research/rating/build");
const valuation = {
  valuation_status: "complete", current_market_price: 100,
  value_today_bear: 80, value_today_base: 125, value_today_bull: 160,
  sanity: { flags: [{ flag: "terminal_share" }] },
};
const priceHistory = { valuation_price: { verified: true }, beta: { verified: true } };

test("AC-13: a valued run is rated", async () => {
  const { buildStockRating } = await build();
  const r = buildStockRating({ valuation, priceHistory, yearsCaptured: 5 });
  assert.equal(r.artifact_type, "stock_rating");
  assert.equal(r.status, "rated");
  assert.equal(r.price, 100);
  assert.deepEqual(r.value_today, { bear: 80, base: 125, bull: 160 });
  assert.equal(r.data_quality, "High");
  assert.equal(r.confidence, 90);
  assert.equal(r.raw_deviation, -0.2);
  assert.equal(r.adjusted_deviation, -0.1897);
  assert.equal(r.valuation_grade, "A-");
  assert.equal(r.valuation_label, "Moderate discount");
  assert.equal(r.composite_deviation, -0.1794);
  assert.equal(r.composite_grade, "A-");
  assert.equal(r.macro.credit_z, null);
  assert.equal(r.macro.status, "unavailable");
  assert.ok(r.method.length > 0);
});

test("AC-13: a withheld valuation gives a withheld rating", async () => {
  const { buildStockRating } = await build();
  const r = buildStockRating({ valuation: { ...valuation, valuation_status: "withheld" }, priceHistory, yearsCaptured: 5 });
  assert.equal(r.status, "withheld");
  assert.ok(r.withheld_reason);
  assert.equal(r.valuation_grade, null);
  assert.equal(r.composite_grade, null);
  assert.equal(r.confidence, null);
});

test("AC-14: checklist measures read the rating", async () => {
  const { buildStockRating } = await build();
  const { measureValue, MEASURE_KEYS } = await import("../../../src/lib/research/checklist/measures");
  assert.ok((MEASURE_KEYS as readonly string[]).includes("trend_score_pct"));
  assert.ok((MEASURE_KEYS as readonly string[]).includes("valuation_deviation_pct"));
  const rating = buildStockRating({ valuation, priceHistory, yearsCaptured: 5 });
  const artifacts = [{ artifact_type: "stock_rating", artifact_version: 1, content_json: rating }];
  assert.equal(measureValue("trend_score_pct" as any, artifacts).value, null, "price trend is no longer part of the rating");
  assert.deepEqual(measureValue("valuation_deviation_pct" as any, artifacts), { value: -18.97, display: "-19.0%" });
  const none = measureValue("trend_score_pct" as any, []);
  assert.equal(none.value, null);
});

test("AC-15: the panel shows a rated run", async () => {
  const { buildStockRating } = await build();
  const { StockRatingPanel } = await import("../../../src/components/report/stock-rating");
  const rating = buildStockRating({ valuation, priceHistory, yearsCaptured: 5 });
  const html = renderToStaticMarkup(<StockRatingPanel artifacts={[{ artifact_type: "stock_rating", content_json: rating }]} />);
  assert.match(html, /A-/);
  assert.match(html, /Moderate discount/);
  assert.match(html, /90/);
  assert.equal(renderToStaticMarkup(<StockRatingPanel artifacts={[]} />), "");
});

test("AC-15: the panel shows why a rating is withheld", async () => {
  const { buildStockRating } = await build();
  const { StockRatingPanel } = await import("../../../src/components/report/stock-rating");
  const rating = buildStockRating({ valuation: null, priceHistory, yearsCaptured: 5 });
  const html = renderToStaticMarkup(<StockRatingPanel artifacts={[{ artifact_type: "stock_rating", content_json: rating }]} />);
  assert.match(html, /withheld/i);
});

test("AC-16: decision synthesis writes stock_rating and the type is registered", async () => {
  const { artifactTypes } = await import("../../../src/lib/research/artifacts/contracts");
  assert.equal((artifactTypes as Record<string, string>).stock_rating, "stock_rating");
  const handler = read("src/lib/research/handlers/decision-synthesis.ts");
  assert.match(handler, /buildStockRating\(/);
  assert.match(handler, /artifact_type: "stock_rating"/);
  assert.match(read("src/components/report/valuation-summary.tsx"), /<StockRatingPanel/);
  assert.match(read("src/lib/api/checklists.ts"), /'stock_rating'/);
});
