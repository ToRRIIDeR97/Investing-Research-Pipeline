// Mexican company KPIs: which BIVA filings are chosen, and what is read from, and left out of, their tables.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bivaKpis, filingsFrom, releaseFactsFrom, releaseQuarter } from "../src/lib/financials/kpi-readers/biva";
import { documentFacts, periodOf } from "../src/lib/financials/kpi-readers/biva-tables";
import { attachedPdf, elementsNamed, releaseHtml } from "../src/lib/financials/kpi-readers/biva-xbrl";
import { scanGrid } from "../src/lib/research/history/kpi-tables";

const context = { filed: "2026-10-30", fiscalYearEnd: "1231" };
const table = (before: string, rows: string[][]) => `<p>${before}</p><table>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
const facts = (html: string) => documentFacts([{ tables: scanGrid(html), text: [] }], context);
const read = (html: string) => Object.fromEntries(facts(html).map((f) => [`${f.label}|${f.months}|${f.end}`, f.value]));

const row = (tipoDocumento: string, day: string, name: string, clave = "ABC") => ({
  clave, tipoDocumento, fechaPublicacion: Date.parse(`${day}T12:00:00Z`), archivosXbrl: [{ url: `/storage/x/${name}.pdf` }, { url: `/storage/x/${name}.xbrl` }],
});

test("one filing for each quarter: the release over the report, and no notices or other issuers", () => {
  const got = filingsFrom({ content: [
    row("ABC publicará sus resultados del tercer trimestre 2026", "2026-10-10", "notice"),
    row("Invitación a la llamada de resultados 3T26", "2026-10-11", "invite"),
    row("Información trimestral 3-2026", "2026-10-22", "report3"),
    row("ABC reporta resultados del Tercer Trimestre 2026", "2026-10-21", "release3"),
    row("Información trimestral 2-2026", "2026-07-22", "report2"),
    row("Información trimestral 2-2026 Fideicomiso 123", "2026-07-22", "trust"),
    row("ABCD reporta resultados del segundo trimestre 2026", "2026-07-20", "other", "ABCD"),
    { ...row("ABC reporta resultados 1T26", "2026-04-20", "elsewhere"), archivosXbrl: [{ url: "https://evil.example/a.xbrl" }, { url: "/storage/../a.xbrl" }] },
  ] }, "ABC");
  assert.deepEqual(got.map((f) => [f.reported, f.form, f.key]), [["2026-09-30", "release", "release3.xbrl"], ["2026-06-30", "quarterly report", "report2.xbrl"]]);
  assert.equal(got[0].url, "https://www.biva.mx/storage/x/release3.xbrl");
});

test("an English release wins over the Spanish one, and the list stops at eight quarters", () => {
  const got = filingsFrom({ content: [row("ABC results for the third quarter 2026", "2026-10-21", "english"), row("ABC resultados del tercer trimestre 2026", "2026-10-22", "spanish")] }, "ABC");
  assert.deepEqual(got.map((f) => f.key), ["english.xbrl"]);
  const many = Array.from({ length: 12 }, (_, i) => row(`Información trimestral ${(i % 4) + 1}-${2024 + Math.floor(i / 4)}`, "2026-12-01", `r${i}`));
  assert.equal(filingsFrom({ content: many }, "ABC").length, 8);
});

test("a release's quarter comes from its title, else from the day it was filed", () => {
  assert.equal(releaseQuarter("RESULTADOS 3T26", "2026-10-20"), "2026-09-30");
  assert.equal(releaseQuarter("Resultados del cuarto trimestre", "2026-02-10"), "2025-12-31");
  assert.equal(releaseQuarter("Resultados del 2do trimestre 2026", "2026-07-22"), "2026-06-30");
});

test("an answer of another shape is refused, and only Mexican symbols are taken", () => {
  assert.throws(() => filingsFrom({ content: [{ clave: 1 }] }, "ABC"), /changed shape/);
  assert.throws(() => filingsFrom("<html>", "ABC"), /changed shape/);
  assert.equal(bivaKpis.codeOf("AMXB.MX"), "AMXB");
  assert.equal(bivaKpis.codeOf("LIVEPOLC-1.MX"), "LIVEPOLC-1");
  for (const symbol of ["WALMEX*.MX", "PE&OLES.MX", "RA.MX", "LACOMERUBC.MX"]) assert.equal(bivaKpis.codeOf(symbol), symbol.slice(0, -3));
  assert.equal(bivaKpis.codeOf("AAPL"), null);
});

test("periods: quarters, dates and years under a quarter are read; changes and part years are not", () => {
  assert.deepEqual(periodOf("3T26", ""), { months: 3, end: "2026-09-30" });
  assert.deepEqual(periodOf("Sep ’26", ""), { months: 0, end: "2026-09-30" });
  assert.deepEqual(periodOf("2025", "Tercer Trimestre"), { months: 3, end: "2025-09-30" });
  assert.deepEqual(periodOf("2026", "Al 30 de junio de"), { months: 0, end: "2026-06-30" });
  for (const heading of ["9M26", "Ene-Sep 2026", "Var %", "Adiciones netas 3T26", "Ago 26", "2026"]) assert.equal(periodOf(heading, ""), null, heading);
});

test("figures take the scale their line or heading states, and unclear ones are left out", () => {
  const got = read(table("Información operativa", [
    ["", "3T26", "3T25", "Var %", "9M26"],
    ["Pasajeros (miles)", "8,977", "7,855", "14.3%", "24,791"],
    ["Volumen (millones de cajas unidad)", "1,089.8", "1,035.0", "5.3%", "3,160.0"],
    ["Ventas mismas tiendas", "4.2%", "(1.5%)", "", "3.0%"],
    ["ARPU (pesos)", "196", "186", "", ""],
    ["ARPU (reales)", "28", "27", "", ""],
    ["Transacciones", "6,528", "6,192", "", ""],
    ["Cemento", "13.4", "13.9", "", ""],
    ["Ingresos", "21,243", "20,863", "", ""],
  ]));
  assert.deepEqual(got, {
    "Passengers|3|2026-09-30": 8_977_000, "Passengers|3|2025-09-30": 7_855_000,
    "Sales volume|3|2026-09-30": 1_089_800_000, "Sales volume|3|2025-09-30": 1_035_000_000,
    "Same-store sales growth|3|2026-09-30": 0.042, "Same-store sales growth|3|2025-09-30": -0.015,
    "ARPU|3|2026-09-30": 196, "ARPU|3|2025-09-30": 186,
  });
});

test("a column of places or a title names the segment, and a total is the measure itself", () => {
  const got = read(table("Resultados por geografía MÉXICO", [["", "3T26", "3T25"], ["Número de Unidades", "2,568", "2,502"]])
    + table("", [["SUSCRIPTORES CELULARES (Miles)", ""], ["País", "Sep 26", "Sep 25"], ["Brasil", "92,817", "89,261"], ["Total Líneas Celulares", "332,353", "329,015"]]));
  assert.equal(got["Stores: Mexico|0|2026-09-30"], 2568);
  assert.equal(got["Mobile subscribers: Brazil|0|2026-09-30"], 92_817_000);
  assert.equal(got["Mobile subscribers|0|2025-09-30"], 329_015_000);
});

test("parts of a company that the headings don't name are left out with the rest of their kind", () => {
  const indicators = (clients: string, roe: string) => table("Principales indicadores", [["", "3T26", "3T25"], ["Número de clientes", clients, "3,000,000"], ["ROE", roe, "20.0%"]]);
  assert.deepEqual(read(indicators("3,588,833", "28.1%") + indicators("1,026,915", "26.3%")), {});
  assert.equal(read(indicators("3,588,833", "28.1%"))["Clients|0|2026-09-30"], 3_588_833);
});

test("a table of money doesn't turn rent from stores into a count of stores", () => {
  assert.deepEqual(read(table("", [["(Miles de pesos)", "3T26", "3T25"], ["Tiendas", "58,289", "51,000"], ["Restaurantes", "103,494", "99,000"]])), {});
});

test("floor space and the number of stores are read from a dated table and sentence", () => {
  const got = read(table("Capacidad instalada m2 de piso de ventas (al 30 de septiembre de 2026)", [["Formato", "México", "Centroamérica"], ["Walmart", "2,449,038", "198,032"], ["Total", "7,219,279", "864,909"]])
    + table("Al cierre de septiembre 2026, operaba 4,346 unidades comerciales:", [["a", "1"]]));
  assert.deepEqual(got, { "Sales floor area (m2): Mexico|0|2026-09-30": 7_219_279, "Sales floor area (m2): Central America|0|2026-09-30": 864_909, "Stores|0|2026-09-30": 4346 });
});

test("the release is found in the instance, as text and as PDF, and the fuller reading is kept", async () => {
  const html = table("Operación", [["", "3T26"], ["Pasajeros", "7,679,449"]]).replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const xml = `<x:root><rel:RelevantEventContent id="a">${html}</rel:RelevantEventContent><rel:AttachedDocumentPdf id="b">${Buffer.from("%PDF-1.4 x").toString("base64")}</rel:AttachedDocumentPdf></x:root>`;
  assert.match(releaseHtml(xml), /<table>/);
  assert.equal(Buffer.from(attachedPdf(xml)!).toString(), "%PDF-1.4 x");
  assert.deepEqual(elementsNamed("<a:Other>1</a:Other>", "AttachedDocumentPdf"), []);
  const got = await releaseFactsFrom(xml, context, "ABC", async () => ({ tables: [], text: [] }));
  assert.deepEqual(got.map((f) => f.value), [7_679_449]);
  const broken = async () => { throw new Error("pictures"); };
  assert.equal((await releaseFactsFrom(xml, context, "ABC", broken)).length, 1);
});

test("a filing outside BIVA's storage is not fetched", async () => {
  const filing = { key: "k", form: "release", filed: "2026-10-20", url: "https://example.com/storage/a.xbrl", title: "t" };
  await assert.rejects(bivaKpis.read(filing, { code: "ABC", fiscalYearEnd: "1231" }, { ledger: null, fetchImpl: async () => { throw new Error("fetched"); } }), /Not a BIVA filing/);
});

test("large hostile input is handled quickly", () => {
  const started = Date.now();
  releaseHtml(`<x:root>${" :RelevantEventContent ".repeat(200_000)}</x:root>`);
  releaseHtml("<a:RelevantEventContent x>".repeat(100_000));
  const long = "1,".repeat(50_000) + "( ".repeat(50_000);
  documentFacts([{ tables: [{ before: long, rows: [[{ text: long, from: 0, to: 1 }, { text: long, from: 1, to: 2 }], [{ text: long, from: 0, to: 1 }, { text: "1", from: 1, to: 2 }]] }], text: [] }], context);
  releaseQuarter(long.slice(0, 300), "2026-10-20");
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

test("money owed by customers is not a count of them, and a volume doesn't borrow the money's scale", () => {
  assert.deepEqual(read(table("", [["", "3T26", "3T25"], ["Clientes", "1,494,342", "2,027,746"]])), {});
  assert.deepEqual(read(table("El volumen alcanzó 5.7 millones de cajas. Cifras en millones de pesos", [["", "3T26", "3T25"], ["Volumen", "5,715", "6,260"], ["Ventas netas", "9,253", "10,922"]])), {});
});

test("a ratio over the last twelve months says so, and an unnamed subsidiary's table is left out", () => {
  const got = read(table("Métricas", [["Concepto", "3T26", "3T25"], ["ROE (U12M)", "14.4%", "19.1%"]]));
  assert.equal(got["Return on equity (trailing 12 months)|3|2026-09-30"], 0.144);
  assert.deepEqual(read(table("Resultados", [["ConCrédito", "4T25", "4T24"], ["ROE", "-6.7%", "28.5%"]])), {});
});

test("an airport's domestic and international lines stay apart, and a dashed line needs its parent", () => {
  const got = read(table("Pasajeros", [["", "3T26"], ["Tráfico Internacional", "3,841,070"], ["- Cancún", "3,533,560"], ["Tráfico raro", "1,000,000"], ["- Cozumel", "90,000"]]));
  assert.deepEqual(got, { "International passengers|3|2026-09-30": 3_841_070, "International passengers: Cancun|3|2026-09-30": 3_533_560 });
});

const quarter = (first: string, rows: string[][], before = "") => table(before, [[first, "3T26", "3T25"], ...rows]);

test("an unknown name in a heading, a sub-heading or beside a label leaves the figures out", () => {
  assert.deepEqual(read(table("", [["Portafolio Administrado", ""], ["", "3T26", "3T25"], ["Ocupación", "61.0%", "62.1%"]])), {});
  assert.deepEqual(read(quarter("", [["Sfera"], ["Número de tiendas", "20", "19"]])), {});
  assert.deepEqual(read(quarter("", [["Starbucks", "Número de tiendas", "20", "19"]])), {});
  assert.deepEqual(read(quarter("", [["Ocupación (mismas propiedades)", "95.0%", "94.0%"]])), {});
  const got = read(quarter("", [["Flota", "5", "4"], ["Sfera"], ["Número de tiendas", "20", "19"], ["Operación"], ["Número de sucursales", "7", "6"]]));
  assert.equal(got["Stores|0|2026-09-30"], undefined);
  assert.equal(got["Branches|0|2026-09-30"], 7);
});

test("the company's own name in a heading is no unknown name", () => {
  const html = table("Coca-Cola FEMSA reporta resultados", [["COCA-COLA FEMSA", ""], ["", "3T26", "3T25"], ["Número de tiendas", "20", "19"]]);
  assert.equal(read(html)["Stores|0|2026-09-30"], 20);
});

test("passengers or customers beside money, with no unit of their own, may be in thousands", () => {
  assert.deepEqual(read(quarter("Cifras en miles de pesos", [["Pasajeros totales", "4,606", "4,860"]])), {});
  assert.equal(read(quarter("Cifras en miles de pesos", [["Pasajeros totales (miles)", "4,606", "4,860"]]))["Passengers|3|2026-09-30"], 4_606_000);
});

test("a price needs pesos stated beside it", () => {
  assert.deepEqual(read(quarter("", [["ARPU", "196", "186"]])), {});
  assert.equal(read(quarter("Pesos", [["ARPU", "196", "186"]]))["ARPU|3|2026-09-30"], 196);
});

test("guidance, a ratio of earnings on a date, a starred bank ratio and a lone return are left out", () => {
  assert.deepEqual(read(table("", [["", "Guidance 2026", "As of September 2026"], ["NPL ratio", "1.0%", "2.0%"]])), {});
  assert.deepEqual(read(table("", [["", "Al 30 de septiembre de 2026"], ["ROE", "20.0%"], ["Índice de morosidad**", "2.0%"]])), {});
  assert.deepEqual(read(quarter("", [["ROE", "8.8%", "11.9%"]])), {});
  assert.equal(read(quarter("", [["ROE", "8.8%", "11.9%"], ["Índice de morosidad", "2.0%", "2.1%"]]))["Return on equity|3|2026-09-30"], 0.088);
});

test("a period is not taken from the running text above a table", () => {
  assert.deepEqual(read(table("En el tercer trimestre crecimos. Al 30 de septiembre", [["", "2026", "2025"], ["Número de tiendas", "20", "19"]])), {});
});

test("a place in a heading is named, and a bare airport under a general traffic title is left out", () => {
  const got = read(table("", [["Tráfico de pasajeros en Brasil y Otros", ""], ["", "3T26"], ["Tráfico Doméstico", "3,071,707"]]));
  assert.equal(got["Domestic passengers: Brazil and others|3|2026-09-30"], 3_071_707);
  assert.deepEqual(read(table("", [["Tráfico de Pasajeros por Aeropuerto", ""], ["", "3T26"], ["Cancún", "2,591,499"]])), {});
});

test("a label that began on the line above is not read as its second half", () => {
  assert.deepEqual(read(table("", [["Suscriptores celulares (miles)", ""], ["", "Sep 26"], ["Brasil", "92,817"], ["Centroamérica y"], ["El Caribe", "26,763"]])), { "Mobile subscribers: Brazil|0|2026-09-30": 92_817_000 });
});

test("bare units are stores only where the table speaks of stores", () => {
  assert.deepEqual(read(quarter("", [["Unidades", "3,093", "2,823"]])), {});
  assert.equal(read(quarter("", [["Unidades", "2,358", "2,237"], ["Ventas Mismas Tiendas", "7.3%", "14.1%"]]))["Stores|0|2026-09-30"], 2358);
});

test("a label narrowed in parentheses, and staff numbers, are left out", () => {
  assert.deepEqual(read(quarter("", [["Número de tiendas (formato exprés)", "20", "19"], ["Empleados", "5,000", "4,900"]])), {});
  assert.equal(read(quarter("", [["Ocupación (m2)", "95.0%", "94.0%"]]))["Occupancy|3|2026-09-30"], 0.95);
});

test("year columns take their period from a caption that ends at the table", () => {
  const html = table("Cifras operativas al 30 de septiembre de 2026 y 2025", [["", "2026", "2025"], ["Número de tiendas", "20", "19"]]);
  assert.equal(read(html)["Stores|0|2026-09-30"], 20);
});
