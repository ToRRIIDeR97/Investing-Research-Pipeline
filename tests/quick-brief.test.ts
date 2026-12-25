import "../Implementations/quant-page/acceptance/support";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import type { ModelProvider, ModelRequest } from "../src/lib/agent-harness/types";
import type { QuantInputs } from "../src/lib/quant/inputs";
import { quotedIn, supported, unsupportedFigures } from "../src/lib/research/quick-brief/checks";
import { loadBriefFilings, selectAnnual } from "../src/lib/research/quick-brief/filings";
import { parseDocument } from "../src/lib/research/memory/passages";

process.env.RESEARCH_MODEL_PROVIDER = "mock";
const NOW = new Date("2026-12-20T12:00:00Z");
const para = (text: string) => `<p>${text} ${"This sentence adds ordinary detail about the company so the paragraph is long enough to read. ".repeat(3)}</p>`;
const ANNUAL = `<html><body><h1>FORM 10-K</h1><h1>PART I</h1><h2>Item 1. Business</h2>${para("We sell industrial sensors to factories.")}${para("Customers renew service contracts every year.")}
<h2>Item 1A. Risk Factors</h2>${para("One customer accounted for 31% of revenue.")}${para("A shortage of chips could delay shipments.")}<h2>Item 1B. Unresolved Staff Comments</h2><p>None.</p>
<h2>Item 7. Management's Discussion and Analysis</h2><h3>Results of Operations</h3>${para("Revenue increased 12% primarily due to higher sensor volume.")}</body></html>`;
const QUARTERLY = `<html><body><h2>Management's Discussion and Analysis</h2><h3>Results of Operations</h3>${para("Revenue grew 14% compared with last year, driven by new factories.")}</body></html>`;
const RELEASE = `<html><body><p>Example Corp announces third quarter 2026 results</p><h2>Highlights</h2>${para("Revenue was $1,234.5 million, up 14%.")}</body></html>`;
const RECENT = { form: ["8-K", "10-Q", "10-K"], filingDate: ["2026-10-28", "2026-10-30", "2026-02-20"], reportDate: ["2026-10-28", "2026-09-30", "2025-12-31"],
  accessionNumber: ["0000000001-26-000003", "0000000001-26-000002", "0000000001-26-000001"], primaryDocument: ["cover.htm", "q.htm", "k.htm"], items: ["2.02,9.01", "", ""] };
const secFetch = (overrides: Record<string, () => Response> = {}) => async (url: string) => {
  const hit = Object.entries(overrides).find(([part]) => url.includes(part));
  if (hit) return hit[1]();
  if (url.includes("/submissions/")) return Response.json({ filings: { recent: RECENT } });
  if (url.endsWith("-index.html")) return new Response(`<table><tr><td>8-K</td><td><a href="/ix?doc=/Archives/edgar/data/1/a/cover.htm">cover.htm</a></td><td>8-K</td></tr>
    <tr><td>EX-99.1</td><td><a href="/Archives/edgar/data/1/a/q3pr.htm">q3pr.htm</a></td><td>EX-99.1</td></tr></table>`);
  return new Response(url.endsWith("q3pr.htm") ? RELEASE : url.endsWith("q.htm") ? QUARTERLY : url.endsWith("k.htm") ? ANNUAL : "", { status: 200 });
};

const DAY = 86_400_000;
const bars = Array.from({ length: 520 }, (_, i) => { const close = 90 + i * 0.02; return { day: new Date(Date.parse("2026-12-18") - (519 - i) * DAY).toISOString().slice(0, 10), open: close, high: close, low: close, close, volume: 1_000_000 }; });
const period = (end: string, label: string, days: number, scale: number) => ({ end, label, days, scale });

async function inputs(overrides: Partial<QuantInputs> = {}): Promise<QuantInputs> {
  const { briefFacts } = await import("../src/lib/quant/brief-facts");
  const years = [2021, 2022, 2023, 2024, 2025].map((year, i) => period(`${year}-12-31`, String(year), 365, 1.1 ** i));
  const flow = (base: number) => ({ units: { USD: years.map((item) => ({ start: `${item.label}-01-01`, end: item.end, val: base * item.scale * 1e6, fy: Number(item.label), fp: "FY", form: "10-K", filed: `${Number(item.label) + 1}-02-20` })) } });
  const stock = (base: number, unit = "USD") => ({ units: { [unit]: years.map((item) => ({ end: item.end, val: base * 1e6, fy: Number(item.label), fp: "FY", form: "10-K", filed: `${Number(item.label) + 1}-02-20` })) } });
  const facts = { facts: { "us-gaap": { Revenues: flow(1000), OperatingIncomeLoss: flow(200), NetIncomeLoss: flow(160), IncomeTaxExpenseBenefit: flow(40),
    IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: flow(200), NetCashProvidedByUsedInOperatingActivities: flow(230), PaymentsToAcquirePropertyPlantAndEquipment: flow(50),
    DepreciationDepletionAndAmortization: flow(45), CashAndCashEquivalentsAtCarryingValue: stock(300), LongTermDebtNoncurrent: stock(100), LongTermDebt: stock(100), StockholdersEquity: stock(900), Assets: stock(1800), Liabilities: stock(900),
    WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: flow(40).units.USD.map((row) => ({ ...row, val: 40e6 })) } } }, dei: { EntityCommonStockSharesOutstanding: stock(40, "shares") } } };
  return { ticker: "EXMP", name: "Example Corp", cik: "0000000001", exchange: "NYSE", currency: "USD", as_of: bars.at(-1)!.day, bars, benchmark: { symbol: "^GSPC", bars }, sector_etf: null,
    sector: { sector: "Industrials", sic: "3823", sic_description: "Industrial instruments" }, fundamentals: null, fundamentals_reason: null, notes: [], brief_facts: briefFacts(facts, { ticker: "EXMP", cik: "0000000001", now: NOW }), splits: [], ...overrides } as unknown as QuantInputs;
}

type Edit = (contract: string, answer: any, packet: any) => any;
async function provider(edit: Edit = (_c, answer) => answer, seen: ModelRequest[] = []): Promise<ModelProvider> {
  const { MockProvider } = await import("../src/lib/agent-harness/providers/mock");
  const mock = new MockProvider();
  return { id: "mock", async *stream(request: ModelRequest, signal: AbortSignal) {
    seen.push(request);
    const text = JSON.stringify(request), contract = /quick_brief_(?:read|analysis|cash_cases|return_cases|page)/.exec(text.slice(text.indexOf("output_contract")))![0];
    const events = [];
    let body = "";
    for await (const event of mock.stream(request, signal)) { if (event.type === "text.delta") body += event.text; else events.push(event); }
    const changed = await edit(contract, JSON.parse(body), request);
    yield { type: "text.delta", text: typeof changed === "string" ? changed : JSON.stringify(changed) } as never;
    for (const event of events) yield event;
  } };
}
async function brief(edit?: Edit, options: { limit?: number; limits?: any; fetchImpl?: any; load?: any; seen?: ModelRequest[] } = {}) {
  const { runQuickBrief } = await import("../src/lib/research/quick-brief/pipeline");
  const budget = { limit: options.limit ?? 5, spent: 0, reserved: 0 };
  const result = await runQuickBrief("EXMP", "test", { load: options.load ?? (async () => inputs()), budget, provider: await provider(edit, options.seen), fetchImpl: options.fetchImpl ?? secFetch(), now: NOW, limits: options.limits });
  return { result, budget };
}
const status = (result: { steps: { key: string; status: string }[] }) => Object.fromEntries(result.steps.map((step) => [step.key, step.status]));

test("figures must appear in the cited text with the same size and unit", () => {
  assert.deepEqual(unsupportedFigures("Revenue rose 14% to $1.2 billion in 2026.", ["Revenue was $1,234.5 million, up 14%"]), []);
  assert.deepEqual(unsupportedFigures("Revenue rose 15%.", ["Revenue was up 14%"]), ["15%"]);
  assert.deepEqual(unsupportedFigures("Revenue was $14 billion.", ["Revenue was up 14%"]), ["$14 billion"]);
  assert.deepEqual(unsupportedFigures("Debt is $1.2 billion.", ["Debt is $1.2 million"]), ["$1.2 billion"]);
  assert.deepEqual(unsupportedFigures("It has three segments and 2 plants, as Q3 2026 showed.", ["no figures"]), []);
  assert.deepEqual(unsupportedFigures("Costs rose 31% to $4,579 million by Oct 25, 2026.", ["Costs | 4,579 | 3,491 | 31 | %"]), []);
  assert.deepEqual(unsupportedFigures("Operating income was $77.5 billion.", ["Operating income | $77.5 | $63.7"]), []);
  assert.deepEqual(unsupportedFigures("Costs rose 31%.", ["Costs | 31 | 40"]), ["31%"]);
  assert.equal(quotedIn("customers’ demand   was strong", "Overall, customers' demand was strong."), true);
  assert.equal(quotedIn("was strong", "was strong"), false);
  const citable = new Map([["F1", { id: "F1", text: "up 14%" }]]);
  assert.deepEqual(supported([{ text: "Up 14%.", cites: ["F1", "F9"] }, { text: "Up.", cites: ["F9"] }, { text: "Up 20%.", cites: ["F1"] }], citable, 3), { kept: [{ text: "Up 14%.", cites: ["F1"] }], dropped: 2 });
});

test("reads the newest release, quarterly and annual report by section", async () => {
  const filings = await loadBriefFilings({ cik: "0000000001", now: NOW, fetchImpl: secFetch() });
  assert.deepEqual(filings.documents.map((item) => item.kind), ["release", "quarterly", "annual"]);
  assert.ok(filings.documents[0].url.endsWith("/q3pr.htm"));
  assert.deepEqual(filings.missing, []);
  const sections = selectAnnual(parseDocument(ANNUAL, "text/html").passages).map((passage) => passage.sectionPath.at(-1));
  assert.ok(sections.some((name) => /Business/.test(name!)) && sections.some((name) => /Risk/.test(name!)) && sections.some((name) => /Results/.test(name!)));
  const wrapped = ANNUAL.replace("<h1>PART I</h1>", "<h1>DOCUMENTS INCORPORATED BY REFERENCE</h1><p>None.</p>").replace("<h2>Item 1A. Risk Factors</h2>", "<h2>Part I</h2><p>ITEM 1A. RISK FACTORS</p>").replace("<p>Customers renew", "<h2>Table of Contents</h2><p>Customers renew");
  const texts = selectAnnual(parseDocument(wrapped, "text/html").passages).map((passage) => passage.text).join("\n");
  for (const expected of [/industrial sensors/, /renew service contracts/, /31% of revenue/, /Revenue increased 12%/]) assert.match(texts, expected);
  const partial = await loadBriefFilings({ cik: "0000000001", now: NOW, fetchImpl: secFetch({ "q.htm": () => new Response("", { status: 503 }) }) });
  assert.deepEqual(partial.documents.map((item) => item.kind), ["release", "annual"]);
  assert.match(partial.missing.join(), /quarterly report couldn't be downloaded/);
});

test("writes a cited brief, and code calculates the values and rating", async () => {
  const seen: ModelRequest[] = [];
  const { result } = await brief(undefined, { seen });
  assert.deepEqual(status(result), { gather: "done", read: "done", analyse: "done", assume: "done", write: "done" });
  const ids = new Set([...result.facts, ...result.figures].map((item) => item.id));
  for (const point of [result.page!.view!, ...result.page!.reasons, ...result.page!.risks, ...result.analysis!.risks]) assert.ok(point.cites.length && point.cites.every((id) => ids.has(id)));
  const { bear, base, bull } = result.valuation!.cases;
  assert.ok(bear.value > 0 && bear.value < base.value && base.value < bull.value);
  assert.equal(result.rating.status, "rated");
  assert.ok(seen.length >= 4 && seen.length <= 11);
});

test("the valuer returns today's price at the growth and margin the price implies", async () => {
  const { buildQuantSnapshot, quantBriefModel } = await import("../src/lib/api/quant");
  const data = await inputs(), snapshot = buildQuantSnapshot(data, null, NOW), { brief: first, valuer } = quantBriefModel(data, snapshot.value, snapshot.trend);
  assert.ok(valuer?.kind === "cash_flow" && first.implied);
  assert.equal(first.implied.kind, "growth");
  assert.ok(Math.abs(valuer.value(first.implied.range.base, valuer.start.margin) / snapshot.price - 1) < 0.01);
});

test("drops invented quotes, invented numbers and unknown sources", async () => {
  const { result } = await brief((contract, answer) => {
    if (contract === "quick_brief_read") { answer.facts[0].quote = "This sentence is nowhere in the filing at all."; answer.facts.push({ ...answer.facts[1], statement: "Revenue rose 88%." }); }
    if (contract === "quick_brief_page") { answer.reasons[0].text = "Margins will reach 77%."; answer.risks[0].cites = ["F999"]; }
    return answer;
  });
  assert.ok(result.dropped >= 4);
  assert.ok(!JSON.stringify(result.facts).includes("88%") && !JSON.stringify(result.page).includes("77%"));
  assert.equal(result.page!.reasons.length, 2);
  assert.equal(result.page!.risks.length, 2);
});

test("a late or malformed step is shown as not available and is not retried", async () => {
  const seen: ModelRequest[] = [];
  const { result } = await brief(async (contract, answer) => {
    if (contract === "quick_brief_cash_cases") return "{\"bear\": oops";
    if (contract === "quick_brief_page") await new Promise((resolve) => setTimeout(resolve, 2_500));
    return answer;
  }, { limits: { write: 1_200 }, seen });
  assert.deepEqual(status(result), { gather: "done", read: "done", analyse: "done", assume: "unavailable", write: "unavailable" });
  assert.equal(result.valuation, null);
  assert.equal(result.rating.status, "withheld");
  assert.match(result.steps.find((step) => step.key === "write")!.reason!, /ran out of time/);
  assert.equal(seen.filter((request) => JSON.stringify(request).includes("quick_brief_cash_cases")).length, 1);
  const { WrittenResult } = await import("../src/components/quant/written-brief");
  const html = renderToStaticMarkup(createElement(WrittenResult, { result }));
  assert.match(html, /summary is not available/);
  assert.match(html, /No value and no rating/);
});

test("a long answer is kept, a wrong passage id is corrected, and the page survives a failed analysis", async () => {
  const { result } = await brief((contract, answer) => {
    if (contract === "quick_brief_read") answer.facts.forEach((fact: any) => { fact.passage_id = "P999"; });
    if (contract === "quick_brief_analysis") return "not json";
    if (contract === "quick_brief_page") answer.view.text = `${"A longer view of the company. ".repeat(18)}`.trim();
    return answer;
  });
  assert.equal(status(result).analyse, "unavailable");
  assert.equal(status(result).write, "done");
  assert.ok(result.facts.length && result.page!.view!.text.length > 400);
});

test("the whole brief stops at its overall limit", async () => {
  const from = Date.now();
  const { result } = await brief(async (contract, answer) => { if (contract !== "quick_brief_read") await new Promise((resolve) => setTimeout(resolve, 5_000)); return answer; }, { limits: { total: 2_500 } });
  assert.ok(Date.now() - from < 4_500);
  assert.equal(status(result).analyse, "unavailable");
  assert.equal(result.page, null);
});

test("cases out of order give no value or rating", async () => {
  const { result } = await brief((contract, answer) => contract === "quick_brief_cash_cases" ? { ...answer, bear: answer.bull, bull: answer.bear } : answer);
  assert.equal(result.valuation, null);
  assert.match(result.valuation_reason!, /worse to better/);
  assert.equal(result.rating.status, "withheld");
});

test("missing filed figures skip the assumptions call and give no value", async () => {
  const seen: ModelRequest[] = [];
  const { result } = await brief(undefined, { seen, load: async () => inputs({ brief_facts: null, fundamentals_reason: "No filed figures were found." }) });
  assert.equal(result.valuation, null);
  assert.equal(result.rating.status, "withheld");
  assert.ok(result.valuation_reason);
  assert.ok(!seen.some((request) => JSON.stringify(request).includes("quick_brief_cash_cases")));
  assert.ok(result.page);
});

test("the spending cap blocks calls before they are made", async () => {
  const seen: ModelRequest[] = [];
  const saved = process.env.RESEARCH_CHEAP_MODEL;
  process.env.RESEARCH_CHEAP_MODEL = "claude-sonnet-4-5";
  try { await assert.rejects(brief(undefined, { limit: 0.000001, seen }), /spending cap was reached/); }
  finally { if (saved === undefined) delete process.env.RESEARCH_CHEAP_MODEL; else process.env.RESEARCH_CHEAP_MODEL = saved; }
  assert.equal(seen.length, 0);
});

test("a company without SEC filings makes no model call", async () => {
  const seen: ModelRequest[] = [];
  await assert.rejects(brief(undefined, { seen, load: async () => inputs({ cik: null } as never) }), /doesn't file with the SEC/);
  await assert.rejects(brief(undefined, { seen, fetchImpl: secFetch({ "/submissions/": () => Response.json({ filings: { recent: {} } }) }) }), /nothing to read/);
  assert.equal(seen.length, 0);
});

const db = { skip: process.env.RUN_DB_INTEGRATION !== "1" };
test("starting a brief: gate, one at a time, cross-origin, stale take-over and stored result", db, async () => {
  const { pipelineSql } = await import("../src/db/pipeline-sql");
  const { startQuickBrief, quickBriefState } = await import("../src/lib/api/quick-brief");
  const route = await import("../src/app/api/quick-brief/[ticker]/route");
  const sql = pipelineSql(), params = (ticker: string) => ({ params: Promise.resolve({ ticker }) });
  await sql`DELETE FROM quick_briefs WHERE ticker = 'EXMP'`;
  const saved = { provider: process.env.RESEARCH_MODEL_PROVIDER, paid: process.env.RUN_PAID_RESEARCH };
  try {
    const cross = await route.POST(new NextRequest("http://localhost/api/quick-brief/EXMP", { method: "POST", headers: { origin: "https://evil.example", host: "localhost" } }), params("EXMP"));
    assert.equal(cross.status, 403);
    assert.equal((await route.GET(new NextRequest("http://localhost/api/quick-brief/x"), params("%27;--"))).status, 400);
    process.env.RESEARCH_MODEL_PROVIDER = "openai-compatible"; delete process.env.RUN_PAID_RESEARCH;
    await assert.rejects(startQuickBrief("EXMP"), (error: any) => error.statusCode === 503);
    assert.equal((await quickBriefState("EXMP")).enabled, false);
    process.env.RESEARCH_MODEL_PROVIDER = "mock";
    const deps = { load: async () => inputs(), fetchImpl: secFetch(), now: NOW, provider: await provider() };
    const starts = await Promise.allSettled([startQuickBrief("EXMP", deps), startQuickBrief("EXMP", deps)]);
    assert.equal(starts.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal((starts.find((item) => item.status === "rejected") as PromiseRejectedResult).reason.statusCode, 409);
    await sql`UPDATE quick_briefs SET started_at = NOW() - INTERVAL '1 hour' WHERE ticker = 'EXMP'`;
    assert.equal((await quickBriefState("EXMP")).current?.status, "failed");
    await (starts.find((item) => item.status === "fulfilled") as PromiseFulfilledResult<any>).value.work();
    assert.equal((await quickBriefState("EXMP")).latest, null);
    await (await startQuickBrief("EXMP", deps)).work();
    const state = await quickBriefState("EXMP");
    assert.equal(state.current, null);
    assert.equal(state.latest?.result?.page?.reasons.length, 3);
    assert.equal(state.latest?.steps.length, 5);
    await (await startQuickBrief("EXMP", { ...deps, load: async () => { throw new Error("secret connection string"); } })).work();
    const failed = await quickBriefState("EXMP");
    assert.equal(failed.current?.status, "failed");
    assert.ok(failed.latest && !failed.current?.error?.includes("secret"));
  } finally {
    process.env.RESEARCH_MODEL_PROVIDER = saved.provider;
    if (saved.paid !== undefined) process.env.RUN_PAID_RESEARCH = saved.paid;
    await sql`DELETE FROM quick_briefs WHERE ticker = 'EXMP'`;
    await sql.end();
  }
});
