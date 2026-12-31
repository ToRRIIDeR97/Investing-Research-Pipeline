// Mexico: company KPIs from the results documents issuers file with the regulator, as published by the exchange BIVA for
// companies on either exchange. One document per quarter: the results release, filed as a "material event", when there is
// one, otherwise management's commentary in the quarterly XBRL report. These are the endpoints BIVA's own pages call:
// undocumented, so an unexpected shape fails cleanly.
import { z } from "zod";
import { issuerOf } from "@/lib/fundamentals/readers/biva";
import { politeBytes } from "@/lib/fundamentals/readers/polite";
import { scanGrid, type KpiContext, type KpiFact, type ReadDocument } from "@/lib/research/history/kpi-tables";
import { layOutPdf } from "../kpi-pdf";
import { documentFacts } from "./biva-tables";
import { attachedPdf, commentaryHtml, releaseHtml } from "./biva-xbrl";
import type { KpiReader, KpiReaderDeps, ListedFiling } from "./index";

const BASE = "https://www.biva.mx";
/** About two years. */
const PERIODS = 8;
const RELEASE = "release", REPORT = "quarterly report";

const issuers = z.array(z.object({ clave: z.string().max(30).nullable() })).max(20_000);
const listing = z.object({ content: z.array(z.object({
  clave: z.string(), tipoDocumento: z.string().nullable(), fechaPublicacion: z.number().int().min(0).max(4e12),
  archivosXbrl: z.array(z.object({ url: z.string() })).nullish(),
})).max(2000) });

const json = async (path: string, deps: KpiReaderDeps): Promise<unknown> =>
  JSON.parse(new TextDecoder().decode(await politeBytes(`${BASE}${path}`, { fetchImpl: deps.fetchImpl }, { maxBytes: 8_000_000, timeoutMs: 30_000 })));
const changed = () => new Error("BIVA's answer has changed shape, so it wasn't read.");

/** An instance file BIVA publishes: nothing outside its storage is fetched. */
const isInstance = (path: string) => /^\/storage\/[\w./-]{1,300}\.xbrl$/.test(path) && !path.includes("..");

const QUARTERLY = /^Información (?:trimestral|financiera) ([1-4])D?\s*-\s*(20\d\d)$/;
const RESULTS = /resultados|results|earnings|reporte financiero y operativo|reporte trimestral|suplemento (informativo|de informaci[oó]n)/i;
const QUARTER_NAMED = /trimestre|trimestral|quarter|\b[1-4] ?[TQ] ?(20)?\d\d\b|\b[TQ][1-4]\b/i;
/** Notices about results, not the results. */
const NOTICE = /invitaci|publicar[aáeé]|reportar[aáeé]|conferencia|llamada|webcast|preliminar|fecha|gu[ií]a|calendario|asamblea|dividendo|oferta|informaci[oó]n trimestral|constancia|reporte anual|aclaraci|fideicomiso/i;
const ORDINALS = [/\b(primer|primero|1er|1ro|first)\b/i, /\b(segundo|2do|second)\b/i, /\b(tercer|tercero|3er|3ro|third)\b/i, /\b(cuarto|4to|fourth)\b/i];

const quarterEnd = (year: number, quarter: number) => `${year}-${["03-31", "06-30", "09-30", "12-31"][quarter - 1]}`;

/** The quarter a release reports: as its title names it, else the last one that had ended when it was filed. */
export function releaseQuarter(title: string, filed: string): string {
  const code = /\b([1-4]) ?[TQ] ?(?:20)?(\d\d)\b|\b[TQ]([1-4]) ?(?:20)?(\d\d)\b/i.exec(title);
  if (code) return quarterEnd(2000 + Number(code[2] ?? code[4]), Number(code[1] ?? code[3]));
  const year = Number(filed.slice(0, 4)), month = Number(filed.slice(5, 7));
  const last = Math.floor((month - 1) / 3), ended = last ? { year, quarter: last } : { year: year - 1, quarter: 4 };
  const named = ORDINALS.findIndex((o) => o.test(title)) + 1;
  if (!named) return quarterEnd(ended.year, ended.quarter);
  const stated = Number(/\b(20\d\d)\b/.exec(title)?.[1] ?? 0);
  return quarterEnd(stated || (named > ended.quarter ? ended.year - 1 : ended.year), named);
}

const isEnglish = (title: string) => /\b(results|quarter|earnings)\b/i.test(title);

/** One document for each of the latest quarters, newest first. */
export function filingsFrom(answer: unknown, clave: string): ListedFiling[] {
  const parsed = listing.safeParse(answer);
  if (!parsed.success) throw changed();
  const best = new Map<string, ListedFiling & { rank: number }>();
  for (const row of [...parsed.data.content].sort((a, b) => b.fechaPublicacion - a.fechaPublicacion)) {
    // The search matches the start of a code, so other issuers come back too.
    const title = (row.tipoDocumento ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const path = row.archivosXbrl?.map((f) => f.url).find(isInstance);
    if (row.clave !== clave || !path) continue;
    const filed = new Date(row.fechaPublicacion).toISOString().slice(0, 10), report = QUARTERLY.exec(title);
    if (!report && !(RESULTS.test(title) && QUARTER_NAMED.test(title) && !NOTICE.test(title))) continue;
    const reported = report ? quarterEnd(Number(report[2]), Number(report[1])) : releaseQuarter(title, filed);
    // A release beats the report, and an English release beats a Spanish one; otherwise the later filing stays.
    const rank = report ? 0 : isEnglish(title) ? 2 : 1, held = best.get(reported);
    if (held && held.rank >= rank) continue;
    best.set(reported, { key: path.split("/").pop()!, form: report ? REPORT : RELEASE, filed, url: `${BASE}${path}`, title, reported, rank });
  }
  return [...best.values()].sort((a, b) => b.reported!.localeCompare(a.reported!)).slice(0, PERIODS).map(({ key, form, filed, url, title, reported }) => ({ key, form, filed, url, title, reported }));
}

async function list(code: string, deps: KpiReaderDeps): Promise<ListedFiling[]> {
  const known = issuers.safeParse(await json("/emisoras/banco-informacion/claves", deps));
  if (!known.success) throw changed();
  const clave = issuerOf(`${code}.MX`, known.data.flatMap((c) => (c.clave ? [c.clave] : [])))?.clave;
  if (!clave) return [];
  const answer = await json(`/emisoras/banco-informacion?size=1000&page=0&clave=${encodeURIComponent(clave)}`, deps)
    // BIVA answers 404 when it has nothing for an issuer.
    .catch((error: unknown) => { if (error instanceof Error && error.message.endsWith("answered 404")) return { content: [] }; throw error; });
  return filingsFrom(answer, clave);
}

/** A release is read from the text filed with it and from its PDF; whichever gives more figures is kept. */
export async function releaseFactsFrom(xml: string, context: KpiContext, code = "", layOut: (bytes: Uint8Array) => Promise<ReadDocument> = layOutPdf): Promise<KpiFact[]> {
  const typed = documentFacts([{ tables: scanGrid(releaseHtml(xml)), text: [] }], context, code);
  const pdf = attachedPdf(xml);
  if (!pdf) return typed;
  const laidOut = await layOut(pdf).then((d) => documentFacts([d], context, code)).catch((error: unknown) => {
    if (typed.length) return [];
    throw error;
  });
  return laidOut.length > typed.length ? laidOut : typed;
}

async function read(filing: ListedFiling, { code, fiscalYearEnd }: { code: string; fiscalYearEnd: string }, deps: KpiReaderDeps) {
  const url = new URL(filing.url);
  if (url.origin !== BASE || !isInstance(url.pathname)) throw new Error("Not a BIVA filing.");
  const xml = new TextDecoder().decode(await politeBytes(filing.url, { fetchImpl: deps.fetchImpl }));
  const context: KpiContext = { filed: filing.filed, fiscalYearEnd };
  const facts = filing.form === REPORT ? documentFacts([{ tables: scanGrid(commentaryHtml(xml)), text: [] }], context, code) : await releaseFactsFrom(xml, context, code);
  return { filed: filing.filed, facts };
}

export const bivaKpis: KpiReader = {
  source: "biva-kpis-3",
  from: "BIVA",
  codeOf: (symbol) => /^([A-Z0-9&-]{1,20}\*?)\.MX$/i.exec(symbol)?.[1].toUpperCase() ?? null,
  list,
  read,
};
