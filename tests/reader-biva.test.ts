import assert from "node:assert/strict";
import { test } from "node:test";
import { bivaReader, issuerOf, reportsFrom, reportsToRead } from "@/lib/fundamentals/readers/biva";
import type { SecurityIdentity } from "@/lib/fundamentals/contracts";

const CODES = ["WALMEX", "AMX", "CEMEX", "FEMSA", "GCARSO", "LIVEPOL", "R", "AC", "ACTINVR", "FUNO"];

test("a ticker maps to its issuer only when the rest is a share series", () => {
  assert.deepEqual(issuerOf("WALMEX.MX", CODES), { clave: "WALMEX", unit: false });
  assert.deepEqual(issuerOf("AMXB.MX", CODES), { clave: "AMX", unit: false });
  assert.deepEqual(issuerOf("GCARSOA1.MX", CODES), { clave: "GCARSO", unit: false });
  assert.deepEqual(issuerOf("LIVEPOLC-1.MX", CODES), { clave: "LIVEPOL", unit: false });
  assert.deepEqual(issuerOf("ACTINVRB.MX", CODES), { clave: "ACTINVR", unit: false });
  assert.deepEqual(issuerOf("CEMEXCPO.MX", CODES), { clave: "CEMEX", unit: true });
  assert.deepEqual(issuerOf("FEMSAUBD.MX", CODES), { clave: "FEMSA", unit: true });
  assert.deepEqual(issuerOf("RA.MX", CODES), { clave: "R", unit: false }, "Regional, series A");
  assert.equal(issuerOf("RB.MX", CODES), null, "no other series of a one-letter code is guessed");
  assert.equal(issuerOf("RA.MX", ["WALMEX"]), null);
  assert.equal(issuerOf("ACME.MX", CODES), null);
  assert.equal(issuerOf("WALMEX", CODES), null);
});

test("asterisk series, three-series units and ampersands in a code", () => {
  const codes = [...CODES, "LACOMER", "LAB", "PE&OLES", "Q"];
  assert.deepEqual(issuerOf("WALMEX*.MX", codes), { clave: "WALMEX", unit: false });
  assert.deepEqual(issuerOf("WALMEX.MX", codes), { clave: "WALMEX", unit: false });
  assert.deepEqual(issuerOf("Q*.MX", codes), { clave: "Q", unit: false });
  assert.deepEqual(issuerOf("LACOMERUBC.MX", codes), { clave: "LACOMER", unit: true });
  assert.deepEqual(issuerOf("LABB.MX", codes), { clave: "LAB", unit: false });
  assert.deepEqual(issuerOf("PE&OLES.MX", codes), { clave: "PE&OLES", unit: false });
  assert.deepEqual(issuerOf("PE&OLES*.MX", codes), { clave: "PE&OLES", unit: false });
  assert.equal(issuerOf("LACOMERXYZ.MX", codes), null);
  assert.equal(issuerOf("PE.MX", codes), null);
});

const row = (period: string, published: number, over: object = {}) => ({
  clave: "WALMEX", docType: "XBRL", tipoDocumento: `Información trimestral ${period}`, fechaPublicacion: published,
  archivosXbrl: [{ url: `/storage/x/${period}.pdf`, extension: "PDF" }, { url: `/storage/x/${period}.xbrl`, extension: "XBRL" }], ...over,
});
const LIST = { content: [
  row("3-2026", 9), row("2-2026", 8), row("1-2026", 7), row("4-2025", 5), row("4D-2025", 6), row("3-2025", 4), row("4D-2024", 3), row("4D-2023", 2),
  row("1-2025", 1, { clave: "OTHER" }), row("2-2025", 1, { archivosXbrl: [{ url: "https://evil.example/a.xbrl", extension: "XBRL" }] }),
] };

test("audited years replace preliminary ones, and only the issuer's own files on the site are used", () => {
  const reports = reportsFrom(LIST, "WALMEX");
  assert.deepEqual(reports.map((r) => `${r.quarter}-${r.year}${r.audited ? "D" : ""}`), ["3-2026", "2-2026", "1-2026", "4-2025D", "3-2025", "4-2024D", "4-2023D"]);
  assert.deepEqual(reportsToRead(reports).map((r) => `${r.quarter}-${r.year}`), ["3-2026", "2-2026", "1-2026", "4-2025", "4-2023"]);
  assert.throws(() => reportsFrom({ items: [] }, "WALMEX"), /changed shape/);
});

// Walmart de México's figures as filed, in the shape of its report.
const context = (id: string, period: string, entity: string) => `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.bmv.com.mx/id">${entity}</xbrli:identifier></xbrli:entity><xbrli:period>${period}</xbrli:period></xbrli:context>`;
const span = (a: string, b: string) => `<xbrli:startDate>${a}</xbrli:startDate><xbrli:endDate>${b}</xbrli:endDate>`;
function report(quarter: string, end: string, v: { start: string; revenue: number; income: number; yearStart: string; yearRevenue: number; yearIncome: number; assets: number; liabilities: number; equity: number }, entity = "WALMEX") {
  const fact = (name: string, c: string, value: number) => `<ifrs-full:${name} contextRef="${c}" unitRef="MXN" decimals="-3">${value}</ifrs-full:${name}>`;
  return `<?xml version="1.0" encoding="iso-8859-1"?><xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:ISO4217="http://www.xbrl.org/2003/iso4217" xmlns:ifrs-full="http://xbrl.ifrs.org/taxonomy/2017-03-09/ifrs-full" xmlns:ifrs_mx-cor_20141205="http://bmv.com.mx/ifrs_mx-cor_20141205/full_ifrs_mx-cor_2014-12-05">
${context("Q", span(v.start, end), entity)}${context("Y", span(v.yearStart, end), entity)}${context("I", `<xbrli:instant>${end}</xbrli:instant>`, entity)}
<xbrli:unit id="MXN"><xbrli:measure>ISO4217:MXN</xbrli:measure></xbrli:unit>
<ifrs_mx-cor_20141205:NumeroDeTrimestre contextRef="Q">${quarter}</ifrs_mx-cor_20141205:NumeroDeTrimestre>
${fact("Revenue", "Q", v.revenue)}${fact("ProfitLossAttributableToOwnersOfParent", "Q", v.income)}${fact("Revenue", "Y", v.yearRevenue)}${fact("ProfitLossAttributableToOwnersOfParent", "Y", v.yearIncome)}
${fact("Assets", "I", v.assets)}${fact("Liabilities", "I", v.liabilities)}${fact("Equity", "I", v.equity)}${fact("EquityAttributableToOwnersOfParent", "I", v.equity)}
${fact("PaymentsToAcquireOrRedeemEntitysShares", "Y", 0)}</xbrli:xbrl>`;
}
const Q3 = { start: "2026-07-01", revenue: 248828309000, income: 11026826000, yearStart: "2025-10-01", yearRevenue: 1027643940000, yearIncome: 49278565000, assets: 518744619000, liabilities: 270447506000, equity: 248297113000 };
const FY = { start: "2025-10-01", revenue: 282849301000, income: 14599806000, yearStart: "2025-01-01", yearRevenue: 1011597884000, yearIncome: 49890741000, assets: 495273263000, liabilities: 259693202000, equity: 235580061000 };

const site = (entity?: string) => async (url: string) => {
  if (url.endsWith("/claves")) return Response.json([{ clave: "WALMEX" }]);
  if (url.includes("/banco-informacion?")) return Response.json({ content: [row("3-2026", 2), row("4D-2025", 1)] });
  return new Response(url.endsWith("3-2026.xbrl") ? report("3", "2026-09-30", Q3, entity) : report("4D", "2025-12-31", FY, entity));
};
const identity = { yahoo_symbol: "WALMEX.MX", entity_id: "WALMEX" } as SecurityIdentity;

test("the last twelve months in an interim report aren't taken for a fiscal year", async () => {
  const deps = { fetchImpl: site(), now: new Date("2026-12-27") };
  assert.equal((await bivaReader.identify("WALMEX.MX", deps))?.entity_id, "WALMEX");
  const read = await bivaReader.read(identity, deps);
  assert.equal(read.currency, "MXN");
  assert.deepEqual(read.annual.map((p) => [p.period_end, p.values.revenue?.value]), [["2025-12-31", 1011597884000]]);
  assert.deepEqual(read.quarterly.map((p) => [p.period_end, p.values.net_income?.value]), [["2026-09-30", 11026826000]], "stops at the missing quarters");
  assert.equal(read.annual[0].values.share_repurchases, undefined, "the form's 0 is not a figure");
});

test("a report naming another company is refused", async () => {
  await assert.rejects(bivaReader.read(identity, { fetchImpl: site("AMX"), now: new Date("2026-12-27") }), /another company/);
});
