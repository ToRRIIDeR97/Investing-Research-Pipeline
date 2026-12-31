// Reads inline XBRL pages and plain XBRL instances. Nothing outside the file is loaded, and facts with dimensions are ignored.
import * as cheerio from "cheerio";
import { scanTags } from "@/lib/html-scan";
import { ALL_CODES, CONCEPTS, POSITIVE_CODES } from "../concepts";
import type { CanonicalCode, FundamentalsOrigin, FundamentalValue } from "../contracts";
import { ANCHORS, ANNUAL_LIMIT, daysApart, isDay, periodsFrom, QUARTER_LIMIT, type Statements } from "../periods";
import type { BalanceTotals } from "./checks";

export const MAX_INSTANCE_BYTES = 40_000_000;
const MAX_FACTS = 200_000;
/** Nodes read in one file. A real filing's contexts and tags barely nest, so it reads each node a few times at most. */
const MAX_NODE_READS = 60_000_000;

/** The parser searches its stack of open elements at every tag, so its time is the sum of the depths. This is a few seconds. */
const MAX_DEPTH_SUM = 3_000_000_000;

export class InstanceError extends Error {}

export type Fact = { concept: string; value: number; start: string | null; end: string; unit: string };
export type Instance = {
  facts: Fact[];
  /** Non-numeric facts without dimensions, e.g. the security code. The first value of each concept is kept. */
  texts: Record<string, string>;
  /** Entity identifiers used by the contexts. */
  entities: { scheme: string; id: string }[];
};

/** The character set the file declares: a byte-order mark, then an XML declaration at the very start, then an HTML meta tag. */
export function decodeDocument(bytes: Uint8Array): string {
  const head = Buffer.from(bytes.subarray(0, 4096)).toString("latin1");
  const declared = bytes[0] === 0xef && bytes[1] === 0xbb ? "utf-8"
    : bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  try { return new TextDecoder(declared.toLowerCase()).decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}

/** Prefixes are the filer's choice, so known namespaces are renamed to the usual ones. */
function canonicalPrefix(uri: string): string | null {
  if (uri.includes("xbrl.ifrs.org/taxonomy")) return "ifrs-full";
  if (/fasb\.org\/us-gaap\//.test(uri)) return "us-gaap";
  if (/xbrl\.sec\.gov\/dei\//.test(uri)) return "dei";
  if (uri.includes("/tifrs/bsci/")) return "tifrs-bsci";
  if (uri.includes("/tifrs/scf/")) return "tifrs-scf";
  if (/idx\.co\.id\/.*\/dei\b/.test(uri)) return "idx-dei";
  if (/idx\.co\.id\/.*\/cor\b/.test(uri)) return "idx-cor";
  if (uri === "http://www.xbrl.org/2013/inlineXBRL" || uri === "http://www.xbrl.org/2008/inlineXBRL") return "ix";
  if (uri === "http://www.xbrl.org/2003/instance") return "xbrli";
  if (uri === "http://xbrl.org/2006/xbrldi") return "xbrldi";
  if (uri === "http://www.xbrl.org/2003/iso4217") return "iso4217";
  return null;
}

const DOT = /^(ixt\d?:)?(numdotdecimal|num-dot-decimal|numcommadot|numspacedot)$/;
const COMMA = /^(ixt\d?:)?(numcommadecimal|num-comma-decimal|numdotcomma|numspacecomma)$/;
const ZERO_WORD = /^(ixt\d?:)?(zerodash|numdash|fixed-zero)$/;

/** The number a tagged cell states, or null when its style isn't one we read. Scale is applied without float arithmetic. */
export function factNumber(text: string, format: string | undefined, scale: string | undefined, sign: string | undefined): number | null {
  const raw = text.replace(/[\s\u00a0\u2009\u202f]/g, "");
  let digits: string;
  if (format && ZERO_WORD.test(format)) digits = "0";
  else if (format && DOT.test(format)) digits = raw.replace(/,/g, "");
  else if (format && COMMA.test(format)) digits = raw.replace(/\./g, "").replace(",", ".");
  else if (!format) digits = raw;
  else return null;
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(digits)) return null;
  const power = scale === undefined ? 0 : Number(scale);
  if (!Number.isInteger(power) || Math.abs(power) > 15) return null;
  const n = Number(`${digits}e${power}`);
  return Number.isFinite(n) ? (sign === "-" ? -n : n) : null;
}

type Node = { type: string; name: string; data?: string; attribs: Record<string, string>; children?: Node[] };

const NEVER_DEEP = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
  "p", "li", "dt", "dd", "option", "tr", "td", "th"]);

function checkNesting(source: string): void {
  const open = new Map<string, number>();
  let depth = 0, sum = 0;
  for (const tag of scanTags(source)) {
    const name = /^<\/?([^\s/>]+)/.exec(tag.raw)![1], count = open.get(name) ?? 0;
    if (tag.closing) {
      if (count) { open.set(name, count - 1); depth--; }
    } else if (!tag.selfClosing && !NEVER_DEEP.has(name)) {
      open.set(name, count + 1);
      depth++;
    }
    if ((sum += depth) > MAX_DEPTH_SUM) throw new InstanceError("The XBRL file is nested too deeply to read.");
  }
}

/** Everything under a node, in document order. The parser's own search takes time cubic in the depth, and its text recurses. */
function reader() {
  let reads = 0;
  return function* walk(from: Node): Generator<Node> {
    const stack = [...(from.children ?? [])].reverse();
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (++reads > MAX_NODE_READS) throw new InstanceError("The XBRL file is nested too deeply to read.");
      yield node;
      for (let i = (node.children?.length ?? 0) - 1; i >= 0; i--) stack.push(node.children![i]);
    }
  };
}

type Context = { start: string | null; end: string; dimensional: boolean };

export function parseInstance(bytes: Uint8Array): Instance {
  if (bytes.byteLength > MAX_INSTANCE_BYTES) throw new InstanceError("The XBRL file is too large.");
  const source = decodeDocument(bytes);
  checkNesting(source);
  const $ = cheerio.load(source, { xml: { xmlMode: false, recognizeSelfClosing: true, lowerCaseTags: false, lowerCaseAttributeNames: false, decodeEntities: true } });
  const walk = reader();
  const elementsUnder = (from: Node | undefined) => {
    const out: Node[] = [];
    if (from) for (const node of walk(from)) if (node.type === "tag" || node.type === "script" || node.type === "style") out.push(node);
    return out;
  };
  const elements = elementsUnder($.root()[0] as unknown as Node);

  const prefixes = new Map<string, string>();
  for (const el of elements) {
    for (const [key, uri] of Object.entries(el.attribs)) {
      if (!key.startsWith("xmlns:")) continue;
      const name = canonicalPrefix(uri);
      if (name) prefixes.set(key.slice(6), name);
    }
  }
  const qname = (raw: string) => {
    const at = raw.indexOf(":");
    if (at < 0) return raw;
    const prefix = raw.slice(0, at);
    return `${prefixes.get(prefix) ?? prefix}:${raw.slice(at + 1)}`;
  };
  const text = (el: Node | undefined) => {
    let out = "";
    if (el) for (const node of walk(el)) if (node.type === "text") out += node.data;
    return out.trim();
  };
  const named = elements.map((el) => [qname(el.name), el] as const);

  const contexts = new Map<string, Context>(), units = new Map<string, string>(), entities = new Map<string, Instance["entities"][number]>();
  for (const [name, el] of named) {
    if (name !== "xbrli:context" && name !== "context" && name !== "xbrli:unit" && name !== "unit") continue;
    const inside = elementsUnder(el);
    const find = (local: string) => inside.find((c) => c.name === local || c.name.endsWith(`:${local}`));
    if (name.endsWith("unit")) {
      const measures = (from: Node | undefined) => elementsUnder(from)
        .filter((c) => c.name === "measure" || c.name.endsWith(":measure")).map((c) => qname(text(c)).replace(/^(iso4217|xbrli):/, ""));
      const divide = find("divide");
      if (divide) units.set(el.attribs.id, `${measures(find("unitNumerator")).join("*")}/${measures(find("unitDenominator")).join("*")}`);
      else units.set(el.attribs.id, measures(el).join("*"));
      continue;
    }
    const identifier = find("identifier");
    if (identifier) {
      const entity = { scheme: identifier.attribs.scheme ?? "", id: text(identifier) };
      entities.set(`${entity.scheme}|${entity.id}`, entity);
    }
    const instant = find("instant"), start = find("startDate"), end = find("endDate");
    const last = text(instant ?? end).slice(0, 10), first = start ? text(start).slice(0, 10) : null;
    if (!isDay(last) || (first !== null && !isDay(first))) continue;
    contexts.set(el.attribs.id, { start: first, end: last, dimensional: Boolean(find("explicitMember") || find("typedMember")) });
  }

  const found = new Map<string, Fact | null>(), texts: Record<string, string> = {};
  const add = (concept: string, context: Context, unit: string, value: number) => {
    if (found.size >= MAX_FACTS) return;
    const key = `${concept}|${context.start}|${context.end}|${unit}`;
    const before = found.get(key);
    if (before === undefined) found.set(key, { concept, value, start: context.start, end: context.end, unit });
    // The same fact stated two different ways is unreliable, so neither is used.
    else if (before && Math.abs(before.value - value) > Math.max(1, Math.abs(value) * 0.0001)) found.set(key, null);
  };
  const continued = new Map<string, Node>();
  for (const [name, el] of named) if (name === "ix:continuation" && el.attribs.id) continued.set(el.attribs.id, el);
  const fullText = (el: Node) => {
    let out = "";
    const seen = new Set<unknown>();
    for (let at: Node | undefined = el; at && !seen.has(at) && out.length < 2000; at = continued.get(at.attribs.continuedAt)) {
      seen.add(at);
      out += text(at);
    }
    return out.slice(0, 2000);
  };

  for (const [name, el] of named) {
    const { contextRef, unitRef } = el.attribs;
    if (!contextRef) continue;
    const context = contexts.get(contextRef);
    if (!context || context.dimensional || el.attribs["xsi:nil"] === "true" || el.attribs.nil === "true") continue;
    if (name === "ix:nonFraction") {
      const unit = units.get(unitRef);
      const value = factNumber(text(el), el.attribs.format, el.attribs.scale, el.attribs.sign);
      if (unit && value !== null && el.attribs.name) add(qname(el.attribs.name), context, unit, value);
    } else if (name === "ix:nonNumeric") {
      const concept = qname(el.attribs.name ?? "");
      texts[concept] ??= fullText(el);
    } else if (!name.startsWith("ix:") && !name.startsWith("xbrli:")) {
      // A plain instance: the element's own name is the concept.
      if (unitRef) {
        const unit = units.get(unitRef), value = factNumber(text(el), undefined, undefined, undefined);
        if (unit && value !== null) add(name, context, unit, value);
      } else texts[name] ??= text(el).slice(0, 2000);
    }
  }
  return { facts: [...found.values()].filter((f): f is Fact => f !== null), texts, entities: [...entities.values()] };
}

/** For each code: the tags to try in order, and sums used only when no single tag is filed. */
export type Mapping = Partial<Record<CanonicalCode, {
  tags: string[]; sum?: string[];
  /** A total in `sum` that already includes other listed tags, which are then left out. */
  includes?: Record<string, string[]>;
}>>;

export const DEFAULT_MAPPING: Mapping = Object.fromEntries(ALL_CODES.map((code) => [code, {
  tags: [...CONCEPTS[code].gaap.map((t) => `us-gaap:${t}`), ...CONCEPTS[code].ifrs.map((t) => `ifrs-full:${t}`)],
}]));

export const TOTAL_EQUITY_TAGS = ["ifrs-full:Equity", "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "us-gaap:StockholdersEquity"];

/**
 * Interim reports may state the last twelve months, which is not a fiscal year. A year-to-date figure ending on the same
 * day gives that away; a first quarter has none, so Mexico's own quarter number is used too.
 */
function trailingYearEnds(instance: Instance): (end: string) => boolean {
  const quarter = Object.entries(instance.texts).find(([k]) => k.endsWith(":NumeroDeTrimestre"))?.[1].trim();
  const interim = new Set(instance.facts.filter((f) => f.start !== null && daysApart(f.start, f.end) > 100 && daysApart(f.start, f.end) < 350).map((f) => f.end));
  return (end) => (quarter !== undefined && /^[123]$/.test(quarter)) || interim.has(end);
}

/** The part of an instance that statementsFromInstances reads with the default mapping. */
export function usedFacts(instance: Instance): Instance {
  const tags = new Set([...Object.values(DEFAULT_MAPPING).flatMap((rule) => rule!.tags), ...TOTAL_EQUITY_TAGS]);
  return { facts: instance.facts.filter((f) => tags.has(f.concept)), texts: Object.fromEntries(Object.entries(instance.texts).filter(([k]) => k.endsWith(":NumeroDeTrimestre"))), entities: instance.entities };
}

export type InstanceStatements = { statements: Statements; totals: BalanceTotals };

/** Canonical periods from one or more instances. Where two state the same period, the earlier one in the list wins. */
export function statementsFromInstances(instances: Instance[], origin: FundamentalsOrigin,
  options: { mapping?: Mapping; accessions?: (string | null)[]; totalEquity?: string[]; besideEquity?: string[] } = {}): InstanceStatements {
  const mapping = options.mapping ?? DEFAULT_MAPPING, anchorTags = new Set(ANCHORS.flatMap((c) => mapping[c]?.tags ?? []));
  const counts = new Map<string, number>();
  for (const i of instances) for (const f of i.facts) if (anchorTags.has(f.concept) && /^[A-Z]{3}$/.test(f.unit)) counts.set(f.unit, (counts.get(f.unit) ?? 0) + 1);
  const currency = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

  type Values = Partial<Record<CanonicalCode, FundamentalValue>>;
  const annual = new Map<string, Values>(), quarterly = new Map<string, Values>(), instants = new Map<string, Values>();
  const annualEnds = new Set<string>(), quarterEnds = new Set<string>(), totals: BalanceTotals = {};

  instances.forEach((instance, at) => {
    const byConcept = new Map<string, Fact[]>();
    const trailing = trailingYearEnds(instance);
    for (const f of instance.facts) byConcept.set(f.concept, [...(byConcept.get(f.concept) ?? []), f]);
    const accession = options.accessions?.[at] ?? null;
    for (const code of ALL_CODES) {
      const rule = mapping[code];
      if (!rule) continue;
      const entry = CONCEPTS[code];
      const unit = entry.unit === "shares" ? "shares" : entry.unit === "perShare" ? `${currency}/shares` : currency;
      const facts = (tag: string) => (byConcept.get(tag) ?? []).filter((f) => f.unit === unit && (f.start === null) === (entry.kind === "instant"));
      const make = (value: number, concept: string): FundamentalValue => ({ value: POSITIVE_CODES.has(code) ? Math.abs(value) : value, origin, concept, accession });
      const place = (f: { start: string | null; end: string }, item: FundamentalValue) => {
        let bucket = instants;
        if (f.start !== null) {
          const days = daysApart(f.start, f.end);
          if (days >= 350 && days <= 380) { if (trailing(f.end)) return; bucket = annual; }
          else if (days >= 80 && days <= 100) bucket = quarterly;
          else return;
          if (ANCHORS.includes(code)) (bucket === annual ? annualEnds : quarterEnds).add(f.end);
        }
        let values = bucket.get(f.end);
        if (!values) bucket.set(f.end, (values = {}));
        values[code] ??= item;
      };
      for (const tag of rule.tags) for (const f of facts(tag)) place(f, make(f.value, tag));
      if (rule.sum) {
        const spans = new Map<string, Fact[]>();
        for (const tag of rule.sum) for (const f of facts(tag)) spans.set(`${f.start}|${f.end}`, [...(spans.get(`${f.start}|${f.end}`) ?? []), f]);
        for (const all of spans.values()) {
          const covered = new Set(all.flatMap((f) => rule.includes?.[f.concept] ?? []));
          const parts = all.filter((f) => !covered.has(f.concept));
          place(parts[0], make(parts.reduce((s, f) => s + f.value, 0), parts.length > 1 ? `derived:${parts.map((p) => p.concept).join(" + ")}` : parts[0].concept));
        }
      }
    }
    for (const tag of options.totalEquity ?? TOTAL_EQUITY_TAGS) {
      for (const f of byConcept.get(tag) ?? []) if (f.start === null && f.unit === currency) totals[f.end] ??= { total_equity: f.value };
    }
  });

  // Classes some balance sheets show apart from both liabilities and equity.
  for (const tag of options.besideEquity ?? []) {
    const seen = new Set<string>();
    for (const i of instances) for (const f of i.facts) {
      const total = totals[f.end];
      if (f.concept !== tag || f.start !== null || f.unit !== currency || seen.has(f.end) || total?.total_equity == null) continue;
      seen.add(f.end);
      total.total_equity += f.value;
    }
  }

  // Balance-sheet figures belong to the period that ends on their date.
  const merge = (into: Map<string, Values>, ends: Set<string>) => {
    for (const end of ends) into.set(end, { ...instants.get(end), ...into.get(end) });
  };
  merge(annual, annualEnds);
  merge(quarterly, quarterEnds);
  return {
    totals,
    statements: {
      currency,
      annual: periodsFrom(annual, annualEnds, ANNUAL_LIMIT, origin),
      quarterly: periodsFrom(quarterly, quarterEnds, QUARTER_LIMIT, origin),
    },
  };
}
