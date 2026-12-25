import { fetchCapped } from "@/lib/net";
import { passageScore } from "@/lib/research/memory/filing-passages";
import { parseDocument, type Passage } from "@/lib/research/memory/passages";

export type BriefDocument = { id: string; kind: "annual" | "quarterly" | "release"; title: string; filed: string; url: string };
export type BriefPassage = { id: string; document_id: string; section: string; text: string };
export type BriefFetch = (url: string, init?: RequestInit) => Promise<Response>;
export type BriefFilings = { documents: BriefDocument[]; passages: BriefPassage[]; missing: string[] };

type Filing = { form: string; filed: string; report: string; accession: string; document: string; items: string };

const HEADERS = { "User-Agent": "ResearchOS/0.1 research-pipeline@example.com" };
const LIMITS = { release: 14, quarterly: 12, business: 10, risks: 8, management: 6 };
const MAX_PER_HEADING = 4, MIN_CHARS = 160, RELEASE_CANDIDATES = 3, STALE_DAYS = 500, DAY = 86_400_000;
const PAGE_HEADER = /^(?:table of contents|parts? [ivx]+(?:,? (?:and|&) [ivx]+)?)$/i;
const FRONT_MATTER = /forward[- ]looking|\bexhibits?\b|signatures?\b|cover page|certification|^form \S+$|securities and exchange commission|securities exchange act|securities registered|incorporated by reference|glossary|where you can find/i;
const SIDE_TOPICS = /human capital|workforce|employees|our team|our people|executive officers|available information|corporate information|intellectual property|proprietary rights|patents|compensation|sustainability|properties|website/i;
const RELEASE_SIDE = /^notice\b|\bmedia\b|webcast|conference call|contacts?\b|^about\b|non-gaap|reconciliation|definitions|disclosure information|available information|forward[- ]looking|(?:statements? of|balance sheets?)\b/i;
const NARRATIVE = /overview|summary|highlights|outlook|recent (?:events|developments)|results of operations|net sales|revenue|segment|compared with|gross margin|operating (?:expenses|income)|business environment|trends/i;
const TECHNICAL = /^note \d|^\d+\.\s|fair value|transfers|funding|servicing|composition of|income taxes|policies|estimates|stockholders|shares? of common|earnings per share|risks related|other income|interest and other|basis for opinion/i;
const RISK_ITEM = /^\s*(?:item\s*1a\b|risk factors\s*$)/im, AFTER_RISKS = /^\s*item\s*(?:1b|1c|2)\b|^\s*unresolved staff comments/im;
const SPECIFIC = /\d+(?:\.\d+)?\s?%|\$\s?\d|\bpercent\b/g, DEPENDENCE = /\b(?:depend(?:s|ent|ence)?|concentrat\w+|accounted for|sole|single|limited number|substantial portion|majority of)\b/gi;
const RESULTS = /\b(?:quarter|full[- ]year|fiscal year|half[- ]year|annual)\b/i, MONTHLY = /\bretail month|month of\b/i;

export const briefFetch: BriefFetch = (url, init) => fetchCapped(url, init, { timeoutMs: 30_000, maxBytes: 20_000_000 });

async function read(fetchImpl: BriefFetch, url: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetchImpl(url, { headers: HEADERS, signal });
  if (!response.ok) throw new Error(`SEC returned ${response.status}`);
  return response;
}

type Section = Passage & { heading: string };
const listsItems = (text: string) => (text.match(/\bitem\s*\d+[abc]?\b/gi) ?? []).length >= 5;
const count = (text: string, pattern: RegExp, cap: number) => Math.min(cap, (text.match(pattern) ?? []).length);

function sections(passages: Passage[]): Section[] {
  let last = "";
  return passages.map((passage) => {
    const heading = [...passage.sectionPath].reverse().find((part) => !PAGE_HEADER.test(part.trim())) ?? "";
    if (!PAGE_HEADER.test((passage.sectionPath.at(-1) ?? "").trim())) last = heading;
    return { ...passage, heading: last || heading };
  });
}
const usable = (section: Section) => section.text.trim().length >= MIN_CHARS && !FRONT_MATTER.test(section.heading) && !listsItems(section.text);
const inOrder = (items: Section[]) => [...items].sort((a, b) => a.index - b.index);
function top(items: Section[], score: (item: Section) => number, limit: number): Section[] {
  const used = new Map<string, number>();
  const ranked = items.map((item) => ({ item, value: score(item) })).filter(({ value }) => value > 0).sort((a, b) => b.value - a.value || a.item.index - b.item.index);
  return inOrder(ranked.filter(({ item }) => { const n = used.get(item.heading) ?? 0; used.set(item.heading, n + 1); return n < MAX_PER_HEADING; }).slice(0, limit).map(({ item }) => item));
}
const narrative = (item: Section) => passageScore({ section_path: [item.heading], text: item.text }) + (NARRATIVE.test(item.heading) ? 3 : 0) - (TECHNICAL.test(item.heading) ? 5 : 0);
const specific = (item: Section) => 1 + count(item.text, SPECIFIC, 3) + count(item.text, DEPENDENCE, 3) + (/summary/i.test(item.heading) ? 6 : 0) - (/ownership|common stock/i.test(item.heading) ? 4 : 0);

function spread(items: Section[], limit: number): Section[] {
  if (items.length <= limit) return items;
  return Array.from({ length: limit }, (_, i) => items[Math.floor((i * items.length) / limit)]);
}

export function selectAnnual(passages: Passage[]): Section[] {
  const all = sections(passages), kept = all.filter(usable);
  const starts = (item: Section, pattern: RegExp) => !listsItems(item.text) && (pattern.test(item.heading) || pattern.test(item.text));
  const start = all.find((item) => starts(item, RISK_ITEM))?.index ?? null;
  const end = start === null ? null : all.find((item) => item.index > start && starts(item, AFTER_RISKS))?.index ?? null;
  const front = start === null ? -1 : all.filter((item) => item.index < start && (FRONT_MATTER.test(item.heading) || listsItems(item.text))).at(-1)?.index ?? -1;
  const business = (start !== null ? kept.filter((item) => item.index > front && item.index < start) : kept.filter((item) => /business|overview|competition|products/i.test(item.heading)))
    .filter((item) => !SIDE_TOPICS.test(item.heading));
  const risks = start !== null && end !== null ? kept.filter((item) => item.index >= start && item.index < end) : kept.filter((item) => /risk factors|risks related/i.test(item.heading));
  const after = kept.filter((item) => item.index >= (end ?? start ?? 0) && !business.includes(item) && !risks.includes(item));
  return [...spread(business, LIMITS.business), ...top(risks, specific, LIMITS.risks), ...top(after, narrative, LIMITS.management)];
}

const selectQuarterly = (passages: Passage[]) => top(sections(passages).filter(usable), narrative, LIMITS.quarterly);
const selectRelease = (passages: Passage[]) => sections(passages).filter((item) => item.text.trim().length >= MIN_CHARS && !RELEASE_SIDE.test(item.heading)).slice(0, LIMITS.release);
const isResults = (html: string) => { const head = html.slice(0, 60_000).replace(/<[^<>]*>/g, " ").replace(/&#?\w+;/g, " ").replace(/\s+/g, " ").slice(0, 4_000); return RESULTS.test(head) && /results|earnings/i.test(head) && !MONTHLY.test(head); };

function filingRows(submissions: unknown): Filing[] {
  const recent = (submissions as { filings?: { recent?: Record<string, unknown[]> } })?.filings?.recent;
  const at = (key: string, i: number) => String(recent?.[key]?.[i] ?? "");
  return (recent?.form ?? []).map((form, i) => ({ form: String(form), filed: at("filingDate", i), report: at("reportDate", i), accession: at("accessionNumber", i),
    document: at("primaryDocument", i), items: at("items", i) })).filter((row) => /^\d{10}-\d{2}-\d{6}$/.test(row.accession) && /^[\w.-]+$/.test(row.document));
}

async function resultsRelease(cik: string, rows: Filing[], fetchImpl: BriefFetch, signal?: AbortSignal): Promise<{ filing: Filing; url: string; html: string } | null> {
  let first: { filing: Filing; url: string; html: string } | null = null;
  for (const filing of rows.filter((row) => row.form === "8-K" && /(^|,)2\.02(,|$)/.test(row.items)).slice(0, RELEASE_CANDIDATES)) {
    const base = folder(cik, filing);
    const index = await (await read(fetchImpl, `${base}${filing.accession}-index.html`, signal)).text();
    const name = index.split(/<tr\b/i).filter((row) => /\bEX-99/i.test(row)).map((row) => /href="[^"]*\/([\w.-]+\.html?)"/i.exec(row)?.[1]).find((candidate) => candidate && candidate !== filing.document);
    if (!name) continue;
    const found = { filing, url: `${base}${name}`, html: await (await read(fetchImpl, `${base}${name}`, signal)).text() };
    if (isResults(found.html)) return found;
    first ??= found;
  }
  return first;
}

const folder = (cik: string, filing: Filing) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.accession.replace(/-/g, "")}/`;

export async function loadBriefFilings(input: { cik: string; now: Date; fetchImpl?: BriefFetch; signal?: AbortSignal }): Promise<BriefFilings> {
  const { cik, signal } = input, fetchImpl = input.fetchImpl ?? briefFetch;
  const since = new Date(input.now.getTime() - STALE_DAYS * DAY).toISOString().slice(0, 10);
  const rows = filingRows(await (await read(fetchImpl, `https://data.sec.gov/submissions/CIK${cik}.json`, signal)).json()).filter((row) => row.filed >= since);
  const newest = (form: string) => rows.filter((row) => row.form === form).sort((a, b) => b.filed.localeCompare(a.filed))[0] ?? null;
  const report = async (form: string) => {
    const filing = newest(form);
    if (!filing) return null;
    const url = `${folder(cik, filing)}${filing.document}`;
    return { filing, url, html: await (await read(fetchImpl, url, signal)).text() };
  };
  const annual = newest("10-K"), quarterly = newest("10-Q");
  const wanted = [
    { kind: "release" as const, name: "earnings release", load: () => resultsRelease(cik, rows, fetchImpl, signal), select: selectRelease },
    { kind: "quarterly" as const, name: "quarterly report", load: () => (annual && quarterly && annual.filed > quarterly.filed ? Promise.resolve(null) : report("10-Q")), select: selectQuarterly },
    { kind: "annual" as const, name: "annual report", load: () => report("10-K"), select: selectAnnual },
  ];
  const loaded = await Promise.all(wanted.map((item) => item.load().then((found) => ({ item, found, failed: false }), () => ({ item, found: null, failed: true }))));
  const documents: BriefDocument[] = [], passages: BriefPassage[] = [], missing: string[] = [];
  for (const { item, found, failed } of loaded) {
    const chosen = found ? item.select(parseDocument(found.html, "text/html").passages) : [];
    if (!found || !chosen.length) {
      if (item.kind !== "quarterly" || failed || !annual || !quarterly || quarterly.filed >= annual.filed) missing.push(`The latest ${item.name} ${failed ? "couldn't be downloaded" : found ? "had no readable text" : "wasn't found"}.`);
      continue;
    }
    const id = `D${documents.length + 1}`;
    documents.push({ id, kind: item.kind, title: `${item.name[0].toUpperCase()}${item.name.slice(1)}${found.filing.report ? `, ${found.filing.report}` : ""}`, filed: found.filing.filed, url: found.url });
    for (const passage of chosen) passages.push({ id: `P${passages.length + 1}`, document_id: id, section: passage.heading.slice(0, 160), text: passage.text });
  }
  return { documents, passages, missing };
}
