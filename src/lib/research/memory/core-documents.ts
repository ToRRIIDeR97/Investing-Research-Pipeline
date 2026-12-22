// The documents a full report reads properly, instead of sampling them alongside five years of older filings.
import { latestFilings, passageScore } from "./filing-passages";
import type { RetrievedPassage, RunDocument } from "./retrieve";

export type CoreKind = "earnings" | "quarterly" | "annual" | "investor_material" | "proxy";
/** `full` reads every substantive passage; `sections` reads the ones that carry the document's analysis. */
export interface CoreDocument { doc: RunDocument; kind: CoreKind; mode: "full" | "sections" }

const date = (doc: RunDocument) => doc.periodEnd || doc.publishedAt || "";
const newestFirst = (a: RunDocument, b: RunDocument) => date(b).localeCompare(date(a)) || a.id.localeCompare(b.id);

/**
 * The newest earnings release and quarterly report (read in full), and the newest annual report, investor material and
 * proxy statement (read by section). A quarterly report older than the annual report is read by section too. Other
 * documents, such as an 8-K about a board change or an ownership schedule, stay in the sampled set.
 */
export function coreDocuments(documents: RunDocument[], cutoff?: string): CoreDocument[] {
  const known = documents.filter((doc) => !(cutoff && doc.publishedAt && doc.publishedAt > cutoff));
  const filings = latestFilings(known, cutoff);
  const annual = filings.filter((doc) => /10-?k|20-?f|40-?f/i.test(doc.sourceType));
  const annualDate = annual.map(date).sort().at(-1) || "";
  const newestOf = (match: (doc: RunDocument) => boolean) => known.filter(match).sort(newestFirst).slice(0, 1);
  return [
    ...filings.filter((doc) => /^earnings_/.test(doc.role || "")).map((doc): CoreDocument => ({ doc, kind: "earnings", mode: "full" })),
    ...filings.filter((doc) => doc.role === "regulatory_filing" && /10-?q|6-?k/i.test(doc.sourceType))
      .map((doc): CoreDocument => ({ doc, kind: "quarterly", mode: date(doc) >= annualDate ? "full" : "sections" })),
    ...annual.map((doc): CoreDocument => ({ doc, kind: "annual", mode: "sections" })),
    ...newestOf((doc) => doc.role === "company_investor_relations").map((doc): CoreDocument => ({ doc, kind: "investor_material", mode: "sections" })),
    ...newestOf((doc) => doc.role === "proxy_and_governance" && /14a|proxy/i.test(`${doc.sourceType} ${doc.title}`))
      .map((doc): CoreDocument => ({ doc, kind: "proxy", mode: "sections" })),
  ];
}

const BOILERPLATE_SECTION = /forward-looking|\bexhibits?\b|\bsignatures?\b|table of contents|cover page|disclaimer|glossary|securities exchange act of 1934|securities and exchange commission|^form \S+$|certification/i;
const PROXY_SECTION = /beneficial ownership|summary compensation|compensation table|incentive compensation|equity awards|say-on-pay|related (?:party|person)|pay versus performance|executive officers|voting|stock ownership|director independence|leadership structure/i;
const INVESTOR_SKIP = /footnotes|non-gaap|reconciliation/i;
const MIN_PASSAGE_CHARS = 120;

/** Whether a core document's passage is worth reading: legal, cover and index text never is. */
export function isCorePassage(core: Pick<CoreDocument, "kind" | "mode">, passage: Pick<RetrievedPassage, "section_path" | "text">): boolean {
  const own = passage.section_path.at(-1) || "";
  if (passage.text.trim().length < MIN_PASSAGE_CHARS || BOILERPLATE_SECTION.test(own)) return false;
  if (core.mode === "full") return !passage.section_path.some((part) => /securities exchange act of 1934/i.test(part));
  const path = passage.section_path.join(" / ");
  if (core.kind === "proxy") return PROXY_SECTION.test(path);
  if (core.kind === "investor_material") return !INVESTOR_SKIP.test(path);
  return passageScore(passage) > 0;
}

export const corePassageMax = (env: Record<string, string | undefined> = process.env) => {
  const value = Number(env.RESEARCH_CORE_PASSAGES_MAX);
  return env.RESEARCH_CORE_PASSAGES_MAX?.trim() && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 600;
};

/** Full reports and deep dives read the core documents; quick updates and RESEARCH_CORE_PASSAGES_MAX=0 only sample. */
export const readsCoreDocuments = (runType: string, env: Record<string, string | undefined> = process.env) =>
  (runType === "deep_dive" || runType === "full_initiation_report") && corePassageMax(env) > 0;

const wording = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The passages to read, at most `max`. Documents read in full come first; the rest take turns, best-scoring passage
 * first, so a long annual report can't crowd out the proxy. A passage identical to one already taken is skipped.
 * The result is in document order, so a batch holds neighbouring text. `eligible` counts what was worth reading.
 */
export function selectCorePassages(core: CoreDocument[], passages: RetrievedPassage[], max: number) {
  const seen = new Set<string>();
  const queues = core.map((item) => {
    const own = passages.filter((passage) => passage.source_id === item.doc.id && isCorePassage(item, passage)).filter((passage) => {
      const key = wording(passage.text);
      return !seen.has(key) && Boolean(seen.add(key));
    });
    if (item.mode === "sections" || own.length > max) own.sort((a, b) => passageScore(b) - passageScore(a) || a.chunk_index - b.chunk_index);
    return { item, own, taken: [] as RetrievedPassage[] };
  });
  let left = max;
  for (const mode of ["full", "sections"] as const) {
    const group = queues.filter((queue) => queue.item.mode === mode);
    for (let round = 0; left > 0 && group.some((queue) => round < queue.own.length); round += 1) {
      for (const queue of group) if (left > 0 && round < queue.own.length) { queue.taken.push(queue.own[round]); left -= 1; }
    }
  }
  return queues.map(({ item, own, taken }) => ({ ...item, eligible: own.length, passages: taken.sort((a, b) => a.chunk_index - b.chunk_index) }));
}
