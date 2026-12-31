import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeDocument, factNumber, parseInstance, statementsFromInstances } from "../src/lib/fundamentals/readers/ixbrl";
import { FileError, readSupplied } from "../src/lib/fundamentals/readers/inbox";

const bytes = (s: string) => new TextEncoder().encode(s);
const context = (id: string, period: string, extra = "") =>
  `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://example.test">1234</xbrli:identifier></xbrli:entity><xbrli:period>${period}</xbrli:period>${extra}</xbrli:context>`;
const year = "<xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate>";
const fact = (name: string, ctx: string, text: string, extra = "") => `<ix:nonFraction name="${name}" contextRef="${ctx}" unitRef="U" format="ixt:numdotdecimal" scale="3" ${extra}>${text}</ix:nonFraction>`;
// The IFRS prefix is deliberately unusual: only the namespace says what it is.
const page = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:i="http://xbrl.ifrs.org/taxonomy/2020-03-16/ifrs-full" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:xbrldi="http://xbrl.org/2006/xbrldi">
<head><script>if (a < b) document.write("<ix:nonFraction>")</script></head><body>
${context("D", year)}${context("I", "<xbrli:instant>2025-12-31</xbrli:instant>")}
${context("S", year, '<xbrli:scenario><xbrldi:explicitMember dimension="x:A">x:B</xbrldi:explicitMember></xbrli:scenario>')}
<xbrli:unit id="U"><xbrli:measure>iso4217:EUR</xbrli:measure></xbrli:unit>${body}</body></html>`;

test("number styles, scale and sign", () => {
  assert.equal(factNumber("1,234.5", "ixt:numdotdecimal", "6", undefined), 1_234_500_000);
  assert.equal(factNumber("1.234,5", "ixt:num-comma-decimal", undefined, "-"), -1234.5);
  assert.equal(factNumber("-", "ixt:zerodash", "3", undefined), 0);
  assert.equal(factNumber("12", undefined, "-2", undefined), 0.12);
  assert.equal(factNumber("twelve", "ixt:numwordsen", undefined, undefined), null);
  assert.equal(factNumber("(12)", "ixt:numdotdecimal", undefined, undefined), null);
});

test("facts with dimensions are ignored, contradictions dropped, outflows made positive", () => {
  const instance = parseInstance(bytes(page(
    fact("i:Revenue", "D", "1,000") + fact("i:Revenue", "S", "7") + fact("i:ProfitLoss", "D", "100") +
    fact("i:Assets", "I", "5,000") + fact("i:Liabilities", "I", "3,000") + fact("i:Equity", "I", "2,000") +
    fact("i:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "D", "40", 'sign="-"') +
    fact("i:CashFlowsFromUsedInOperatingActivities", "D", "90") +
    fact("i:Inventories", "I", "1") + fact("i:Inventories", "I", "2"))));
  const { statements, totals } = statementsFromInstances([instance], "exchange_filing", { accessions: ["doc-1"] });
  const values = statements.annual[0].values;
  assert.equal(statements.currency, "EUR");
  assert.equal(values.revenue!.value, 1_000_000);
  assert.equal(values.revenue!.concept, "ifrs-full:Revenue");
  assert.equal(values.revenue!.accession, "doc-1");
  assert.equal(values.capital_expenditures!.value, 40_000);
  assert.equal(values.free_cash_flow!.value, 50_000);
  assert.equal(values.total_assets!.value, 5_000_000);
  assert.equal(values.inventory, undefined);
  assert.equal(totals["2025-12-31"]!.total_equity, 2_000_000);
  assert.deepEqual(instance.entities, [{ scheme: "http://example.test", id: "1234" }]);
});

test("a plain XBRL instance and a big5 declaration are read; external entities are not", () => {
  const plain = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>
<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:ifrs-full="http://xbrl.ifrs.org/taxonomy/2020-03-16/ifrs-full">
<xbrli:context id="D"><xbrli:entity><xbrli:identifier scheme="s">X</xbrli:identifier></xbrli:entity><xbrli:period>${year}</xbrli:period></xbrli:context>
<xbrli:unit id="IDR"><xbrli:measure>iso4217:IDR</xbrli:measure></xbrli:unit>
<ifrs-full:Revenue contextRef="D" unitRef="IDR" decimals="0">4200</ifrs-full:Revenue><ifrs-full:EntityName contextRef="D">&e;</ifrs-full:EntityName></xbrli:xbrl>`;
  const instance = parseInstance(bytes(plain));
  assert.deepEqual(instance.facts.map((f) => [f.concept, f.value, f.unit]), [["ifrs-full:Revenue", 4200, "IDR"]]);
  assert.ok(!instance.texts["ifrs-full:EntityName"]?.includes("root:"));
  // "營業" in big5, after a meta tag that says so.
  const big5 = new Uint8Array([...bytes('<meta charset="big5">'), 0xc0, 0xe7, 0xb7, 0x7e]);
  assert.ok(decodeDocument(big5).endsWith("營業"));
});

test("a small file of nested tags is refused in seconds instead of holding the server for hours", async () => {
  const hostile = {
    contexts: '<context id="a"><entity>'.repeat(20_000),
    deep: '<context id="a"><entity>'.repeat(500_000),
    strayClosers: "<b>".repeat(50_000) + "</a>".repeat(1_000_000),
    unclosed: "<BR>".repeat(2_000_000),
  };
  for (const [name, body] of Object.entries(hostile)) {
    const started = performance.now();
    assert.throws(() => parseInstance(bytes(`<x>${body}`)), /nested too deeply/, name);
    assert.ok(performance.now() - started < 30_000, name);
    await assert.rejects(readSupplied("BBCA.JK", Buffer.from(`<x>${body}`)), FileError, name);
  }
  // Wide is fine: a real report has many siblings and little nesting.
  const wide = parseInstance(bytes(page(Array.from({ length: 50_000 }, (_, i) => `<div><p>${fact(`i:F${i}`, "D", "1")}<br></div>`).join(""))));
  assert.equal(wide.facts.length, 50_000);
});
