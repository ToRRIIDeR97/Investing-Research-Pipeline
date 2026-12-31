// The figures of one SEC filing, read from the XBRL file inside it, in the shape SEC's companyfacts uses. Needed because
// companyfacts sometimes leaves a report out, for months (Sony's report for March 2026 is one).
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
type Fact = { start?: string; end: string; val: number; fy: number | null; fp: string | null; form: string; filed: string };
export type FilingFigures = { entityName: string | null; facts: Record<string, Record<string, { units: Record<string, Fact[]> }>> };

const TAXONOMIES = new Set(["us-gaap", "ifrs-full", "dei", "srt"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FACTS = 40_000;
const plain = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, "&").trim();
const attribute = (text: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(text)?.[1] ?? null;

/** Contexts without a dimension: the company as a whole. */
function wholeCompany(xml: string): Map<string, { start?: string; end: string }> {
  const out = new Map<string, { start?: string; end: string }>();
  for (const m of xml.matchAll(/<(?:[\w-]+:)?context\s([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?context>/g)) {
    const id = attribute(m[1], "id"), body = m[2];
    if (!id || /<(?:[\w-]+:)?(?:explicitMember|typedMember|segment|scenario)\b/.test(body)) continue;
    const day = (tag: string) => new RegExp(`<(?:[\\w-]+:)?${tag}>\\s*(\\d{4}-\\d{2}-\\d{2})`).exec(body)?.[1];
    const instant = day("instant"), start = day("startDate"), end = day("endDate");
    if (instant) out.set(id, { end: instant });
    // SEC gives a one-day event by its day alone.
    else if (start && end && start <= end) out.set(id, start === end ? { end } : { start, end });
  }
  return out;
}

function unitNames(xml: string): Map<string, string> {
  const out = new Map<string, string>(), short = (measure: string) => measure.trim().split(":").pop()!;
  for (const m of xml.matchAll(/<(?:[\w-]+:)?unit\s([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?unit>/g)) {
    const id = attribute(m[1], "id"), measures = [...m[2].matchAll(/<(?:[\w-]+:)?measure>([^<]+)</g)].map((x) => short(x[1]));
    if (!id || !measures.length) continue;
    const divided = /<(?:[\w-]+:)?divide\b/.test(m[2]);
    if (measures.length === (divided ? 2 : 1)) out.set(id, measures.join("/"));
  }
  return out;
}

/** The prefix each standard goes by in this file: some filers don't use the usual ones. */
function prefixes(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of xml.slice(0, 20_000).matchAll(/xmlns:([\w-]+)="https?:\/\/(?:fasb\.org\/(us-gaap|srt)\/|xbrl\.(?:ifrs|iasb)\.org\/taxonomy\/[\d-]+\/(ifrs-full)|xbrl\.sec\.gov\/(dei)\/)[^"]*"/g)) out.set(m[1], m[2] ?? m[3] ?? m[4]);
  return out;
}

export function figuresOf(xml: string, filing: { form: string; filed: string }): FilingFigures {
  const contexts = wholeCompany(xml), units = unitNames(xml), names = prefixes(xml), facts: FilingFigures["facts"] = {}, seen = new Map<string, { fact: Fact; precision: number }>();
  const text = (tag: string) => { for (const [prefix, taxonomy] of names) if (taxonomy === "dei") { const hit = new RegExp(`<${prefix}:${tag}\\b[^>]*>([^<]*)<`).exec(xml)?.[1]; if (hit) return plain(hit); } return null; };
  const year = Number(text("DocumentFiscalYearFocus")) || null, period = text("DocumentFiscalPeriodFocus");
  let count = 0;
  for (const m of xml.matchAll(/<([\w-]+):([A-Za-z]\w*)\s([^>]*?)>\s*(-?\d[\d.]*(?:[eE][+-]?\d+)?)\s*<\//g)) {
    const taxonomy = names.get(m[1]);
    if (!taxonomy || !TAXONOMIES.has(taxonomy)) continue;
    const context = contexts.get(attribute(m[3], "contextRef") ?? ""), unit = units.get(attribute(m[3], "unitRef") ?? ""), val = Number(m[4]);
    if (!context || !unit || !Number.isFinite(val) || !DAY.test(context.end)) continue;
    // A figure given twice, once rounded in the text: the more exact one stands.
    const key = `${taxonomy}:${m[2]}|${unit}|${context.start ?? ""}|${context.end}`, decimals = attribute(m[3], "decimals"), before = seen.get(key);
    const precision = decimals === "INF" ? Infinity : Number(decimals ?? -99);
    if (before) { if (precision > before.precision) { before.fact.val = val; before.precision = precision; } continue; }
    if (++count > MAX_FACTS) break;
    const fact: Fact = { ...(context.start ? { start: context.start } : {}), end: context.end, val, fy: year, fp: period, form: filing.form, filed: filing.filed };
    seen.set(key, { fact, precision });
    const held = ((facts[taxonomy] ??= {})[m[2]] ??= { units: {} }).units;
    (held[unit] ??= []).push(fact);
  }
  return { entityName: text("EntityRegistrantName"), facts };
}

/** Null when the filing has no XBRL file. Throws when SEC can't be reached, so it is tried again. */
export async function readFilingFacts(cik: string, filing: { key: string; form: string; filed: string }, input: { userAgent: string; fetchImpl: FetchLike }): Promise<FilingFigures | null> {
  const folder = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.key.replace(/-/g, "")}`;
  const get = async (name: string) => {
    const response = await input.fetchImpl(`${folder}/${name}`, { headers: { "User-Agent": input.userAgent } });
    if (!response.ok) throw Object.assign(new Error(`SEC filing failed: ${response.status}`), { status: response.status });
    return response;
  };
  const listing = await (await get("index.json")).json() as { directory?: { item?: { name?: unknown }[] } };
  const files = (listing.directory?.item ?? []).map((item) => String(item.name)).filter((name) => /^[\w.-]+\.xml$/.test(name));
  const instance = files.find((name) => /_htm\.xml$/.test(name)) ?? files.find((name) => /^[\w.-]+-\d{8}\.xml$/.test(name));
  if (!instance) return null;
  const xml = await (await get(instance)).text();
  if (!/<\/(?:[\w-]+:)?xbrl>\s*$/.test(xml)) throw new Error("SEC sent an incomplete file.");
  return figuresOf(xml, filing);
}
