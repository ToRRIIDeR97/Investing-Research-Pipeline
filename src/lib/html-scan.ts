export type Tag = { name: string; closing: boolean; selfClosing: boolean; start: number; end: number; raw: string };

export function* scanTags(html: string): Generator<Tag> {
  const pattern = /<[^<>]*>/g;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    const head = /^<(\/?)([a-z][a-z0-9:-]*)/i.exec(match[0]);
    if (!head) continue;
    yield {
      name: head[2].toLowerCase(), closing: head[1] === "/", selfClosing: match[0].endsWith("/>"),
      start: match.index, end: pattern.lastIndex, raw: match[0],
    };
  }
}

const NEVER_DEEP = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
  "p", "li", "dt", "dd", "option", "tr", "td", "th"]);
/** A DOM parser searches its open elements at every tag, so its time is the sum of the depths. This many is several seconds. */
const MAX_DEPTH_SUM = 3_000_000_000;

/** Whether a DOM parser would hang on this file. A real one stays far below: 200,000 tags at depth 50 make 10 million. */
export function nestedTooDeeply(source: string, caseSensitive = false): boolean {
  const open = new Map<string, number>();
  let depth = 0, sum = 0;
  for (const tag of scanTags(source)) {
    const name = caseSensitive ? /^<\/?([^\s/>]+)/.exec(tag.raw)![1] : tag.name, count = open.get(name) ?? 0;
    if (tag.closing) {
      if (count) { open.set(name, count - 1); depth--; }
    } else if (!tag.selfClosing && !NEVER_DEEP.has(name)) {
      open.set(name, count + 1);
      depth++;
    }
    if ((sum += depth) > MAX_DEPTH_SUM) return true;
  }
  return false;
}

const attributePatterns = new Map<string, RegExp>();

export function tagAttribute(tag: Tag, name: string): string | undefined {
  let pattern = attributePatterns.get(name);
  if (!pattern) {
    pattern = new RegExp(`[\\s/]${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i");
    attributePatterns.set(name, pattern);
  }
  const match = pattern.exec(tag.raw);
  return match ? match[1] ?? match[2] ?? match[3] : undefined;
}

export function closingTag(html: string, tag: Tag): { start: number; end: number } | null {
  const close = new RegExp(`</${tag.name}\\s*>`, "gi");
  close.lastIndex = tag.end;
  const match = close.exec(html);
  return match ? { start: match.index, end: close.lastIndex } : null;
}

export function firstElementBody(html: string, name: string): string | null {
  for (const tag of scanTags(html)) {
    if (tag.name !== name || tag.closing) continue;
    const close = closingTag(html, tag);
    return close ? html.slice(tag.end, close.start) : null;
  }
  return null;
}

export function dropElements(html: string, names: string[]): string {
  const open = new RegExp(`<(${names.join("|")})\\b`, "gi");
  const unclosed = new Set<string>();
  let kept = "";
  let from = 0;
  for (let match = open.exec(html); match; match = open.exec(html)) {
    const name = match[1].toLowerCase();
    if (unclosed.has(name)) continue;
    const close = new RegExp(`</${name}\\s*>`, "gi");
    close.lastIndex = open.lastIndex;
    const end = close.exec(html);
    if (!end) { unclosed.add(name); continue; }
    kept += `${html.slice(from, match.index)} `;
    from = open.lastIndex = close.lastIndex;
  }
  return kept + html.slice(from);
}

export function dropComments(html: string): string {
  let kept = "";
  let from = 0;
  for (let open = html.indexOf("<!--"); open !== -1; open = html.indexOf("<!--", from)) {
    kept += html.slice(from, open);
    const close = html.indexOf("-->", open + 2);
    if (close === -1) return kept;
    from = close + 3;
  }
  return kept + html.slice(from);
}

const UNNESTED = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
  "p", "li", "dt", "dd", "option", "optgroup", "tr", "td", "th", "thead", "tbody", "tfoot", "colgroup", "caption",
  "rb", "rt", "rp", "html", "head", "body",
]);

export type HtmlEvent =
  | { type: "text"; text: string }
  | { type: "flat"; tag: Tag }
  | { type: "open"; tag: Tag }
  | { type: "close"; name: string };

export function* balancedHtml(html: string): Generator<HtmlEvent> {
  const source = dropElements(dropComments(html), ["script", "style"]);
  const stack: string[] = [];
  const open = new Map<string, number>();
  let from = 0;
  const text = (end: number) => source.slice(from, end).replace(/<[!?/][^<>]*>/g, "");
  for (const tag of scanTags(source)) {
    const before = text(tag.start);
    if (before) yield { type: "text", text: before };
    from = tag.end;
    if (tag.selfClosing || UNNESTED.has(tag.name)) {
      yield { type: "flat", tag };
    } else if (!tag.closing) {
      stack.push(tag.name);
      open.set(tag.name, (open.get(tag.name) || 0) + 1);
      yield { type: "open", tag };
    } else if (open.get(tag.name)) {
      for (let name = stack.pop(); name !== undefined; name = stack.pop()) {
        open.set(name, open.get(name)! - 1);
        yield { type: "close", name };
        if (name === tag.name) break;
      }
    }
  }
  const rest = text(source.length);
  if (rest) yield { type: "text", text: rest };
  for (let name = stack.pop(); name !== undefined; name = stack.pop()) yield { type: "close", name };
}
