import { test } from "node:test";
import assert from "node:assert/strict";
import { fileKind, readSupplied } from "../src/lib/fundamentals/readers/inbox";
import { makeZip } from "./helpers/zip";

// Synthetic, shaped like Indonesia's taxonomy. Not a real filing.
const instance = (code: string) => `<?xml version="1.0"?>
<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:iso4217="http://www.xbrl.org/2003/iso4217"
 xmlns:idx-cor="http://www.idx.co.id/xbrl/taxonomy/2020-01-01/cor" xmlns:idx-dei="http://www.idx.co.id/xbrl/taxonomy/2020-01-01/dei">
<xbrli:context id="D"><xbrli:entity><xbrli:identifier scheme="http://www.idx.co.id">X1</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="I"><xbrli:entity><xbrli:identifier scheme="http://www.idx.co.id">X1</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period></xbrli:context>
<xbrli:unit id="IDR"><xbrli:measure>iso4217:IDR</xbrli:measure></xbrli:unit>
<idx-dei:EntityCode contextRef="D">${code}</idx-dei:EntityCode>
<idx-cor:SalesAndRevenue contextRef="D" unitRef="IDR">500</idx-cor:SalesAndRevenue>
<idx-cor:ProfitLossAttributableToParentEntity contextRef="D" unitRef="IDR">50</idx-cor:ProfitLossAttributableToParentEntity>
<idx-cor:Assets contextRef="I" unitRef="IDR">900</idx-cor:Assets>
<idx-cor:Liabilities contextRef="I" unitRef="IDR">400</idx-cor:Liabilities>
<idx-cor:Equity contextRef="I" unitRef="IDR">500</idx-cor:Equity>
</xbrli:xbrl>`;

test("files are recognised by their first bytes", () => {
  assert.equal(fileKind(Buffer.from("%PDF-1.7")), "pdf");
  assert.equal(fileKind(makeZip({ a: "b" })), "zip");
  assert.equal(fileKind(Buffer.from("<?xml version='1.0'?>")), "xml");
  assert.equal(fileKind(Buffer.from("MZ\0\0")), null);
});

test("an instance is used only for the company it names", async () => {
  const good = await readSupplied("BBCA.JK", makeZip({ "instance.xbrl": instance("BBCA") }));
  assert.equal(good.status, "accepted");
  assert.equal(good.currency, "IDR");
  assert.equal(good.statements!.annual[0].values.revenue!.value, 500);
  const other = await readSupplied("BBCA.JK", Buffer.from(instance("TLKM")));
  assert.equal(other.status, "rejected");
  assert.match(other.reason!, /doesn’t name BBCA/);
  await assert.rejects(readSupplied("BBCA.JK", Buffer.from("hello")), /isn’t a PDF/);
});

test("an Indonesian bank's Islamic deposits, which are neither liabilities nor equity, count in the balance check", async () => {
  const bank = instance("BBCA").replace("<idx-cor:Assets contextRef=\"I\" unitRef=\"IDR\">900", "<idx-cor:Assets contextRef=\"I\" unitRef=\"IDR\">920");
  assert.equal((await readSupplied("BBCA.JK", Buffer.from(bank))).status, "rejected");
  const withDeposits = bank.replace("</xbrli:xbrl>", '<idx-cor:TemporarySyirkahFunds contextRef="I" unitRef="IDR">20</idx-cor:TemporarySyirkahFunds></xbrli:xbrl>');
  assert.equal((await readSupplied("BBCA.JK", Buffer.from(withDeposits))).status, "accepted");
});
