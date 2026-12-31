import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { load } from "cheerio";
import { loadHtml } from "../src/lib/html-dom";

type Node = { type: string; name?: string; data?: string; namespace?: string; attribs?: Record<string, string>; children?: Node[]; parent: Node | null; prev: Node | null; next: Node | null };

/** Everything a reader can see of a tree, in order, with the links between nodes checked on the way. */
function outline(root: Node): string {
  const out: string[] = [];
  const stack: [Node, number][] = [[root, 0]];
  for (let at = stack.pop(); at; at = stack.pop()) {
    const [node, depth] = at;
    out.push(`${depth} ${node.type} ${node.name ?? ""} ${node.namespace ?? ""} ${JSON.stringify(node.data ?? null)} ${JSON.stringify(Object.entries(node.attribs ?? {}))}`);
    (node.children ?? []).forEach((child, i, all) => {
      assert.equal(child.parent, node);
      assert.equal(child.prev ?? null, all[i - 1] ?? null);
      assert.equal(child.next ?? null, all[i + 1] ?? null);
    });
    for (const child of [...(node.children ?? [])].reverse()) stack.push([child, depth + 1]);
  }
  return out.join("\n");
}

function same(html: string, label: string) {
  const ours = loadHtml(html), theirs = load(html);
  assert.equal(outline(ours.root()[0] as unknown as Node), outline(theirs.root()[0] as unknown as Node), label);
  assert.equal(ours.html(), theirs.html(), label);
  assert.equal(ours.root().text(), theirs.root().text(), label);
}

test("the compact tree is the one cheerio builds, for malformed pages too", () => {
  const cases = [
    "", "plain words only", "<p>one<p>two <b>bold<i>both</b>italic</i> after",
    "<table>stray text<tr><td>a<td>b</table>", "<table><tr><td><table><tr><td>in</table>out</table>",
    "<a href=1>x<a href=2>y</a>", "<b><b><b><b>four</b> three", "<b class=a><b class=a><b class=a><b class=a><p>noah</p>",
    "<div style='A' STYLE='B' constructor=c __proto__=p toString=t>odd names</div>",
    "<html lang=en><body class=x>a</body></html><html data-late=1 lang=fr><body id=y class=z>late",
    "<!DOCTYPE html PUBLIC \"-//W3C//DTD\" \"x\"><!-- note --><p>after<!-- in -->text",
    "<svg viewBox='0 0 1 1' xlink:href='#a'><g xml:lang='en'/><foreignObject><p>html</foreignObject></svg><math definitionurl=x><mi>y</mi></math>",
    "<template><td>cell</td></template><select><option>1<option>2</select><textarea>\n<b></textarea>",
    "<ix:nonFraction contextRef=\"c\" xsi:nil='true'>1,234</ix:nonFraction><xbrli:context ID=x/>",
    "a\u0000b &amp; &#160;&bogus; é “wide” 漢字 😀 \r\n end", "<title>t</title><script>if (a<b) '</p>'</script><style>p{}</style><noscript><p>n</noscript>",
    "<frameset><frame></frameset>", "<p>" + "word ".repeat(5000) + "</p>",
  ];
  cases.forEach((html, i) => same(html, `case ${i}`));
});

test("the compact tree matches on shuffled markup", () => {
  let seed = 11;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const parts = ["<p>", "</p>", "<b>", "</b>", "<i class='k'>", "</i>", "<table>", "</table>", "<tr>", "<td style='x'>", "</td>", "<div id=1>", "</div>", "text ", " ",
    "<span style=\"color:#000000\">", "</span>", "<br/>", "<li>", "<ul>", "</ul>", "<font>", "</font>", "<nobr>", "<a>", "</a>", "<h1>", "</h2>", "<form>", "</form>", "&nbsp;", "<select>", "<svg>", "</svg>", "<caption>"];
  for (let i = 0; i < 400; i += 1) {
    const html = Array.from({ length: 5 + next(60) }, () => parts[next(parts.length)]).join("");
    same(html, html);
  }
});

test("the compact tree matches on real earnings releases", () => {
  const dir = join(__dirname, "fixtures", "jd");
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".htm"))) same(readFileSync(join(dir, name), "utf8"), name);
});
