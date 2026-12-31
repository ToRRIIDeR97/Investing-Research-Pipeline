// Cheerio over a smaller tree. parse5 builds every attribute and text one character at a time, which leaves each as a
// chain of small strings, and keeps three lookup tables per element. A 10 MB filing took over 300 MB that way.
// The tree is the same to every reader; only the serializer's namespace tables for ordinary attributes are left out.
import type { CheerioAPI } from "cheerio";

/** Loaded on first use: it takes about 27 MB, and most processes never parse a page. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const cheerio = () => require("cheerio") as typeof import("cheerio");

type Adapter = NonNullable<CheerioAPI["_options"]["treeAdapter"]>;
type Attributes = Parameters<Adapter["createElement"]>[2];
type Element = ReturnType<Adapter["createElement"]>;

/** Like Object.create(null), nothing is inherited, but instances are small because they share one layout. */
const Bare = function () {} as unknown as new () => Record<string, string>;
Bare.prototype = Object.create(null);

/** Joins a string that was built piece by piece. */
const joined = (text: string) => { text.charCodeAt(0); return text; };

let base: Adapter | undefined;
/** The adapter cheerio itself uses, which it leaves on the options of a loaded document. */
const standard = () => base ??= cheerio().load("")._options.treeAdapter!;

function compactAdapter(): Adapter {
  const adapter = standard();
  // Filings repeat a few hundred style values hundreds of thousands of times.
  const seen = new Map<string, string>();
  const shared = (text: string) => {
    const known = seen.get(text);
    if (known !== undefined) return known;
    seen.set(joined(text), text);
    return text;
  };
  // Text arrives a word at a time, so a text is joined once the next one starts.
  let growing: ReturnType<Adapter["createTextNode"]> | undefined;
  const createTextNode: Adapter["createTextNode"] = (text) => {
    if (growing) joined(growing.data);
    return growing = adapter.createTextNode(text);
  };
  const lastText = (node: { type: string } | undefined) => node?.type === "text" ? node as ReturnType<Adapter["createTextNode"]> : null;
  const compact: Adapter = {
    ...adapter,
    createElement(name, namespace, attributes) {
      if (attributes.some((a) => a.namespace !== undefined || a.prefix !== undefined)) return adapter.createElement(name, namespace, attributes);
      const element = adapter.createElement(name, namespace, []) as Element & Record<string, unknown>;
      const attribs = new Bare();
      for (const a of attributes) attribs[shared(a.name)] = shared(a.value);
      element.attribs = attribs;
      element["x-attribsNamespace"] = undefined as never;
      element["x-attribsPrefix"] = undefined as never;
      return element;
    },
    adoptAttributes(element, attributes: Attributes) {
      for (const a of attributes) if (element.attribs[a.name] === undefined) element.attribs[shared(a.name)] = shared(a.value);
    },
    appendChild(parent, node) {
      // Most elements hold one node, and pushing to an empty list reserves room for seventeen.
      if (parent.children.length) return adapter.appendChild(parent, node);
      parent.children = [node];
      node.parent = parent;
    },
    createCommentNode: (data) => adapter.createCommentNode(joined(data)),
    createTextNode,
    insertText(parent, text) {
      const last = lastText(parent.children.at(-1));
      if (last) last.data += text;
      else compact.appendChild(parent, createTextNode(text));
    },
    insertTextBefore(parent, text, next) {
      const last = lastText(parent.children[parent.children.indexOf(next as never) - 1]);
      if (last) last.data += text;
      else compact.insertBefore(parent, createTextNode(text), next);
    },
  };
  return compact;
}

/** A document read as HTML, the same as cheerio's own `load`. */
export function loadHtml(html: string): CheerioAPI {
  return cheerio().load(html, { treeAdapter: compactAdapter() });
}
