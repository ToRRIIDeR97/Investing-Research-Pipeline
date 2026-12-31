// Company names are compared without case, punctuation, accents or legal-form suffixes.
const SUFFIXES = new Set([
  "plc", "ag", "sa", "kk", "co", "ltd", "limited", "inc", "incorporated", "corp", "corporation", "company", "nv", "se",
  "asa", "ab", "oyj", "spa", "pte", "pt", "tbk", "bhd", "berhad", "kgaa", "gmbh", "llc", "lp", "as", "sas",
]);
const JOINED = /\b(s\.a\.|a\.g\.|n\.v\.|s\.e\.|s\.p\.a\.|a\/s|k\.k\.|p\.l\.c\.)/gi;

export function normalizeName(name: string): string {
  const words = name
    .normalize("NFKC")
    .replace(/株式会社|주식회사|\(주\)|㈱/g, " ")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
    .toLowerCase()
    .replace(JOINED, (m) => m.replace(/[./]/g, ""))
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words[0] === "the" && words.length > 1) words.shift();
  while (words.length > 1 && (SUFFIXES.has(words.at(-1)!) || words.at(-1) === "and")) words.pop();
  return words.join(" ");
}

/** What to ask the warehouse's substring search for: the raw name without its trailing legal words, then its first word. */
export function searchTerms(name: string): string[] {
  const raw = name.normalize("NFKC").replace(/株式会社|주식회사|\(주\)|㈱/g, " ").trim().split(/[\s,]+/).filter(Boolean);
  if (raw[0]?.toLowerCase() === "the" && raw.length > 1) raw.shift();
  while (raw.length > 1 && (SUFFIXES.has(raw.at(-1)!.toLowerCase().replace(/[./]/g, "")) || raw.at(-1) === "&")) raw.pop();
  const terms = [raw.join(" "), raw[0] ?? ""].map((t) => t.replace(/[.,]+$/, "").slice(0, 64)).filter((t) => t.length >= 2);
  return [...new Set(terms)];
}
