type Row = Record<string, any>;

const STAGE_TERMS: Record<string, string> = {
  company_genesis: "founder founded founding history origin incorporated early customer launch pivot acquisition merger listing chief executive director chair voting control board",
  historical_record: "revenue income margin segment quarter restated definition reported",
  historical_diagnosis: "revenue income margin growth decline driven due mix price volume cost restructuring impairment restated quarter segment",
  financial_analysis: "revenue income interest margin fee gain provision charge-off delinquency allowance expense tax deposit borrowing warehouse securitization capital ratio liquidity cash flow capital expenditure working capital share issuance repurchase maturity",
  signal_design: "rate demand delinquency charge-off default regulation law pause restart moratorium funding deposit capital cycle customer spending unemployment refinancing origination seasonal",
  business_process_analysis: "customer member product segment pricing fee revenue mix competitor partner funding distribution management executive compensation incentive bonus performance director board ownership insider voting governance capital allocation buyback acquisition",
  moat_analysis: "competition competitor compete market share switching retention churn brand network scale cost advantage pricing regulation licence patent barrier loyalty cross-buy",
  operating_model: "revenue volume price origination loan deposit member customer average balance yield margin expense capacity capital expenditure guidance outlook backlog segment growth",
  operating_scenarios: "guidance outlook expect target demand rate macro unemployment credit loss charge-off backlog growth risk competition pricing margin",
  asset_valuation: "capital ratio equity book tangible goodwill share diluted buyback dilution debt cash tax guidance dividend preferred convertible warrant regulatory requirement impairment",
  decision_synthesis: "risk litigation regulatory covenant default concentration catalyst guidance dilution insider ownership compensation voting related party capital liquidity charge-off impairment",
};
const REPORT_TERMS = "revenue margin income growth segment customer competition guidance capital risk management board compensation ownership valuation cash debt";
export const stageTerms = (stageKey: string) => STAGE_TERMS[stageKey] ?? REPORT_TERMS;

const STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "its", "are", "was", "were", "has", "have", "had", "what", "which", "how", "not", "but", "into", "over", "each", "than", "their", "they", "will", "would", "company"]);
export const evidenceWords = (text: string) => new Set((text.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? []).filter((word) => !STOP.has(word))
  .map((word) => word.replace(/(?:ies|es|s|ing|ed)$/, "")));

const CLAIMS_PER_QUESTION = 3;
const CLAIMS_PER_DOCUMENT = 3;
const RECENCY_MS = 5 * 365 * 86_400_000;
const documentOf = (claim: Row) => String(claim.source_id ?? claim.source_title ?? "");
const dateOf = (claim: Row) => { const at = Date.parse(String(claim.period_end ?? claim.as_of_date ?? claim.published_at ?? "")); return Number.isFinite(at) ? at : null; };

export function rankEvidence<T extends Row>(claims: T[], terms: string, options: { questionIds?: Map<string, string[]>; first?: Set<string>; everyDocument?: boolean } = {}): T[] {
  if (claims.length < 2) return claims;
  const wanted = evidenceWords(terms);
  const words = claims.map((claim) => evidenceWords(String(claim.claim_text ?? "")));
  const seen = new Map<string, number>();
  for (const set of words) for (const word of set) if (wanted.has(word)) seen.set(word, (seen.get(word) ?? 0) + 1);
  const newest = Math.max(0, ...claims.map((claim) => dateOf(claim) ?? 0));
  const overlap = words.map((set) => [...set].reduce((sum, word) => sum + (seen.has(word) ? Math.log(1 + claims.length / seen.get(word)!) : 0), 0));
  const top = Math.max(...overlap, 1e-9);
  const questions = (claim: T): string[] => options.questionIds?.get(String(claim.id)) ?? (Array.isArray(claim.question_ids) ? claim.question_ids.map(String) : []);
  const scored = claims.map((claim, index) => {
    const at = dateOf(claim);
    return { claim, index, document: documentOf(claim), questions: questions(claim), score: overlap[index] / top + (at === null ? 0 : 0.3 * Math.max(0, 1 - (newest - at) / RECENCY_MS))
      + (/\d/.test(String(claim.claim_text ?? "")) ? 0.1 : 0) + (questions(claim).length ? 0.1 : 0) - (claim.claim_type === "source_inventory_fact" ? 5 : 0) };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const rounds = (keys: string[], has: (item: (typeof scored)[number], key: string) => boolean, count: number) => {
    const queues = keys.map((key) => scored.filter((item) => item.score > -1 && has(item, key)).slice(0, count));
    return Array.from({ length: count }, (_, round) => queues.flatMap((queue) => queue[round] ?? [])).flat();
  };
  const taken = new Map<string, number>();
  const relevant = scored.map((item) => {
    const order = taken.get(item.document) ?? 0;
    taken.set(item.document, order + 1);
    return { item, score: item.score - 0.01 * order };
  }).sort((a, b) => b.score - a.score || a.item.index - b.item.index).map(({ item }) => item);
  const byQuestion = rounds([...new Set(scored.flatMap((item) => item.questions))].sort(), (item, key) => item.questions.includes(key), CLAIMS_PER_QUESTION);
  const byDocument = options.everyDocument === false ? [] : rounds([...new Set(scored.map((item) => item.document))].filter(Boolean), (item, key) => item.document === key, CLAIMS_PER_DOCUMENT);
  const picked = new Set(relevant.filter((item) => options.first?.has(String(item.claim.id))));
  const next = (queue: typeof relevant) => { while (queue.length) { const item = queue.shift()!; if (!picked.has(item)) { picked.add(item); return; } } };
  while (relevant.length) { next(byQuestion); next(relevant); next(byDocument); next(relevant); }
  return [...picked].map((item) => item.claim);
}

const HEAVY_FIELDS = new Set(["char_start", "char_end", "document_chunk_id", "source_id", "confidence", "claim_category", "location", "url"]);
export const leanClaim = <T extends Row>(claim: T): T => Object.fromEntries(Object.entries(claim)
  .filter(([key, value]) => !HEAVY_FIELDS.has(key) && value !== null && value !== undefined)
  .map(([key, value]) => [key, key.endsWith("_start") || key.endsWith("_end") || key.endsWith("_date") || key === "published_at" ? dayOf(value) : value])) as T;
const dayOf = (value: unknown) => value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : typeof value === "string" ? value.replace(/T00:00:00(?:\.000)?Z$/, "") : value;

const MAX_DOCUMENTS = 40;
export function documentsRead(claims: Row[]) {
  const documents = new Map<string, { title: string; published: string | null; facts: number }>();
  for (const claim of claims) {
    const title = String(claim.source_title ?? "").trim();
    if (!title) continue;
    const entry = documents.get(title) ?? { title: title.slice(0, 160), published: claim.published_at ? String(dayOf(new Date(claim.published_at))) : null, facts: 0 };
    entry.facts += 1;
    documents.set(title, entry);
  }
  return [...documents.values()].sort((a, b) => b.facts - a.facts || a.title.localeCompare(b.title)).slice(0, MAX_DOCUMENTS);
}

export const EVIDENCE_RULE = "documents_read lists the documents this run read and how many facts each gave; the packet may hold only some of those facts. Never say a listed document was unavailable or not read: say which detail the facts you have do not show. Before you call a figure unavailable or not measurable, look for its parts in the evidence. When a total and a component are given for both periods, on the same definition, compute the growth without the component, or the share or margin you need, show the arithmetic in one clause and cite every input.";

const DOCUMENT_KINDS: { label: string; said: string; title: RegExp }[] = [
  { label: "proxy statement", said: "(?:proxy (?:statement|filing|materials)|DEF ?14A)", title: /\bproxy\b|DEF ?14A/i },
  { label: "annual report", said: "(?:annual report|10-K|20-F|40-F)", title: /\bannual report\b|\b(?:10-K|20-F|40-F)\b/i },
  { label: "quarterly report", said: "(?:quarterly report|10-Q)", title: /\bquarterly report\b|\b10-Q\b/i },
  { label: "earnings call transcript", said: "(?:(?:earnings )?call transcript|earnings call)", title: /\b(?:transcript|earnings call)\b/i },
  { label: "earnings release", said: "(?:earnings|results) release", title: /\b(?:earnings|results) (?:press )?release\b/i },
  { label: "prospectus", said: "(?:prospectus|registration statement|S-1|S-4)", title: /\bprospectus\b|\b(?:S-1|S-4|424B\d?)\b/i },
];
const ABSENT = "(?:(?:was|were|is|are) (?:not|never|un)\\s?(?:available|read|supplied|provided|obtained|retrieved|reviewed|collected|captured|found|in the (?:evidence|sources?))|(?:could|can) ?not be (?:obtained|read|retrieved|reviewed|found))";

export function wronglyAbsent(text: string, documents: { title: string; facts: number }[]) {
  return DOCUMENT_KINDS.flatMap((kind) => {
    const read = documents.filter((document) => kind.title.test(document.title));
    if (!read.length) return [];
    const said = text.match(new RegExp(`[^.!?]*(?:\\bno (?:(?:recent|current|new|company|definitive|20\\d\\d) )*${kind.said}\\b(?: [\\w-]+){0,3} (?:was|were|is|are|has been) (?:available|read|supplied|provided|obtained|retrieved|reviewed|collected|captured|found|in the)|\\b${kind.said}(?: [\\w-]+){0,3} ${ABSENT}|\\b(?:without|lacks?|lacking|missing) (?:an? |the )?(?:current |recent |definitive )?${kind.said}\\b)[^.!?]*`, "i"))?.[0]?.trim();
    return said ? [{ label: kind.label, sentence: said, documents: read.map(({ title, facts }) => ({ title, facts })) }] : [];
  });
}
