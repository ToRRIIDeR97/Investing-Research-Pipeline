// A figure is kept only when the words around it are all understood: one unknown name in a heading, a sub-heading or
// beside a label can mean the figure is a brand's, a subsidiary's or a portfolio's, not the company's.
import type { ReadDocument } from "@/lib/research/history/kpi-tables";
import { placeIn, segmentOf } from "./biva-terms";

const fold = (text: string) => text.slice(0, 400).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text: string): string[] => fold(text).match(/[a-z]{4,}/g) ?? [];

/** What headings and page furniture are made of. None of these names a part of a company. */
const VOCABULARY = new Set(`
enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre january february march april june july august september october november december sept
primer primero primeros segundo tercer tercero cuarto first second third fourth trimestre trimestres trimestral quarter quarterly meses mensual month months tres seis nueve doce three nine twelve
ano anos year years annual completo full acumulado acum terminados terminado ended ending periodo period cierre final ultimos last
variacion variaci cambio change growth crecimiento comparable reportado proforma reexpresion reexpresado restated
miles millones millon thousands millions billions pesos dolares cifras figures excepto except moneda monedas
total totales consolidado consolidada consolidados consolidated resumen summary principales main destacados highlights relevante relevantes information informacion
datos data indicadores indicators metricas metrics aspectos resultados results estado estados statement tabla table concepto concept executive
operativo operativos operativa operacionales operacion operaciones operating financiero financieros financiera financieras financial
pais paises country region regiones formato format tipo type servicio services unidad unidades units negocio business segmento segment
trafico traffic pasajeros passengers terminales terminal aeropuerto aeropuertos airport airports nacional nacionales domestic internacional internacionales international domestico transito excluyen excluye incluye incluyen
suscriptores subscribers lineas lines accesos banda ancha broadband celulares moviles movil mobile wireless fijas fija fixed telefonia television cable video rgus ugis
tiendas stores restaurantes restaurants sucursales branches piso venta ventas sales floor area infraestructura aperturas openings
volumen volumenes volume cemento cement agregados aggregates concreto concrete toneladas tonnes metros cubicos cubic cuadrados pies square feet cajas cases transacciones transactions
autopistas highways concesiones concesionadas promedio average diario daily anualizado annualized tpda
ocupacion occupancy portafolio portfolio propiedades properties inversion investment
ingresos revenue revenues costos gastos ebitda utilidad margen ifrs ciniif aeronauticos comerciales actividades diversificacion
grupo sociedad subsidiarias
contenido puntos sobresalientes eventos apendice glosario tipos locales otros other notas nota
para with from this that como versus entre
post netas neta adiciones desconexiones net additions
profitability rentabilidad quality calidad asset activos capital liquidity liquidez ratios razones balance sheet loan cartera credito key market unaudited auditadas auditados fibra
actividades diversificacion capitalization capitalizacion cbfi cbfis
`.split(/\s+/).filter(Boolean));

/** The company's own name, as its announcement states it ("Coca-Cola FEMSA reporta…"), and its ticker. */
export function ownNames(documents: ReadDocument[], code: string): Set<string> {
  const names = new Set<string>([code.toLowerCase()]);
  const texts = documents.flatMap((d) => [...d.text.slice(0, 40), ...d.tables.slice(0, 40).map((t) => t.before)]);
  for (const text of texts) {
    for (const found of fold(text).matchAll(/([a-z][a-z' .&-]{2,40}?) (?:reporta|reports|anuncia|announces|informa)\b/g)) {
      for (const word of words(found[1]).slice(-3)) names.add(word);
    }
  }
  return names;
}

/** A word of the vocabulary, or two of them that the page's layout ran together, such as "trimestrede". */
function plainWord(word: string): boolean {
  if (VOCABULARY.has(word) || VOCABULARY.has(word.replace(/(de|del)$/, ""))) return true;
  for (let at = 4; at <= word.length - 4; at++) if (VOCABULARY.has(word.slice(0, at)) && VOCABULARY.has(word.slice(at))) return true;
  return false;
}

/**
 * Whether the lines just above a table's figures name something unknown. A line of several cells is a column heading,
 * of which only the corner can name a part; a line with a full date is a row of another table, such as a route's.
 */
export function aboutUnknown(rows: { text: string; from: number }[][], names: Set<string>): boolean {
  return rows.slice(-5).filter((row) => !row.some((c) => /\b\d\d\/\d\d\/\d{4}\b/.test(c.text)))
    .some((row) => row.some((c) => (row.length < 3 || c.from === 0) && unknownName(c.text, names)));
}

/** Whether a cell says something that isn't understood, so what it stands over or beside can't be named. */
export function unknownName(cell: string, names: Set<string>): boolean {
  if (cell.length > 70 || /[.!?]\s*$/.test(cell.trim()) || /\bs\.? ?a\.? ?b\b/i.test(cell)) return false;
  const text = fold(cell).replace(/\([^()]{0,40}\)/g, " ").trim();
  if (segmentOf(text) || placeIn(text) && !/[a-z]{4,} [a-z]{4,}$/.test(text)) return false;
  const code = [...names][0] ?? "";
  return words(text).some((w) => !plainWord(w) && !names.has(w) && !segmentOf(w) && !(code && (code.startsWith(w) || w.startsWith(code))) && !PLACE_WORDS.has(w));
}
const PLACE_WORDS = new Set("mexico ciudad juarez america estados unidos centroamerica caribe europa este oriente cono puerto rico juan costa rica salvador sudamerica austria paises otras".split(" "));

/** Notes in brackets beside a label that say a unit or a footnote, not a narrower scope. */
const NOTE = new Set("de en of in miles miles-de millones million millions thousands pesos ps mxn mxp mx m2 metros cuadrados mcu rgu rgus ugi ugis asm asms rpm rpms nim min imor icor icap roe roae roa roaa vmt sss vt toneladas metricas cajas unidad unit cases pasajeros passengers bps pb atm atms final al del periodo u12m udm ltm 12m neto milliones dolares soles peruanos reales euros mexicanos colombianos argentinos chilenos uruguayos transacciones itinerado charter".split(" "));
export const plainNote = (note: string) => note.split(/[^a-z0-9]+/).every((w) => w.length < 2 || /^\d+$/.test(w) || NOTE.has(w));
