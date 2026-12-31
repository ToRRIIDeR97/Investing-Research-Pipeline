// The fixed map from the wording of Mexican results documents, in Spanish or English, to English KPI names. A line the
// map doesn't cover is left out.
import type { KpiUnit } from "@/lib/research/history/kpi-tables";

/** `flow` is counted over a period, `point` is taken on a day, `rate` is a percentage or ratio of the period or its end. */
export type Basis = "flow" | "point" | "rate";
export type Measure = { label: string; group: string; unit: KpiUnit; basis: Basis; /** The noun a scale such as "miles de pasajeros" would name. */ noun?: RegExp; /** A percentage that can't pass 100. */ share?: true };

const CUSTOMERS = "Customers and users", SALES = "Sales growth and pricing", VOLUMES = "Volumes and activity", STORES = "Stores and locations", PRODUCTION = "Production and capacity", PROPERTY = "Property", BANKING = "Banking and credit";
const count = (label: string, group: string, basis: Basis, noun?: RegExp): Measure => ({ label, group, unit: "count", basis, noun });
const percent = (label: string, group: string, share?: true): Measure => ({ label, group, unit: "percent", basis: "rate", share });
const price = (label: string, group: string): Measure => ({ label, group, unit: "perUnit", basis: "rate" });

const PAX = /pasajero|passenger/, SUBS = /suscriptor|subscriber|linea|acceso|ugi|rgu|unidad/, STORE = /tienda|unidad|sucursal|restaurante/;

/** Wording of a whole line, after accents, footnote marks and unit notes are taken off. */
export const LINES: [RegExp, Measure][] = [
  // Passengers and aircraft
  [/^(total (de )?)?(trafico (total )?de pasajeros|pasajeros( totales| terminales)?|total de trafico de pasajeros|passenger traffic|total passengers)( total(es)?)?$/, count("Passengers", VOLUMES, "flow", PAX)],
  [/^(trafico|pasajeros) (nacional(es)?|domesticos?)$|^domestic (passengers|traffic)$/, count("Domestic passengers", VOLUMES, "flow", PAX)],
  [/^(trafico|pasajeros) internacional(es)?$|^international (passengers|traffic)$/, count("International passengers", VOLUMES, "flow", PAX)],
  [/^pasajeros (reservados|booked)$|^booked passengers$|^passengers booked$/, count("Booked passengers", VOLUMES, "flow", PAX)],
  [/^unidades de carga$|^cargo units$/, count("Cargo units", VOLUMES, "flow")],
  [/^unidades de trafico$|^workload units$/, count("Workload units", VOLUMES, "flow")],
  [/^factor de ocupacion$|^load factor$/, percent("Load factor", PRODUCTION, true)],
  [/^asms?( totales)?$|^asientos? milla disponibles?( \(?asms?\)?)?$|^available seat miles$/, count("Available seat miles", PRODUCTION, "flow", /asm|milla|mile/)],
  [/^rpms?( totales)?$|^pasajeros? milla pagad[oa]s?( \(?rpms?\)?)?$|^revenue passenger miles$/, count("Revenue passenger miles", VOLUMES, "flow", /rpm|milla|mile/)],
  [/^flota( al final del periodo| total)?$|^aeronaves( en operacion)?$|^fleet$/, count("Aircraft in fleet", PRODUCTION, "point")],
  [/^ingresos comerciales (por|\/) ?pasajero$|^ingresos por actividades comerciales ?\/ ?pasajero$|^commercial revenues? per passenger$/, price("Commercial revenue per passenger", SALES)],
  [/^ingresos aeronauticos ?(por|\/) ?pasajero$|^aeronautical revenues? per passenger$/, price("Aeronautical revenue per passenger", SALES)],
  [/^ingresos no aeronauticos ?(por|\/) ?pasajero$|^non-aeronautical revenues? per passenger$/, price("Non-aeronautical revenue per passenger", SALES)],
  // Bottlers, in unit cases
  [/^volumen total( por segmento)?$/, count("Sales volume", VOLUMES, "flow", /mcu|caja|unidad|litro|case|tonelada/)],
  // Toll roads
  [/^trafico promedio diario( anualizado)?$|^tpda$|^average daily traffic$/, count("Average daily traffic (vehicles)", VOLUMES, "flow")],
  // Stores, restaurants and floor space
  [/^(numero de |total (de )?)?(unidades|tiendas)( totales| en operacion)?$|^(total )?(number of )?stores$|^units$/, count("Stores", STORES, "point", STORE)],
  [/^(numero de |total (de )?)?restaurantes$|^(total )?(number of )?restaurants$/, count("Restaurants", STORES, "point", STORE)],
  [/^(numero de )?aperturas( de tiendas)?$|^(new store |store )openings$/, count("Store openings", STORES, "flow")],
  [/^(numero de |total (de )?)?sucursales( bancarias| totales| en operacion)?$|^(number of )?branches$/, count("Branches", STORES, "point", STORE)],
  [/^(numero de )?(cajeros( automaticos)?|atms?)$/, count("ATMs", STORES, "point")],
  [/^(total )?(m2|metros cuadrados) (de )?piso de ventas?$|^piso de ventas?( total)?$|^(total )?sales floor( area)?$/, count("Sales floor area (m2)", STORES, "point", /m2|metro/)],
  [/^(total )?(ventas? (a |en )?(mismas tiendas|unidades iguales|tiendas iguales)|vmt|same[- ]store sales( growth)?|sss|ventas mismos restaurantes)( \(?vmt\)?| \(?sss\)?)?$/, percent("Same-store sales growth", SALES)],
  // Telecom and media
  [/^(total )?(lineas|suscriptores) (celulares|moviles)$|^total (lineas|suscriptores) celulares$|^(wireless|mobile) subscribers$/, count("Mobile subscribers", CUSTOMERS, "point", SUBS)],
  [/^suscriptores( totales)?$|^(total )?subscribers$/, count("Subscribers", CUSTOMERS, "point", SUBS)],
  [/^(suscriptores )?(de )?postpago$|^postpaid( subscribers)?$/, count("Postpaid subscribers", CUSTOMERS, "point", SUBS)],
  [/^(suscriptores )?(de )?prepago$|^prepaid( subscribers)?$/, count("Prepaid subscribers", CUSTOMERS, "point", SUBS)],
  [/^(total )?(ugis? fijas|total accesos fijos|accesos fijos)$/, count("Fixed-line RGUs", CUSTOMERS, "point", SUBS)],
  [/^(total )?accesos de banda ancha$|^suscriptores (de )?(banda ancha|internet)$|^(broadband|internet) subscribers$/, count("Broadband subscribers", CUSTOMERS, "point", SUBS)],
  [/^suscriptores (de )?(video|tv de paga|television de paga)$|^(video|pay[- ]tv) subscribers$/, count("Pay-TV subscribers", CUSTOMERS, "point", SUBS)],
  [/^suscriptores (de )?(telefonia|voz)$|^(voice|telephony) subscribers$/, count("Voice subscribers", CUSTOMERS, "point", SUBS)],
  [/^suscriptores unicos$|^unique subscribers$/, count("Unique subscribers", CUSTOMERS, "point", SUBS)],
  [/^(total )?(de )?(rgus?|unidades generadoras de ingresos?)( totales)?( \(?(rgus?|ugis?)\)?)?$|^total rgus?$/, count("Revenue generating units", CUSTOMERS, "point", SUBS)],
  [/^hogares pasados$|^casas pasadas$|^homes passed$/, count("Homes passed", CUSTOMERS, "point", /hogar|casa|home/)],
  [/^arpu( mensual)?( movil)?$|^(ingreso promedio por (usuario|suscriptor))$/, price("ARPU", SALES)],
  [/^arpu (por )?(suscriptor unico)$|^arpu (per )?unique subscriber$/, price("ARPU per unique subscriber", SALES)],
  [/^churn( mensual)?$|^tasa de (desconexion|cancelacion)$/, percent("Churn", CUSTOMERS, true)],
  // Beverages, food, materials and mining
  [/^(volumen|volumen de ventas?) total(es)? ?\(?cajas unidad\)?$|^volumen de ventas?( total)?$|^volumen$|^(total )?sales volumes?$/, count("Sales volume", VOLUMES, "flow", /caja|tonelada|unidad|case|ton/)],
  [/^transacciones$|^transactions$/, count("Transactions", VOLUMES, "flow", /transacc|transaction/)],
  [/^precio promedio por caja unidad$|^average price per unit case$/, price("Average price per unit case", SALES)],
  [/^(volumen de )?cemento( consolidado)?$/, count("Cement volume (tonnes)", VOLUMES, "flow", /tonelada|ton/)],
  [/^(volumen de )?cemento gris domestico$/, count("Domestic gray cement volume (tonnes)", VOLUMES, "flow", /tonelada|ton/)],
  [/^(volumen de )?concreto( premezclado)?( consolidado)?$/, count("Ready-mix concrete volume (m3)", VOLUMES, "flow", /metros?|m3|cubic/)],
  [/^(volumen de )?agregados( consolidado)?$/, count("Aggregates volume (tonnes)", VOLUMES, "flow", /tonelada|ton/)],
  // Banks and lenders
  [/^(indice de morosidad|imor|indice de cartera vencida|npl ratio|non-performing loans? ratio|cartera (vencida|(con riesgo de credito )?(en )?etapa 3) ?\/ ?cartera( de credito)?( total)?)( \(?imor\)?)?$/, percent("Non-performing loan ratio", BANKING, true)],
  [/^(indice de cobertura|icor|coverage ratio)( \(?icor\)?)?( de (la )?cartera (vencida|etapa 3))?$/, percent("Allowance coverage ratio", BANKING)],
  [/^(margen de interes neto|min|net interest margin|nim)( \(?(min|nim)\)?)?$/, percent("Net interest margin", BANKING)],
  [/^(indice de eficiencia|efficiency ratio|eficiencia operativa)$/, percent("Efficiency ratio", BANKING)],
  [/^(roe|roae|retorno sobre capital( contable)?( promedio)?)( \(?roae?\)?)?$/, percent("Return on equity", BANKING)],
  [/^(roa|roaa|retorno sobre activos( promedio)?)( \(?roaa?\)?)?$/, percent("Return on assets", BANKING)],
  [/^(icap|indice de capitalizacion|indice de capitalizacion (neto|total)|capital adequacy ratio|car)( \(?icap\)?)?$/, percent("Capital adequacy ratio", BANKING)],
  [/^(cet ?i?1?|capital fundamental|cet1 ratio|indice de capital fundamental)$/, percent("Common equity tier 1 ratio", BANKING)],
  [/^(costo de riesgo|cost of risk)$/, percent("Cost of risk", BANKING)],
  [/^(numero de|total de) clientes( activos)?$|^clientes (activos|totales)$|^(number of|total|active) (customers|clients)$/, count("Clients", CUSTOMERS, "point", /cliente|client|customer/)],
  // Property and housing
  [/^(porcentaje de |tasa de |nivel de )?ocupacion( total| del portafolio| promedio)?$|^(total |portfolio |average )?occupancy( rate)?$/, percent("Occupancy", PROPERTY, true)],
  [/^(area bruta rentable|abr|gross leasable area|gla)( total)?( \(?(abr|gla|m2)\)?)?$/, count("Gross leasable area (m2)", PROPERTY, "point", /m2|metro|pies|feet/)],
  [/^(numero de )?propiedades$|^number of properties$/, count("Properties", PROPERTY, "point")],
  [/^(numero de )?viviendas (vendidas|escrituradas)$|^homes sold$/, count("Homes sold", VOLUMES, "flow")],
];

/** Titles that say what the figures of the rows below them are, when those rows only name places or products. */
export const TITLES: [RegExp, string][] = [
  [/pasajeros terminales nacionales/, "Domestic passengers"], [/pasajeros terminales internacionales/, "International passengers"], [/total de pasajeros terminales|trafico (total )?de pasajeros/, "Passengers"],
  [/(suscriptores|lineas) celulares/, "Mobile subscribers"], [/accesos de lineas fijas/, "Fixed-line RGUs"], [/accesos de banda ancha/, "Broadband subscribers"], [/\brgus? por tipo de servicio|detalle de rgus?\b/, "Revenue generating units"],
  [/(numero|tabla comparativa del numero) de unidades/, "Stores"], [/piso de ventas?/, "Sales floor area (m2)"],
  [/volumen por segmento ?\(?mcu\)?/, "Sales volume"],
  [/trafico promedio diario/, "Average daily traffic (vehicles)"],
];
export const measureNamed = (label: string) => LINES.find(([, m]) => m.label === label)![1];

/** Places, products and store formats a line can be about. Only these can follow a measure's name. */
const SEGMENTS: Record<string, string> = {
  "mexico": "Mexico", "estados unidos": "United States", "estados unidos de america": "United States", "brasil": "Brazil", "brasil y otros": "Brazil and others", "colombia": "Colombia", "peru": "Peru", "ecuador": "Ecuador",
  "argentina": "Argentina", "chile": "Chile", "uruguay": "Uruguay", "paraguay": "Paraguay", "guatemala": "Guatemala", "costa rica": "Costa Rica", "panama": "Panama", "nicaragua": "Nicaragua", "centroamerica": "Central America", "el salvador": "El Salvador", "honduras": "Honduras",
  "centroamerica y el caribe": "Central America and Caribbean", "mexico y centroamerica": "Mexico and Central America", "sudamerica": "South America", "europa": "Europe", "espana": "Spain", "francia": "France", "puerto rico": "Puerto Rico", "san juan": "Puerto Rico", "san juan, puerto rico": "Puerto Rico",
  "austria y europa del este": "Austria and Eastern Europe", "cono sur": "Southern Cone", "austria": "Austria", "europa del este": "Eastern Europe", "el caribe": "Caribbean", "chile, paraguay y uruguay": "Chile, Paraguay and Uruguay",
  "cancun": "Cancun", "tijuana": "Tijuana", "guadalajara": "Guadalajara", "monterrey": "Monterrey", "puerto vallarta": "Puerto Vallarta", "los cabos": "Los Cabos", "montego bay": "Montego Bay", "kingston": "Kingston", "guanajuato": "Guanajuato", "bajio": "Bajio", "hermosillo": "Hermosillo", "la paz": "La Paz", "mexicali": "Mexicali", "morelia": "Morelia", "aguascalientes": "Aguascalientes", "los mochis": "Los Mochis", "manzanillo": "Manzanillo",
  "acapulco": "Acapulco", "ciudad juarez": "Ciudad Juarez", "culiacan": "Culiacan", "chihuahua": "Chihuahua", "durango": "Durango", "mazatlan": "Mazatlan", "reynosa": "Reynosa", "san luis potosi": "San Luis Potosi", "tampico": "Tampico", "torreon": "Torreon", "zacatecas": "Zacatecas", "zihuatanejo": "Zihuatanejo",
  "cozumel": "Cozumel", "huatulco": "Huatulco", "merida": "Merida", "minatitlan": "Minatitlan", "oaxaca": "Oaxaca", "tapachula": "Tapachula", "veracruz": "Veracruz", "villahermosa": "Villahermosa", "otros aeropuertos": "Other airports",
  "residenciales": "Residential", "satelitales": "Satellite", "empresariales": "Enterprise",
  "video": "Video", "banda ancha": "Broadband", "voz": "Voice", "movil": "Mobile", "lineas fijas": "Fixed lines", "tv de paga": "Pay TV",
  "segmento inmobiliaria": "Real estate", "hiper": "Hiper", "super": "Super", "mercado": "Mercado", "express": "Express", "city club": "City Club", "sodimac": "Sodimac", "supermercados": "Supermarkets", "bodegas": "Bodegas",
};
export const segmentOf = (words: string) => SEGMENTS[words] ?? (/^\d{1,2} otros aeropuertos$/.test(words) ? "Other airports" : null);

/** Places a title can name. Products and formats are too common in running text to be read from one. */
const PLACES = ["austria y europa del este", "centroamerica y el caribe", "mexico y centroamerica", "chile, paraguay y uruguay", "europa del este", "el caribe", "austria", "estados unidos", "san juan", "puerto rico", "cono sur", "mexico", "brasil y otros", "brasil", "colombia", "peru", "ecuador", "argentina", "chile", "centroamerica", "sudamerica", "europa", "espana", "residenciales", "satelitales"];
/** A company's division named in a heading, such as "División Sudamérica" or "Cifras para Estados Unidos". */
export function divisionIn(text: string): string | null {
  for (const lead of ["division ", "cifras para "]) {
    if (!text.includes(lead)) continue;
    const after = text.slice(text.lastIndexOf(lead) + lead.length), found = PLACES.find((p) => after.startsWith(p));
    if (found) return SEGMENTS[found];
  }
  return null;
}
/** The place a heading is about: its last words, or what follows "en", "de" or "division". */
export function placeIn(title: string): string | null {
  const text = title.trim().replace(/( son)? ?[:.]$/, "").replace(/ son$/, "");
  const found = PLACES.find((p) => text === p || text.endsWith(` ${p}`) || text.includes(`division ${p}`));
  return found ? SEGMENTS[found] : null;
}
