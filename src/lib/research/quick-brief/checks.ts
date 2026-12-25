export type Citable = { id: string; text: string };

const NUMBER = /(?<![\w.])(?:US\$|[$€£])?\s?[-−–]?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?(?:(?:\|\s?)?%|percent\b|percentage points?\b|points?\b|bn\b|billion\b|b\b|mn\b|million\b|m\b|trillion\b|tn\b|t\b|thousand\b|k\b|x\b))?/gi;
const LABELS = /\b(?:12|18|24|36)[\s-]months?\b|\b(?:FY|Q|H|item|section|note|exhibit|form|ASU|ASC|level|phase|tier|part)[\s-]?\d+[A-Z]?\b|\b10-[KQ]\b|\b8-K\b|\bS&P 500\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.? \d{1,2}\b(?:, \d{4})?/gi;

type Figure = { raw: string; value: number; decimals: number; percent: boolean; scale: number };

export function figuresIn(text: string): Figure[] {
  return [...text.replace(LABELS, " ").matchAll(NUMBER)].map((match) => {
    const suffix = (match[2] ?? "").replace("|", "").trim().toLowerCase(), digits = match[1];
    return { raw: match[0].trim(), value: Number(digits.replace(/,/g, "")), decimals: digits.split(".")[1]?.length ?? 0, percent: /^(?:%|percent|percentage point|point)/.test(suffix),
      scale: /^(?:t|tn|trillion)$/.test(suffix) ? 1e12 : /^(?:b|bn|billion)$/.test(suffix) ? 1e9 : /^(?:m|mn|million)$/.test(suffix) ? 1e6 : /^(?:k|thousand)$/.test(suffix) ? 1e3 : 1 };
  });
}

const freeStanding = (figure: Figure) => !figure.percent && figure.scale === 1 && figure.decimals === 0 && !/[$€£]/.test(figure.raw)
  && (figure.value <= 10 || (figure.value >= 1990 && figure.value <= 2060));

function same(claimed: Figure, source: Figure): boolean {
  if (claimed.percent !== source.percent) return false;
  const near = (value: number) => Math.abs(claimed.value - value) <= 0.5 * 10 ** -claimed.decimals + 1e-9;
  if (claimed.percent) return near(source.value);
  if (claimed.scale > 1 && source.scale > 1) return near(source.value * source.scale / claimed.scale);
  if (claimed.scale === source.scale) return near(source.value);
  const table = claimed.scale === 1 ? claimed : source, stated = claimed.scale === 1 ? source : claimed;
  return [1, 1e3, 1e6, 1e9].some((unit) => claimed === table ? near(stated.value * stated.scale / unit) : near(table.value * unit / stated.scale));
}

export function unsupportedFigures(text: string, sources: string[]): string[] {
  const known = sources.flatMap(figuresIn);
  return figuresIn(text).filter((figure) => !freeStanding(figure) && !known.some((source) => same(figure, source))).map((figure) => figure.raw);
}

const plain = (text: string) => text.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").replace(/[‐‑–—−]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
export const quotedIn = (quote: string, passage: string) => plain(quote).length >= 20 && plain(passage).includes(plain(quote));

export function supported<T extends { text: string; cites: string[] }>(items: T[], citable: Map<string, Citable>, limit: number): { kept: T[]; dropped: number } {
  const kept = items.flatMap((item) => {
    const cites = [...new Set(item.cites)].filter((id) => citable.has(id));
    if (!cites.length || unsupportedFigures(item.text, cites.map((id) => citable.get(id)!.text)).length) return [];
    return [{ ...item, cites }];
  });
  return { kept: kept.slice(0, limit), dropped: items.length - kept.length };
}
