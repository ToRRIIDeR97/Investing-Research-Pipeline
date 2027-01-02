import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { createApiReads, SHARE_MS } from "../src/lib/ui/api-read";
import { isAppPage, readsFor, readsThatFollow } from "../src/lib/ui/page-data";

const ID = "0e3a07fa-5177-4d1c-9b2a-b5306fc7cc22", RUN = "f5e9aa80-93c7-469a-ae69-0bcdf9903c8d";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(reply: (url: string, n: number) => Response | Promise<Response> = (_, n) => json({ n })) {
  let time = 0, n = 0;
  const urls: string[] = [];
  const reads = createApiReads(async (url) => { urls.push(url); return reply(url, ++n); }, () => time);
  return { ...reads, urls, tick: (ms: number) => { time += ms; } };
}

test("two readers of one address share a request, for a second at most", async () => {
  const h = harness();
  const [a, b] = await Promise.all([h.read("/api/x"), h.read("/api/x")]);
  assert.equal(a, b);
  h.tick(SHARE_MS);
  assert.equal((await h.read("/api/x")).body.n, 1);
  h.tick(1);
  assert.equal((await h.read("/api/x")).body.n, 2);
  assert.equal((await h.read("/api/y")).body.n, 3);
});

test("a write is never followed by an answer asked for before it finished", async () => {
  const h = harness();
  await h.read("/api/x");
  let finish!: (r: Response) => void;
  const write = h.watch("/api/x", { method: "POST" }, () => new Promise((resolve) => { finish = resolve; }));
  assert.equal((await h.read("/api/x")).body.n, 2, "asked while the write is under way");
  assert.equal((await h.read("/api/x")).body.n, 3, "and not shared while it is");
  finish(json({}));
  await write;
  assert.equal((await h.read("/api/x")).body.n, 4, "asked again once it has finished");
});

test("a failed write drops shared answers too; reads and look-ups don't", async () => {
  const h = harness();
  await h.read("/api/x");
  await h.watch("/api/x", undefined, async () => json({}));
  await h.watch("/api/company-profiles", { method: "POST" }, async () => json({}));
  assert.equal((await h.read("/api/x")).body.n, 1);
  await assert.rejects(h.watch("/api/x", { method: "delete" }, async () => { throw new Error("offline"); }));
  assert.equal((await h.read("/api/x")).body.n, 2);
});

test("a failed read isn't shared, so Try again asks again", async () => {
  const h = harness((_, n) => n === 1 ? json({ error: "busy" }, 503) : n === 2 ? new Response("<html>", { status: 200 }) : json({ n }));
  const first = await h.read("/api/x");
  assert.deepEqual([first.ok, first.status, first.body.error], [false, 503, "busy"]);
  await assert.rejects(h.read("/api/x"));
  assert.equal((await h.read("/api/x")).body.n, 3);
});

test("links start only the app's own database reads: no provider, market data, export, gate or write", () => {
  const allowed = [/^\/api\/assets\/overview$/, /^\/api\/review\/queue\?summary=0$/, /^\/api\/assets\/[\w-]+(\/(research-runs|research-cost|monitor))?$/, /^\/api\/research-runs\/[\w-]+(\/report(\?summary=1)?)?$/];
  const pages = ["/", "/assets", `/assets/${ID}`, `/assets/${ID}/view`, `/assets/${ID}/view?run=${RUN}&view=report`, `/assets/${ID}/run?run=${RUN}`, "/review", `/review?run=${RUN}`,
    "/quant", "/quant/AAPL", "/screener", "/markets", "/portfolio", "/themes", "/settings", "/research/new"];
  for (const page of pages) {
    const url = new URL(page, "http://localhost");
    const next = readsThatFollow(url.pathname, url.searchParams);
    for (const read of [...readsFor(url.pathname, url.searchParams), ...(next ? [next.after, ...next.reads([{ id: RUN, status: "completed", created_at: "2026-01-01" }])] : [])])
      assert.ok(allowed.some((rule) => rule.test(read)), `${page} → ${read}`);
    if (/quant|screener|markets|portfolio|review|\/run/.test(url.pathname)) assert.deepEqual(readsFor(url.pathname, url.searchParams), [], page);
  }
  for (const path of [`/api/research-runs/${RUN}/export`, "/api/quant/AAPL", "/login", "/assetsx", "/research", "/report-layouts/x.html"]) assert.equal(isAppPage(path), false, path);
});

test("a company link without a run reads the report of the run that page opens", () => {
  const next = readsThatFollow(`/assets/${ID}/view`, new URLSearchParams("view=kpis"));
  assert.deepEqual(next?.reads([{ id: "old", status: "completed", created_at: "2026-01-01" }, { id: RUN, status: "completed", created_at: "2026-02-01" }, { id: "failed", status: "failed", created_at: "2026-03-01" }]),
    [`/api/research-runs/${RUN}`, `/api/research-runs/${RUN}/report`]);
  assert.deepEqual(next?.reads({ error: "x" }), []);
});

test("fonts come from the app, and every file they name is there", () => {
  const css = readFileSync("src/app/globals.css", "utf8") + readFileSync("src/app/fonts/fonts.css", "utf8");
  assert.doesNotMatch(css, /https?:\/\//);
  const files = new Set(readdirSync("src/app/fonts"));
  for (const [, file] of css.matchAll(/url\("\.\/([^"]+\.woff2)"\)/g)) assert.ok(files.has(file), file);
});
