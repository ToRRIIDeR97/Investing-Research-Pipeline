export const FILING_FORMS = ["10-K", "10-Q", "20-F", "40-F", "6-K", "8-K"] as const;
export type FilingForm = typeof FILING_FORMS[number];

const FORM = /(?<![A-Za-z0-9])(10-K|10-Q|20-F|40-F|6-K|8-K)(?![A-Za-z0-9])/i;
const formIn = (text: unknown): FilingForm | null => {
  const match = typeof text === "string" ? FORM.exec(text) : null;
  return match ? match[1].toUpperCase() as FilingForm : null;
};

export type FilingDoc = { source_type: string; title: string; url: string | null; metadata_json?: Record<string, unknown> | null };

export function filingForm(doc: FilingDoc): FilingForm | null {
  const stated = doc.metadata_json?.form;
  if (typeof stated === "string" && stated.trim()) return formIn(stated);
  return formIn(doc.title) ?? formIn(doc.url);
}

type Dated = { id: string; source_type: string; title: string; url: string | null; published_at: string | null; retrieved_at: string; metadata_json?: Record<string, unknown> | null };
const time = (value: string | null | undefined) => { const t = value ? Date.parse(value) : NaN; return Number.isFinite(t) ? t : null; };

export function yearsBefore(now: Date, years: number): number {
  const whole = Math.trunc(years);
  const since = new Date(now);
  since.setUTCFullYear(since.getUTCFullYear() - whole);
  return since.getTime() - (years - whole) * 365.25 * 86_400_000;
}

export function recentFilings<T extends Dated>(docs: T[], now: Date, years = 2): (T & { form: string })[] {
  const since = yearsBefore(now, years);
  const byUrl = new Map<string, T & { form: string }>();
  for (const doc of docs) {
    const form = filingForm(doc);
    if (!form) continue;
    const published = time(doc.published_at);
    if (published === null || published < since || published > now.getTime()) continue;
    const key = doc.url || `id:${doc.id}`;
    const held = byUrl.get(key);
    if (!held || (time(doc.retrieved_at) ?? 0) > (time(held.retrieved_at) ?? 0)) byUrl.set(key, { ...doc, form });
  }
  return [...byUrl.values()].sort((a, b) => (time(b.published_at)! - time(a.published_at)!) || a.id.localeCompare(b.id));
}

export type FilingChunk = { chunk_index: number; section_title: string | null; text: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", "#39": "'" };
const TAG = /<\/?[a-z!][^>]*>/gi;
export function plainText(text: string): string {
  return text.replace(TAG, " ").replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => ENTITIES[name])
    .replace(TAG, " ").replace(/\s+/g, " ").trim();
}

type Section = { index: number; title: string; text: string };
function sections(chunks: FilingChunk[]): Section[] {
  const ordered = [...chunks].sort((a, b) => a.chunk_index - b.chunk_index);
  const out: (Section & { key: string | null; parts: string[] })[] = [];
  for (const chunk of ordered) {
    const key = chunk.section_title ? plainText(chunk.section_title) || null : null;
    const last = out.at(-1);
    const text = plainText(chunk.text);
    if (last && last.key === key) { if (text) last.parts.push(text); continue; }
    out.push({ index: out.length, key, title: key ?? `Section ${out.length + 1}`, text: "", parts: text ? [text] : [] });
  }
  return out.map(({ index, title, parts }) => ({ index, title, text: parts.join(" ") }));
}

function preview(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function compressFiling(chunks: FilingChunk[], previewChars = 400) {
  const list = sections(chunks).map((s) => ({ index: s.index, title: s.title, chars: s.text.length, preview: preview(s.text, previewChars) }));
  return { sections: list, total_chars: list.reduce((n, s) => n + s.chars, 0), preview_chars: list.reduce((n, s) => n + s.preview.length, 0) };
}

export function sectionText(chunks: FilingChunk[], index: number): string | null {
  return sections(chunks).find((s) => s.index === index)?.text ?? null;
}

export function filingText(title: string, chunks: FilingChunk[]): string {
  const body = sections(chunks).map((s) => `## ${s.title}\n${s.text}`).join("\n\n");
  return `# ${plainText(title) || "Filing"}\n\n${body}\n`;
}
