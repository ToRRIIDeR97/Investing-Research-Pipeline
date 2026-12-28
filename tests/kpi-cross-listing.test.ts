// The KPIs tab for a home ticker the SEC doesn't list: the market's reader, then the same company's SEC filings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FinancialsUnavailable, loadKpis, testLedgers } from "@/lib/financials/load";
import { KPI_READERS, type KpiReader } from "@/lib/financials/kpi-readers";
import { FOREIGN_KPI_SOURCE, type KpiReading } from "@/lib/financials/kpis";
import type { FilingLedger, LedgerEntry } from "@/lib/research/history/filing-ledger";
import type { Fundamentals } from "@/lib/fundamentals/contracts";

const CIK = "0000917851";
const reading = (label: string, value: number): KpiReading => ({ filed: "2026-02-20", facts: [{ label, group: "Operations", unit: "count", value, months: 12, end: "2025-12-31" }] });

const year = (end: string, fy: number) => ({ start: `${fy}-01-01`, end, val: 1, fy, form: "20-F", filed: `${fy + 1}-03-01`, accn: `0000917851-${fy + 1 - 2000}-000001` });
const facts = { entityName: "Vale S.A.", facts: { "ifrs-full": { ProfitLoss: { units: { USD: [year("2024-12-31", 2024), year("2025-12-31", 2025)] } } } } };
const submissions = { name: "Vale S.A.", fiscalYearEnd: "1231", filings: { recent: {
  form: ["6-K", "20-F"], filingDate: ["2026-02-20", "2026-03-27"], reportDate: ["2025-12-31", "2025-12-31"],
  accessionNumber: ["0000917851-26-000002", "0000917851-26-000001"], primaryDocument: ["a.htm", "b.htm"], items: ["", ""], size: [500_000, 900_000],
} } };

function sec() {
  const asked: string[] = [];
  const fetchImpl = async (url: string) => {
    asked.push(url);
    if (url.endsWith("company_tickers.json")) return Response.json({ "0": { cik_str: 917851, ticker: "VALE", title: "Vale S.A." } });
    if (url.includes("/submissions/")) return Response.json(submissions);
    if (url.includes("/companyfacts/")) return Response.json(facts);
    return new Response(null, { status: 404 });
  };
  const held = new Map<string, LedgerEntry[]>();
  const ledger: FilingLedger = {
    list: async (source, id) => held.get(`${source} ${id}`) ?? [],
    add: async (source, id, entries) => void held.set(`${source} ${id}`, [...(held.get(`${source} ${id}`) ?? []), ...entries.map((e) => ({ ...e, checkedAt: new Date().toISOString() }))]),
  };
  held.set(`${FOREIGN_KPI_SOURCE} ${CIK}`, [{ key: "0000917851-26-000002", form: "6-K", filed: "2026-02-20", values: reading("Iron ore shipments", 300), checkedAt: "2026-03-01T00:00:00Z" },
    { key: "0000917851-26-000001", form: "20-F", filed: "2026-03-27", values: { filed: "2026-03-27", facts: [] }, checkedAt: "2026-04-01T00:00:00Z" }]);
  testLedgers.set(fetchImpl, ledger);
  return { asked, fetchImpl, held };
}

const statements = async () => ({ retrieved_at: "2026-12-01T00:00:00Z", currency: "BRL", quarterly: [], annual: [{ period_end: "2025-12-31", fiscal_year: 2025, values: { net_income: { value: 1 } } }] }) as unknown as Fundamentals;

async function withReader(read: () => Promise<KpiReading[]>, run: () => Promise<void>) {
  const fake: KpiReader = {
    source: "fake-1", from: "the test exchange", codeOf: (s) => (s === "VALE3.SA" ? "VALE3" : null),
    list: async () => (await read()).map((_, i) => ({ key: `k${i}`, form: "", filed: "2026-02-20", url: "", title: "" })),
    read: async () => (await read())[0],
  };
  KPI_READERS.unshift(fake);
  try { await run(); } finally { KPI_READERS.splice(KPI_READERS.indexOf(fake), 1); }
}

test("a home ticker shows the company's SEC KPIs, says so, and shares the US symbol's stored filings", async () => {
  const { asked, fetchImpl, held } = sec();
  const us = await loadKpis("VALE", "Vale S.A.", fetchImpl, statements);
  assert.equal(us.rows.length, 1);
  assert.doesNotMatch(us.note!, /where it files as/);
  const home = await loadKpis("vale3.sa", "Vale S.A.", fetchImpl, statements);
  assert.deepEqual(home.a, us.a);
  assert.match(home.note!, /^These figures come from the company’s filings with the SEC, where it files as Vale S\.A\./);
  assert.deepEqual([...held.keys()].sort(), [`sec ${CIK}`, `${FOREIGN_KPI_SOURCE} ${CIK}`].sort());
  assert.equal(asked.filter((url) => url.includes("/companyfacts/")).length, 1);
  assert.ok(!asked.some((url) => url.includes("/Archives/")), "no filing is downloaded again");
});

test("the market's own reader comes first, and the SEC isn't asked for filings when it has figures", async () => {
  const { asked, fetchImpl } = sec();
  await withReader(async () => [reading("Local shipments", 7)], async () => {
    const data = await loadKpis("VALE3.SA", "Vale S.A.", fetchImpl, statements);
    assert.equal(data.rows[0].label, "Local shipments");
    assert.match(data.note!, /the test exchange/);
    assert.ok(!asked.some((url) => url.includes("/submissions/")));
  });
});

test("a market reader with no figures, or one that fails, gives way to the SEC filings", async () => {
  for (const read of [async () => [], async (): Promise<KpiReading[]> => { throw new Error("down"); }]) {
    const { fetchImpl } = sec();
    await withReader(read, async () => {
      const data = await loadKpis("VALE3.SA", "Vale S.A.", fetchImpl, statements);
      assert.equal(data.rows[0].label, "Iron ore shipments");
      assert.match(data.note!, /filings with the SEC/);
    });
  }
});

test("with no SEC link the reader's answer or the old error stands", async () => {
  const { fetchImpl } = sec();
  const unavailable = (code: string) => (error: unknown) => error instanceof FinancialsUnavailable && error.code === code;
  await assert.rejects(loadKpis("WEGE3.SA", "WEG S.A.", fetchImpl, statements), unavailable("not_filer"));
  await withReader(async () => [], async () => {
    const data = await loadKpis("VALE3.SA", "Somebody Else", fetchImpl, statements);
    assert.equal(data.rows.length, 0);
    assert.match(data.note!, /the test exchange/);
  });
  await withReader(async () => { throw new Error("down"); }, async () => {
    await assert.rejects(loadKpis("VALE3.SA", "Somebody Else", fetchImpl, statements), unavailable("upstream"));
  });
});
