import assert from "node:assert/strict";
import test from "node:test";
import { repairShareUnits } from "../src/lib/research/history/share-units";
import { loadCompanyFacts } from "../src/lib/research/history/xbrl-warehouse";

const DILUTED = "WeightedAverageNumberOfDilutedSharesOutstanding", COVER = "EntityCommonStockSharesOutstanding";
const row = (end: string, val: number, accn: string) => ({ start: `${end.slice(0, 4)}-01-01`, end, val, accn, form: "10-Q", filed: end });
const filings = (diluted: ReturnType<typeof row>[], cover: ReturnType<typeof row>[], more = {}) => ({ entityName: "X", facts: { "us-gaap": { [DILUTED]: { units: { shares: diluted } }, ...more }, dei: { [COVER]: { units: { shares: cover } } } } });
const cover = [row("2025-05-01", 715_000_000, "a"), row("2025-08-01", 713_600_000, "b"), row("2025-11-01", 712_200_000, "c")];
const diluted = (facts: ReturnType<typeof filings>) => facts.facts["us-gaap"][DILUTED].units.shares as { val: number; filed_val?: number }[];

test("a share count filed in millions or thousands is scaled, and the filed number is kept", () => {
  const source = filings([row("2024-12-31", 721_900_000, "z"), row("2025-03-31", 717.6, "a"), row("2025-09-30", 715_900, "c")], cover);
  const fixed = diluted(repairShareUnits(source));
  assert.deepEqual(fixed.map((fact) => [fact.val, fact.filed_val]), [[721_900_000, undefined], [717_600_000, 717.6], [715_900_000, 715_900]]);
  assert.equal(diluted(source)[1].val, 717.6);
});

test("a cover-page slip is scaled from the diluted counts", () => {
  const fixed = repairShareUnits(filings([row("2025-03-31", 717_600_000, "a"), row("2025-06-30", 716_000_000, "b")], [row("2025-08-01", 713.6, "c")]));
  assert.equal(fixed.facts.dei[COVER].units.shares[0].val, 713_600_000);
});

test("a count is left alone without two agreeing filings nearby, or when profit per share supports it", () => {
  const small = row("2025-03-31", 717.6, "a");
  assert.equal(diluted(repairShareUnits(filings([small], cover.slice(0, 1))))[0].val, 717.6);
  assert.equal(diluted(repairShareUnits(filings([row("2019-03-31", 717.6, "a")], cover)))[0].val, 717.6);
  assert.equal(diluted(repairShareUnits(filings([row("2025-03-31", 90_000_000, "a")], cover)))[0].val, 90_000_000);
  const profit = { NetIncomeLoss: { units: { USD: [row("2025-03-31", 7_176, "a")] } }, EarningsPerShareDiluted: { units: { "USD/shares": [row("2025-03-31", 10, "a")] } } };
  assert.equal(diluted(repairShareUnits(filings([small], cover, profit)))[0].val, 717.6);
  for (const odd of [null, {}, { facts: {} }]) assert.deepEqual(repairShareUnits(odd), odd);
});

test("facts loaded from SEC arrive with the counts repaired", async () => {
  const { companyFacts } = await loadCompanyFacts({ cik: "1", submissions: {}, cutoffDate: "2025-12-31", userAgent: "test", env: {} as NodeJS.ProcessEnv,
    fetchImpl: async () => Response.json(filings([row("2025-03-31", 717.6, "a")], cover)) });
  assert.equal(diluted(companyFacts)[0].val, 717_600_000);
});
