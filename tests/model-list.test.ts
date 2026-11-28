import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { ProviderError } from "../src/lib/agent-harness/errors";
import { fetchModelList } from "../src/lib/agent-harness/providers/model-list";

async function serve(handler: Parameters<typeof createServer>[1]): Promise<{ url: string; server: Server }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/models`, server };
}
const stop = (server: Server) => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); };

test("a provider that accepts GET /models but never answers fails as provider_timeout", async () => {
  const { url, server } = await serve(() => { /* never responds */ });
  try {
    const started = Date.now();
    await assert.rejects(fetchModelList(url, {}, 200), (error: unknown) =>
      error instanceof ProviderError && error.category === "provider_timeout");
    assert.ok(Date.now() - started < 5_000);
  } finally { await stop(server); }
});

test("a body that stalls after the headers also times out", async () => {
  const { url, server } = await serve((_req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.write('{"data":['); });
  try {
    await assert.rejects(fetchModelList(url, {}, 200), (error: unknown) =>
      error instanceof ProviderError && error.category === "provider_timeout");
  } finally { await stop(server); }
});

test("the model list parses, sends the headers, and maps HTTP and connection failures", async () => {
  let seenKey: string | undefined;
  const { url, server } = await serve((req, res) => {
    seenKey = req.headers["x-api-key"] as string | undefined;
    if (req.url?.includes("denied")) { res.writeHead(401).end("{}"); return; }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "claude-haiku-5-5" }] }));
  });
  try {
    assert.deepEqual(await fetchModelList(url, { "x-api-key": "k" }), [{ id: "claude-haiku-5-5" }]);
    assert.equal(seenKey, "k");
    await assert.rejects(fetchModelList(`${url}?denied=1`, {}), (error: unknown) =>
      error instanceof ProviderError && error.category === "authentication");
  } finally { await stop(server); }
  await assert.rejects(fetchModelList(url, {}), (error: unknown) => error instanceof ProviderError && error.category === "connection");
});
