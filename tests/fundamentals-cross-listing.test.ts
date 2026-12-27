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
