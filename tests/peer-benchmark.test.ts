import assert from "node:assert/strict";
import test from "node:test";
import { buildPeerBenchmark, MAX_PEERS, peerBenchmarkRow, resolvePeers } from "../src/lib/research/sources/peers";

const peer = (ticker: string) => ({ name: ticker, ticker, cik: "0000000001", title: ticker });
const quarter = (start: string, end: string, val: number, filed = "2026-10-30") => ({ start, end, val: val * 1e6, filed });
const quarters = (values: number[], year = 2025) => values.map((value, i) => {
  const y = year + Math.floor(i / 4), q = i % 4;
  return quarter(`${y}-${["01-01", "04-01", "07-01", "10-01"][q]}`, `${y}-${["03-31", "06-30", "09-30", "12-31"][q]}`, value);
});
const usd = (facts: unknown[]) => ({ units: { USD: facts } });

test("a bank's revenue is its total, not its contract revenue, and an unreported fourth quarter comes from the year", () => {
  const total = quarters([10000, 12492, 15359, 0, 15231, 15850, 16344]).filter((fact) => fact.val);
  const row = peerBenchmarkRow(peer("COF"), { entityName: "CAPITAL ONE FINANCIAL CORP", facts: { "us-gaap": {
    RevenueFromContractWithCustomerExcludingAssessedTax: usd(quarters([1500, 1800, 2400, 2362, 2500, 2700, 2836])),
    Revenues: usd([...total, quarter("2025-01-01", "2025-12-31", 53434)]),
    NetIncomeLoss: usd([...quarters([1404, -4277, 3192, 0, 2100, 3094, 3539]).filter((fact) => fact.val), quarter("2025-01-01", "2025-12-31", 2453)]) } } }, "2026-12-01");
  assert.deepEqual(row.quarters.map((q) => q.revenue), [10000, 12492, 15359, 15583, 15231, 15850, 16344]);
  assert.deepEqual([row.ttm.revenue, row.ttm.net_income, row.ttm.period, row.stale], [63008, 10867, "CY2026Q3", false]);
  assert.equal(row.ttm.revenue_growth_yoy, null, "seven quarters give no prior-year sum");
});

test("the freshest revenue concept wins over one a filer stopped using", () => {
  const row = peerBenchmarkRow(peer("UPST"), { facts: { "us-gaap": { RevenueFromContractWithCustomerExcludingAssessedTax: usd(quarters([300, 310, 320, 330], 2021)),
    Revenues: usd(quarters([213.4, 257.3, 277.1, 296.1, 310, 362.9, 370.5])) } } }, "2026-12-01");
  assert.deepEqual([row.latest_period_end, row.quarters.at(-1)!.revenue, row.stale], ["2026-09-30", 370.5, false]);
});

test("a bank without a revenue total sums net interest and noninterest income", () => {
  const row = peerBenchmarkRow(peer("BANK"), { facts: { "us-gaap": { InterestIncomeExpenseNet: usd(quarters([100, 100, 100, 100])), NoninterestIncome: usd(quarters([20, 20, 20, 20])) } } }, "2026-11-01");
  assert.equal(row.ttm.revenue, 480);
});

test("a foreign filer gives annual IFRS figures in its own currency, and old data is marked stale", () => {
  const year = (y: number, val: number) => ({ start: `${y}-01-01`, end: `${y}-12-31`, val: val * 1e6, filed: `${y + 1}-04-16` });
  const facts = { entityName: "Nu Holdings Ltd.", facts: { "ifrs-full": { Revenue: usd([year(2023, 8029), year(2024, 11517.1)]), ProfitLoss: usd([year(2023, 1030.5), year(2024, 1972.1)]) } } };
  const row = peerBenchmarkRow(peer("NU"), facts, "2026-12-01");
  assert.deepEqual([row.accounting, row.currency, row.ttm.basis, row.ttm.revenue, row.ttm.revenue_growth_yoy, row.stale], ["IFRS", "USD", "latest fiscal year", 11517.1, 0.4344, true]);
  assert.equal(peerBenchmarkRow(peer("NU"), facts, "2025-05-01").stale, false);
  const reais = peerBenchmarkRow(peer("BRL"), { facts: { "ifrs-full": { Revenue: { units: { BRL: [year(2024, 100), year(2025, 120)] } } } } }, "2026-05-01");
  assert.deepEqual([reais.currency, reais.ttm.revenue, reais.ttm.revenue_growth_yoy], ["BRL", 120, 0.2]);
});

test("a renamed peer is found by its former name, and every named peer is accounted for", async () => {
  const json = (value: unknown) => new Response(JSON.stringify(value));
  const facts = { facts: { "us-gaap": { Revenues: usd(quarters([240, 250, 260, 263], 2026)) } } };
  const fake = (async (url: string) => url.includes("company_tickers") ? json({ 0: { cik_str: 1409970, ticker: "HAPN", title: "Happen, Inc." }, 1: { cik_str: 1691493, ticker: "NU", title: "Nu Holdings Ltd." } })
    : url.includes("browse-edgar") ? new Response(url.includes("LendingClub") ? "<company-info><cik>0001409970</cik></company-info>" : "<feed/>")
      : url.includes("submissions") ? json({ name: "Happen, Inc.", tickers: ["HAPN"], formerNames: [{ name: "LendingClub Corp" }] })
        : url.includes("1691493") ? json({ facts: {} }) : json(facts)) as any;
  const out = await buildPeerBenchmark([{ name: "LendingClub", ticker: "LC" }, { name: "Nu Holdings (Nubank)", ticker: "NU" }, { name: "Private Co" }], "2027-02-01", fake) as any;
  assert.deepEqual(out.peers.map((p: any) => [p.name, p.ticker]), [["LendingClub", "HAPN"]]);
  assert.deepEqual(out.gaps.map((g: any) => g.name).sort(), ["Nu Holdings (Nubank)", "Private Co"]);
  assert.deepEqual(out.coverage, { named: 3, current: 1, stale: 0, missing: 2 });
  const many = resolvePeers(Array.from({ length: MAX_PEERS + 1 }, (_, i) => ({ name: `Peer ${i}` })), {});
  assert.match(many.gaps[0].reason, /first 8 named peers/);
});
