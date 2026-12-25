import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { codeOnlyValuation, filedInputs, type FiledFacts } from "../src/lib/research/scoring/filed-facts";
import { guidedProfit, profitRunRate, valuationInputChecks } from "../src/lib/research/scoring/valuation-inputs";
import { historyRatios } from "../src/lib/research/valuation/engine";
import { runChecks } from "../src/lib/research/scoring/checks";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const cases = read("../evals/eval-set.json").cases as { id: string; cik: string; cutoff: string; known_input_failures?: Record<string, string> }[];
const fixture = (id: string) => read(`../evals/fixtures/${id}.json`) as FiledFacts;
const run = (id: string) => { const built = codeOnlyValuation(fixture(id)); return { ...built, checks: valuationInputChecks({ valuation: built.valuation, financialInputs: built.inputs }) }; };
const status = (checks: ReturnType<typeof valuationInputChecks>, id: string) => checks.find((c) => c.id === id)!.status;

for (const item of cases) test(`valuation inputs from filed facts: ${item.id}`, () => {
  const facts = fixture(item.id), { method, checks } = run(item.id);
  assert.deepEqual([facts.case, facts.cik, facts.cutoff], [item.id, item.cik, item.cutoff]);
  assert.ok(Object.values(facts.facts).flat().every((cell) => cell[3] <= item.cutoff), "nothing filed after the cutoff");
  assert.equal(method, item.id === "RIVN" ? "none" : ["SOFI", "USB"].includes(item.id) ? "bank" : "fcff");
  assert.deepEqual(checks.filter((c) => c.status === "fail").map((c) => c.id), Object.keys(item.known_input_failures ?? {}));
  if (method !== "none") for (const id of ["valuation_tax_rate", "valuation_terminal_multiple", "valuation_date_identity"]) assert.equal(status(checks, id), "pass", id);
});

test("a tax credit year is not carried into the forecast, and an IFRS filer's own tax rate is used", () => {
  const uber = historyRatios(filedInputs(fixture("UBER")));
  assert.equal(uber.tax_rate_source, "year_to_date");
  assert.ok(uber.tax_rate > 0.2 && uber.tax_rate < 0.35);
  const novo = historyRatios(filedInputs(fixture("NVO")));
  assert.deepEqual([novo.tax_rate_source, Number(novo.tax_rate.toFixed(3))], ["history", 0.207]);
});

test("depreciation larger than the asset base is not rolled forward from it", () => {
  assert.equal(historyRatios(filedInputs(fixture("PLD"))).ppe, null, "a REIT's net PP&E tag leaves out its real estate");
  assert.ok(historyRatios(filedInputs(fixture("ADBE"))).ppe);
});

test("each check fails on the fault it is for", () => {
  const { valuation, inputs } = run("USB");
  const failing = (change: (v: any) => void) => {
    const v = structuredClone(valuation);
    change(v);
    return valuationInputChecks({ valuation: v, financialInputs: inputs }).filter((c) => c.status === "fail").map((c) => c.id);
  };
  assert.deepEqual(failing(() => {}), []);
  assert.deepEqual(failing((v) => { v.scenario_statements.base[0].tax_rate = 0.05; }), ["valuation_tax_rate"]);
  assert.deepEqual(failing((v) => { v.scenario_statements.base[2].tax_rate = 0.02; }), ["valuation_tax_rate"]);
  assert.deepEqual(failing((v) => { v.scenario_statements.base[0].operating_income *= 0.7; }), ["valuation_first_year_profit"]);
  assert.ok(failing((v) => { for (const s of v.method_inputs) { s.terminal.rote = 0.6; s.discount_rate = 0.05; } }).includes("valuation_terminal_multiple"));
  assert.deepEqual(failing((v) => { for (const s of v.method_inputs) s.equity_bridge = s.opening_book.tangible_equity; }), ["valuation_date_identity"], "a reported book that is not carried to the valuation date");
  const fcff = run("ITW"), late = structuredClone(fcff.valuation)!;
  for (const s of late.method_inputs) s.timing.first_year_fraction = 1;
  assert.deepEqual(valuationInputChecks({ valuation: late, financialInputs: fcff.inputs }).filter((c) => c.status === "fail").map((c) => c.id), ["valuation_date_identity"]);
});

test("the run rate uses last year's seasonality when it is known", () => {
  const rate = profitRunRate(filedInputs(fixture("USB"))!, 2026, "pretax_income")!;
  assert.deepEqual([rate.quarters, rate.reported], [3, 7940]);
  assert.ok(rate.low < rate.high);
  assert.equal(profitRunRate(filedInputs(fixture("NVO"))!, 2026, "operating_income"), null);
});

test("guidance is read from claims: newest full-year profit range, never a quarter or another year", () => {
  const claim = (claim_text: string, published_at = "2026-10-28") => ({ claim_text, published_at });
  const old = claim("The company expects full-year 2026 adjusted net income of approximately $800 million.", "2026-05-01");
  const newest = guidedProfit([old, claim("Management raised its full-year 2026 guidance to adjusted net income of $825 million to $850 million.")], 2026)!;
  assert.deepEqual([newest.measure, newest.adjusted, newest.low, newest.high], ["net_income", true, 825, 850]);
  const billions = guidedProfit([claim("The company expects fiscal 2026 operating income of $1.2 to $1.4 billion.")], 2026)!;
  assert.deepEqual([billions.low, billions.high], [1200, 1400]);
  for (const text of ["The company expects Q4 2026 net income of $200 million.", "The company expects full-year 2027 net income of $900 million.", "Full-year 2026 net income was $841 million.",
    "The company expects full-year 2026 revenue of $5 billion and net income growth."]) assert.equal(guidedProfit([claim(text)], 2026), null, text);
  const { valuation, inputs } = run("USB"), income = (valuation!.scenario_statements as any).base[0].nopat;
  const against = (amount: number) => status(valuationInputChecks({ valuation, financialInputs: inputs, claims: [claim(`The bank expects full-year 2026 net income of $${amount.toFixed(0)} million.`)] }), "valuation_guidance");
  assert.deepEqual([against(income), against(income * 1.3)], ["pass", "fail"]);
});

test("a scored run carries the valuation input checks", () => {
  const { valuation } = run("USB");
  const checks = runChecks({ run: { id: "r", asset_slug: "a", asset_name: "A", status: "completed", pipeline_version: 3, created_at: "2026-12-01T00:00:00Z", cutoff: "2026-12-01T00:00:00Z", metadata: {} }, review: null, document: null,
    artifacts: [{ id: "v", artifact_type: "valuation_scenario_set", scope_key: "v", artifact_version: 1, content_json: valuation }], hygiene: { accepted_claims: 0, claims_after_cutoff: 0, undated_claims: 0 } });
  assert.equal(checks.find((c) => c.id === "valuation_date_identity")!.status, "pass");
  assert.equal(checks.find((c) => c.id === "valuation_first_year_profit")!.status, "n/a");
});
