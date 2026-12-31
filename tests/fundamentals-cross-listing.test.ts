import assert from "node:assert/strict";
import test from "node:test";
import { findCrossListing } from "@/lib/fundamentals/readers/sec-cross-listing";

const tickers = { "0": { cik_str: 1000275, ticker: "RY", title: "ROYAL BANK OF CANADA" }, "1": { cik_str: 7, ticker: "XX", title: "ACME CORP" }, "2": { cik_str: 8, ticker: "DUP", title: "Twin Ltd" }, "3": { cik_str: 9, ticker: "DUP2", title: "TWIN PLC" } };
const filer = (place: string, forms: string[]) => ({ name: "X", filings: { recent: { form: forms } }, addresses: { business: { stateOrCountryDescription: place } } });
const fetchers = (submissions: unknown) => ({
  tickers: async () => Response.json(tickers),
  submissions: async () => Response.json(submissions),
});

test("an exact name, an annual form and the listing's country link the SEC filer", async () => {
  const found = await findCrossListing("RY.TO", "Royal Bank of Canada", fetchers(filer("Ontario, Canada", ["6-K", "40-F"])));
  assert.equal(found?.cik, "0001000275");
});

test("an unrelated company with the same name, no annual form, or two matches is not linked", async () => {
  assert.equal(await findCrossListing("ACME.AX", "Acme Limited", fetchers(filer("TX", ["10-K"]))), null);
  assert.equal(await findCrossListing("RY.TO", "Royal Bank of Canada", fetchers(filer("Ontario, Canada", ["6-K", "13F-HR"]))), null);
  assert.equal(await findCrossListing("TWIN.L", "Twin", fetchers(filer("United Kingdom", ["20-F"]))), null);
  assert.equal(await findCrossListing("7203.T", "Royal Bank of Canada", fetchers(filer("Japan", ["20-F"]))), null);
  assert.equal(await findCrossListing("RY.TO", null, fetchers(filer("Canada", ["40-F"]))), null);
});

test("when the SEC can't be asked it says so instead of answering no", async () => {
  await assert.rejects(findCrossListing("RY.TO", "Royal Bank of Canada", { tickers: async () => new Response(null, { status: 503 }), submissions: async () => new Response(null) }));
});

/** A cover page as the SEC renders it (R1.htm). */
const cover = (incorporation: string | null, address: string) => [["EntityIncorporationStateCountryCode", incorporation], ["EntityAddressCountry", address]]
  .flatMap(([tag, value]) => (value ? [`<tr class="ro"><td class="pl" valign="top"><a class="a" href="javascript:void(0);" onclick="Show.showAR( this, 'defref_dei_${tag}', window );">Label</a></td>\n<td class="text">${value}<span></span>\n</td></tr>`] : [])).join("\n");

function market(title: string, page: string | null, filed = "2026-03-01", form = "20-F") {
  const asked: string[] = [];
  const answer = async (url: string) => {
    asked.push(url);
    if (url.endsWith("company_tickers.json")) return Response.json({ "0": { cik_str: 42, ticker: "ADR", title } });
    if (url.endsWith("R1.htm")) return page === null ? new Response(null, { status: 404 }) : new Response(page);
    return Response.json({ name: title, filings: { recent: { form: ["6-K", form], filingDate: ["2026-05-01", filed], accessionNumber: ["0000000042-26-000002", "0000000042-26-000001"] } } });
  };
  return { asked, fetchers: { tickers: answer, submissions: answer } };
}
const today = new Date("2026-12-27");

test("with no usable country field, the annual report's cover has to name the market", async () => {
  for (const [symbol, code, iso] of [["ZZZZ3.SA", "D5", "BR"], ["ZZ.NS", "K7", "IN"], ["9999.T", "M0", "JP"], ["999999.KS", "M5", "KR"], ["ZZ.L", "X0", "GB"]]) {
    const { fetchers } = market("Acme Holdings", cover(code, iso));
    assert.equal((await findCrossListing(symbol, "Acme Holdings Limited", fetchers, today))?.cik, "0000000042", symbol);
  }
  const address = market("Acme", cover(null, "IN"));
  assert.ok(await findCrossListing("ZZ.NS", "Acme", address.fetchers, today));
  const jersey = market("Acme", cover("Y9", "GB"));
  assert.ok(await findCrossListing("ZZ.L", "Acme", jersey.fetchers, today));
  assert.match(address.asked.at(-1)!, /edgar\/data\/42\/000000004226000001\/R1\.htm$/);
});

test("a namesake from another country, an unreadable cover or an old annual report is refused", async () => {
  const refused = async (symbol: string, page: string | null, filed?: string) => assert.equal(await findCrossListing(symbol, "Pfizer Limited", market("PFIZER INC", page, filed, "10-K").fetchers, today), null);
  await refused("ZZ.NS", cover("DE", "US"));
  // Incorporated elsewhere with an office in the market is not the home company.
  await refused("ZZ.NS", cover("DE", "IN"));
  await refused("ZZ.L", cover("Y9", "US"));
  await refused("ZZ.NS", null);
  await refused("ZZ.NS", "<html></html>");
  await refused("ZZ.NS", cover("K7", "IN"), "2020-01-01");
});

test("the checked table links a company the SEC names differently, for every share class", async () => {
  const { asked, fetchers } = market("PETROBRAS - PETROLEO BRASILEIRO SA", null);
  for (const symbol of ["PETR3.SA", "PETR4.SA"]) assert.equal((await findCrossListing(symbol, "Petróleo Brasileiro S.A. - Petrobras", fetchers, today))?.cik, "0001119639");
  assert.equal((await findCrossListing("INFY.BO", "Infosys Limited", fetchers, today))?.cik, "0001067491");
  assert.ok(!asked.some((url) => url.endsWith("company_tickers.json")));
});

test("the table is not used for another company's name, a receipt for a foreign share, or a subsidiary", async () => {
  const { fetchers } = market("Anheuser-Busch InBev SA/NV", cover("C9", "BE"));
  assert.equal(await findCrossListing("PETR4.SA", "Somebody Else S.A.", fetchers, today), null);
  assert.equal(await findCrossListing("VALE34.SA", "Vale S.A.", fetchers, today), null);
  assert.equal(await findCrossListing("ABEV3.SA", "Anheuser-Busch InBev SA/NV", fetchers, today), null);
  assert.equal(await findCrossListing("CMIN3.SA", "CSN Mineração S.A.", fetchers, today), null);
});
