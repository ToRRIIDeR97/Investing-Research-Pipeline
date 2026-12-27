// What a BIVA XBRL instance carries for the KPI reader: the release itself (its text as HTML, its PDF as base64) or, in a
// quarterly report, management's commentary. The file is untrusted, so it is searched for by name, never parsed whole.

const MAX_BLOCK = 30_000_000;
const ENTITY: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
export const unescapeXml = (text: string) => text.replace(/&(#\d{1,7}|#x[\da-fA-F]{1,6}|lt|gt|amp|quot|apos);/g, (all, name: string) => {
  if (name[0] !== "#") return ENTITY[name];
  const code = name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

/** The content of every element with this local name, whatever its prefix. */
export function elementsNamed(xml: string, name: string): string[] {
  const out: string[] = [];
  // Each try searches to the end of the file for the closing tag, so only a few are made.
  for (let at = xml.indexOf(`:${name} `), tries = 0; at >= 0 && out.length < 4 && tries < 20; at = xml.indexOf(`:${name} `, at + 1), tries++) {
    const open = xml.lastIndexOf("<", at), start = xml.indexOf(">", at) + 1;
    if (open < 0 || start <= 0 || at - open > 40 || xml[open + 1] === "/" || xml[start - 2] === "/") continue;
    const end = xml.indexOf(`</${xml.slice(open + 1, at)}:${name}>`, start);
    if (end > start && end - start <= MAX_BLOCK) out.push(xml.slice(start, end));
  }
  return out;
}

/** The release's PDF, from the first attachment that is one. */
export function attachedPdf(xml: string): Uint8Array | null {
  for (const body of elementsNamed(xml, "AttachedDocumentPdf")) {
    const text = body.slice(0, 200).trimStart();
    if (text.startsWith("JVBERi0")) return Buffer.from(body, "base64");
  }
  return null;
}

const ACCENTS: Record<string, string> = { acute: "\u0301", tilde: "\u0303", uml: "\u0308" };
/** Some filers leave the accented letters of their HTML escaped twice, which would hide their headings. */
const accented = (html: string) => html.replace(/&([aeiouncAEIOUNC])(acute|tilde|uml);/g, (_, letter: string, mark: string) => `${letter}${ACCENTS[mark]}`.normalize("NFC")).replace(/&[rl]squo;/g, "’");
const typedHtml = (xml: string, names: string[]) => accented(names.flatMap((name) => elementsNamed(xml, name)).map(unescapeXml).join("\n"));

export const releaseHtml = (xml: string) => typedHtml(xml, ["RelevantEventContent"]);

/** Management's commentary in a quarterly report, where issuers put their operating tables. The notes are left out. */
const COMMENTARY = [
  "DisclosureOfResultsOfOperationsAndProspectsExplanatory",
  "DisclosureOfCriticalPerformanceMeasuresAndIndicatorsThatManagementUsesToEvaluateEntitysPerformanceAgainstStatedObjectivesExplanatory",
  "ManagementCommentaryExplanatory",
  "DisclosureOfNatureOfBusinessExplanatory",
  "InformacionCuantitativaARevelarBloqueDeTexto",
];
export const commentaryHtml = (xml: string) => typedHtml(xml, COMMENTARY);
